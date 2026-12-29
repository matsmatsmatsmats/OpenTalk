import {Mic, Play} from 'lucide-react';
import {motion} from 'motion/react';
import {useRef} from 'react';
import type {ActiveSendFlight} from '../types.ts';
import {getFileExtension, isNativeBrowserImage} from '../utils/fileTypes.ts';
import {FileAttachmentIcon} from './FileAttachmentIcon.tsx';

interface SendFlightOverlayProps {
  flights: Record<string, ActiveSendFlight>;
  onCompleteFlight: (messageId: string) => void;
}

function formatFlightTime(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString('nl-NL', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function FlightItem({
  flight,
  onComplete,
}: {
  flight: ActiveSendFlight;
  onComplete: () => void;
}) {
  const completedRef = useRef(false);
  const finishOnce = () => {
    if (completedRef.current) {
      return;
    }
    completedRef.current = true;
    onComplete();
  };

  const target = flight.targetRect;
  if (!target || target.width <= 0 || target.height <= 0) {
    return null;
  }

  const hasText = flight.text.length > 0;
  const hasMedia = flight.attachments.length > 0;
  const stickerOnly =
    !hasText &&
    flight.attachments.length === 1 &&
    flight.attachments[0]?.isSticker === true;
  const allVisualMedia =
    hasMedia &&
    flight.attachments.every((att) => att.kind === 'image' || att.kind === 'video');
  const mediaOnly = allVisualMedia && !hasText;

  const start = stickerOnly
    ? flight.originRect
    : mediaOnly
      ? flight.mediaOriginRect || flight.originRect
      : hasMedia && !hasText
        ? flight.mediaOriginRect || flight.originRect
        : hasMedia && hasText
          ? (() => {
              const t = flight.textOriginRect || flight.originRect;
              const m = flight.mediaOriginRect;
              if (!m) {
                return t;
              }
              const left = Math.min(t.left, m.left);
              const top = Math.min(t.top, m.top);
              const right = Math.max(t.left + t.width, m.left + m.width);
              const bottom = Math.max(t.top + t.height, m.top + m.height);
              return {left, top, width: right - left, height: bottom - top};
            })()
          : flight.textOriginRect || flight.originRect;

  if (stickerOnly) {
    const sticker = flight.attachments[0];
    return (
      <motion.div
        initial={{
          left: start.left,
          top: start.top,
          width: start.width,
          height: start.height,
          scale: 0.9,
          opacity: 0.94,
        }}
        animate={{
          left: target.left,
          top: target.top,
          width: target.width,
          height: target.height,
          scale: 1,
          opacity: 1,
        }}
        transition={{type: 'spring', stiffness: 330, damping: 25, mass: 0.72}}
        onAnimationComplete={finishOnce}
        className="fixed will-change-transform flex items-center justify-center"
      >
        <img
          src={sticker.previewUrl}
          alt={sticker.fileName}
          className="w-full h-full object-contain select-none"
        />
      </motion.div>
    );
  }

  const timeLabel = formatFlightTime(flight.createdAt);

  if (mediaOnly) {
    const count = flight.attachments.length;
    const isSingle = count === 1;
    const first = flight.attachments[0];
    const visibleItems = count > 6 ? flight.attachments.slice(0, 6) : flight.attachments;
    const gridColsClass =
      count === 5 ? 'grid-cols-6' : count >= 6 ? 'grid-cols-3' : 'grid-cols-2';
    const getTileClass = (gridIdx: number): string => {
      if (count === 3) {
        return gridIdx === 0 ? 'col-span-2 aspect-[16/10]' : 'aspect-square';
      }
      if (count === 5) {
        return gridIdx < 2 ? 'col-span-3 aspect-[4/3]' : 'col-span-2 aspect-square';
      }
      return 'aspect-square';
    };

    return (
      <motion.div
        initial={{
          left: start.left,
          top: start.top,
          width: start.width,
          height: start.height,
          borderRadius: 16,
          boxShadow: '0 14px 36px rgba(0, 0, 0, 0.45)',
          opacity: 0.98,
        }}
        animate={{
          left: target.left,
          top: target.top,
          width: target.width,
          height: target.height,
          borderRadius: 20,
          boxShadow: '0 4px 16px rgba(0, 0, 0, 0.2)',
          opacity: 1,
        }}
        transition={{type: 'spring', stiffness: 275, damping: 26, mass: 0.85}}
        onAnimationComplete={finishOnce}
        className="fixed overflow-hidden bg-neutral-950/70 will-change-transform"
      >
        {isSingle ? (
          first.kind === 'video' ? (
            <div className="relative w-full h-full bg-black">
              <video
                src={first.previewUrl}
                muted
                playsInline
                preload="metadata"
                onLoadedMetadata={(e) => {
                  if (e.currentTarget.currentTime === 0) {
                    e.currentTarget.currentTime = 0.01;
                  }
                }}
                className="w-full h-full object-cover"
              />
              <motion.div
                initial={{opacity: 0.7, scale: 0.72}}
                animate={{opacity: 1, scale: 1}}
                transition={{type: 'spring', stiffness: 300, damping: 26}}
                className="absolute inset-0 flex items-center justify-center bg-black/25"
              >
                <div className="w-12 h-12 rounded-full bg-black/80 border border-white/40 flex items-center justify-center backdrop-blur-sm">
                  <Play className="w-5 h-5 fill-white text-white ml-0.5" />
                </div>
              </motion.div>
            </div>
          ) : isNativeBrowserImage(first.fileName, first.mimeType) ? (
            <img
              src={first.previewUrl}
              alt={first.fileName}
              className="w-full h-full object-cover"
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center bg-neutral-900">
              <FileAttachmentIcon kind={first.kind} className="w-7 h-7 text-white" />
            </div>
          )
        ) : (
          <div className={`grid gap-1 w-full h-full bg-black/25 ${gridColsClass}`}>
            {visibleItems.map((att, gridIdx) => (
              <div
                key={att.id}
                className={`relative overflow-hidden bg-neutral-950 ${getTileClass(gridIdx)}`}
              >
                {att.kind === 'video' ? (
                  <div className="relative w-full h-full bg-black">
                    <video
                      src={att.previewUrl}
                      muted
                      playsInline
                      preload="metadata"
                      className="w-full h-full object-cover"
                    />
                    <div className="absolute inset-0 flex items-center justify-center bg-black/25">
                      <div className="w-9 h-9 rounded-full bg-black/80 border border-white/40 flex items-center justify-center">
                        <Play className="w-3.5 h-3.5 fill-white text-white ml-0.5" />
                      </div>
                    </div>
                  </div>
                ) : (
                  <img
                    src={att.previewUrl}
                    alt={att.fileName}
                    className="w-full h-full object-cover"
                  />
                )}
              </div>
            ))}
          </div>
        )}

        <motion.div
          initial={{opacity: 0}}
          animate={{opacity: 1}}
          transition={{duration: 0.22, delay: 0.14}}
          className="pointer-events-none absolute bottom-2 right-2 z-10 flex items-center gap-1 rounded-lg bg-black/55 backdrop-blur-md px-2 py-0.5 text-[11px] font-medium tabular-nums text-white/95 shadow-sm select-none"
        >
          <span>{timeLabel}</span>
        </motion.div>
      </motion.div>
    );
  }

  return (
    <motion.div
      initial={{
        left: start.left,
        top: start.top,
        width: start.width,
        height: start.height,
        backgroundColor: 'rgba(28, 28, 32, 0.94)',
        color: '#f5f5f5',
        borderColor: 'rgba(255, 255, 255, 0.14)',
        borderRadius: 24,
        boxShadow: '0 14px 36px rgba(0, 0, 0, 0.4)',
        opacity: 0.98,
      }}
      animate={{
        left: target.left,
        top: target.top,
        width: target.width,
        height: target.height,
        backgroundColor: '#ffffff',
        color: '#000000',
        borderColor: 'rgba(255, 255, 255, 0)',
        borderRadius: 20,
        boxShadow: '0 4px 16px rgba(0, 0, 0, 0.14)',
        opacity: 1,
      }}
      transition={{type: 'spring', stiffness: 300, damping: 27, mass: 0.78}}
      onAnimationComplete={finishOnce}
      className="fixed overflow-hidden border border-solid px-4 py-2.5 will-change-transform"
    >
      {hasMedia && (
        <div className={`${hasText ? 'mb-2' : ''} flex flex-col gap-1.5`}>
          {flight.attachments.slice(0, 2).map((att) => {
            if (att.kind === 'audio') {
              return (
                <div
                  key={att.id}
                  className="flex items-center gap-2.5 rounded-xl bg-black/10 px-2.5 py-2 text-xs font-medium"
                >
                  <Mic className="w-4 h-4 shrink-0" />
                  <span className="truncate">{att.fileName || 'Audiobericht'}</span>
                </div>
              );
            }
            if (att.kind === 'video') {
              return (
                <div
                  key={att.id}
                  className="relative h-28 w-full rounded-xl overflow-hidden bg-black"
                >
                  <video
                    src={att.previewUrl}
                    muted
                    playsInline
                    preload="metadata"
                    className="w-full h-full object-cover"
                  />
                </div>
              );
            }
            if (att.kind === 'image' && isNativeBrowserImage(att.fileName, att.mimeType)) {
              return (
                <div
                  key={att.id}
                  className="relative h-28 w-full rounded-xl overflow-hidden bg-black"
                >
                  <img
                    src={att.previewUrl}
                    alt={att.fileName}
                    className="w-full h-full object-cover"
                  />
                </div>
              );
            }
            return (
              <div
                key={att.id}
                className="flex items-center gap-2.5 rounded-xl bg-black/10 px-2.5 py-2 text-xs font-medium"
              >
                <FileAttachmentIcon kind={att.kind} className="w-4 h-4 shrink-0" />
                <span className="truncate flex-1">{att.fileName}</span>
                <span className="text-[10px] uppercase opacity-65 shrink-0">
                  {getFileExtension(att.fileName).replace('.', '') || 'FILE'}
                </span>
              </div>
            );
          })}
        </div>
      )}
      {hasText && (
        <div className="text-[15px] leading-relaxed whitespace-pre-wrap break-words">
          <span>{flight.text}</span>
          <motion.span
            initial={{opacity: 0}}
            animate={{opacity: 1}}
            transition={{duration: 0.2, delay: 0.14}}
            className="inline-flex items-center gap-1 ml-2.5 align-bottom text-[11px] text-neutral-500 tabular-nums select-none translate-y-[1px]"
          >
            {timeLabel}
          </motion.span>
        </div>
      )}
    </motion.div>
  );
}

export function SendFlightOverlay({flights, onCompleteFlight}: SendFlightOverlayProps) {
  const activeList = Object.values(flights).filter((f) => f.targetRect !== null);
  if (activeList.length === 0) {
    return null;
  }

  return (
    <div
      aria-hidden="true"
      className="fixed inset-0 z-40 pointer-events-none overflow-hidden"
    >
      {activeList.map((flight) => (
        <FlightItem
          key={flight.messageId}
          flight={flight}
          onComplete={() => onCompleteFlight(flight.messageId)}
        />
      ))}
    </div>
  );
}
