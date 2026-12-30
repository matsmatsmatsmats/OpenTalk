import {Maximize2, Pause, Play} from 'lucide-react';
import {AnimatePresence, motion} from 'motion/react';
import {type PointerEvent as ReactPointerEvent, useEffect, useId, useRef, useState} from 'react';
import {useLanguage} from '../i18n/index.tsx';
import type {MediaAttachment} from '../types.ts';
import {
  extractAudioWaveform,
  formatAudioDuration,
  getFallbackWaveform,
  notifyInlineAudioPlay,
  notifyInlineAudioStop,
  registerInlineAudioPlayer,
} from '../utils/audioWaveform.ts';
import {optimizeMediaUrl, useDataSaver} from '../utils/dataSaver.ts';
import {TRANSITION_MICRO_CONTROL} from '../utils/motionPresets.ts';

interface InlineAudioPlayerProps {
  attachment: MediaAttachment;
  isOwn: boolean;
  onOpenFullPlayer?: () => void;
}

const BAR_COUNT = 32;
const PLAYBACK_RATES = [1, 1.5, 2] as const;

function shouldProactivelyTranscodeAudio(url: string, mimeType: string): boolean {
  if (typeof document === 'undefined' || !url.startsWith('/uploads/')) {
    return false;
  }
  const cleanPath = url.split('?')[0].toLowerCase();
  const baseMime = (mimeType || '').split(';')[0].trim().toLowerCase();
  const isWebm = cleanPath.endsWith('.weba') || cleanPath.endsWith('.webm') || baseMime === 'audio/webm';
  const isOgg =
    cleanPath.endsWith('.ogg') ||
    cleanPath.endsWith('.oga') ||
    cleanPath.endsWith('.opus') ||
    baseMime === 'audio/ogg' ||
    baseMime === 'audio/opus';
  if (!isWebm && !isOgg) {
    return false;
  }
  try {
    const probe = document.createElement('audio');
    if (isWebm) {
      const canPlayOpus = probe.canPlayType('audio/webm; codecs="opus"');
      const canPlayWebm = probe.canPlayType('audio/webm');
      return canPlayOpus === '' && canPlayWebm === '';
    }
    const canPlayOggOpus = probe.canPlayType('audio/ogg; codecs="opus"');
    const canPlayOgg = probe.canPlayType('audio/ogg');
    return canPlayOggOpus === '' && canPlayOgg === '';
  } catch {
    return false;
  }
}

function buildM4aFallbackUrl(url: string): string | null {
  if (!url.startsWith('/uploads/')) {
    return null;
  }
  const [pathPart, queryPart] = url.split('?');
  const ext = pathPart.toLowerCase();
  if (
    !ext.endsWith('.weba') &&
    !ext.endsWith('.webm') &&
    !ext.endsWith('.ogg') &&
    !ext.endsWith('.oga') &&
    !ext.endsWith('.opus') &&
    !ext.endsWith('.wav') &&
    !ext.endsWith('.flac') &&
    !ext.endsWith('.aac')
  ) {
    return null;
  }
  if (queryPart && /(^|&)format=m4a(&|$)/.test(queryPart)) {
    return null;
  }
  return `${pathPart}?format=m4a`;
}

export function InlineAudioPlayer({
  attachment,
  isOwn,
  onOpenFullPlayer,
}: InlineAudioPlayerProps) {
  const {t} = useLanguage();
  const [dataSaverEnabled] = useDataSaver();
  const [sourceMode, setSourceMode] = useState<'default' | 'raw' | 'm4a'>(() =>
    shouldProactivelyTranscodeAudio(attachment.url, attachment.mimeType) ? 'm4a' : 'default',
  );

  const effectiveAudioUrl =
    sourceMode === 'm4a'
      ? buildM4aFallbackUrl(attachment.url) ?? attachment.url
      : sourceMode === 'raw'
        ? attachment.url
        : optimizeMediaUrl(attachment.url, dataSaverEnabled);

  const playerId = useId();
  const audioRef = useRef<HTMLAudioElement>(null);
  const waveRef = useRef<HTMLDivElement>(null);
  const rafRef = useRef<number>(0);
  const isDraggingRef = useRef(false);
  const pendingAutoPlayRef = useRef(false);

  const [peaks, setPeaks] = useState<number[]>(() =>
    getFallbackWaveform(attachment.id || attachment.url, BAR_COUNT),
  );
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackRateIdx, setPlaybackRateIdx] = useState(0);
  const [hasError, setHasError] = useState(false);

  const playbackRate = PLAYBACK_RATES[playbackRateIdx] ?? 1;

  useEffect(() => {
    setSourceMode(
      shouldProactivelyTranscodeAudio(attachment.url, attachment.mimeType) ? 'm4a' : 'default',
    );
  }, [attachment.mimeType, attachment.url]);

  const advanceAudioFallback = (): boolean => {
    if (sourceMode === 'default' && effectiveAudioUrl !== attachment.url) {
      setSourceMode('raw');
      setHasError(false);
      return true;
    }
    const m4aUrl = buildM4aFallbackUrl(attachment.url);
    if (sourceMode !== 'm4a' && m4aUrl) {
      setSourceMode('m4a');
      setHasError(false);
      return true;
    }
    return false;
  };

  useEffect(() => {
    let cancelled = false;
    setHasError(false);
    setPeaks(getFallbackWaveform(attachment.id || attachment.url, BAR_COUNT));
    void extractAudioWaveform(effectiveAudioUrl, BAR_COUNT).then((decoded) => {
      if (cancelled) {
        return;
      }
      setPeaks(decoded.peaks);
      if (decoded.duration && decoded.duration > 0) {
        setDuration((prev) => (Number.isFinite(prev) && prev > 0 ? prev : decoded.duration!));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [attachment.id, attachment.url, effectiveAudioUrl]);

  useEffect(() => {
    return registerInlineAudioPlayer(playerId, () => {
      const audio = audioRef.current;
      if (audio && !audio.paused) {
        audio.pause();
      }
    });
  }, [playerId]);

  useEffect(() => {
    if (!isPlaying) {
      cancelAnimationFrame(rafRef.current);
      return;
    }
    const tick = () => {
      const audio = audioRef.current;
      if (audio) {
        setCurrentTime(audio.currentTime);
        if (Number.isFinite(audio.duration) && audio.duration > 0) {
          setDuration(audio.duration);
        }
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafRef.current);
  }, [isPlaying]);

  const togglePlay = async () => {
    const audio = audioRef.current;
    if (!audio) {
      return;
    }
    if (hasError) {
      setHasError(false);
      if (advanceAudioFallback()) {
        pendingAutoPlayRef.current = true;
        return;
      }
      audio.load();
    }
    if (audio.paused) {
      notifyInlineAudioPlay(playerId);
      audio.playbackRate = playbackRate;
      try {
        await audio.play();
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        notifyInlineAudioStop(playerId);
        if (advanceAudioFallback()) {
          pendingAutoPlayRef.current = true;
        } else {
          setHasError(true);
        }
      }
    } else {
      pendingAutoPlayRef.current = false;
      audio.pause();
    }
  };

  const cyclePlaybackRate = () => {
    const nextIdx = (playbackRateIdx + 1) % PLAYBACK_RATES.length;
    setPlaybackRateIdx(nextIdx);
    if (audioRef.current) {
      audioRef.current.playbackRate = PLAYBACK_RATES[nextIdx];
    }
  };

  const seekAtClientX = (clientX: number) => {
    const audio = audioRef.current;
    const container = waveRef.current;
    if (!audio || !container) {
      return;
    }
    const effectiveDuration =
      Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : duration;
    if (!effectiveDuration || !Number.isFinite(effectiveDuration)) {
      return;
    }
    const rect = container.getBoundingClientRect();
    if (rect.width <= 0) {
      return;
    }
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    const nextTime = ratio * effectiveDuration;
    audio.currentTime = nextTime;
    setCurrentTime(nextTime);
  };

  const handleWavePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    isDraggingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    seekAtClientX(e.clientX);
  };

  const handleWavePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!isDraggingRef.current) {
      return;
    }
    e.stopPropagation();
    seekAtClientX(e.clientX);
  };

  const handleWavePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!isDraggingRef.current) {
      return;
    }
    isDraggingRef.current = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const progressRatio =
    duration > 0 && Number.isFinite(duration)
      ? Math.min(1, Math.max(0, currentTime / duration))
      : 0;

  const isVoiceNote = /^spraakbericht|^audiobericht|^voice/i.test(attachment.fileName);

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className="w-[244px] sm:w-[292px] max-w-full flex flex-col gap-1.5 select-none"
    >
      <audio
        key={effectiveAudioUrl}
        ref={audioRef}
        src={effectiveAudioUrl}
        preload="metadata"
        onPlay={() => {
          notifyInlineAudioPlay(playerId);
          setIsPlaying(true);
        }}
        onPause={() => {
          notifyInlineAudioStop(playerId);
          setIsPlaying(false);
        }}
        onEnded={() => {
          notifyInlineAudioStop(playerId);
          setIsPlaying(false);
          setCurrentTime(0);
        }}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) {
            setDuration(d);
          }
          setHasError(false);
        }}
        onCanPlay={() => {
          if (pendingAutoPlayRef.current) {
            pendingAutoPlayRef.current = false;
            const audio = audioRef.current;
            if (audio && audio.paused) {
              notifyInlineAudioPlay(playerId);
              audio.playbackRate = playbackRate;
              void audio.play().catch((err) => {
                if (err instanceof DOMException && err.name === 'AbortError') {
                  return;
                }
                notifyInlineAudioStop(playerId);
                if (!advanceAudioFallback()) {
                  setHasError(true);
                }
              });
            }
          }
        }}
        onTimeUpdate={(e) => {
          if (!isPlaying) {
            setCurrentTime(e.currentTarget.currentTime);
          }
        }}
        onError={() => {
          notifyInlineAudioStop(playerId);
          setIsPlaying(false);
          if (!advanceAudioFallback()) {
            setHasError(true);
          }
        }}
      />

      <div className="flex items-center gap-2.5">
        <motion.button
          type="button"
          whileTap={{scale: 0.9}}
          transition={TRANSITION_MICRO_CONTROL}
          onClick={() => void togglePlay()}
          aria-label={
            isPlaying
              ? t('Audio pauzeren', 'Pause audio')
              : hasError
                ? t('Audio opnieuw laden', 'Reload audio')
                : t('Audio afspelen', 'Play audio')
          }
          className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition-colors duration-150 ${
            isOwn
              ? 'bg-black text-white hover:bg-neutral-800'
              : 'bg-white text-black hover:bg-neutral-200'
          } ${hasError ? 'opacity-70' : ''}`}
        >
          <AnimatePresence mode="wait" initial={false}>
            {isPlaying ? (
              <motion.span
                key="pause"
                initial={{opacity: 0, scale: 0.75}}
                animate={{opacity: 1, scale: 1}}
                exit={{opacity: 0, scale: 0.75}}
                transition={{duration: 0.12}}
                className="flex items-center justify-center"
              >
                <Pause className="w-4 h-4 fill-current" />
              </motion.span>
            ) : (
              <motion.span
                key="play"
                initial={{opacity: 0, scale: 0.75}}
                animate={{opacity: 1, scale: 1}}
                exit={{opacity: 0, scale: 0.75}}
                transition={{duration: 0.12}}
                className="flex items-center justify-center"
              >
                <Play className="w-4 h-4 fill-current ml-0.5" />
              </motion.span>
            )}
          </AnimatePresence>
        </motion.button>

        <div className="flex-1 min-w-0 flex flex-col gap-1">
          <div
            ref={waveRef}
            role="slider"
            tabIndex={0}
            aria-label={t('Audio voortgang', 'Audio progress')}
            aria-valuemin={0}
            aria-valuemax={Math.round(duration || 0)}
            aria-valuenow={Math.round(currentTime)}
            onPointerDown={handleWavePointerDown}
            onPointerMove={handleWavePointerMove}
            onPointerUp={handleWavePointerUp}
            onPointerCancel={handleWavePointerUp}
            onKeyDown={(e) => {
              const audio = audioRef.current;
              if (!audio || !duration) {
                return;
              }
              if (e.key === 'ArrowRight') {
                e.preventDefault();
                audio.currentTime = Math.min(duration, audio.currentTime + 2);
                setCurrentTime(audio.currentTime);
              } else if (e.key === 'ArrowLeft') {
                e.preventDefault();
                audio.currentTime = Math.max(0, audio.currentTime - 2);
                setCurrentTime(audio.currentTime);
              }
            }}
            className="h-8 flex items-center gap-[2.5px] cursor-pointer touch-none py-1"
          >
            {peaks.map((peak, i) => {
              const barPos = (i + 0.5) / peaks.length;
              const isPlayed = progressRatio > 0 && barPos <= progressRatio;
              return (
                <div
                  key={i}
                  className={`flex-1 min-w-[2px] rounded-full transition-colors duration-100 ${
                    isPlayed
                      ? isOwn
                        ? 'bg-black'
                        : 'bg-white'
                      : isOwn
                        ? 'bg-black/20'
                        : 'bg-white/25'
                  }`}
                  style={{
                    height: `${Math.round(peak * 100)}%`,
                  }}
                />
              );
            })}
          </div>

          <div className="flex items-center justify-between gap-2">
            <div
              className={`text-[11px] font-medium tabular-nums truncate ${
                isOwn ? 'text-neutral-600' : 'text-neutral-400'
              }`}
            >
              {hasError ? (
                <span>{t('Niet afspeelbaar · Tik om te proberen', 'Unplayable · Tap to retry')}</span>
              ) : isPlaying || currentTime > 0 ? (
                <span>
                  {formatAudioDuration(currentTime)} / {formatAudioDuration(duration)}
                </span>
              ) : (
                <span>
                  {duration > 0 ? formatAudioDuration(duration) : 'Audio'}
                  {!isVoiceNote && attachment.fileName ? ` · ${attachment.fileName}` : ''}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={cyclePlaybackRate}
                aria-label={t(`Afspeelsnelheid ${playbackRate}x`, `Playback speed ${playbackRate}x`)}
                className={`px-1.5 py-0.5 rounded-md text-[10px] font-semibold tabular-nums transition-colors ${
                  isOwn
                    ? 'bg-black/10 text-black hover:bg-black/15'
                    : 'bg-white/10 text-neutral-200 hover:bg-white/20'
                }`}
              >
                {playbackRate}×
              </button>

              {onOpenFullPlayer && !isVoiceNote && (
                <button
                  type="button"
                  onClick={onOpenFullPlayer}
                  aria-label={t('Volledige audiospeler openen', 'Open full audio player')}
                  title={t('Visualizer openen', 'Open visualizer')}
                  className={`p-1 rounded-md transition-colors ${
                    isOwn
                      ? 'text-neutral-600 hover:text-black hover:bg-black/10'
                      : 'text-neutral-400 hover:text-white hover:bg-white/10'
                  }`}
                >
                  <Maximize2 className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
