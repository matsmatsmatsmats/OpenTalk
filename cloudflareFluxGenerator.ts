import crypto from 'node:crypto';

const CLOUDFLARE_FLUX_MODEL = '@cf/black-forest-labs/flux-2-klein-4b';
const DEFAULT_IMAGE_COUNT = 2;
const FIXED_MODEL_STEPS = 4;
const REQUEST_TIMEOUT_MS = 60_000;
const MAX_PROMPT_LENGTH = 400;
const ACCOUNT_ID_PATTERN = /^[a-f0-9]{32}$/i;

const MIN_RESOLUTION = 256;
const FALLBACK_RESOLUTION = 512;

let cachedMinResolution = MIN_RESOLUTION;

const STYLE_PROMPT_SUFFIXES: Record<string, string> = {
  none: '',
  handheld:
    'casual handheld photograph, candid everyday snapshot, natural lighting, shot on 35mm lens',
  photorealistic:
    'photorealistic, high-detail DSLR photography, sharp focus, realistic lighting',
  sticker:
    'clean illustration drawing on pure solid white background, bold outlines, flat colors, no borders, no frames',
  '3d-render':
    '3d render, smooth volumetric studio lighting, soft shading, detailed 3d character',
  'pixel-art':
    'authentic 8-bit pixel art, NES 8-bit retro video game sprite, chunky large square pixels, low resolution 64x64 pixel grid, limited 8-bit color palette, crisp pixelated edges, no smooth shading',
};

const SAFE_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);

function detectMimeFromBase64(base64: string): string {
  const head = base64.slice(0, 16);
  if (head.startsWith('iVBOR')) return 'image/png';
  if (head.startsWith('UklGR')) return 'image/webp';
  return 'image/jpeg';
}

function normalizeImageToDataUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  if (trimmed.startsWith('data:')) {
    const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(trimmed);
    return match ? trimmed : null;
  }
  const cleaned = trimmed.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/=]+$/.test(cleaned)) {
    return null;
  }
  const mime = detectMimeFromBase64(cleaned);
  return `data:${mime};base64,${cleaned}`;
}

function buildFinalPrompt(rawPrompt: string, style: string): string {
  const safePrompt = rawPrompt.trim().slice(0, MAX_PROMPT_LENGTH);
  const suffix = Object.hasOwn(STYLE_PROMPT_SUFFIXES, style) ? STYLE_PROMPT_SUFFIXES[style] : '';
  return suffix ? `${safePrompt}, ${suffix}` : safePrompt;
}

function extractCloudflareErrorMessage(payload: unknown): string {
  if (!payload || typeof payload !== 'object') {
    return '';
  }
  const rec = payload as {errors?: Array<{message?: unknown}>; error?: unknown};
  if (Array.isArray(rec.errors) && rec.errors.length > 0) {
    const msg = rec.errors
      .map((e) => (typeof e?.message === 'string' ? e.message.trim() : ''))
      .filter(Boolean)
      .join('; ');
    if (msg) {
      return msg;
    }
  }
  return typeof rec.error === 'string' ? rec.error.trim() : '';
}

function shouldRetryWithFallbackResolution(status: number, detail: string, currentSize: number): boolean {
  if (status !== 400 || currentSize >= FALLBACK_RESOLUTION) {
    return false;
  }
  return /width|height|dimension|resolution|minimum|at least|>=|256|512/i.test(detail);
}

function getCloudflareCredentials(): {accountId: string; apiToken: string} {
  const accountId = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
  const apiToken = (process.env.CLOUDFLARE_API_TOKEN || '').trim();

  if (!accountId || !apiToken) {
    throw new Error(
      'Cloudflare Workers AI is nog niet ingesteld. Voeg CLOUDFLARE_ACCOUNT_ID en CLOUDFLARE_API_TOKEN toe via de omgevingsvariabelen.',
    );
  }
  if (!ACCOUNT_ID_PATTERN.test(accountId)) {
    throw new Error('CLOUDFLARE_ACCOUNT_ID heeft een ongeldig formaat (verwacht 32 hex-tekens).');
  }

  return {accountId, apiToken};
}

function createLinkedAbortSignal(parentSignal: AbortSignal | undefined, timeoutMs: number): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const onParentAbort = () => {
    if (!controller.signal.aborted) {
      controller.abort(parentSignal?.reason);
    }
  };
  if (parentSignal) {
    if (parentSignal.aborted) {
      onParentAbort();
    } else {
      parentSignal.addEventListener('abort', onParentAbort, {once: true});
    }
  }
  const timer = setTimeout(() => {
    if (!controller.signal.aborted) {
      controller.abort(new Error('Time-out bij genereren van afbeelding.'));
    }
  }, timeoutMs);

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      if (parentSignal) {
        parentSignal.removeEventListener('abort', onParentAbort);
      }
    },
  };
}

async function generateSingleFluxImage(params: {
  accountId: string;
  apiToken: string;
  prompt: string;
  size: number;
  seed: number;
  signal?: AbortSignal;
}): Promise<string> {
  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${params.accountId}/ai/run/${CLOUDFLARE_FLUX_MODEL}`;
  const formData = new FormData();
  formData.append('prompt', params.prompt);
  formData.append('width', String(params.size));
  formData.append('height', String(params.size));
  // FLUX.2 [klein] 4B runs on a fixed 4-step distilled schedule (FIXED_MODEL_STEPS).
  formData.append('seed', String(params.seed));
  void FIXED_MODEL_STEPS;

  const {signal, cleanup} = createLinkedAbortSignal(params.signal, REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.apiToken}`,
      },
      body: formData,
      signal,
    });

    const contentType = (response.headers.get('content-type') || '').toLowerCase();

    if (!response.ok) {
      let detail = '';
      if (contentType.includes('application/json')) {
        try {
          const errJson = (await response.json()) as unknown;
          detail = extractCloudflareErrorMessage(errJson);
        } catch {
          // Ignore malformed error body
        }
      } else {
        try {
          detail = (await response.text()).slice(0, 240).trim();
        } catch {
          // Ignore unreadable body
        }
      }

      if (shouldRetryWithFallbackResolution(response.status, detail, params.size)) {
        cachedMinResolution = FALLBACK_RESOLUTION;
        return generateSingleFluxImage({
          ...params,
          size: FALLBACK_RESOLUTION,
        });
      }

      if (response.status === 401 || response.status === 403) {
        throw new Error('Cloudflare API-sleutel of Account ID is ongeldig of mist rechten.');
      }
      if (response.status === 429) {
        throw new Error('Cloudflare limiet bereikt. Probeer het zo meteen opnieuw.');
      }
      throw new Error(
        detail
          ? `Genereren via Cloudflare FLUX.2 mislukt: ${detail.slice(0, 180)}`
          : `Genereren via Cloudflare FLUX.2 mislukt (HTTP ${response.status}).`,
      );
    }

    if (contentType.startsWith('image/')) {
      const baseMime = contentType.split(';')[0].trim();
      const safeMime = SAFE_IMAGE_MIMES.has(baseMime) ? baseMime : 'image/jpeg';
      const arrayBuf = await response.arrayBuffer();
      if (arrayBuf.byteLength === 0) {
        throw new Error('Lege afbeelding ontvangen van Cloudflare FLUX.2.');
      }
      return `data:${safeMime};base64,${Buffer.from(arrayBuf).toString('base64')}`;
    }

    const json = (await response.json()) as {
      success?: boolean;
      result?: {image?: unknown};
      image?: unknown;
      errors?: Array<{message?: unknown}>;
    };

    if (json.success === false) {
      const detail = extractCloudflareErrorMessage(json);
      if (shouldRetryWithFallbackResolution(400, detail, params.size)) {
        cachedMinResolution = FALLBACK_RESOLUTION;
        return generateSingleFluxImage({
          ...params,
          size: FALLBACK_RESOLUTION,
        });
      }
      throw new Error(
        detail
          ? `Genereren via Cloudflare FLUX.2 mislukt: ${detail.slice(0, 180)}`
          : 'Genereren via Cloudflare FLUX.2 mislukt.',
      );
    }

    const rawImage =
      typeof json.result?.image === 'string'
        ? json.result.image
        : typeof json.image === 'string'
          ? json.image
          : '';
    const dataUrl = normalizeImageToDataUrl(rawImage);
    if (!dataUrl) {
      throw new Error('Ongeldige afbeeldingsdata ontvangen van Cloudflare FLUX.2.');
    }
    return dataUrl;
  } finally {
    cleanup();
  }
}

export interface CloudflareFluxGenerateOptions {
  prompt: string;
  style?: string;
  count?: number;
  signal?: AbortSignal;
  onImage?: (imageUrl: string, index: number) => void;
}

export async function generateCloudflareFluxImages({
  prompt,
  style = 'none',
  count = DEFAULT_IMAGE_COUNT,
  signal,
  onImage,
}: CloudflareFluxGenerateOptions): Promise<string[]> {
  const {accountId, apiToken} = getCloudflareCredentials();
  const finalPrompt = buildFinalPrompt(prompt, style);
  if (!finalPrompt) {
    throw new Error('Geef een geldige prompt op om een afbeelding te genereren.');
  }

  const safeCount = Math.max(1, Math.min(2, Math.floor(count)));
  const size = cachedMinResolution;
  const results: Array<string | null> = new Array(safeCount).fill(null);

  const tasks = Array.from({length: safeCount}, async (_, index) => {
    if (signal?.aborted) {
      return;
    }
    const seed = crypto.randomInt(1, 2_147_483_647);
    const imageUrl = await generateSingleFluxImage({
      accountId,
      apiToken,
      prompt: finalPrompt,
      size,
      seed,
      signal,
    });
    results[index] = imageUrl;
    if (!signal?.aborted) {
      onImage?.(imageUrl, index);
    }
  });

  const settled = await Promise.allSettled(tasks);
  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const successful = results.filter((item): item is string => typeof item === 'string');
  if (successful.length === 0) {
    const firstRejected = settled.find(
      (entry): entry is PromiseRejectedResult => entry.status === 'rejected',
    );
    if (firstRejected?.reason instanceof Error) {
      throw firstRejected.reason;
    }
    throw new Error('Genereren van afbeeldingen via Cloudflare FLUX.2 mislukt.');
  }

  return successful;
}
