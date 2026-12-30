import {ChevronLeft, ChevronRight, Download, Sticker, Trash2, X} from 'lucide-react';
import {AnimatePresence, motion} from 'motion/react';
import {useEffect, useMemo, useRef, useState} from 'react';
import {useLanguage} from '../i18n/index.tsx';
import type {FlightRect, MediaAttachment} from '../types.ts';
import {optimizeMediaUrl, useDataSaver} from '../utils/dataSaver.ts';
import {
  formatFileSize,
  getCategoryLabel,
  getFileExtension,
  SPECIAL_IMAGE_EXTS,
} from '../utils/fileTypes.ts';
import {getMediaAspectRatio, preloadAttachments} from '../utils/imagePreloader.ts';
import {
  TRANSITION_BACKDROP,
  TRANSITION_BANNER_DROP,
  TRANSITION_LIGHTBOX_FRAME,
} from '../utils/motionPresets.ts';
import {SimpleVideoPlayer} from './SimpleVideoPlayer.tsx';
import {ArchiveViewer} from './visualizers/ArchiveViewer.tsx';
import {AudioVisualizer} from './visualizers/AudioVisualizer.tsx';
import {CodeDataViewer} from './visualizers/CodeDataViewer.tsx';
import {DocumentViewer} from './visualizers/DocumentViewer.tsx';
import {FontViewer} from './visualizers/FontViewer.tsx';
import {Model3DViewer} from './visualizers/Model3DViewer.tsx';
import {
  BinaryHexViewer,
  SpecialRasterViewer,
  SvgViewer,
} from './visualizers/SpecialImageAndHexViewer.tsx';
import {SpreadsheetViewer} from './visualizers/SpreadsheetViewer.tsx';

interface LightboxProps {
  items: MediaAttachment[];
  index: number;
  originRect?: FlightRect | null;
  canDelete?: boolean;
  onDeleteAttachment?: (index: number) => void;
  onChangeIndex: (nextIndex: number) => void;
  onClose: () => void;
  onOpenSticker?: (media: MediaAttachment) => void;
}

function getFittedMediaDimensions(media: MediaAttachment, originRect?: FlightRect | null) {
  if (typeof window === 'undefined') {
    return {
      vw: 1280,
      vh: 800,
      stageCenterX: 640,
      stageCenterY: 432,
      drawnW: 800,
      drawnH: 500,
      videoWidth: 800,
      videoHeight: 500,
    };
  }
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const isDesktop = vw >= 640;
  const headerHeight = 64;
  const stageCenterX = vw / 2;
  const stageCenterY = headerHeight + (vh - headerHeight) / 2;

  const isVideo = media.kind === 'video';
  const maxW = isVideo
    ? Math.min(vw - (isDesktop ? 64 : 24), 1024)
    : isDesktop
      ? Math.min(vw * 0.9, 1100)
      : Math.min(vw * 0.94, 1100);
  const maxH = isVideo ? vh * 0.75 : isDesktop ? vh * 0.82 : vh * 0.78;

  const fallbackRatio =
    originRect && originRect.width > 0 && originRect.height > 0
      ? originRect.width / originRect.height
      : isVideo
        ? 16 / 9
        : 4 / 3;
  const ratio = getMediaAspectRatio(media.url) ?? fallbackRatio;

  let drawnW = maxW;
  let drawnH = maxH;
  if (maxW / Math.max(1, maxH) > ratio) {
    drawnH = maxH;
    drawnW = maxH * ratio;
  } else {
    drawnW = maxW;
    drawnH = maxW / Math.max(0.1, ratio);
  }

  const videoWidth = Math.min(maxW, Math.max(isDesktop ? 340 : 280, Math.round(drawnW)));
  const videoHeight = Math.min(maxH, Math.max(220, Math.round(drawnH)));

  return {
    vw,
    vh,
    stageCenterX,
    stageCenterY,
    drawnW: Math.max(120, drawnW),
    drawnH: Math.max(120, drawnH),
    videoWidth,
    videoHeight,
  };
}

function renderAttachmentVisualizer(
  media: MediaAttachment,
  videoSize?: {width: number; height: number},
) {
  const ext = getFileExtension(media.fileName || media.url);

  if (media.kind === 'video') {
    return (
      <SimpleVideoPlayer
        src={media.url}
        autoPlay
        className="max-w-full max-h-full rounded-2xl shadow-2xl"
        style={videoSize ? {width: videoSize.width, height: videoSize.height} : undefined}
      />
    );
  }

  if (media.kind === 'image') {
    if (ext === '.svg') {
      return <SvgViewer url={media.url} fileName={media.fileName} />;
    }
    if (SPECIAL_IMAGE_EXTS.has(ext)) {
      return <SpecialRasterViewer url={media.url} fileName={media.fileName} />;
    }
    return (
      <img
        src={media.url}
        alt={media.fileName}
        loading="eager"
        decoding="sync"
        referrerPolicy="no-referrer"
        onClick={(e) => e.stopPropagation()}
        className="w-[min(94vw,1100px)] sm:w-[min(90vw,1100px)] h-[78dvh] sm:h-[82vh] object-contain rounded-xl select-none"
      />
    );
  }

  if (media.kind === 'audio') {
    return <AudioVisualizer url={media.url} fileName={media.fileName} />;
  }

  if (media.kind === 'model3d') {
    return <Model3DViewer url={media.url} fileName={media.fileName} />;
  }

  if (media.kind === 'spreadsheet') {
    return <SpreadsheetViewer url={media.url} fileName={media.fileName} />;
  }

  if (media.kind === 'document' || media.kind === 'presentation') {
    return <DocumentViewer url={media.url} fileName={media.fileName} />;
  }

  if (media.kind === 'archive') {
    return <ArchiveViewer url={media.url} fileName={media.fileName} />;
  }

  if (media.kind === 'font') {
    return <FontViewer url={media.url} fileName={media.fileName} />;
  }

  if (media.kind === 'code') {
    return <CodeDataViewer url={media.url} fileName={media.fileName} />;
  }

  return (
    <BinaryHexViewer
      url={media.url}
      fileName={media.fileName}
      fileSize={media.size}
    />
  );
}

export function Lightbox({
  items,
  index,
  originRect = null,
  canDelete = false,
  onDeleteAttachment,
  onChangeIndex,
  onClose,
  onOpenSticker,
}: LightboxProps) {
  const {t} = useLanguage();
  const [dataSaverEnabled] = useDataSaver();
  const effectiveItems = useMemo(
    () =>
      dataSaverEnabled
        ? items.map((item) => ({...item, url: optimizeMediaUrl(item.url, true)}))
        : items,
    [dataSaverEnabled, items],
  );
  const rawMedia =
    items.length > 0 ? items[Math.min(Math.max(0, index), items.length - 1)] : null;
  const media =
    effectiveItems.length > 0
      ? effectiveItems[Math.min(Math.max(0, index), effectiveItems.length - 1)]
      : null;
  const hasMultiple = effectiveItems.length > 1;
  const safeIndex =
    effectiveItems.length > 0 ? Math.min(Math.max(0, index), effectiveItems.length - 1) : 0;
  const touchStartRef = useRef<{x: number; y: number} | null>(null);
  const [slideDirection, setSlideDirection] = useState(0);
  const [hasNavigated, setHasNavigated] = useState(false);

  const stepIndex = (delta: -1 | 1) => {
    setHasNavigated(true);
    setSlideDirection(delta);
    onChangeIndex((safeIndex + delta + effectiveItems.length) % effectiveItems.length);
  };

  useEffect(() => {
    if (!media) {
      setSlideDirection(0);
      setHasNavigated(false);
    }
  }, [media]);

  useEffect(() => {
    if (effectiveItems.length > 0) {
      preloadAttachments(effectiveItems);
    }
  }, [effectiveItems]);

  useEffect(() => {
    if (!media) {
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (
        hasMultiple &&
        e.key === 'ArrowLeft' &&
        !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement)
      ) {
        e.preventDefault();
        setHasNavigated(true);
        setSlideDirection(-1);
        onChangeIndex((safeIndex - 1 + items.length) % items.length);
      } else if (
        hasMultiple &&
        e.key === 'ArrowRight' &&
        !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement)
      ) {
        e.preventDefault();
        setHasNavigated(true);
        setSlideDirection(1);
        onChangeIndex((safeIndex + 1) % items.length);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [hasMultiple, items.length, media, onChangeIndex, onClose, safeIndex]);

  const zoomMetrics = useMemo(() => {
    if (!media) {
      return null;
    }
    const aspectLookupMedia = rawMedia ?? media;
    const dims = getFittedMediaDimensions(aspectLookupMedia, originRect);
    if (!originRect || originRect.width <= 0 || originRect.height <= 0) {
      return {
        dx: 0,
        dy: 28,
        scale: 0.84,
        videoSize: {width: dims.videoWidth, height: dims.videoHeight},
      };
    }

    const originCenterX = originRect.left + originRect.width / 2;
    const originCenterY = originRect.top + originRect.height / 2;
    const dx = originCenterX - dims.stageCenterX;
    const dy = originCenterY - dims.stageCenterY;

    const targetW = media.kind === 'video' ? dims.videoWidth : dims.drawnW;
    const targetH = media.kind === 'video' ? dims.videoHeight : dims.drawnH;
    const scale = Math.max(
      0.14,
      Math.min(0.96, Math.min(originRect.width / targetW, originRect.height / targetH)),
    );

    return {
      dx,
      dy,
      scale,
      videoSize: {width: dims.videoWidth, height: dims.videoHeight},
    };
  }, [media, originRect]);

  return (
    <AnimatePresence>
      {media && zoomMetrics && (
        <motion.div
          key="lightbox-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={t(`${getCategoryLabel(media.kind)} bekijken`, `View ${getCategoryLabel(media.kind)}`)}
          onClick={onClose}
          initial={{backgroundColor: 'rgba(0, 0, 0, 0)'}}
          animate={{backgroundColor: 'rgba(0, 0, 0, 0.94)'}}
          exit={{backgroundColor: 'rgba(0, 0, 0, 0)'}}
          transition={TRANSITION_BACKDROP}
          className="fixed inset-0 z-50 backdrop-blur-md flex flex-col overflow-hidden"
        >
          <motion.div
            onClick={(e) => e.stopPropagation()}
            initial={{opacity: 0, y: -12}}
            animate={{opacity: 1, y: 0}}
            exit={{opacity: 0, y: -10}}
            transition={TRANSITION_BANNER_DROP}
            className="relative z-30 flex items-center justify-between px-4 sm:px-8 pt-[max(0.5rem,env(safe-area-inset-top))] sm:pt-0 min-h-16 sm:h-16 shrink-0"
          >
            <div className="flex items-center gap-2.5 min-w-0 max-w-[65vw]">
              {hasMultiple && (
                <span className="text-xs font-medium text-white tabular-nums shrink-0">
                  {safeIndex + 1} / {items.length}
                </span>
              )}
              <span className="text-xs font-medium text-neutral-300 truncate">{media.fileName}</span>
              <span className="hidden sm:inline text-[11px] text-neutral-500 shrink-0 tabular-nums">
                {getCategoryLabel(media.kind)}
                {media.size > 0 ? ` · ${formatFileSize(media.size)}` : ''}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {media.kind === 'image' && onOpenSticker && (
                <button
                  type="button"
                  onClick={() => onOpenSticker(media)}
                  aria-label={t('Sticker maken', 'Create sticker')}
                  title={t('Sticker maken', 'Create sticker')}
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full bg-neutral-900 text-white hover:bg-neutral-800 transition-colors duration-150"
                >
                  <Sticker className="w-5 h-5" />
                </button>
              )}
              {canDelete && onDeleteAttachment && (
                <button
                  type="button"
                  onClick={() => onDeleteAttachment(safeIndex)}
                  aria-label={t('Permanent verwijderen', 'Delete permanently')}
                  title={t('Permanent verwijderen', 'Delete permanently')}
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full bg-neutral-900 text-neutral-200 hover:bg-red-500/20 hover:text-red-300 transition-colors duration-150"
                >
                  <Trash2 className="w-5 h-5" />
                </button>
              )}
              <a
                href={media.url}
                download={media.fileName}
                aria-label={t('Download', 'Download')}
                title={t('Download', 'Download')}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full bg-neutral-900 text-white hover:bg-neutral-800 transition-colors duration-150"
              >
                <Download className="w-5 h-5" />
              </a>
              <button
                type="button"
                onClick={onClose}
                aria-label={t('Sluiten', 'Close')}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full bg-white text-black hover:bg-neutral-200 transition-colors duration-150"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </motion.div>

          <div
            onTouchStart={(e) => {
              if (!hasMultiple || e.touches.length !== 1) {
                touchStartRef.current = null;
                return;
              }
              touchStartRef.current = {
                x: e.touches[0].clientX,
                y: e.touches[0].clientY,
              };
            }}
            onTouchEnd={(e) => {
              const start = touchStartRef.current;
              touchStartRef.current = null;
              if (!start || !hasMultiple || e.changedTouches.length !== 1) {
                return;
              }
              const dx = e.changedTouches[0].clientX - start.x;
              const dy = e.changedTouches[0].clientY - start.y;
              if (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.3) {
                if (dx < 0) {
                  stepIndex(1);
                } else {
                  stepIndex(-1);
                }
              }
            }}
            className="relative flex-1 flex items-center justify-center p-3 pb-[max(1rem,env(safe-area-inset-bottom))] sm:p-8"
          >
            {hasMultiple && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  stepIndex(-1);
                }}
                aria-label={t('Vorige', 'Previous')}
                className="absolute left-3 sm:left-6 z-20 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full bg-neutral-900/90 text-white hover:bg-neutral-800 transition-colors duration-150"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
            )}

            <motion.div
              key="lightbox-zoom-stage"
              initial={{
                x: zoomMetrics.dx,
                y: zoomMetrics.dy,
                scale: zoomMetrics.scale,
                opacity: 1,
              }}
              animate={{
                x: 0,
                y: 0,
                scale: 1,
                opacity: 1,
              }}
              exit={
                !hasNavigated && originRect
                  ? {
                      x: zoomMetrics.dx,
                      y: zoomMetrics.dy,
                      scale: zoomMetrics.scale,
                      opacity: 0.65,
                    }
                  : {
                      scale: 0.86,
                      y: 22,
                      opacity: 0,
                    }
              }
              transition={{type: 'spring', stiffness: 285, damping: 26, mass: 0.82}}
              style={{transformOrigin: 'center center'}}
              className="w-full h-full flex items-center justify-center max-h-full max-w-full will-change-transform"
            >
              <AnimatePresence mode="wait" initial={false} custom={slideDirection}>
                <motion.div
                  key={media.id + media.url}
                  custom={slideDirection}
                  initial={
                    hasNavigated
                      ? {opacity: 0, x: slideDirection * 36, scale: 0.97}
                      : false
                  }
                  animate={{opacity: 1, x: 0, scale: 1}}
                  exit={{opacity: 0, x: slideDirection * -28, scale: 0.97}}
                  transition={TRANSITION_LIGHTBOX_FRAME}
                  className="w-full h-full flex items-center justify-center max-h-full max-w-full"
                >
                  {renderAttachmentVisualizer(media, zoomMetrics.videoSize)}
                </motion.div>
              </AnimatePresence>
            </motion.div>

            {hasMultiple && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  stepIndex(1);
                }}
                aria-label={t('Volgende', 'Next')}
                className="absolute right-3 sm:right-6 z-20 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full bg-neutral-900/90 text-white hover:bg-neutral-800 transition-colors duration-150"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
