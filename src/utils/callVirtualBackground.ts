import {
  createRealtimeSegmentationSession,
  type RealtimeSegmentationSession,
} from './stickerSegmenter.ts';
import {tr} from '../i18n/index.tsx';

export type BuiltinVirtualBackgroundId = 'beach' | 'beach-sea' | 'forest' | 'living-room' | 'office';
export type CustomVirtualBackgroundId = `custom:${string}`;
export type VirtualBackgroundId = 'none' | BuiltinVirtualBackgroundId | CustomVirtualBackgroundId;

export interface VirtualBackgroundOption {
  id: BuiltinVirtualBackgroundId;
  label: string;
  labelEn: string;
  subtitle: string;
  subtitleEn: string;
  type: 'video' | 'image';
  src: string;
}

export interface CustomVirtualBackground {
  id: CustomVirtualBackgroundId;
  label: string;
  src: string;
  sourceType: 'upload' | 'ai';
  createdAt: number;
}

export interface ActiveVirtualBackgroundConfig {
  id: Exclude<VirtualBackgroundId, 'none'>;
  kind: 'beach' | 'beach-sea' | 'forest' | 'living-room' | 'office' | 'custom-image';
  imageSrc?: string;
}

export const BEACH_BACKGROUND_SRC = '/assets/aistudio/Beach_sunset_bb2f8d2b_a5100660.mp4';
export const BEACH_SEA_BACKGROUND_SRC = '/assets/aistudio/beach._sea._fixed_still_camera_70e7396d_a68c5c26.mp4';
export const FOREST_BACKGROUND_SRC = '/assets/aistudio/Remove_person_and_path_7f8f1fe6_228755fb.jpg';
export const LIVING_ROOM_BACKGROUND_SRC =
  '/assets/aistudio/Redesign_living_room_interior_17874fbf_dc86586e.jpg';
export const OFFICE_BACKGROUND_SRC = '/assets/aistudio/Verwijder_de_man_en_stoel_7935b236_ad3f70a1.jpg';

export const VIRTUAL_BACKGROUNDS: VirtualBackgroundOption[] = [
  {
    id: 'beach',
    label: 'Strand (zon)',
    labelEn: 'Beach (sunset)',
    subtitle: 'Zonsondergang · warme zonnegloed',
    subtitleEn: 'Sunset · warm sunlight glow',
    type: 'video',
    src: BEACH_BACKGROUND_SRC,
  },
  {
    id: 'beach-sea',
    label: 'Strand (zee)',
    labelEn: 'Beach (ocean)',
    subtitle: 'Tropisch eiland · zonnig & warm',
    subtitleEn: 'Tropical island · sunny & warm',
    type: 'video',
    src: BEACH_SEA_BACKGROUND_SRC,
  },
  {
    id: 'forest',
    label: 'Bos',
    labelEn: 'Forest',
    subtitle: 'Natuur · groene bosbelichting',
    subtitleEn: 'Nature · green forest lighting',
    type: 'image',
    src: FOREST_BACKGROUND_SRC,
  },
  {
    id: 'living-room',
    label: 'Woonkamer',
    labelEn: 'Living room',
    subtitle: 'Interieur · warm huiselijk licht',
    subtitleEn: 'Interior · warm cozy lighting',
    type: 'image',
    src: LIVING_ROOM_BACKGROUND_SRC,
  },
  {
    id: 'office',
    label: 'Kantoor',
    labelEn: 'Office',
    subtitle: 'Modern kantoor · helder daglicht',
    subtitleEn: 'Modern office · bright daylight',
    type: 'image',
    src: OFFICE_BACKGROUND_SRC,
  },
];

const CUSTOM_BG_STORAGE_KEY = 'greetup_custom_call_backgrounds_v1';
const MAX_CUSTOM_BACKGROUNDS = 8;
const MAX_CUSTOM_IMAGE_DIMENSION = 1920;

export function isCustomVirtualBackgroundId(
  id: VirtualBackgroundId,
): id is CustomVirtualBackgroundId {
  return typeof id === 'string' && id.startsWith('custom:');
}

export function loadSavedCustomBackgrounds(): CustomVirtualBackground[] {
  if (typeof window === 'undefined') {
    return [];
  }
  try {
    const raw = window.localStorage.getItem(CUSTOM_BG_STORAGE_KEY);
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter(
      (item): item is CustomVirtualBackground =>
        Boolean(item) &&
        typeof item.id === 'string' &&
        item.id.startsWith('custom:') &&
        typeof item.label === 'string' &&
        typeof item.src === 'string' &&
        (item.sourceType === 'upload' || item.sourceType === 'ai'),
    );
  } catch {
    return [];
  }
}

export function saveCustomBackgrounds(items: CustomVirtualBackground[]): void {
  if (typeof window === 'undefined') {
    return;
  }
  const trimmed = items.slice(0, MAX_CUSTOM_BACKGROUNDS);
  for (let count = trimmed.length; count >= 0; count -= 1) {
    try {
      window.localStorage.setItem(CUSTOM_BG_STORAGE_KEY, JSON.stringify(trimmed.slice(0, count)));
      return;
    } catch {
      // Storage quota exceeded — progressively trim oldest custom backgrounds
    }
  }
}

export async function encodeCustomBackgroundFile(file: File): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () =>
        reject(new Error(tr('Kon de gekozen afbeelding niet openen.', 'Could not open the selected image.')));
      el.src = objectUrl;
    });

    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    if (srcW <= 0 || srcH <= 0) {
      throw new Error(tr('Ongeldige afbeeldingsafmetingen.', 'Invalid image dimensions.'));
    }

    const scale = Math.min(1, MAX_CUSTOM_IMAGE_DIMENSION / Math.max(srcW, srcH));
    const targetW = Math.max(1, Math.round(srcW * scale));
    const targetH = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error(
        tr('Canvas 2D context wordt niet ondersteund.', 'Canvas 2D context is not supported.'),
      );
    }
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const jpegDataUrl = canvas.toDataURL('image/jpeg', 0.9);
    if (!jpegDataUrl.startsWith('data:image/')) {
      throw new Error(
        tr('Kon afbeelding niet opslaan als achtergrond.', 'Could not save image as a background.'),
      );
    }
    return jpegDataUrl;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 <= edge0) {
    return x >= edge0 ? 1 : 0;
  }
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function drawCover(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  srcWidth: number,
  srcHeight: number,
  dstWidth: number,
  dstHeight: number,
): void {
  if (srcWidth <= 0 || srcHeight <= 0 || dstWidth <= 0 || dstHeight <= 0) {
    return;
  }
  const srcAspect = srcWidth / srcHeight;
  const dstAspect = dstWidth / dstHeight;

  let sx = 0;
  let sy = 0;
  let sw = srcWidth;
  let sh = srcHeight;

  if (srcAspect > dstAspect) {
    sw = srcHeight * dstAspect;
    sx = (srcWidth - sw) / 2;
  } else {
    sh = srcWidth / dstAspect;
    sy = (srcHeight - sh) / 2;
  }

  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, dstWidth, dstHeight);
}

function createBeachVideoElement(src: string): HTMLVideoElement {
  const video = document.createElement('video');
  video.src = src;
  video.loop = false;
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.crossOrigin = 'anonymous';
  return video;
}

function cleanupVideoElement(video: HTMLVideoElement): void {
  video.pause();
  video.removeAttribute('src');
  video.load();
}

export interface VirtualBackgroundProcessor {
  track: MediaStreamTrack;
  setBackground: (config: ActiveVirtualBackgroundConfig) => void;
  dispose: () => void;
}

export async function createVirtualBackgroundProcessor(
  rawVideoTrack: MediaStreamTrack,
  initialConfig: ActiveVirtualBackgroundConfig,
): Promise<VirtualBackgroundProcessor> {
  let currentConfig: ActiveVirtualBackgroundConfig = initialConfig;
  let disposed = false;

  const settings = rawVideoTrack.getSettings();
  const initialW = settings.width && settings.width > 0 ? settings.width : 1280;
  const initialH = settings.height && settings.height > 0 ? settings.height : 720;

  const webcamVideo = document.createElement('video');
  webcamVideo.muted = true;
  webcamVideo.playsInline = true;
  webcamVideo.autoplay = true;
  webcamVideo.srcObject = new MediaStream([rawVideoTrack]);

  const getBeachSrc = (kind: string) => (kind === 'beach-sea' ? BEACH_SEA_BACKGROUND_SRC : BEACH_BACKGROUND_SRC);
  const beachPlayers: [HTMLVideoElement, HTMLVideoElement] = [
    createBeachVideoElement(getBeachSrc(currentConfig.kind)),
    createBeachVideoElement(getBeachSrc(currentConfig.kind)),
  ];
  let activeBeachIdx: 0 | 1 = 0;
  let isCrossfadingBeach = false;
  let lastBeachFrameTime = -1;

  const forestImg = new Image();
  forestImg.crossOrigin = 'anonymous';
  forestImg.src = FOREST_BACKGROUND_SRC;

  const officeImg = new Image();
  officeImg.crossOrigin = 'anonymous';
  officeImg.src = OFFICE_BACKGROUND_SRC;

  const livingRoomImg = new Image();
  livingRoomImg.crossOrigin = 'anonymous';
  livingRoomImg.src = LIVING_ROOM_BACKGROUND_SRC;

  let customImg: HTMLImageElement | null = null;
  let customAmbientRgb: [number, number, number] = [235, 232, 226];
  let loadedCustomSrc = '';
  const sampleAmbientColor = (img: HTMLImageElement): [number, number, number] => {
    try {
      const sampleCanvas = document.createElement('canvas');
      sampleCanvas.width = 8;
      sampleCanvas.height = 8;
      const sCtx = sampleCanvas.getContext('2d');
      if (!sCtx) {
        return [235, 232, 226];
      }
      sCtx.drawImage(img, 0, 0, 8, 8);
      const data = sCtx.getImageData(0, 0, 8, 8).data;
      let r = 0;
      let g = 0;
      let b = 0;
      const count = 64;
      for (let i = 0; i < data.length; i += 4) {
        r += data[i];
        g += data[i + 1];
        b += data[i + 2];
      }
      return [Math.round(r / count), Math.round(g / count), Math.round(b / count)];
    } catch {
      return [235, 232, 226];
    }
  };
  const loadCustomImage = (src: string | undefined) => {
    if (!src) {
      customImg = null;
      customAmbientRgb = [235, 232, 226];
      loadedCustomSrc = '';
      return;
    }
    if (loadedCustomSrc === src && customImg) {
      return;
    }
    loadedCustomSrc = src;
    const nextImg = new Image();
    if (!src.startsWith('data:') && !src.startsWith('blob:')) {
      nextImg.crossOrigin = 'anonymous';
    }
    nextImg.onload = () => {
      if (!disposed && loadedCustomSrc === src) {
        customImg = nextImg;
        customAmbientRgb = sampleAmbientColor(nextImg);
      }
    };
    nextImg.src = src;
    if (nextImg.complete && nextImg.naturalWidth > 0) {
      customImg = nextImg;
      customAmbientRgb = sampleAmbientColor(nextImg);
    }
  };

  if (currentConfig.kind === 'custom-image') {
    loadCustomImage(currentConfig.imageSrc);
  }

  const outputCanvas = document.createElement('canvas');
  outputCanvas.width = initialW;
  outputCanvas.height = initialH;
  const outputCtx = outputCanvas.getContext('2d');
  if (!outputCtx) {
    throw new Error(
      tr('Canvas 2D context wordt niet ondersteund.', 'Canvas 2D context is not supported.'),
    );
  }

  const bgFrameCanvas = document.createElement('canvas');
  bgFrameCanvas.width = initialW;
  bgFrameCanvas.height = initialH;
  const bgFrameCtx = bgFrameCanvas.getContext('2d');
  if (!bgFrameCtx) {
    throw new Error(
      tr('Canvas 2D context wordt niet ondersteund.', 'Canvas 2D context is not supported.'),
    );
  }
  let hasDrawnBgFrame = false;

  const fgCanvas = document.createElement('canvas');
  fgCanvas.width = initialW;
  fgCanvas.height = initialH;
  const fgCtx = fgCanvas.getContext('2d');
  if (!fgCtx) {
    throw new Error(
      tr('Canvas 2D context wordt niet ondersteund.', 'Canvas 2D context is not supported.'),
    );
  }

  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = 256;
  maskCanvas.height = 256;
  const maskCtx = maskCanvas.getContext('2d');
  if (!maskCtx) {
    throw new Error(
      tr('Canvas 2D context wordt niet ondersteund.', 'Canvas 2D context is not supported.'),
    );
  }
  let maskImageData = maskCtx.createImageData(256, 256);

  const waitForVideoFrame = (video: HTMLVideoElement, timeoutMs: number) =>
    new Promise<void>((resolve) => {
      if (video.readyState >= 2) {
        resolve();
        return;
      }
      const onReady = () => {
        video.removeEventListener('loadeddata', onReady);
        resolve();
      };
      video.addEventListener('loadeddata', onReady);
      window.setTimeout(() => {
        video.removeEventListener('loadeddata', onReady);
        resolve();
      }, timeoutMs);
    });

  let session: RealtimeSegmentationSession | null = null;
  try {
    await webcamVideo.play().catch(() => {});
    await waitForVideoFrame(webcamVideo, 1200);

    if (currentConfig.kind === 'beach' || currentConfig.kind === 'beach-sea') {
      void beachPlayers[0].play().catch(() => {});
      void waitForVideoFrame(beachPlayers[1], 1200);
      await waitForVideoFrame(beachPlayers[0], 1400);
    }

    session = await createRealtimeSegmentationSession();
  } catch (err) {
    cleanupVideoElement(beachPlayers[0]);
    cleanupVideoElement(beachPlayers[1]);
    webcamVideo.srcObject = null;
    session?.dispose();
    throw err;
  }

  if (disposed) {
    cleanupVideoElement(beachPlayers[0]);
    cleanupVideoElement(beachPlayers[1]);
    webcamVideo.srcObject = null;
    session.dispose();
    throw new Error('DISPOSED');
  }

  let smoothedMask: Float32Array | null = null;
  let maskW = 256;
  let maskH = 256;
  let hasFirstMask = false;
  let isInferring = false;
  let rafId = 0;
  let timerId: number | null = null;

  const updateMaskCanvas = (confidenceMask: Float32Array, nextW: number, nextH: number) => {
    if (nextW !== maskW || nextH !== maskH || maskCanvas.width !== nextW || maskCanvas.height !== nextH) {
      maskW = nextW;
      maskH = nextH;
      maskCanvas.width = nextW;
      maskCanvas.height = nextH;
      maskImageData = maskCtx.createImageData(nextW, nextH);
      smoothedMask = null;
    }

    const len = nextW * nextH;
    if (!smoothedMask || smoothedMask.length !== len) {
      smoothedMask = new Float32Array(confidenceMask);
    } else {
      for (let i = 0; i < len; i += 1) {
        smoothedMask[i] = smoothedMask[i] * 0.36 + confidenceMask[i] * 0.64;
      }
    }

    const dst = maskImageData.data;
    const low = 0.34;
    const high = 0.68;
    for (let i = 0; i < len; i += 1) {
      const alpha = Math.round(smoothstep(low, high, smoothedMask[i]) * 255);
      const p = i * 4;
      dst[p] = 255;
      dst[p + 1] = 255;
      dst[p + 2] = 255;
      dst[p + 3] = alpha;
    }
    maskCtx.putImageData(maskImageData, 0, 0);
    hasFirstMask = true;
  };

  if (webcamVideo.readyState >= 2) {
    try {
      const initialSeg = await session.segmentFrame(webcamVideo);
      if (!disposed) {
        updateMaskCanvas(initialSeg.confidenceMask, initialSeg.maskWidth, initialSeg.maskHeight);
      }
    } catch {
      // Continue and retry in render loop
    }
  }

  const updateSeamlessBeachFrame = (outW: number, outH: number) => {
    const active = beachPlayers[activeBeachIdx];
    const standbyIdx: 0 | 1 = activeBeachIdx === 0 ? 1 : 0;
    const standby = beachPlayers[standbyIdx];

    if (active.readyState < 2 || active.videoWidth <= 0) {
      return;
    }

    const rawDuration = Number.isFinite(active.duration) && active.duration > 2 ? active.duration : 10;
    const tailMargin = 0.32;
    const crossfadeSec = Math.min(1.35, Math.max(0.6, rawDuration * 0.14));
    const fadeEnd = Math.max(1.2, rawDuration - tailMargin);
    const fadeStart = Math.max(0.4, fadeEnd - crossfadeSec);

    if (active.paused && !active.ended) {
      void active.play().catch(() => {});
    }

    const t = active.currentTime;

    if (t >= fadeStart || active.ended) {
      if (!isCrossfadingBeach) {
        isCrossfadingBeach = true;
        if (standby.currentTime > 0.08) {
          standby.currentTime = 0;
        }
        void standby.play().catch(() => {});
      }

      const rawProgress = active.ended ? 1 : (t - fadeStart) / (fadeEnd - fadeStart);
      const progress = Math.min(1, Math.max(0, rawProgress));
      const alpha = smoothstep(0, 1, progress);

      bgFrameCtx.save();
      bgFrameCtx.globalAlpha = 1;
      drawCover(bgFrameCtx, active, active.videoWidth, active.videoHeight, outW, outH);

      if (standby.readyState >= 2 && standby.videoWidth > 0) {
        bgFrameCtx.globalAlpha = alpha;
        drawCover(bgFrameCtx, standby, standby.videoWidth, standby.videoHeight, outW, outH);
      }
      bgFrameCtx.restore();
      hasDrawnBgFrame = true;

      if (progress >= 1 && standby.readyState >= 2 && standby.videoWidth > 0) {
        activeBeachIdx = standbyIdx;
        isCrossfadingBeach = false;
        active.pause();
        try {
          active.currentTime = 0;
        } catch {
          // Ignore
        }
      }
      return;
    }

    if (isCrossfadingBeach) {
      isCrossfadingBeach = false;
    }
    if (!standby.paused) {
      standby.pause();
    }
    if (standby.currentTime > 0.08) {
      try {
        standby.currentTime = 0;
      } catch {
        // Ignore
      }
    }

    if (!hasDrawnBgFrame || Math.abs(t - lastBeachFrameTime) > 0.001) {
      lastBeachFrameTime = t;
      bgFrameCtx.save();
      bgFrameCtx.globalAlpha = 1;
      drawCover(bgFrameCtx, active, active.videoWidth, active.videoHeight, outW, outH);
      bgFrameCtx.restore();
      hasDrawnBgFrame = true;
    }
  };

  const renderCompositeFrame = () => {
    if (disposed || webcamVideo.readyState < 2) {
      return;
    }

    const w = webcamVideo.videoWidth || initialW;
    const h = webcamVideo.videoHeight || initialH;
    if (w > 0 && h > 0 && (outputCanvas.width !== w || outputCanvas.height !== h)) {
      outputCanvas.width = w;
      outputCanvas.height = h;
      bgFrameCanvas.width = w;
      bgFrameCanvas.height = h;
      fgCanvas.width = w;
      fgCanvas.height = h;
      hasDrawnBgFrame = false;
    }

    const outW = outputCanvas.width;
    const outH = outputCanvas.height;

    if (currentConfig.kind === 'beach' || currentConfig.kind === 'beach-sea') {
      updateSeamlessBeachFrame(outW, outH);
    } else if (currentConfig.kind === 'forest') {
      if (forestImg.complete && forestImg.naturalWidth > 0) {
        bgFrameCtx.save();
        bgFrameCtx.globalAlpha = 1;
        drawCover(bgFrameCtx, forestImg, forestImg.naturalWidth, forestImg.naturalHeight, outW, outH);
        bgFrameCtx.restore();
        hasDrawnBgFrame = true;
      }
    } else if (currentConfig.kind === 'office') {
      if (officeImg.complete && officeImg.naturalWidth > 0) {
        bgFrameCtx.save();
        bgFrameCtx.globalAlpha = 1;
        drawCover(bgFrameCtx, officeImg, officeImg.naturalWidth, officeImg.naturalHeight, outW, outH);
        bgFrameCtx.restore();
        hasDrawnBgFrame = true;
      }
    } else if (currentConfig.kind === 'living-room') {
      if (livingRoomImg.complete && livingRoomImg.naturalWidth > 0) {
        bgFrameCtx.save();
        bgFrameCtx.globalAlpha = 1;
        drawCover(
          bgFrameCtx,
          livingRoomImg,
          livingRoomImg.naturalWidth,
          livingRoomImg.naturalHeight,
          outW,
          outH,
        );
        bgFrameCtx.restore();
        hasDrawnBgFrame = true;
      }
    } else if (customImg && customImg.complete && customImg.naturalWidth > 0) {
      bgFrameCtx.save();
      bgFrameCtx.globalAlpha = 1;
      drawCover(
        bgFrameCtx,
        customImg,
        customImg.naturalWidth,
        customImg.naturalHeight,
        outW,
        outH,
      );
      bgFrameCtx.restore();
      hasDrawnBgFrame = true;
    }

    outputCtx.save();
    if (hasDrawnBgFrame) {
      outputCtx.drawImage(bgFrameCanvas, 0, 0, outW, outH);
    } else {
      outputCtx.fillStyle = '#0a0a0a';
      outputCtx.fillRect(0, 0, outW, outH);
    }
    outputCtx.restore();

    if (!hasFirstMask) {
      return;
    }

    fgCtx.save();
    fgCtx.globalCompositeOperation = 'source-over';
    fgCtx.clearRect(0, 0, outW, outH);
    fgCtx.filter = 'blur(2.5px)';
    fgCtx.drawImage(maskCanvas, 0, 0, outW, outH);
    fgCtx.filter = 'none';

    fgCtx.globalCompositeOperation = 'source-in';
    if (currentConfig.kind === 'beach') {
      fgCtx.filter = 'sepia(0.24) saturate(1.22) brightness(1.09) contrast(1.04)';
    } else if (currentConfig.kind === 'beach-sea') {
      fgCtx.filter = 'sepia(0.18) saturate(1.20) brightness(1.11) contrast(1.04)';
    } else if (currentConfig.kind === 'forest') {
      fgCtx.filter = 'saturate(1.06) brightness(0.98) contrast(1.04)';
    } else if (currentConfig.kind === 'living-room') {
      fgCtx.filter = 'sepia(0.10) saturate(1.06) brightness(1.04) contrast(1.03)';
    } else if (currentConfig.kind === 'office') {
      fgCtx.filter = 'saturate(0.96) brightness(1.04) contrast(1.05)';
    } else {
      fgCtx.filter = 'brightness(1.02) contrast(1.02)';
    }
    fgCtx.drawImage(webcamVideo, 0, 0, outW, outH);
    fgCtx.filter = 'none';

    fgCtx.globalCompositeOperation = 'source-atop';
    if (currentConfig.kind === 'beach') {
      const sunGrad = fgCtx.createLinearGradient(outW, outH * 0.1, 0, outH * 0.9);
      sunGrad.addColorStop(0, 'rgba(255, 204, 108, 0.32)');
      sunGrad.addColorStop(0.45, 'rgba(255, 154, 72, 0.16)');
      sunGrad.addColorStop(1, 'rgba(52, 36, 68, 0.08)');
      fgCtx.fillStyle = sunGrad;
      fgCtx.fillRect(0, 0, outW, outH);
    } else if (currentConfig.kind === 'beach-sea') {
      const islandGrad = fgCtx.createLinearGradient(outW * 0.85, 0, outW * 0.15, outH);
      islandGrad.addColorStop(0, 'rgba(255, 234, 148, 0.28)');
      islandGrad.addColorStop(0.5, 'rgba(255, 198, 112, 0.15)');
      islandGrad.addColorStop(1, 'rgba(82, 205, 220, 0.10)');
      fgCtx.fillStyle = islandGrad;
      fgCtx.fillRect(0, 0, outW, outH);
    } else if (currentConfig.kind === 'forest') {
      const forestGrad = fgCtx.createLinearGradient(outW * 0.8, 0, outW * 0.2, outH);
      forestGrad.addColorStop(0, 'rgba(120, 225, 135, 0.24)');
      forestGrad.addColorStop(0.5, 'rgba(72, 170, 92, 0.15)');
      forestGrad.addColorStop(1, 'rgba(16, 48, 22, 0.18)');
      fgCtx.fillStyle = forestGrad;
      fgCtx.fillRect(0, 0, outW, outH);
    } else if (currentConfig.kind === 'living-room') {
      const roomGrad = fgCtx.createLinearGradient(outW, outH * 0.15, 0, outH * 0.85);
      roomGrad.addColorStop(0, 'rgba(255, 220, 175, 0.18)');
      roomGrad.addColorStop(0.55, 'rgba(245, 208, 165, 0.08)');
      roomGrad.addColorStop(1, 'rgba(40, 26, 18, 0.10)');
      fgCtx.fillStyle = roomGrad;
      fgCtx.fillRect(0, 0, outW, outH);
    } else if (currentConfig.kind === 'office') {
      const officeGrad = fgCtx.createLinearGradient(outW, outH * 0.1, 0, outH * 0.9);
      officeGrad.addColorStop(0, 'rgba(202, 228, 255, 0.18)');
      officeGrad.addColorStop(0.5, 'rgba(220, 236, 255, 0.08)');
      officeGrad.addColorStop(1, 'rgba(18, 28, 46, 0.10)');
      fgCtx.fillStyle = officeGrad;
      fgCtx.fillRect(0, 0, outW, outH);
    } else {
      const [ar, ag, ab] = customAmbientRgb;
      const customGrad = fgCtx.createLinearGradient(outW, outH * 0.15, 0, outH * 0.85);
      customGrad.addColorStop(0, `rgba(${ar}, ${ag}, ${ab}, 0.20)`);
      customGrad.addColorStop(1, `rgba(${Math.round(ar * 0.35)}, ${Math.round(ag * 0.35)}, ${Math.round(ab * 0.35)}, 0.10)`);
      fgCtx.fillStyle = customGrad;
      fgCtx.fillRect(0, 0, outW, outH);
    }
    fgCtx.restore();

    outputCtx.save();
    if (currentConfig.kind === 'beach') {
      outputCtx.shadowColor = 'rgba(255, 198, 108, 0.38)';
      outputCtx.shadowBlur = 12;
    } else if (currentConfig.kind === 'beach-sea') {
      outputCtx.shadowColor = 'rgba(255, 224, 140, 0.36)';
      outputCtx.shadowBlur = 10;
    } else if (currentConfig.kind === 'forest') {
      outputCtx.shadowColor = 'rgba(115, 225, 135, 0.34)';
      outputCtx.shadowBlur = 10;
    } else if (currentConfig.kind === 'living-room') {
      outputCtx.shadowColor = 'rgba(255, 215, 170, 0.22)';
      outputCtx.shadowBlur = 6;
    } else if (currentConfig.kind === 'office') {
      outputCtx.shadowColor = 'rgba(198, 224, 255, 0.24)';
      outputCtx.shadowBlur = 6;
    } else {
      const [ar, ag, ab] = customAmbientRgb;
      outputCtx.shadowColor = `rgba(${ar}, ${ag}, ${ab}, 0.24)`;
      outputCtx.shadowBlur = 7;
    }
    outputCtx.drawImage(fgCanvas, 0, 0);
    outputCtx.restore();
  };

  const triggerInference = () => {
    if (disposed || isInferring || !session || webcamVideo.readyState < 2) {
      return;
    }
    isInferring = true;
    void session
      .segmentFrame(webcamVideo)
      .then((res) => {
        if (!disposed) {
          updateMaskCanvas(res.confidenceMask, res.maskWidth, res.maskHeight);
        }
      })
      .catch(() => {})
      .finally(() => {
        isInferring = false;
      });
  };

  const scheduleNextFrame = () => {
    if (disposed) {
      return;
    }
    if (document.visibilityState === 'visible') {
      rafId = window.requestAnimationFrame(() => {
        if (disposed) return;
        triggerInference();
        renderCompositeFrame();
        scheduleNextFrame();
      });
    } else {
      timerId = window.setTimeout(() => {
        if (disposed) return;
        triggerInference();
        renderCompositeFrame();
        scheduleNextFrame();
      }, 33);
    }
  };

  renderCompositeFrame();
  scheduleNextFrame();

  const capturedStream = outputCanvas.captureStream(30);
  const processedTrack = capturedStream.getVideoTracks()[0];
  if (!processedTrack) {
    disposed = true;
    window.cancelAnimationFrame(rafId);
    if (timerId !== null) window.clearTimeout(timerId);
    cleanupVideoElement(beachPlayers[0]);
    cleanupVideoElement(beachPlayers[1]);
    webcamVideo.srcObject = null;
    session.dispose();
    throw new Error(
      tr('Kon virtuele camerastream niet aanmaken.', 'Could not create the virtual camera stream.'),
    );
  }

  return {
    track: processedTrack,
    setBackground: (nextConfig: ActiveVirtualBackgroundConfig) => {
      const prevKind = currentConfig.kind;
      currentConfig = nextConfig;
      if (nextConfig.kind === 'beach' || nextConfig.kind === 'beach-sea') {
        const targetSrc = getBeachSrc(nextConfig.kind);
        if (prevKind !== nextConfig.kind) {
          beachPlayers[0].src = targetSrc;
          beachPlayers[1].src = targetSrc;
          beachPlayers[0].load();
          beachPlayers[1].load();
          void beachPlayers[0].play().catch(() => {});
        }
        lastBeachFrameTime = -1;
        void beachPlayers[activeBeachIdx].play().catch(() => {});
      } else {
        beachPlayers[0].pause();
        beachPlayers[1].pause();
        isCrossfadingBeach = false;
        if (nextConfig.kind === 'custom-image') {
          loadCustomImage(nextConfig.imageSrc);
        }
      }
      renderCompositeFrame();
    },
    dispose: () => {
      if (disposed) {
        return;
      }
      disposed = true;
      window.cancelAnimationFrame(rafId);
      if (timerId !== null) {
        window.clearTimeout(timerId);
        timerId = null;
      }
      try {
        processedTrack.stop();
      } catch {
        // Ignore
      }
      cleanupVideoElement(beachPlayers[0]);
      cleanupVideoElement(beachPlayers[1]);
      webcamVideo.srcObject = null;
      session?.dispose();
      session = null;
      smoothedMask = null;
      customImg = null;
    },
  };
}
