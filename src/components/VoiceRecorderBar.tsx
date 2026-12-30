import {ArrowUp, Pause, Play, Square, Trash2} from 'lucide-react';
import {AnimatePresence, motion} from 'motion/react';
import {type PointerEvent as ReactPointerEvent, useCallback, useEffect, useRef, useState} from 'react';
import {tr, useLanguage} from '../i18n/index.tsx';
import {
  downsampleWaveform,
  formatAudioDuration,
  seedWaveformCache,
} from '../utils/audioWaveform.ts';
import {TRANSITION_MICRO_CONTROL, TRANSITION_VIEW_CROSSFADE} from '../utils/motionPresets.ts';

interface VoiceRecorderBarProps {
  onCancel: () => void;
  onSendAudioFile: (file: File) => void;
  onError: (message: string) => void;
}

interface RecordedAudioPreview {
  file: File;
  previewUrl: string;
  duration: number;
  peaks: number[];
}

const LIVE_BAR_COUNT = 28;
const REVIEW_BAR_COUNT = 32;
const MAX_RECORDING_SECONDS = 300;

function pickSupportedAudioConfig(): {mimeType: string; ext: string; cleanMime: string} {
  if (typeof MediaRecorder === 'undefined') {
    return {mimeType: '', ext: '.weba', cleanMime: 'audio/webm'};
  }
  const candidates: Array<{mimeType: string; ext: string; cleanMime: string}> = [
    {mimeType: 'audio/webm;codecs=opus', ext: '.weba', cleanMime: 'audio/webm'},
    {mimeType: 'audio/webm', ext: '.weba', cleanMime: 'audio/webm'},
    {mimeType: 'audio/ogg;codecs=opus', ext: '.ogg', cleanMime: 'audio/ogg'},
    {mimeType: 'audio/ogg', ext: '.ogg', cleanMime: 'audio/ogg'},
    {mimeType: 'audio/mp4', ext: '.m4a', cleanMime: 'audio/mp4'},
  ];
  for (const candidate of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(candidate.mimeType)) {
        return candidate;
      }
    } catch {
      // Ignore probe failure
    }
  }
  return {mimeType: '', ext: '.weba', cleanMime: 'audio/webm'};
}

function resolveRecordedAudioMeta(
  rawMime: string,
  fallbackConfig: {ext: string; cleanMime: string},
): {ext: string; cleanMime: string} {
  const base = (rawMime || '').split(';')[0].trim().toLowerCase();
  if (base === 'audio/ogg' || base === 'application/ogg') {
    return {ext: '.ogg', cleanMime: 'audio/ogg'};
  }
  if (base === 'audio/mp4' || base === 'audio/x-m4a' || base === 'audio/aac') {
    return {ext: '.m4a', cleanMime: 'audio/mp4'};
  }
  if (base === 'audio/wav' || base === 'audio/wave' || base === 'audio/x-wav') {
    return {ext: '.wav', cleanMime: 'audio/wav'};
  }
  if (base === 'audio/mpeg') {
    return {ext: '.mp3', cleanMime: 'audio/mpeg'};
  }
  if (base === 'audio/webm' || base === 'video/webm') {
    return {ext: '.weba', cleanMime: 'audio/webm'};
  }
  return fallbackConfig;
}

function mapMicErrorMessage(err: unknown): string {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
    return tr(
      'Spraakopname wordt niet ondersteund in deze browser.',
      'Voice recording is not supported in this browser.',
    );
  }
  const name = err instanceof Error ? err.name : '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return tr(
      'Microfoontoegang is geweigerd. Sta toegang tot je microfoon toe in de browserinstellingen.',
      'Microphone access was denied. Allow microphone access in your browser settings.',
    );
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return tr(
      'Er is geen microfoon gevonden op dit apparaat.',
      'No microphone was found on this device.',
    );
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return tr(
      'De microfoon is al in gebruik door een andere app of tab.',
      'The microphone is already in use by another app or tab.',
    );
  }
  return tr(
    'Kon de microfoon niet starten. Probeer het opnieuw.',
    'Could not start the microphone. Please try again.',
  );
}

export function VoiceRecorderBar({
  onCancel,
  onSendAudioFile,
  onError,
}: VoiceRecorderBarProps) {
  const {t} = useLanguage();
  const [phase, setPhase] = useState<'starting' | 'recording' | 'review'>('starting');
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [liveBars, setLiveBars] = useState<number[]>(() =>
    new Array(LIVE_BAR_COUNT).fill(0.16),
  );
  const [reviewData, setReviewData] = useState<RecordedAudioPreview | null>(null);
  const [isPlayingPreview, setIsPlayingPreview] = useState(false);
  const [previewTime, setPreviewTime] = useState(0);

  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const samplesRef = useRef<number[]>([]);
  const rafMeterRef = useRef<number>(0);
  const timerIntervalRef = useRef<number | null>(null);
  const startedAtRef = useRef<number>(0);
  const discardRef = useRef(false);
  const previewUrlRef = useRef<string | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement>(null);
  const previewWaveRef = useRef<HTMLDivElement>(null);
  const previewRafRef = useRef<number>(0);
  const isScrubbingRef = useRef(false);
  const onCancelRef = useRef(onCancel);
  const onErrorRef = useRef(onError);
  onCancelRef.current = onCancel;
  onErrorRef.current = onError;

  const stopHardware = useCallback(() => {
    cancelAnimationFrame(rafMeterRef.current);
    if (timerIntervalRef.current !== null) {
      window.clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
    const stream = streamRef.current;
    if (stream) {
      for (const track of stream.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
  }, []);

  const stopRecordingToReview = useCallback(() => {
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      discardRef.current = false;
      try {
        recorder.stop();
      } catch {
        stopHardware();
      }
    }
  }, [stopHardware]);

  useEffect(() => {
    let cancelled = false;

    const start = async () => {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
        onErrorRef.current(
          tr(
            'Spraakopname wordt niet ondersteund in deze browser.',
            'Voice recording is not supported in this browser.',
          ),
        );
        onCancelRef.current();
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        if (cancelled) {
          for (const track of stream.getTracks()) {
            track.stop();
          }
          return;
        }
        streamRef.current = stream;

        const config = pickSupportedAudioConfig();
        const recorder = config.mimeType
          ? new MediaRecorder(stream, {mimeType: config.mimeType})
          : new MediaRecorder(stream);

        recorderRef.current = recorder;
        chunksRef.current = [];
        samplesRef.current = [];
        discardRef.current = false;

        recorder.ondataavailable = (event) => {
          if (event.data && event.data.size > 0) {
            chunksRef.current.push(event.data);
          }
        };

        recorder.onstop = () => {
          const elapsed = Math.max(0.4, (Date.now() - startedAtRef.current) / 1000);
          stopHardware();
          if (discardRef.current || cancelled) {
            chunksRef.current = [];
            return;
          }
          const rawMime = recorder.mimeType || chunksRef.current[0]?.type || config.cleanMime;
          const resolved = resolveRecordedAudioMeta(rawMime, {
            ext: config.ext,
            cleanMime: config.cleanMime,
          });
          const blob = new Blob(chunksRef.current, {type: resolved.cleanMime});
          chunksRef.current = [];
          if (blob.size === 0) {
            onErrorRef.current(
              tr('Opname was leeg. Probeer het opnieuw.', 'Recording was empty. Please try again.'),
            );
            onCancelRef.current();
            return;
          }

          const fileName = `Voice-message-${Date.now()}${resolved.ext}`;
          const file = new File([blob], fileName, {type: resolved.cleanMime});
          const previewUrl = URL.createObjectURL(file);
          previewUrlRef.current = previewUrl;
          const peaks = downsampleWaveform(samplesRef.current, REVIEW_BAR_COUNT);
          seedWaveformCache(previewUrl, peaks, elapsed);
          setReviewData({
            file,
            previewUrl,
            duration: elapsed,
            peaks,
          });
          setPreviewTime(0);
          setPhase('review');
        };

        // Live audio level meter
        try {
          const AudioCtx =
            window.AudioContext ||
            (window as unknown as {webkitAudioContext: typeof AudioContext}).webkitAudioContext;
          const ctx = new AudioCtx();
          audioCtxRef.current = ctx;
          const source = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 128;
          analyser.smoothingTimeConstant = 0.65;
          source.connect(analyser);
          const data = new Uint8Array(analyser.fftSize);
          let lastSamplePush = 0;

          const drawMeter = (now: number) => {
            if (cancelled) {
              return;
            }
            analyser.getByteTimeDomainData(data);
            let sumSq = 0;
            for (let i = 0; i < data.length; i += 1) {
              const norm = (data[i] - 128) / 128;
              sumSq += norm * norm;
            }
            const rms = Math.sqrt(sumSq / data.length);
            const level = Math.min(1, Math.max(0.16, 0.16 + Math.pow(rms * 3.2, 0.72) * 0.84));

            if (now - lastSamplePush >= 55) {
              lastSamplePush = now;
              samplesRef.current.push(level);
              setLiveBars((prev) => [...prev.slice(1), level]);
            }
            rafMeterRef.current = requestAnimationFrame(drawMeter);
          };
          rafMeterRef.current = requestAnimationFrame(drawMeter);
        } catch {
          // Live meter optional; recording still proceeds cleanly
        }

        startedAtRef.current = Date.now();
        setElapsedSeconds(0);
        setPhase('recording');
        recorder.start(200);

        timerIntervalRef.current = window.setInterval(() => {
          const secs = Math.floor((Date.now() - startedAtRef.current) / 1000);
          setElapsedSeconds(secs);
          if (secs >= MAX_RECORDING_SECONDS) {
            stopRecordingToReview();
          }
        }, 200);
      } catch (err) {
        stopHardware();
        if (!cancelled) {
          onErrorRef.current(mapMicErrorMessage(err));
          onCancelRef.current();
        }
      }
    };

    void start();

    return () => {
      cancelled = true;
      discardRef.current = true;
      const recorder = recorderRef.current;
      if (recorder && recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch {
          // Ignore stop errors on unmount
        }
      }
      stopHardware();
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
    };
  }, [stopHardware, stopRecordingToReview]);

  useEffect(() => {
    if (!isPlayingPreview) {
      cancelAnimationFrame(previewRafRef.current);
      return;
    }
    const tick = () => {
      const audio = previewAudioRef.current;
      if (audio) {
        setPreviewTime(audio.currentTime);
      }
      previewRafRef.current = requestAnimationFrame(tick);
    };
    previewRafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(previewRafRef.current);
  }, [isPlayingPreview]);

  const handleDiscard = () => {
    discardRef.current = true;
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {
        // Ignore
      }
    }
    stopHardware();
    if (previewAudioRef.current && !previewAudioRef.current.paused) {
      previewAudioRef.current.pause();
    }
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    onCancel();
  };

  const handleTogglePreviewPlay = async () => {
    const audio = previewAudioRef.current;
    if (!audio || !reviewData) {
      return;
    }
    if (audio.paused) {
      try {
        await audio.play();
      } catch {
        onError(tr('Kon de opname niet afspelen.', 'Could not play the recording.'));
      }
    } else {
      audio.pause();
    }
  };

  const handleSend = () => {
    if (!reviewData) {
      return;
    }
    if (previewAudioRef.current && !previewAudioRef.current.paused) {
      previewAudioRef.current.pause();
    }
    const fileToSend = reviewData.file;
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    onSendAudioFile(fileToSend);
  };

  const seekReviewAtClientX = (clientX: number) => {
    const audio = previewAudioRef.current;
    const wave = previewWaveRef.current;
    if (!audio || !wave || !reviewData) {
      return;
    }
    const effectiveDuration =
      Number.isFinite(audio.duration) && audio.duration > 0
        ? audio.duration
        : reviewData.duration;
    if (!effectiveDuration || !Number.isFinite(effectiveDuration)) {
      return;
    }
    const rect = wave.getBoundingClientRect();
    if (rect.width <= 0) {
      return;
    }
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    const nextTime = ratio * effectiveDuration;
    audio.currentTime = nextTime;
    setPreviewTime(nextTime);
  };

  const handlePreviewWaveDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    isScrubbingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    seekReviewAtClientX(e.clientX);
  };

  const handlePreviewWaveMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!isScrubbingRef.current) {
      return;
    }
    seekReviewAtClientX(e.clientX);
  };

  const handlePreviewWaveUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!isScrubbingRef.current) {
      return;
    }
    isScrubbingRef.current = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        handleDiscard();
      } else if (phase === 'review' && e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        handleSend();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const resolvedReviewDuration = reviewData
    ? Number.isFinite(previewAudioRef.current?.duration) &&
      (previewAudioRef.current?.duration ?? 0) > 0
      ? previewAudioRef.current!.duration
      : reviewData.duration
    : 0;
  const reviewProgress =
    resolvedReviewDuration > 0
      ? Math.min(1, Math.max(0, previewTime / resolvedReviewDuration))
      : 0;

  return (
    <motion.div
      initial={{opacity: 0, scale: 0.985}}
      animate={{opacity: 1, scale: 1}}
      exit={{opacity: 0, scale: 0.985}}
      transition={TRANSITION_VIEW_CROSSFADE}
      className="flex-1 min-w-0 flex items-center gap-1.5 sm:gap-2.5"
    >
      <motion.button
        type="button"
        whileTap={{scale: 0.9}}
        transition={TRANSITION_MICRO_CONTROL}
        onClick={handleDiscard}
        aria-label={t('Opname verwijderen', 'Delete recording')}
        title={t('Verwijderen', 'Delete')}
        className="h-10 w-10 sm:h-[44px] sm:w-[44px] rounded-full flex items-center justify-center text-neutral-400 hover:text-red-400 hover:bg-red-500/10 transition-colors duration-150 shrink-0"
      >
        <Trash2 className="w-4 h-4 sm:w-[18px] sm:h-[18px]" />
      </motion.button>

      <AnimatePresence mode="wait" initial={false}>
        {phase !== 'review' ? (
          <motion.div
            key="recording-phase"
            initial={{opacity: 0, y: 4}}
            animate={{opacity: 1, y: 0}}
            exit={{opacity: 0, y: -4}}
            transition={TRANSITION_MICRO_CONTROL}
            className="flex-1 min-w-0 flex items-center gap-2.5 sm:gap-3 px-1.5 sm:px-2"
          >
            <div className="flex items-center gap-2 shrink-0">
              <span
                className="w-2 h-2 rounded-full bg-red-500 animate-pulse shrink-0"
                aria-hidden="true"
              />
              <span className="text-xs sm:text-sm font-semibold text-white tabular-nums min-w-[38px]">
                {phase === 'starting' ? '0:00' : formatAudioDuration(elapsedSeconds)}
              </span>
            </div>

            <div
              className="flex-1 min-w-0 h-8 flex items-center gap-[2.5px] overflow-hidden"
              aria-label={t('Live geluidsgolf', 'Live waveform')}
            >
              {liveBars.map((level, i) => (
                <div
                  key={i}
                  className="flex-1 min-w-[2px] rounded-full bg-white/85 transition-[height] duration-75"
                  style={{height: `${Math.round(level * 100)}%`}}
                />
              ))}
            </div>
          </motion.div>
        ) : (
          <motion.div
            key="review-phase"
            initial={{opacity: 0, y: 4}}
            animate={{opacity: 1, y: 0}}
            exit={{opacity: 0, y: -4}}
            transition={TRANSITION_MICRO_CONTROL}
            className="flex-1 min-w-0 flex items-center gap-2 sm:gap-2.5 px-1"
          >
            {reviewData && (
              <audio
                ref={previewAudioRef}
                src={reviewData.previewUrl}
                preload="metadata"
                onPlay={() => setIsPlayingPreview(true)}
                onPause={() => setIsPlayingPreview(false)}
                onEnded={() => {
                  setIsPlayingPreview(false);
                  setPreviewTime(0);
                }}
              />
            )}

            <motion.button
              type="button"
              whileTap={{scale: 0.9}}
              transition={TRANSITION_MICRO_CONTROL}
              onClick={() => void handleTogglePreviewPlay()}
              aria-label={
                isPlayingPreview
                  ? t('Voorbeluistering pauzeren', 'Pause preview')
                  : t('Opname beluisteren', 'Play recording')
              }
              title={isPlayingPreview ? t('Pauzeren', 'Pause') : t('Beluisteren', 'Listen')}
              className="w-9 h-9 rounded-full bg-neutral-800 hover:bg-neutral-700 text-white flex items-center justify-center shrink-0 transition-colors"
            >
              {isPlayingPreview ? (
                <Pause className="w-4 h-4 fill-current" />
              ) : (
                <Play className="w-4 h-4 fill-current ml-0.5" />
              )}
            </motion.button>

            <div
              ref={previewWaveRef}
              role="slider"
              tabIndex={0}
              aria-label={t('Opname terugluisteren', 'Scrub recording')}
              aria-valuemin={0}
              aria-valuemax={Math.round(resolvedReviewDuration)}
              aria-valuenow={Math.round(previewTime)}
              onPointerDown={handlePreviewWaveDown}
              onPointerMove={handlePreviewWaveMove}
              onPointerUp={handlePreviewWaveUp}
              onPointerCancel={handlePreviewWaveUp}
              className="flex-1 min-w-0 h-8 flex items-center gap-[2.5px] cursor-pointer touch-none py-1"
            >
              {(reviewData?.peaks ?? []).map((peak, i, arr) => {
                const barPos = (i + 0.5) / arr.length;
                const isPlayed = reviewProgress > 0 && barPos <= reviewProgress;
                return (
                  <div
                    key={i}
                    className={`flex-1 min-w-[2px] rounded-full transition-colors duration-75 ${
                      isPlayed ? 'bg-white' : 'bg-neutral-600'
                    }`}
                    style={{height: `${Math.round(peak * 100)}%`}}
                  />
                );
              })}
            </div>

            <span className="text-[11px] sm:text-xs font-medium text-neutral-300 tabular-nums shrink-0">
              {isPlayingPreview || previewTime > 0
                ? formatAudioDuration(previewTime)
                : formatAudioDuration(resolvedReviewDuration)}
            </span>
          </motion.div>
        )}
      </AnimatePresence>

      {phase !== 'review' ? (
        <motion.button
          type="button"
          whileTap={{scale: 0.9}}
          transition={TRANSITION_MICRO_CONTROL}
          onClick={stopRecordingToReview}
          disabled={phase === 'starting'}
          aria-label={t('Opname stoppen en beluisteren', 'Stop and preview recording')}
          title={t('Stoppen & beluisteren', 'Stop & preview')}
          className="h-10 w-10 sm:h-[44px] sm:w-[44px] rounded-full bg-white text-black hover:bg-neutral-200 disabled:bg-neutral-800 disabled:text-neutral-600 flex items-center justify-center transition-colors duration-150 shrink-0"
        >
          <Square className="w-3.5 h-3.5 fill-current" />
        </motion.button>
      ) : (
        <motion.button
          type="button"
          whileTap={{scale: 0.9}}
          initial={{scale: 0.88, opacity: 0}}
          animate={{scale: 1, opacity: 1}}
          transition={TRANSITION_MICRO_CONTROL}
          onClick={handleSend}
          aria-label={t('Audiobericht versturen', 'Send voice message')}
          title={t('Verstuur audiobericht', 'Send voice message')}
          className="h-10 w-10 sm:h-[44px] sm:w-[44px] rounded-full bg-white text-black hover:bg-neutral-200 flex items-center justify-center transition-colors duration-150 shrink-0"
        >
          <ArrowUp className="w-5 h-5" />
        </motion.button>
      )}
    </motion.div>
  );
}
