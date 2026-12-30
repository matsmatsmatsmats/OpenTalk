import {fetchAndCacheBinary} from './modelCache.ts';
import {tr} from '../i18n/index.tsx';

const U2NETP_LOCAL_MODEL_URL = '/models/u2netp.onnx';
const U2NETP_REMOTE_MODEL_URL =
  'https://huggingface.co/BritishWerewolf/U-2-Netp/resolve/main/onnx/model.onnx?download=true';

const ORT_CDN_BASE = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist';
const ORT_MODULE_URL = `${ORT_CDN_BASE}/ort.wasm.min.mjs`;
const ORT_WASM_MJS_URL = `${ORT_CDN_BASE}/ort-wasm-simd-threaded.mjs`;
const ORT_WASM_BIN_URL = `${ORT_CDN_BASE}/ort-wasm-simd-threaded.wasm`;

const U2NETP_INPUT_SIZE = 320;
const IMAGENET_MEAN = [0.485, 0.456, 0.406] as const;
const IMAGENET_STD = [0.229, 0.224, 0.225] as const;

interface OrtTensorLike {
  dims: readonly number[];
  data: Float32Array | ArrayLike<number>;
  dispose?: () => void;
}

interface OrtSessionLike {
  inputNames: readonly string[];
  outputNames: readonly string[];
  run: (feeds: Record<string, OrtTensorLike>) => Promise<Record<string, OrtTensorLike>>;
}

interface OrtModuleLike {
  env: {
    wasm: {
      numThreads: number;
      proxy: boolean;
      simd: boolean;
      wasmPaths: string | {mjs?: string; wasm?: string};
      wasmBinary?: ArrayBuffer | Uint8Array;
    };
  };
  Tensor: new (type: 'float32', data: Float32Array, dims: number[]) => OrtTensorLike;
  InferenceSession: {
    create: (
      buffer: Uint8Array,
      options: {executionProviders: string[]; graphOptimizationLevel: string},
    ) => Promise<OrtSessionLike>;
  };
}

let ortModulePromise: Promise<OrtModuleLike> | null = null;
let sessionPromise: Promise<OrtSessionLike> | null = null;
let cutoutQueue: Promise<unknown> = Promise.resolve();

function enqueueCutout<T>(task: () => Promise<T>): Promise<T> {
  const next = cutoutQueue.then(task, task);
  cutoutQueue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

async function getOrtModule(): Promise<OrtModuleLike> {
  if (!ortModulePromise) {
    ortModulePromise = (async () => {
      const mod = (await import(/* @vite-ignore */ ORT_MODULE_URL)) as OrtModuleLike;
      mod.env.wasm.numThreads = 1;
      mod.env.wasm.proxy = false;
      mod.env.wasm.simd = true;
      mod.env.wasm.wasmPaths = {
        mjs: ORT_WASM_MJS_URL,
        wasm: ORT_WASM_BIN_URL,
      };

      const wasmBuf = await fetchAndCacheBinary(ORT_WASM_BIN_URL);
      if (wasmBuf) {
        mod.env.wasm.wasmBinary = wasmBuf;
      }

      return mod;
    })().catch((err) => {
      ortModulePromise = null;
      throw err;
    });
  }
  return ortModulePromise;
}

async function loadU2NetpModelBytes(): Promise<Uint8Array> {
  const localBuf = await fetchAndCacheBinary(U2NETP_LOCAL_MODEL_URL, {
    credentials: 'include',
    cacheKey: U2NETP_LOCAL_MODEL_URL,
  });
  if (localBuf) {
    return new Uint8Array(localBuf);
  }

  const remoteBuf = await fetchAndCacheBinary(U2NETP_REMOTE_MODEL_URL, {
    cacheKey: U2NETP_LOCAL_MODEL_URL,
  });
  if (!remoteBuf) {
    throw new Error(tr('Kon het U-2-Netp cutout-model niet laden.', 'Could not load the U-2-Netp cutout model.'));
  }
  return new Uint8Array(remoteBuf);
}

function yieldToPaint(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => {
        window.setTimeout(resolve, 0);
      });
    } else {
      setTimeout(resolve, 0);
    }
  });
}

async function getU2NetpSession(): Promise<{ort: OrtModuleLike; session: OrtSessionLike}> {
  const ort = await getOrtModule();
  if (!sessionPromise) {
    sessionPromise = (async () => {
      const modelBytes = await loadU2NetpModelBytes();
      await yieldToPaint();
      return await ort.InferenceSession.create(modelBytes, {
        executionProviders: ['wasm'],
        graphOptimizationLevel: 'all',
      });
    })().catch((err) => {
      sessionPromise = null;
      throw err;
    });
  }
  const session = await sessionPromise;
  return {ort, session};
}

export function preloadU2NetpCutout(): void {
  if (typeof window === 'undefined') {
    return;
  }
  getU2NetpSession().catch(() => {
    // Background preload fail-safe
  });
}

function preprocessToNchwTensor(ort: OrtModuleLike, sourceCanvas: HTMLCanvasElement): OrtTensorLike {
  const size = U2NETP_INPUT_SIZE;
  const resizedCanvas = document.createElement('canvas');
  resizedCanvas.width = size;
  resizedCanvas.height = size;
  const ctx = resizedCanvas.getContext('2d', {willReadFrequently: true});
  if (!ctx) {
    throw new Error(tr('Canvas 2D context ontbreekt.', 'Canvas 2D context is unavailable.'));
  }
  ctx.drawImage(sourceCanvas, 0, 0, size, size);
  const rgba = ctx.getImageData(0, 0, size, size).data;

  const channelSize = size * size;
  const inputData = new Float32Array(3 * channelSize);

  const rMean = IMAGENET_MEAN[0];
  const gMean = IMAGENET_MEAN[1];
  const bMean = IMAGENET_MEAN[2];
  const rStd = IMAGENET_STD[0];
  const gStd = IMAGENET_STD[1];
  const bStd = IMAGENET_STD[2];

  for (let i = 0, p = 0; i < channelSize; i += 1, p += 4) {
    const r = rgba[p] / 255;
    const g = rgba[p + 1] / 255;
    const b = rgba[p + 2] / 255;

    inputData[i] = (r - rMean) / rStd;
    inputData[channelSize + i] = (g - gMean) / gStd;
    inputData[2 * channelSize + i] = (b - bMean) / bStd;
  }

  return new ort.Tensor('float32', inputData, [1, 3, size, size]);
}

function sigmoid(x: number): number {
  if (x >= 20) return 1;
  if (x <= -20) return 0;
  return 1 / (1 + Math.exp(-x));
}

function postprocessMask(tensor: OrtTensorLike): {
  confidenceMask: Float32Array;
  maskWidth: number;
  maskHeight: number;
} {
  const dims = tensor.dims;
  const maskHeight =
    Number(dims.length === 4 ? dims[2] : dims.length === 3 ? dims[1] : U2NETP_INPUT_SIZE) ||
    U2NETP_INPUT_SIZE;
  const maskWidth =
    Number(dims.length === 4 ? dims[3] : dims.length === 3 ? dims[2] : U2NETP_INPUT_SIZE) ||
    U2NETP_INPUT_SIZE;
  const maskLength = maskWidth * maskHeight;
  const raw = tensor.data;
  const mask = new Float32Array(maskLength);

  let minVal = Infinity;
  let maxVal = -Infinity;
  for (let i = 0; i < maskLength; i += 1) {
    const v = Number(raw[i] ?? 0);
    if (v < minVal) minVal = v;
    if (v > maxVal) maxVal = v;
  }

  const needsSigmoid = minVal < -0.01 || maxVal > 1.01;
  if (needsSigmoid) {
    minVal = Infinity;
    maxVal = -Infinity;
    for (let i = 0; i < maskLength; i += 1) {
      const s = sigmoid(Number(raw[i] ?? 0));
      mask[i] = s;
      if (s < minVal) minVal = s;
      if (s > maxVal) maxVal = s;
    }
  } else {
    for (let i = 0; i < maskLength; i += 1) {
      mask[i] = Number(raw[i] ?? 0);
    }
  }

  const range = maxVal - minVal;
  if (range > 0.05) {
    const invRange = 1 / range;
    for (let i = 0; i < maskLength; i += 1) {
      const norm = (mask[i] - minVal) * invRange;
      mask[i] = norm < 0 ? 0 : norm > 1 ? 1 : norm;
    }
  } else {
    for (let i = 0; i < maskLength; i += 1) {
      const val = mask[i];
      mask[i] = val < 0 ? 0 : val > 1 ? 1 : val;
    }
  }

  return {confidenceMask: mask, maskWidth, maskHeight};
}

export async function runU2NetpCutout(
  sourceCanvas: HTMLCanvasElement,
): Promise<{confidenceMask: Float32Array; maskWidth: number; maskHeight: number}> {
  return enqueueCutout(async () => {
    const {ort, session} = await getU2NetpSession();
    const inputName = session.inputNames[0] || 'input.1';
    const outputName = session.outputNames[0] || 'd0';
    const inputTensor = preprocessToNchwTensor(ort, sourceCanvas);
    await yieldToPaint();

    let outputs: Record<string, OrtTensorLike> | null = null;
    try {
      outputs = await session.run({[inputName]: inputTensor});
      const primaryOutput = outputs[outputName] ?? Object.values(outputs)[0];
      if (!primaryOutput) {
        throw new Error(tr('Het U-2-Netp model gaf geen masker terug.', 'The U-2-Netp model did not return a mask.'));
      }
      return postprocessMask(primaryOutput);
    } finally {
      inputTensor.dispose?.();
      if (outputs) {
        for (const tensor of Object.values(outputs)) {
          tensor.dispose?.();
        }
      }
    }
  });
}
