export interface DecodedWaveform {
  peaks: number[];
  duration: number | null;
}

const waveformCache = new Map<string, DecodedWaveform>();
const inFlightDecodes = new Map<string, Promise<DecodedWaveform>>();
let sharedDecodeCtx: AudioContext | null = null;

function getDecodeAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as {webkitAudioContext?: typeof AudioContext}).webkitAudioContext;
  if (!AudioCtx) {
    return null;
  }
  if (!sharedDecodeCtx || sharedDecodeCtx.state === 'closed') {
    sharedDecodeCtx = new AudioCtx();
  }
  return sharedDecodeCtx;
}

export function formatAudioDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return '0:00';
  }
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function getFallbackWaveform(seed: string, barCount = 32): number[] {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const bars: number[] = [];
  for (let i = 0; i < barCount; i += 1) {
    hash ^= i + 0x9e3779b9;
    hash = Math.imul(hash, 16777619);
    const norm = ((hash >>> 0) % 1000) / 1000;
    const envelope = Math.sin(((i + 1) / (barCount + 1)) * Math.PI);
    const val = 0.2 + (0.28 + norm * 0.55) * (0.45 + envelope * 0.55);
    bars.push(Math.min(1, Math.max(0.16, val)));
  }
  return bars;
}

export function downsampleWaveform(samples: number[], barCount = 32): number[] {
  if (samples.length === 0) {
    return getFallbackWaveform('empty', barCount);
  }
  const result: number[] = [];
  const step = samples.length / barCount;
  let maxPeak = 0.01;
  for (let i = 0; i < barCount; i += 1) {
    const start = Math.floor(i * step);
    const end = Math.max(start + 1, Math.floor((i + 1) * step));
    let peak = 0;
    for (let j = start; j < end && j < samples.length; j += 1) {
      if (samples[j] > peak) {
        peak = samples[j];
      }
    }
    if (peak > maxPeak) {
      maxPeak = peak;
    }
    result.push(peak);
  }
  return result.map((p) => {
    const normalized = p / maxPeak;
    return Math.min(1, Math.max(0.16, 0.16 + Math.pow(normalized, 0.78) * 0.84));
  });
}

export function seedWaveformCache(url: string, peaks: number[], duration: number | null): void {
  if (!url || peaks.length === 0) {
    return;
  }
  if (waveformCache.size >= 200) {
    const firstKey = waveformCache.keys().next().value;
    if (firstKey !== undefined) {
      waveformCache.delete(firstKey);
    }
  }
  waveformCache.set(url, {peaks, duration});
}

export async function extractAudioWaveform(
  url: string,
  barCount = 32,
): Promise<DecodedWaveform> {
  const cacheKey = `${url}::${barCount}`;
  const cached = waveformCache.get(cacheKey) ?? waveformCache.get(url);
  if (cached && cached.peaks.length === barCount) {
    return cached;
  }

  const existing = inFlightDecodes.get(cacheKey);
  if (existing) {
    return existing;
  }

  const promise = (async (): Promise<DecodedWaveform> => {
    try {
      const ctx = getDecodeAudioContext();
      if (!ctx) {
        return {peaks: getFallbackWaveform(url, barCount), duration: null};
      }
      const res = await fetch(url);
      if (!res.ok) {
        return {peaks: getFallbackWaveform(url, barCount), duration: null};
      }
      const arrayBuf = await res.arrayBuffer();
      const audioBuf = await ctx.decodeAudioData(arrayBuf.slice(0));
      const channelData = audioBuf.getChannelData(0);
      const bucketSize = Math.max(1, Math.floor(channelData.length / barCount));
      const rawRms: number[] = [];
      let maxVal = 0.001;

      for (let i = 0; i < barCount; i += 1) {
        const start = i * bucketSize;
        const end = Math.min(channelData.length, start + bucketSize);
        let sumSq = 0;
        const count = Math.max(1, end - start);
        const stride = Math.max(1, Math.floor(count / 64));
        let sampled = 0;
        for (let j = start; j < end; j += stride) {
          const sample = channelData[j];
          sumSq += sample * sample;
          sampled += 1;
        }
        const rms = Math.sqrt(sumSq / Math.max(1, sampled));
        if (rms > maxVal) {
          maxVal = rms;
        }
        rawRms.push(rms);
      }

      const peaks = rawRms.map((val) => {
        const norm = val / maxVal;
        return Math.min(1, Math.max(0.16, 0.16 + Math.pow(norm, 0.72) * 0.84));
      });
      const duration = Number.isFinite(audioBuf.duration) && audioBuf.duration > 0
        ? audioBuf.duration
        : null;
      const result = {peaks, duration};

      if (waveformCache.size >= 200) {
        const firstKey = waveformCache.keys().next().value;
        if (firstKey !== undefined) {
          waveformCache.delete(firstKey);
        }
      }
      waveformCache.set(cacheKey, result);
      return result;
    } catch {
      return {peaks: getFallbackWaveform(url, barCount), duration: null};
    } finally {
      inFlightDecodes.delete(cacheKey);
    }
  })();

  inFlightDecodes.set(cacheKey, promise);
  return promise;
}

const activePlayerListeners = new Map<string, () => void>();
let currentlyPlayingId: string | null = null;

export function registerInlineAudioPlayer(id: string, onPauseRequest: () => void): () => void {
  activePlayerListeners.set(id, onPauseRequest);
  return () => {
    activePlayerListeners.delete(id);
    if (currentlyPlayingId === id) {
      currentlyPlayingId = null;
    }
  };
}

export function notifyInlineAudioPlay(id: string): void {
  if (currentlyPlayingId && currentlyPlayingId !== id) {
    activePlayerListeners.get(currentlyPlayingId)?.();
  }
  currentlyPlayingId = id;
}

export function notifyInlineAudioStop(id: string): void {
  if (currentlyPlayingId === id) {
    currentlyPlayingId = null;
  }
}
