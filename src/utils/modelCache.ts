const MODEL_CACHE_NAME = 'opentalk-ai-models-v1';

function isCacheStorageAvailable(): boolean {
  return typeof window !== 'undefined' && 'caches' in window && typeof window.caches?.open === 'function';
}

function toAbsoluteUrl(url: string): string {
  if (typeof window !== 'undefined') {
    try {
      return new URL(url, window.location.origin).href;
    } catch {
      return url;
    }
  }
  return url;
}

/**
 * Fetches a model/runtime binary and persists it in the browser's Cache Storage
 * so subsequent visits load directly from local browser storage.
 */
export async function fetchAndCacheBinary(
  url: string,
  options?: {credentials?: RequestCredentials; cacheKey?: string},
): Promise<ArrayBuffer | null> {
  const fetchUrl = toAbsoluteUrl(url);
  const key = toAbsoluteUrl(options?.cacheKey ?? url);

  if (isCacheStorageAvailable()) {
    try {
      const cache = await window.caches.open(MODEL_CACHE_NAME);
      const cached = await cache.match(key);
      if (cached && cached.ok) {
        const buf = await cached.arrayBuffer();
        if (buf.byteLength > 0) {
          return buf;
        }
      }
    } catch {
      // Cache read unavailable; proceed with network fetch
    }
  }

  try {
    const res = await fetch(fetchUrl, {
      ...(options?.credentials ? {credentials: options.credentials} : {}),
    });
    if (!res.ok) {
      return null;
    }

    const buf = await res.arrayBuffer();
    if (buf.byteLength === 0) {
      return null;
    }

    if (isCacheStorageAvailable()) {
      try {
        const cache = await window.caches.open(MODEL_CACHE_NAME);
        const contentType = res.headers.get('content-type') || 'application/octet-stream';
        await cache.put(
          key,
          new Response(buf.slice(0), {
            status: 200,
            headers: {'Content-Type': contentType},
          }),
        );
      } catch {
        // Ignore quota or storage restriction errors
      }
    }

    return buf;
  } catch {
    return null;
  }
}
