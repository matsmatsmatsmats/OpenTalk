import {Maximize2, Minimize2, Pause, Play, Volume2, VolumeX} from 'lucide-react';
import {AnimatePresence, motion} from 'motion/react';
import {type CSSProperties, type MouseEvent, useEffect, useRef, useState} from 'react';
import {useLanguage} from '../i18n/index.tsx';
import {
  EASE_ARCHITECTURAL,
  TRANSITION_MICRO_CONTROL,
  TRANSITION_POPOVER_REVEAL,
  TRANSITION_VIEW_CROSSFADE,
} from '../utils/motionPresets.ts';

interface SimpleVideoPlayerProps {
  src: string;
  autoPlay?: boolean;
  className?: string;
  style?: CSSProperties;
}

const PLAYBACK_SPEEDS = [0.5, 1, 1.25, 1.5, 2] as const;

function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return '0:00';
  }
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function SimpleVideoPlayer({src, autoPlay = false, className = '', style}: SimpleVideoPlayerProps) {
  const {t} = useLanguage();
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [showSpeedMenu, setShowSpeedMenu] = useState(false);
  const [showControls, setShowControls] = useState(true);

  useEffect(() => {
    const handleFsChange = () => {
      setIsFullscreen(document.fullscreenElement === containerRef.current);
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => document.removeEventListener('fullscreenchange', handleFsChange);
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (video) {
      video.playbackRate = playbackRate;
    }
  }, [playbackRate, src]);

  useEffect(() => {
    if (!autoPlay) {
      return;
    }
    const video = videoRef.current;
    if (video) {
      void video.play().catch(() => {
        // Autoplay may be blocked by browser policy; user can click play
      });
    }
  }, [autoPlay, src]);

  const togglePlay = () => {
    setShowSpeedMenu(false);
    const video = videoRef.current;
    if (!video) {
      return;
    }
    if (video.paused || video.ended) {
      void video.play();
    } else {
      video.pause();
    }
  };

  const toggleMute = (e: MouseEvent) => {
    e.stopPropagation();
    setShowSpeedMenu(false);
    const video = videoRef.current;
    if (!video) {
      return;
    }
    video.muted = !video.muted;
    setIsMuted(video.muted);
  };

  const toggleFullscreen = async (e: MouseEvent) => {
    e.stopPropagation();
    setShowSpeedMenu(false);
    const container = containerRef.current;
    if (!container) {
      return;
    }
    try {
      if (document.fullscreenElement === container) {
        await document.exitFullscreen();
      } else {
        await container.requestFullscreen();
      }
    } catch {
      // Ignore fullscreen rejections on unsupported platforms
    }
  };

  const handleSelectSpeed = (e: MouseEvent, speed: number) => {
    e.stopPropagation();
    setPlaybackRate(speed);
    if (videoRef.current) {
      videoRef.current.playbackRate = speed;
    }
    setShowSpeedMenu(false);
  };

  const handleSeek = (e: MouseEvent<HTMLDivElement>) => {
    e.stopPropagation();
    setShowSpeedMenu(false);
    const video = videoRef.current;
    if (!video || !duration) {
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    video.currentTime = ratio * duration;
    setCurrentTime(video.currentTime);
  };

  const progress = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const controlsVisible = showControls || !isPlaying || showSpeedMenu;

  return (
    <div
      ref={containerRef}
      onMouseEnter={() => setShowControls(true)}
      onMouseLeave={() => {
        setShowSpeedMenu(false);
        if (isPlaying) {
          setShowControls(false);
        }
      }}
      onClick={(e) => {
        e.stopPropagation();
        togglePlay();
      }}
      style={style}
      className={`relative overflow-hidden bg-black cursor-pointer select-none ${className}`}
    >
      <video
        ref={videoRef}
        src={src}
        playsInline
        preload="metadata"
        onPlay={() => {
          setIsPlaying(true);
          setShowControls(true);
        }}
        onPause={() => {
          setIsPlaying(false);
          setShowControls(true);
        }}
        onEnded={() => {
          setIsPlaying(false);
          setShowControls(true);
        }}
        onTimeUpdate={() => {
          if (videoRef.current) {
            setCurrentTime(videoRef.current.currentTime);
          }
        }}
        onLoadedMetadata={() => {
          if (videoRef.current) {
            setDuration(videoRef.current.duration);
            videoRef.current.playbackRate = playbackRate;
          }
        }}
        className="w-full h-full block object-contain"
      />

      <AnimatePresence>
        {!isPlaying && (
          <motion.div
            initial={{opacity: 0, scale: 0.94}}
            animate={{opacity: 1, scale: 1}}
            exit={{opacity: 0, scale: 0.96}}
            transition={TRANSITION_VIEW_CROSSFADE}
            className="absolute inset-0 flex items-center justify-center bg-black/25 pointer-events-none"
          >
            <div className="w-14 h-14 rounded-full bg-black/80 border border-white/40 text-white flex items-center justify-center backdrop-blur-sm">
              <Play className="w-6 h-6 fill-white ml-0.5" />
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <motion.div
        onClick={(e) => e.stopPropagation()}
        animate={{
          opacity: controlsVisible ? 1 : 0,
          y: controlsVisible ? 0 : 8,
        }}
        transition={TRANSITION_MICRO_CONTROL}
        className={`absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-4 pt-8 pb-3 ${
          controlsVisible ? 'pointer-events-auto' : 'pointer-events-none'
        }`}
      >
        <div
          role="slider"
          aria-label={t('Videovoortgang', 'Video progress')}
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          aria-valuenow={Math.round(currentTime)}
          onClick={handleSeek}
          className="w-full py-1.5 cursor-pointer group/bar"
        >
          <div className="relative w-full h-1 group-hover/bar:h-1.5 bg-white/25 rounded-full overflow-hidden transition-all duration-150">
            <div
              className="h-full bg-white rounded-full transition-[width] duration-75"
              style={{width: `${progress}%`}}
            />
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 mt-1">
          <div className="flex items-center gap-1.5">
            <motion.button
              type="button"
              whileTap={{scale: 0.92}}
              transition={{duration: 0.14, ease: EASE_ARCHITECTURAL}}
              onClick={(e) => {
                e.stopPropagation();
                togglePlay();
              }}
              aria-label={isPlaying ? t('Pauzeren', 'Pause') : t('Afspelen', 'Play')}
              className="w-8 h-8 flex items-center justify-center rounded-full text-white hover:bg-white/15 transition-colors duration-150"
            >
              <AnimatePresence mode="wait" initial={false}>
                {isPlaying ? (
                  <motion.span
                    key="pause"
                    initial={{scale: 0.9, opacity: 0}}
                    animate={{scale: 1, opacity: 1}}
                    exit={{scale: 0.9, opacity: 0}}
                    transition={TRANSITION_MICRO_CONTROL}
                    className="flex items-center justify-center"
                  >
                    <Pause className="w-4 h-4 fill-white" />
                  </motion.span>
                ) : (
                  <motion.span
                    key="play"
                    initial={{scale: 0.9, opacity: 0}}
                    animate={{scale: 1, opacity: 1}}
                    exit={{scale: 0.9, opacity: 0}}
                    transition={TRANSITION_MICRO_CONTROL}
                    className="flex items-center justify-center"
                  >
                    <Play className="w-4 h-4 fill-white ml-0.5" />
                  </motion.span>
                )}
              </AnimatePresence>
            </motion.button>
            <span className="text-xs text-white/85 tabular-nums">
              {formatDuration(currentTime)}
              {duration > 0 ? ` / ${formatDuration(duration)}` : ''}
            </span>
          </div>

          <div className="relative flex items-center gap-1">
            <AnimatePresence>
              {showSpeedMenu && (
                <motion.div
                  initial={{opacity: 0, y: 6, scale: 0.96}}
                  animate={{opacity: 1, y: 0, scale: 1}}
                  exit={{opacity: 0, y: 4, scale: 0.96}}
                  transition={TRANSITION_POPOVER_REVEAL}
                  style={{transformOrigin: 'bottom right'}}
                  className="absolute bottom-10 right-16 bg-black/95 border border-neutral-800 rounded-xl p-1 flex flex-col gap-0.5 shadow-xl z-10 backdrop-blur-md"
                >
                  {PLAYBACK_SPEEDS.map((speed) => (
                    <button
                      key={speed}
                      type="button"
                      onClick={(e) => handleSelectSpeed(e, speed)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium tabular-nums text-left transition-colors duration-150 ${
                        playbackRate === speed
                          ? 'bg-white text-black'
                          : 'text-neutral-300 hover:bg-neutral-900 hover:text-white'
                      }`}
                    >
                      {speed}x
                    </button>
                  ))}
                </motion.div>
              )}
            </AnimatePresence>

            <motion.button
              type="button"
              whileTap={{scale: 0.94}}
              transition={{duration: 0.14, ease: EASE_ARCHITECTURAL}}
              onClick={(e) => {
                e.stopPropagation();
                setShowSpeedMenu((prev) => !prev);
              }}
              aria-label={t('Afspeelsnelheid', 'Playback speed')}
              title={t('Afspeelsnelheid', 'Playback speed')}
              className="h-8 px-2 flex items-center justify-center rounded-full text-xs font-medium tabular-nums text-white hover:bg-white/15 transition-colors duration-150"
            >
              {playbackRate}x
            </motion.button>

            <motion.button
              type="button"
              whileTap={{scale: 0.92}}
              transition={{duration: 0.14, ease: EASE_ARCHITECTURAL}}
              onClick={toggleMute}
              aria-label={isMuted ? t('Geluid aan', 'Unmute') : t('Geluid uit', 'Mute')}
              className="w-8 h-8 flex items-center justify-center rounded-full text-white hover:bg-white/15 transition-colors duration-150"
            >
              <AnimatePresence mode="wait" initial={false}>
                {isMuted ? (
                  <motion.span
                    key="muted"
                    initial={{scale: 0.9, opacity: 0}}
                    animate={{scale: 1, opacity: 1}}
                    exit={{scale: 0.9, opacity: 0}}
                    transition={TRANSITION_MICRO_CONTROL}
                    className="flex items-center justify-center"
                  >
                    <VolumeX className="w-4 h-4" />
                  </motion.span>
                ) : (
                  <motion.span
                    key="unmuted"
                    initial={{scale: 0.9, opacity: 0}}
                    animate={{scale: 1, opacity: 1}}
                    exit={{scale: 0.9, opacity: 0}}
                    transition={TRANSITION_MICRO_CONTROL}
                    className="flex items-center justify-center"
                  >
                    <Volume2 className="w-4 h-4" />
                  </motion.span>
                )}
              </AnimatePresence>
            </motion.button>

            <motion.button
              type="button"
              whileTap={{scale: 0.92}}
              transition={{duration: 0.14, ease: EASE_ARCHITECTURAL}}
              onClick={(e) => void toggleFullscreen(e)}
              aria-label={
                isFullscreen
                  ? t('Volledig scherm sluiten', 'Exit fullscreen')
                  : t('Volledig scherm', 'Fullscreen')
              }
              className="w-8 h-8 flex items-center justify-center rounded-full text-white hover:bg-white/15 transition-colors duration-150"
            >
              {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </motion.button>
          </div>
        </div>
      </motion.div>
    </div>
  );
}
