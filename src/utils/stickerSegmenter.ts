import {
  type CompiledModel,
  getGlobalLiteRtPromise,
  loadAndCompile,
  loadLiteRt,
  Tensor,
} from '@litertjs/core';
import {fetchAndCacheBinary} from './modelCache.ts';
import {runU2NetpCutout} from './u2netpCutout.ts';
import {tr} from '../i18n/index.tsx';

const MODEL_PATH = '/models/selfie_segmenter.tflite';
const LITERT_WASM_PATH = '/litert/wasm';
const STICKER_OUTPUT_SIZE = 512;
const DEFAULT_OUTLINE_PX = 9;
const SEGMENTATION_TIMEOUT_MS = 45000;

let compiledModelPromise: Promise<CompiledModel> | null = null;
let segmentQueue: Promise<unknown> = Promise.resolve();

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      reject(new Error(message));
    }, ms);
    promise.then(
      (val) => {
        window.clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        window.clearTimeout(timer);
        reject(err);
      },
    );
  });
}

async function detectRelaxedSimdSupport(): Promise<boolean> {
  try {
    const probe = new Uint8Array([
      0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0x01, 0x05, 0x01, 0x60, 0x00, 0x01, 0x7b,
      0x03, 0x02, 0x01, 0x00, 0x0a, 0x0a, 0x01, 0x08, 0x00, 0x41, 0x00, 0xfd, 0x0f, 0xfd, 0x82,
      0x02, 0x0b,
    ]);
    return typeof WebAssembly !== 'undefined' && WebAssembly.validate(probe);
  } catch {
    return false;
  }
}

let liteRtLoadPromise: Promise<void> | null = null;

function isBenignLiteRtLog(line: string): boolean {
  return (
    line.startsWith('INFO:') ||
    line.includes('[environment.cc:') ||
    line.includes('[accelerator_registry.cc:') ||
    line.includes('[gpu_registry.cc:') ||
    line.includes('[cpu_registry.cc:') ||
    line.includes('[gpu_environment.h:') ||
    line.includes('[npu_registry.cc:')
  );
}

async function loadLiteRtInternal(): Promise<void> {
  const existing = getGlobalLiteRtPromise();
  if (existing) {
    await existing;
    return;
  }

  let jsBlobUrl: string | null = null;
  try {
    const relaxedSimd = await detectRelaxedSimdSupport();
    const baseName = relaxedSimd ? 'litert_wasm_internal' : 'litert_wasm_compat_internal';
    const jsUrl = `${LITERT_WASM_PATH}/${baseName}.js`;
    const wasmUrl = `${LITERT_WASM_PATH}/${baseName}.wasm`;

    const [jsRes, wasmRes] = await Promise.all([
      fetch(jsUrl, {credentials: 'include'}),
      fetch(wasmUrl, {credentials: 'include'}),
    ]);

    if (jsRes.ok && wasmRes.ok) {
      const [jsText, wasmBuf] = await Promise.all([jsRes.text(), wasmRes.arrayBuffer()]);
      const g = globalThis as Record<string, unknown>;
      const previousModule =
        g.Module && typeof g.Module === 'object' ? (g.Module as Record<string, unknown>) : {};
      g.Module = {
        ...previousModule,
        wasmBinary: wasmBuf,
        locateFile: (file: string) =>
          typeof window !== 'undefined'
            ? new URL(`${LITERT_WASM_PATH}/${file}`, window.location.origin).href
            : `${LITERT_WASM_PATH}/${file}`,
        print: (text: string) => {
          if (!isBenignLiteRtLog(String(text))) {
            console.log(text);
          }
        },
        printErr: (text: string) => {
          const line = String(text);
          if (!isBenignLiteRtLog(line)) {
            console.error(line);
          }
        },
      };
      jsBlobUrl = URL.createObjectURL(new Blob([jsText], {type: 'application/javascript'}));
      await loadLiteRt(`${jsBlobUrl}#.js`);
      return;
    }
  } catch {
    // Fall back to direct path load below
  } finally {
    if (jsBlobUrl) {
      URL.revokeObjectURL(jsBlobUrl);
    }
  }

  await loadLiteRt(LITERT_WASM_PATH);
}

async function ensureLiteRtLoaded(): Promise<void> {
  if (!liteRtLoadPromise) {
    liteRtLoadPromise = loadLiteRtInternal().catch((err) => {
      liteRtLoadPromise = null;
      throw err;
    });
  }
  await liteRtLoadPromise;
}

async function getSelfieSegmenterModel(): Promise<CompiledModel> {
  if (!compiledModelPromise) {
    compiledModelPromise = (async () => {
      await ensureLiteRtLoaded();
      let modelSource: string | Uint8Array = MODEL_PATH;
      const cachedBuf = await fetchAndCacheBinary(MODEL_PATH, {credentials: 'include'});
      if (cachedBuf) {
        modelSource = new Uint8Array(cachedBuf);
      }
      return await loadAndCompile(modelSource, {
        accelerator: 'wasm',
      });
    })().catch((err) => {
      compiledModelPromise = null;
      throw err;
    });
  }
  return compiledModelPromise;
}

export function preloadSelfieSegmenter(): void {
  if (typeof window === 'undefined') {
    return;
  }
  getSelfieSegmenterModel().catch(() => {
    // Background preload fail safe
  });
}

function enqueueSegmentation<T>(task: () => Promise<T>): Promise<T> {
  const next = segmentQueue.then(task, task);
  segmentQueue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

export interface RealtimeSegmentationResult {
  confidenceMask: Float32Array;
  maskWidth: number;
  maskHeight: number;
}

export interface RealtimeSegmentationSession {
  segmentFrame: (source: CanvasImageSource) => Promise<RealtimeSegmentationResult>;
  dispose: () => void;
}

export async function createRealtimeSegmentationSession(): Promise<RealtimeSegmentationSession> {
  const model = await getSelfieSegmenterModel();
  const inputDetails = model.getInputDetails();
  const inputShape = inputDetails[0]?.shape;
  const inputHeight = Number(inputShape?.[1]) || 256;
  const inputWidth = Number(inputShape?.[2]) || 256;
  const inputChannels = Number(inputShape?.[3]) || 3;

  const inputCanvas = document.createElement('canvas');
  inputCanvas.width = inputWidth;
  inputCanvas.height = inputHeight;
  const inputCtx = inputCanvas.getContext('2d', {willReadFrequently: true});
  if (!inputCtx) {
    throw new Error(tr('Canvas 2D context ontbreekt.', 'Canvas 2D context is unavailable.'));
  }

  const pixelCount = inputWidth * inputHeight;
  const inputData = new Float32Array(pixelCount * inputChannels);
  let reusableMask: Float32Array | null = null;
  let disposed = false;

  const segmentFrame = (source: CanvasImageSource): Promise<RealtimeSegmentationResult> => {
    return enqueueSegmentation(async () => {
      if (disposed) {
        throw new Error('DISPOSED');
      }
      inputCtx.drawImage(source, 0, 0, inputWidth, inputHeight);
      const rgba = inputCtx.getImageData(0, 0, inputWidth, inputHeight).data;

      for (let i = 0, p = 0; i < pixelCount; i += 1, p += 4) {
        const base = i * inputChannels;
        inputData[base] = rgba[p] / 255;
        if (inputChannels > 1) inputData[base + 1] = rgba[p + 1] / 255;
        if (inputChannels > 2) inputData[base + 2] = rgba[p + 2] / 255;
      }

      let inputTensor: Tensor | null = null;
      let outputTensors: Tensor[] = [];
      try {
        inputTensor = new Tensor(inputData, [1, inputHeight, inputWidth, inputChannels]);
        outputTensors = await model.run(inputTensor);
        const outTensor = outputTensors[0];
        if (!outTensor) {
          throw new Error(tr('Het AI-model gaf geen masker terug.', 'The AI model did not return a mask.'));
        }

        const outDetails = model.getOutputDetails()[0];
        const outShape = outTensor.type.layout.dimensions ?? outDetails?.shape;
        const maskHeight = Number(outShape?.[1]) || inputHeight;
        const maskWidth = Number(outShape?.[2]) || inputWidth;
        const outChannels = Number(outShape?.[3]) || 1;

        const rawOut = outTensor.toTypedArray();
        const maskLength = maskWidth * maskHeight;
        if (!reusableMask || reusableMask.length !== maskLength) {
          reusableMask = new Float32Array(maskLength);
        }

        if (outChannels === 1) {
          for (let i = 0; i < maskLength; i += 1) {
            const val = Number(rawOut[i] ?? 0);
            reusableMask[i] = val < 0 ? 0 : val > 1 ? 1 : val;
          }
        } else {
          const channelIndex = Math.min(1, outChannels - 1);
          for (let i = 0; i < maskLength; i += 1) {
            const val = Number(rawOut[i * outChannels + channelIndex] ?? 0);
            reusableMask[i] = val < 0 ? 0 : val > 1 ? 1 : val;
          }
        }

        return {
          confidenceMask: reusableMask,
          maskWidth,
          maskHeight,
        };
      } finally {
        if (inputTensor) {
          inputTensor.delete();
        }
        for (const tensor of outputTensors) {
          tensor.delete();
        }
      }
    });
  };

  return {
    segmentFrame,
    dispose: () => {
      disposed = true;
      reusableMask = null;
    },
  };
}

export interface PreparedStickerSource {
  sourceCanvas: HTMLCanvasElement;
  sourcePixels: Uint8ClampedArray;
  width: number;
  height: number;
  confidenceMask: Float32Array;
  maskWidth: number;
  maskHeight: number;
  segmentationSupported: boolean;
}

export interface StickerRenderOptions {
  removeBackground: boolean;
  threshold: number;
  whiteOutline: boolean;
  outlineWidth?: number;
}

function loadImageElement(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(tr('Kon afbeelding niet laden.', 'Could not load image.')));
    img.src = url;
  });
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error(tr('Kon afbeelding niet lezen.', 'Could not read image.')));
      }
    };
    reader.onerror = () => reject(new Error(tr('Kon afbeelding niet lezen.', 'Could not read image.')));
    reader.readAsDataURL(file);
  });
}

async function drawFileToWorkingCanvas(file: File): Promise<HTMLCanvasElement> {
  const maxDim = 1024;
  let sourceWidth = 0;
  let sourceHeight = 0;
  let drawable: CanvasImageSource | null = null;
  let bitmap: ImageBitmap | null = null;
  let objectUrl: string | null = null;

  try {
    if (typeof createImageBitmap === 'function') {
      try {
        bitmap = await createImageBitmap(file);
        sourceWidth = bitmap.width;
        sourceHeight = bitmap.height;
        drawable = bitmap;
      } catch {
        bitmap = null;
      }
    }

    if (!drawable) {
      try {
        objectUrl = URL.createObjectURL(file);
        const img = await loadImageElement(objectUrl);
        sourceWidth = img.naturalWidth || img.width;
        sourceHeight = img.naturalHeight || img.height;
        drawable = img;
      } catch {
        const dataUrl = await readFileAsDataUrl(file);
        const img = await loadImageElement(dataUrl);
        sourceWidth = img.naturalWidth || img.width;
        sourceHeight = img.naturalHeight || img.height;
        drawable = img;
      }
    }

    if (sourceWidth <= 0 || sourceHeight <= 0) {
      throw new Error(tr('Afbeelding heeft ongeldige afmetingen.', 'Image has invalid dimensions.'));
    }

    const scale = Math.min(1, maxDim / Math.max(sourceWidth, sourceHeight));
    const targetWidth = Math.max(1, Math.round(sourceWidth * scale));
    const targetHeight = Math.max(1, Math.round(sourceHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext('2d', {willReadFrequently: true});
    if (!ctx) {
      throw new Error(
        tr('Canvas wordt niet ondersteund door deze browser.', 'Canvas is not supported by this browser.'),
      );
    }
    ctx.drawImage(drawable, 0, 0, targetWidth, targetHeight);
    return canvas;
  } finally {
    if (bitmap) {
      bitmap.close();
    }
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
    }
  }
}

async function runSelfieSegmenterModel(
  sourceCanvas: HTMLCanvasElement,
): Promise<{confidenceMask: Float32Array; maskWidth: number; maskHeight: number}> {
  const model = await getSelfieSegmenterModel();
  const inputDetails = model.getInputDetails();
  const inputShape = inputDetails[0]?.shape;
  const inputHeight = Number(inputShape?.[1]) || 256;
  const inputWidth = Number(inputShape?.[2]) || 256;
  const inputChannels = Number(inputShape?.[3]) || 3;

  const resizedCanvas = document.createElement('canvas');
  resizedCanvas.width = inputWidth;
  resizedCanvas.height = inputHeight;
  const resizedCtx = resizedCanvas.getContext('2d', {willReadFrequently: true});
  if (!resizedCtx) {
    throw new Error(tr('Canvas 2D context ontbreekt.', 'Canvas 2D context is unavailable.'));
  }
  resizedCtx.drawImage(sourceCanvas, 0, 0, inputWidth, inputHeight);
  const rgba = resizedCtx.getImageData(0, 0, inputWidth, inputHeight).data;

  const pixelCount = inputWidth * inputHeight;
  const inputData = new Float32Array(pixelCount * inputChannels);
  for (let i = 0, p = 0; i < pixelCount; i += 1, p += 4) {
    const base = i * inputChannels;
    inputData[base] = rgba[p] / 255;
    if (inputChannels > 1) inputData[base + 1] = rgba[p + 1] / 255;
    if (inputChannels > 2) inputData[base + 2] = rgba[p + 2] / 255;
  }

  let inputTensor: Tensor | null = null;
  let outputTensors: Tensor[] = [];
  try {
    inputTensor = new Tensor(inputData, [1, inputHeight, inputWidth, inputChannels]);
    outputTensors = await model.run(inputTensor);
    const outTensor = outputTensors[0];
    if (!outTensor) {
      throw new Error(tr('Het AI-model gaf geen masker terug.', 'The AI model did not return a mask.'));
    }

    const outDetails = model.getOutputDetails()[0];
    const outShape = outTensor.type.layout.dimensions ?? outDetails?.shape;
    const maskHeight = Number(outShape?.[1]) || inputHeight;
    const maskWidth = Number(outShape?.[2]) || inputWidth;
    const outChannels = Number(outShape?.[3]) || 1;

    const rawOut = outTensor.toTypedArray();
    const maskLength = maskWidth * maskHeight;
    const confidenceMask = new Float32Array(maskLength);

    if (outChannels === 1) {
      for (let i = 0; i < maskLength; i += 1) {
        const val = Number(rawOut[i] ?? 0);
        confidenceMask[i] = val < 0 ? 0 : val > 1 ? 1 : val;
      }
    } else {
      const channelIndex = Math.min(1, outChannels - 1);
      for (let i = 0; i < maskLength; i += 1) {
        const val = Number(rawOut[i * outChannels + channelIndex] ?? 0);
        confidenceMask[i] = val < 0 ? 0 : val > 1 ? 1 : val;
      }
    }

    return {confidenceMask, maskWidth, maskHeight};
  } finally {
    if (inputTensor) {
      inputTensor.delete();
    }
    for (const tensor of outputTensors) {
      tensor.delete();
    }
  }
}

export async function prepareStickerSource(file: File): Promise<PreparedStickerSource> {
  const sourceCanvas = await drawFileToWorkingCanvas(file);
  const width = sourceCanvas.width;
  const height = sourceCanvas.height;
  const ctx = sourceCanvas.getContext('2d', {willReadFrequently: true});
  if (!ctx) {
    throw new Error(tr('Canvas context ontbreekt.', 'Canvas context is unavailable.'));
  }
  const sourceImageData = ctx.getImageData(0, 0, width, height);

  try {
    const segmentation = await withTimeout(
      runU2NetpCutout(sourceCanvas),
      SEGMENTATION_TIMEOUT_MS,
      tr('Achtergrondverwijdering duurde te lang.', 'Background removal timed out.'),
    );

    return {
      sourceCanvas,
      sourcePixels: sourceImageData.data,
      width,
      height,
      confidenceMask: segmentation.confidenceMask,
      maskWidth: segmentation.maskWidth,
      maskHeight: segmentation.maskHeight,
      segmentationSupported: true,
    };
  } catch {
    return {
      sourceCanvas,
      sourcePixels: sourceImageData.data,
      width,
      height,
      confidenceMask: new Float32Array(1).fill(1),
      maskWidth: 1,
      maskHeight: 1,
      segmentationSupported: false,
    };
  }
}

function sampleConfidenceBilinear(
  mask: Float32Array,
  maskWidth: number,
  maskHeight: number,
  u: number,
  v: number,
): number {
  const x = Math.min(maskWidth - 1, Math.max(0, u * (maskWidth - 1)));
  const y = Math.min(maskHeight - 1, Math.max(0, v * (maskHeight - 1)));
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(maskWidth - 1, x0 + 1);
  const y1 = Math.min(maskHeight - 1, y0 + 1);
  const tx = x - x0;
  const ty = y - y0;

  const c00 = mask[y0 * maskWidth + x0] ?? 0;
  const c10 = mask[y0 * maskWidth + x1] ?? 0;
  const c01 = mask[y1 * maskWidth + x0] ?? 0;
  const c11 = mask[y1 * maskWidth + x1] ?? 0;

  const top = c00 + (c10 - c00) * tx;
  const bottom = c01 + (c11 - c01) * tx;
  return top + (bottom - top) * ty;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 <= edge0) {
    return x >= edge0 ? 1 : 0;
  }
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function renderStickerToCanvas(
  prepared: PreparedStickerSource,
  options: StickerRenderOptions,
): HTMLCanvasElement {
  const {width, height, sourcePixels, confidenceMask, maskWidth, maskHeight} = prepared;
  const cutoutCanvas = document.createElement('canvas');
  cutoutCanvas.width = width;
  cutoutCanvas.height = height;
  const cutoutCtx = cutoutCanvas.getContext('2d');
  if (!cutoutCtx) {
    return cutoutCanvas;
  }

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  if (!options.removeBackground || !prepared.segmentationSupported) {
    cutoutCtx.drawImage(prepared.sourceCanvas, 0, 0);
    minX = 0;
    minY = 0;
    maxX = width - 1;
    maxY = height - 1;
  } else {
    const out = cutoutCtx.createImageData(width, height);
    const dst = out.data;
    const sameSize = maskWidth === width && maskHeight === height;
    const feather = 0.14;
    const low = Math.max(0.01, options.threshold - feather);
    const high = Math.min(0.99, options.threshold + feather);

    for (let y = 0; y < height; y += 1) {
      const v = height > 1 ? y / (height - 1) : 0;
      for (let x = 0; x < width; x += 1) {
        const idx = y * width + x;
        const p = idx * 4;
        const origAlpha = sourcePixels[p + 3];
        const conf = sameSize
          ? confidenceMask[idx] ?? 0
          : sampleConfidenceBilinear(
              confidenceMask,
              maskWidth,
              maskHeight,
              width > 1 ? x / (width - 1) : 0,
              v,
            );

        const factor = smoothstep(low, high, conf);
        const finalAlpha = Math.round(origAlpha * factor);

        dst[p] = sourcePixels[p];
        dst[p + 1] = sourcePixels[p + 1];
        dst[p + 2] = sourcePixels[p + 2];
        dst[p + 3] = finalAlpha;

        if (finalAlpha > 20) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }

    cutoutCtx.putImageData(out, 0, 0);
  }

  if (maxX < minX || maxY < minY) {
    minX = 0;
    minY = 0;
    maxX = width - 1;
    maxY = height - 1;
  }

  const cropW = Math.max(1, maxX - minX + 1);
  const cropH = Math.max(1, maxY - minY + 1);
  const outlinePx = options.whiteOutline
    ? Math.max(4, Math.min(18, options.outlineWidth ?? DEFAULT_OUTLINE_PX))
    : 0;
  const padding = options.whiteOutline ? Math.max(20, Math.round(outlinePx * 2.4 + 6)) : 16;
  const maxContentSize = STICKER_OUTPUT_SIZE - padding * 2;
  const fitScale = Math.min(maxContentSize / cropW, maxContentSize / cropH);
  const drawW = Math.max(1, Math.round(cropW * fitScale));
  const drawH = Math.max(1, Math.round(cropH * fitScale));
  const drawX = Math.round((STICKER_OUTPUT_SIZE - drawW) / 2);
  const drawY = Math.round((STICKER_OUTPUT_SIZE - drawH) / 2);

  const subjectCanvas = document.createElement('canvas');
  subjectCanvas.width = STICKER_OUTPUT_SIZE;
  subjectCanvas.height = STICKER_OUTPUT_SIZE;
  const subjectCtx = subjectCanvas.getContext('2d');
  if (!subjectCtx) {
    return cutoutCanvas;
  }
  subjectCtx.drawImage(cutoutCanvas, minX, minY, cropW, cropH, drawX, drawY, drawW, drawH);

  if (!options.whiteOutline) {
    return subjectCanvas;
  }

  const silhouetteCanvas = document.createElement('canvas');
  silhouetteCanvas.width = STICKER_OUTPUT_SIZE;
  silhouetteCanvas.height = STICKER_OUTPUT_SIZE;
  const silCtx = silhouetteCanvas.getContext('2d');
  if (!silCtx) {
    return subjectCanvas;
  }
  silCtx.drawImage(subjectCanvas, 0, 0);
  silCtx.globalCompositeOperation = 'source-in';
  silCtx.fillStyle = '#ffffff';
  silCtx.fillRect(0, 0, STICKER_OUTPUT_SIZE, STICKER_OUTPUT_SIZE);

  const finalCanvas = document.createElement('canvas');
  finalCanvas.width = STICKER_OUTPUT_SIZE;
  finalCanvas.height = STICKER_OUTPUT_SIZE;
  const finalCtx = finalCanvas.getContext('2d');
  if (!finalCtx) {
    return subjectCanvas;
  }

  const outerRadius = outlinePx;
  const innerRadius = outlinePx * 0.5;
  const outerSteps = 22;
  const innerSteps = 12;

  for (let i = 0; i < outerSteps; i += 1) {
    const angle = (i * Math.PI * 2) / outerSteps;
    finalCtx.drawImage(
      silhouetteCanvas,
      Math.cos(angle) * outerRadius,
      Math.sin(angle) * outerRadius,
    );
  }
  for (let i = 0; i < innerSteps; i += 1) {
    const angle = (i * Math.PI * 2) / innerSteps;
    finalCtx.drawImage(
      silhouetteCanvas,
      Math.cos(angle) * innerRadius,
      Math.sin(angle) * innerRadius,
    );
  }

  finalCtx.drawImage(subjectCanvas, 0, 0);
  return finalCanvas;
}

function canvasToBlob(canvas: HTMLCanvasElement, mimeType: string, quality?: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    if (typeof canvas.toBlob !== 'function') {
      resolve(null);
      return;
    }
    let settled = false;
    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(null);
      }
    }, 4000);
    try {
      canvas.toBlob(
        (blob) => {
          if (!settled) {
            settled = true;
            window.clearTimeout(timer);
            resolve(blob);
          }
        },
        mimeType,
        quality,
      );
    } catch {
      if (!settled) {
        settled = true;
        window.clearTimeout(timer);
        resolve(null);
      }
    }
  });
}

function dataUrlToBlob(dataUrl: string): Blob | null {
  const match = /^data:([^;]+);base64,(.+)$/i.exec(dataUrl);
  if (!match) {
    return null;
  }
  try {
    const mime = match[1].toLowerCase();
    const binary = atob(match[2]);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], {type: mime});
  } catch {
    return null;
  }
}

export async function canvasToStickerFile(
  canvas: HTMLCanvasElement,
  name = 'sticker',
): Promise<File> {
  const safeBase = name.replace(/[^a-z0-9_-]/gi, '').slice(0, 32) || 'sticker';

  // Prefer compact WebP (supports full alpha transparency at ~5-10x smaller size than PNG)
  let blob = await canvasToBlob(canvas, 'image/webp', 0.88);
  if (!blob || blob.size === 0 || (blob.type && blob.type !== 'image/webp' && blob.type !== 'image/png')) {
    blob = await canvasToBlob(canvas, 'image/png');
  }

  if (!blob || blob.size === 0) {
    const webpUrl = canvas.toDataURL('image/webp', 0.88);
    if (webpUrl.startsWith('data:image/webp')) {
      blob = dataUrlToBlob(webpUrl);
    }
  }

  if (!blob || blob.size === 0) {
    const pngUrl = canvas.toDataURL('image/png');
    blob = dataUrlToBlob(pngUrl);
  }

  if (!blob || blob.size === 0) {
    throw new Error(tr('Sticker exporteren mislukt.', 'Failed to export sticker.'));
  }

  const finalMime = blob.type === 'image/webp' ? 'image/webp' : 'image/png';
  const ext = finalMime === 'image/webp' ? 'webp' : 'png';
  const fileName = `${safeBase}-${Date.now()}.${ext}`;
  try {
    return new File([blob], fileName, {type: finalMime});
  } catch {
    const fallbackBlob = blob.slice(0, blob.size, finalMime) as File;
    Object.defineProperty(fallbackBlob, 'name', {value: fileName});
    return fallbackBlob;
  }
}
