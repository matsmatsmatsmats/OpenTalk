import {Music, Pause, Play, Volume2, VolumeX} from 'lucide-react';
import {useEffect, useRef, useState} from 'react';
import {getFileExtension} from '../../utils/fileTypes.ts';
import {tr, useLanguage} from '../../i18n/index.tsx';

interface AudioVisualizerProps {
  url: string;
  fileName: string;
}

function formatAudioTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return '0:00';
  }
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function AudioVisualizer({url, fileName}: AudioVisualizerProps) {
  const ext = getFileExtension(fileName || url);
  const isMidi = ext === '.mid' || ext === '.midi';

  if (isMidi) {
    return <MidiVisualizer url={url} fileName={fileName} />;
  }

  return <WebAudioSpectrumVisualizer url={url} fileName={fileName} />;
}

function WebAudioSpectrumVisualizer({url, fileName}: AudioVisualizerProps) {
  const {t} = useLanguage();
  const audioRef = useRef<HTMLAudioElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const sourceRef = useRef<MediaElementAudioSourceNode | null>(null);
  const rafRef = useRef<number>(0);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [muted, setMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [loadError, setLoadError] = useState<string | null>(null);

  const setupAudioGraph = () => {
    const audio = audioRef.current;
    if (!audio || audioCtxRef.current) {
      return;
    }
    try {
      const AudioCtx = window.AudioContext || (window as unknown as {webkitAudioContext: typeof AudioContext}).webkitAudioContext;
      const ctx = new AudioCtx();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.82;
      const source = ctx.createMediaElementSource(audio);
      source.connect(analyser);
      analyser.connect(ctx.destination);
      audioCtxRef.current = ctx;
      analyserRef.current = analyser;
      sourceRef.current = source;
    } catch {
      // Fallback gracefully to idle visualizer if Web Audio graph unavailable
    }
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }
    const ctx2d = canvas.getContext('2d');
    if (!ctx2d) {
      return;
    }

    let cancelled = false;
    const freqData = new Uint8Array(64);
    const waveData = new Uint8Array(128);

    const drawFrame = () => {
      if (cancelled) {
        return;
      }
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const targetW = Math.max(Math.floor(rect.width * dpr), 300);
      const targetH = Math.max(Math.floor(rect.height * dpr), 180);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const w = canvas.width;
      const h = canvas.height;
      ctx2d.clearRect(0, 0, w, h);

      const analyser = analyserRef.current;
      if (analyser && isPlaying) {
        analyser.getByteFrequencyData(freqData);
        analyser.getByteTimeDomainData(waveData);
      } else {
        freqData.fill(0);
        waveData.fill(128);
      }

      // Draw symmetric spectrum bars
      const barCount = 48;
      const totalGap = w * 0.14;
      const barW = Math.max(2, (w - totalGap) / barCount);
      const step = (w - barW * barCount) / (barCount + 1);
      const midY = h * 0.5;

      for (let i = 0; i < barCount; i++) {
        const val = freqData[i] / 255;
        const barH = Math.max(4 * dpr, val * h * 0.38);
        const x = step + i * (barW + step);
        ctx2d.fillStyle = `rgba(255, 255, 255, ${0.18 + val * 0.78})`;
        ctx2d.beginPath();
        ctx2d.roundRect(x, midY - barH, barW, barH * 2, barW / 2);
        ctx2d.fill();
      }

      // Draw waveform overlay
      ctx2d.strokeStyle = 'rgba(255, 255, 255, 0.45)';
      ctx2d.lineWidth = Math.max(1.5, 1.5 * dpr);
      ctx2d.beginPath();
      for (let i = 0; i < waveData.length; i++) {
        const x = (i / (waveData.length - 1)) * w;
        const v = (waveData[i] - 128) / 128;
        const y = midY + v * h * 0.25;
        if (i === 0) {
          ctx2d.moveTo(x, y);
        } else {
          ctx2d.lineTo(x, y);
        }
      }
      ctx2d.stroke();

      rafRef.current = requestAnimationFrame(drawFrame);
    };

    rafRef.current = requestAnimationFrame(drawFrame);
    return () => {
      cancelled = true;
      cancelAnimationFrame(rafRef.current);
    };
  }, [isPlaying]);

  useEffect(() => {
    return () => {
      cancelAnimationFrame(rafRef.current);
      sourceRef.current?.disconnect();
      analyserRef.current?.disconnect();
      void audioCtxRef.current?.close().catch(() => {});
    };
  }, []);

  const togglePlay = async () => {
    const audio = audioRef.current;
    if (!audio) {
      return;
    }
    setupAudioGraph();
    if (audioCtxRef.current && audioCtxRef.current.state === 'suspended') {
      await audioCtxRef.current.resume().catch(() => {});
    }
    if (audio.paused) {
      await audio.play().catch(() =>
        setLoadError(
          t(
            'Dit audioformaat wordt niet door je browser ondersteund.',
            'This audio format is not supported by your browser.',
          ),
        ),
      );
    } else {
      audio.pause();
    }
  };

  const progress = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className="w-full max-w-2xl rounded-3xl border border-neutral-800 bg-neutral-950 p-6 sm:p-8 flex flex-col gap-6"
    >
      <audio
        ref={audioRef}
        src={url}
        crossOrigin="anonymous"
        muted={muted}
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onEnded={() => setIsPlaying(false)}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => {
          setDuration(e.currentTarget.duration);
          setLoadError(null);
        }}
        onError={() =>
          setLoadError(
            t(
              'Dit audioformaat kon niet worden afgespeeld in de browser.',
              'This audio format could not be played in the browser.',
            ),
          )
        }
      />

      <div className="flex items-center gap-3">
        <div className="w-11 h-11 rounded-2xl bg-neutral-900 border border-neutral-800 flex items-center justify-center shrink-0">
          <Music className="w-5 h-5 text-white" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-white truncate">{fileName}</p>
          <p className="text-xs text-neutral-500">
            {t('Live audio-spectrum visualizer', 'Live audio spectrum visualizer')}
          </p>
        </div>
      </div>

      <div className="relative h-52 rounded-2xl bg-black border border-neutral-900 overflow-hidden">
        <canvas ref={canvasRef} className="w-full h-full block" />
        {loadError && (
          <div className="absolute inset-0 bg-black/85 flex items-center justify-center p-4 text-center text-xs text-neutral-400">
            {loadError}
          </div>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <div
          onClick={(e) => {
            const audio = audioRef.current;
            if (!audio || !duration) {
              return;
            }
            const rect = e.currentTarget.getBoundingClientRect();
            const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
            audio.currentTime = ratio * duration;
          }}
          className="h-2 rounded-full bg-neutral-900 cursor-pointer overflow-hidden"
        >
          <div className="h-full bg-white transition-[width] duration-75" style={{width: `${progress}%`}} />
        </div>
        <div className="flex items-center justify-between text-[11px] text-neutral-500 tabular-nums">
          <span>{formatAudioTime(currentTime)}</span>
          <span>{formatAudioTime(duration)}</span>
        </div>
      </div>

      <div className="flex items-center justify-between gap-4">
        <button
          type="button"
          onClick={() => setMuted((m) => !m)}
          aria-label={muted ? t('Geluid aan', 'Unmute') : t('Dempen', 'Mute')}
          className="w-10 h-10 rounded-full bg-neutral-900 hover:bg-neutral-800 text-neutral-300 hover:text-white flex items-center justify-center transition-colors"
        >
          {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
        </button>

        <button
          type="button"
          onClick={() => void togglePlay()}
          className="w-14 h-14 rounded-full bg-white text-black hover:bg-neutral-200 flex items-center justify-center transition-colors"
          aria-label={isPlaying ? t('Pauzeren', 'Pause') : t('Afspelen', 'Play')}
        >
          {isPlaying ? <Pause className="w-6 h-6" /> : <Play className="w-6 h-6 ml-0.5 fill-black" />}
        </button>

        <button
          type="button"
          onClick={() => {
            const rates = [0.75, 1, 1.25, 1.5, 2];
            const next = rates[(rates.indexOf(playbackRate) + 1) % rates.length];
            setPlaybackRate(next);
            if (audioRef.current) {
              audioRef.current.playbackRate = next;
            }
          }}
          className="min-w-[44px] h-10 px-2.5 rounded-full bg-neutral-900 hover:bg-neutral-800 text-xs font-semibold text-neutral-300 hover:text-white tabular-nums transition-colors"
        >
          {playbackRate}x
        </button>
      </div>
    </div>
  );
}

interface MidiSummary {
  format: number;
  tracks: number;
  division: number;
  notes: {tick: number; pitch: number; velocity: number}[];
}

function parseBasicMidi(buffer: ArrayBuffer): MidiSummary {
  const view = new DataView(buffer);
  const magic = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3));
  if (magic !== 'MThd' || buffer.byteLength < 14) {
    throw new Error(tr('Geen geldig MIDI-bestand.', 'Not a valid MIDI file.'));
  }
  const format = view.getUint16(8);
  const tracks = view.getUint16(10);
  const division = view.getUint16(12);
  const notes: {tick: number; pitch: number; velocity: number}[] = [];

  let offset = 14;
  while (offset + 8 <= buffer.byteLength) {
    const chunkId = String.fromCharCode(
      view.getUint8(offset),
      view.getUint8(offset + 1),
      view.getUint8(offset + 2),
      view.getUint8(offset + 3),
    );
    const chunkLen = view.getUint32(offset + 4);
    offset += 8;
    const chunkEnd = Math.min(buffer.byteLength, offset + chunkLen);

    if (chunkId === 'MTrk') {
      let tick = 0;
      let runningStatus = 0;
      let p = offset;
      while (p < chunkEnd) {
        let delta = 0;
        while (p < chunkEnd) {
          const b = view.getUint8(p++);
          delta = (delta << 7) | (b & 0x7f);
          if ((b & 0x80) === 0) break;
        }
        tick += delta;
        if (p >= chunkEnd) break;
        let status = view.getUint8(p);
        if (status < 0x80) {
          status = runningStatus;
        } else {
          p++;
          if (status < 0xf0) runningStatus = status;
        }
        const type = status & 0xf0;
        if (type === 0x90 && p + 1 < chunkEnd) {
          const pitch = view.getUint8(p++);
          const velocity = view.getUint8(p++);
          if (velocity > 0 && notes.length < 4000) {
            notes.push({tick, pitch, velocity});
          }
        } else if (type === 0x80 || type === 0xa0 || type === 0xb0 || type === 0xe0) {
          p += 2;
        } else if (type === 0xc0 || type === 0xd0) {
          p += 1;
        } else if (status === 0xff && p + 1 < chunkEnd) {
          p++; // meta type
          let len = 0;
          while (p < chunkEnd) {
            const b = view.getUint8(p++);
            len = (len << 7) | (b & 0x7f);
            if ((b & 0x80) === 0) break;
          }
          p += len;
        } else if (status === 0xf0 || status === 0xf7) {
          let len = 0;
          while (p < chunkEnd) {
            const b = view.getUint8(p++);
            len = (len << 7) | (b & 0x7f);
            if ((b & 0x80) === 0) break;
          }
          p += len;
        } else {
          break;
        }
      }
    }
    offset = chunkEnd;
  }

  return {format, tracks, division, notes};
}

function MidiVisualizer({url, fileName}: AudioVisualizerProps) {
  const {t} = useLanguage();
  const [summary, setSummary] = useState<MidiSummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(url)
      .then((res) => res.arrayBuffer())
      .then((buf) => {
        if (!cancelled) {
          setSummary(parseBasicMidi(buf));
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError(tr('Kon MIDI-noten niet inlezen.', 'Could not read MIDI notes.'));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [url]);

  const maxTick = summary?.notes.reduce((m, n) => Math.max(m, n.tick), 1) || 1;

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className="w-full max-w-3xl rounded-3xl border border-neutral-800 bg-neutral-950 p-6 sm:p-8 flex flex-col gap-5"
    >
      <div className="flex items-center justify-between gap-4">
        <div>
          <p className="text-sm font-semibold text-white truncate">{fileName}</p>
          <p className="text-xs text-neutral-500">
            {t('MIDI Pianorol Visualisatie', 'MIDI Piano Roll Visualization')}
          </p>
        </div>
        {summary && (
          <span className="text-xs text-neutral-400 tabular-nums">
            {t(
              `${summary.tracks} tracks · ${summary.notes.length} noten`,
              `${summary.tracks} tracks · ${summary.notes.length} notes`,
            )}
          </span>
        )}
      </div>

      <div className="h-64 rounded-2xl bg-black border border-neutral-900 overflow-hidden p-3">
        {error ? (
          <div className="h-full flex items-center justify-center text-xs text-neutral-500">{error}</div>
        ) : !summary ? (
          <div className="h-full flex items-center justify-center text-xs text-neutral-500">
            {t('MIDI laden...', 'Loading MIDI...')}
          </div>
        ) : (
          <svg viewBox="0 0 1000 256" preserveAspectRatio="none" className="w-full h-full">
            {summary.notes.map((n, idx) => {
              const x = (n.tick / maxTick) * 980;
              const y = 250 - (n.pitch / 127) * 240;
              const opacity = Math.min(1, 0.35 + n.velocity / 127);
              return (
                <rect
                  key={idx}
                  x={x}
                  y={y}
                  width={Math.max(4, 980 / Math.max(40, summary.notes.length / 4))}
                  height={4}
                  rx={1}
                  fill="#ffffff"
                  fillOpacity={opacity}
                />
              );
            })}
          </svg>
        )}
      </div>
    </div>
  );
}
