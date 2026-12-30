export type VoiceEffectId = 'none' | 'deep' | 'helium' | 'robot' | 'echo' | 'radio';

export type SoundboardEffectId =
  | 'applause'
  | 'success'
  | 'bell'
  | 'drumroll'
  | 'fanfare'
  | 'laugh'
  | 'crickets'
  | 'trombone'
  | 'buzzer';

export interface VoiceEffectOption {
  id: VoiceEffectId;
  label: string;
  labelEn: string;
}

export interface SoundboardEffectOption {
  id: SoundboardEffectId;
  label: string;
  labelEn: string;
  src: string;
}

export const VOICE_EFFECTS: VoiceEffectOption[] = [
  {id: 'none', label: 'Normaal', labelEn: 'Normal'},
  {id: 'deep', label: 'Diepe stem', labelEn: 'Deep voice'},
  {id: 'helium', label: 'Helium', labelEn: 'Helium'},
  {id: 'robot', label: 'Robot', labelEn: 'Robot'},
  {id: 'echo', label: 'Echo', labelEn: 'Echo'},
  {id: 'radio', label: 'Walkietalkie', labelEn: 'Walkie-talkie'},
];

export const SOUNDBOARD_EFFECTS: SoundboardEffectOption[] = [
  {id: 'applause', label: 'Applaus', labelEn: 'Applause', src: '/sounds/applause.mp3'},
  {id: 'success', label: 'Akkoord', labelEn: 'Success chime', src: '/sounds/success.mp3'},
  {id: 'bell', label: 'Belletje', labelEn: 'Bell', src: '/sounds/bell.mp3'},
  {id: 'drumroll', label: 'Tromgeroffel', labelEn: 'Drumroll', src: '/sounds/drumroll.mp3'},
  {id: 'fanfare', label: 'Fanfare', labelEn: 'Fanfare', src: '/sounds/fanfare.mp3'},
  {id: 'laugh', label: 'Gelach', labelEn: 'Laugh', src: '/sounds/laugh.mp3'},
  {id: 'crickets', label: 'Krekels', labelEn: 'Crickets', src: '/sounds/crickets.mp3'},
  {id: 'trombone', label: 'Helaas', labelEn: 'Sad trombone', src: '/sounds/trombone.mp3'},
  {id: 'buzzer', label: 'Zoemer', labelEn: 'Buzzer', src: '/sounds/buzzer.mp3'},
];

const SOUNDBOARD_SRC_BY_ID: Record<SoundboardEffectId, string> = {
  applause: '/sounds/applause.mp3',
  success: '/sounds/success.mp3',
  bell: '/sounds/bell.mp3',
  drumroll: '/sounds/drumroll.mp3',
  fanfare: '/sounds/fanfare.mp3',
  laugh: '/sounds/laugh.mp3',
  crickets: '/sounds/crickets.mp3',
  trombone: '/sounds/trombone.mp3',
  buzzer: '/sounds/buzzer.mp3',
};

const rawAudioBytesCache = new Map<SoundboardEffectId, ArrayBuffer>();
const rawAudioFetchPromises = new Map<SoundboardEffectId, Promise<ArrayBuffer | null>>();

async function loadSoundboardAudioBytes(effect: SoundboardEffectId): Promise<ArrayBuffer | null> {
  const cached = rawAudioBytesCache.get(effect);
  if (cached) {
    return cached.slice(0);
  }
  let inflight = rawAudioFetchPromises.get(effect);
  if (!inflight) {
    const src = SOUNDBOARD_SRC_BY_ID[effect];
    inflight = fetch(src)
      .then(async (res) => {
        if (!res.ok) {
          return null;
        }
        const buf = await res.arrayBuffer();
        rawAudioBytesCache.set(effect, buf);
        return buf;
      })
      .catch(() => null)
      .finally(() => {
        rawAudioFetchPromises.delete(effect);
      });
    rawAudioFetchPromises.set(effect, inflight);
  }
  const result = await inflight;
  return result ? result.slice(0) : null;
}

export interface CallAudioProcessor {
  outgoingTrack: MediaStreamTrack | null;
  setMicTrack: (track: MediaStreamTrack | null) => void;
  setScreenAudioTrack: (track: MediaStreamTrack | null) => void;
  setMicMuted: (muted: boolean) => void;
  setVoiceEffect: (effect: VoiceEffectId) => void;
  setMonitorVoice: (enabled: boolean) => void;
  playSoundboardEffect: (effect: SoundboardEffectId) => void;
  dispose: () => void;
}

function makeDistortionCurve(amount: number): Float32Array<ArrayBuffer> {
  const samples = 1024;
  const buffer = new ArrayBuffer(samples * Float32Array.BYTES_PER_ELEMENT);
  const curve = new Float32Array(buffer) as Float32Array<ArrayBuffer>;
  const deg = Math.PI / 180;
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    curve[i] = ((3 + amount) * x * 20 * deg) / (Math.PI + amount * Math.abs(x));
  }
  return curve;
}

function createPitchShiftChain(
  ctx: AudioContext,
  input: AudioNode,
  output: AudioNode,
  pitchFactor: number,
): () => void {
  const cleanupNodes: Array<() => void> = [];
  const windowSec = 0.085;
  const baseDelaySec = 0.005;
  const maxSweepSec = Math.abs(1 - pitchFactor) * windowSec;
  const maxDelayNeeded = Math.max(0.15, baseDelaySec + maxSweepSec + 0.03);
  const periodSec = windowSec;
  const sampleCount = Math.max(256, Math.round(ctx.sampleRate * periodSec));

  const createPhaseBuffers = (phaseOffsetRatio: number) => {
    const delayBuf = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const gainBuf = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const delayData = delayBuf.getChannelData(0);
    const gainData = gainBuf.getChannelData(0);

    for (let i = 0; i < sampleCount; i++) {
      const u = ((i / sampleCount) + phaseOffsetRatio) % 1;
      // Smooth sawtooth delay sweep; Hann(u) = sin^2(pi * u) smoothly mutes wrap discontinuity
      // and Hann(u) + Hann((u + 0.5) % 1) === 1 at every sample.
      const sweep =
        pitchFactor < 1
          ? baseDelaySec + u * (1 - pitchFactor) * windowSec
          : baseDelaySec + (1 - u) * (pitchFactor - 1) * windowSec;
      delayData[i] = sweep;
      const hann = Math.sin(Math.PI * u);
      gainData[i] = hann * hann;
    }
    return {delayBuf, gainBuf};
  };

  const phases = [0, 0.5];
  for (const phase of phases) {
    const {delayBuf, gainBuf} = createPhaseBuffers(phase);
    const delayNode = ctx.createDelay(maxDelayNeeded);
    delayNode.delayTime.value = 0;

    const wetGain = ctx.createGain();
    wetGain.gain.value = 0;

    const delaySrc = ctx.createBufferSource();
    delaySrc.buffer = delayBuf;
    delaySrc.loop = true;

    const gainSrc = ctx.createBufferSource();
    gainSrc.buffer = gainBuf;
    gainSrc.loop = true;

    delaySrc.connect(delayNode.delayTime);
    gainSrc.connect(wetGain.gain);

    input.connect(delayNode);
    delayNode.connect(wetGain);
    wetGain.connect(output);

    const startTime = ctx.currentTime + 0.01;
    delaySrc.start(startTime);
    gainSrc.start(startTime);

    cleanupNodes.push(() => {
      try {
        delaySrc.stop();
      } catch {
        // Ignore
      }
      try {
        gainSrc.stop();
      } catch {
        // Ignore
      }
      delaySrc.disconnect();
      gainSrc.disconnect();
      try {
        input.disconnect(delayNode);
      } catch {
        // Ignore
      }
      delayNode.disconnect();
      wetGain.disconnect();
    });
  }

  return () => {
    for (const fn of cleanupNodes) {
      fn();
    }
  };
}

export function createCallAudioProcessor(
  initialMicTrack: MediaStreamTrack | null,
): CallAudioProcessor {
  const AudioCtxClass =
    typeof window !== 'undefined'
      ? window.AudioContext ||
        (window as unknown as {webkitAudioContext?: typeof AudioContext}).webkitAudioContext
      : undefined;

  if (!AudioCtxClass) {
    return {
      outgoingTrack: initialMicTrack,
      setMicTrack: () => {},
      setScreenAudioTrack: () => {},
      setMicMuted: (muted) => {
        if (initialMicTrack) {
          initialMicTrack.enabled = !muted;
        }
      },
      setVoiceEffect: () => {},
      setMonitorVoice: () => {},
      playSoundboardEffect: () => {},
      dispose: () => {},
    };
  }

  const ctx = new AudioCtxClass();
  const destination = ctx.createMediaStreamDestination();
  const outgoingTrack = destination.stream.getAudioTracks()[0] ?? initialMicTrack;

  const micMuteGain = ctx.createGain();
  micMuteGain.gain.value = initialMicTrack && initialMicTrack.enabled ? 1 : 0;

  const voiceInputGain = ctx.createGain();
  voiceInputGain.gain.value = 1;
  micMuteGain.connect(voiceInputGain);

  const voiceOutputGain = ctx.createGain();
  voiceOutputGain.gain.value = 1;
  voiceOutputGain.connect(destination);

  const monitorGain = ctx.createGain();
  monitorGain.gain.value = 0;
  voiceOutputGain.connect(monitorGain);
  monitorGain.connect(ctx.destination);

  const remoteSfxGain = ctx.createGain();
  remoteSfxGain.gain.value = 0.85;
  remoteSfxGain.connect(destination);

  const localSfxGain = ctx.createGain();
  localSfxGain.gain.value = 0.48;
  localSfxGain.connect(ctx.destination);

  let currentMicTrack: MediaStreamTrack | null = initialMicTrack;
  let micSource: MediaStreamAudioSourceNode | null = null;
  let screenSource: MediaStreamAudioSourceNode | null = null;
  let micDummySink: GainNode | null = null;
  let activeEffect: VoiceEffectId = 'none';
  let cleanupVoiceChain: (() => void) | null = null;
  let isDisposed = false;

  const screenAudioGain = ctx.createGain();
  screenAudioGain.gain.value = 0.85;
  screenAudioGain.connect(destination);

  const ensureContextRunning = () => {
    if (!isDisposed && ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
  };

  const attachScreenAudioSource = (track: MediaStreamTrack | null) => {
    if (screenSource) {
      try {
        screenSource.disconnect();
      } catch {
        // Ignore
      }
      screenSource = null;
    }
    if (!track || isDisposed) {
      return;
    }
    try {
      const screenStream = new MediaStream([track]);
      screenSource = ctx.createMediaStreamSource(screenStream);
      screenSource.connect(screenAudioGain);
    } catch {
      screenSource = null;
    }
  };

  const attachMicSource = (track: MediaStreamTrack | null) => {
    if (micSource) {
      try {
        micSource.disconnect();
      } catch {
        // Ignore
      }
      micSource = null;
    }
    if (micDummySink) {
      try {
        micDummySink.disconnect();
      } catch {
        // Ignore
      }
      micDummySink = null;
    }
    currentMicTrack = track;
    if (!track || isDisposed) {
      return;
    }
    try {
      const micStream = new MediaStream([track]);
      micSource = ctx.createMediaStreamSource(micStream);
      micSource.connect(micMuteGain);
    } catch {
      micSource = null;
    }
  };

  const rebuildVoiceEffect = (effect: VoiceEffectId) => {
    if (cleanupVoiceChain) {
      cleanupVoiceChain();
      cleanupVoiceChain = null;
    }
    try {
      voiceInputGain.disconnect();
    } catch {
      // Ignore
    }
    activeEffect = effect;

    if (isDisposed) {
      return;
    }

    if (effect === 'none') {
      voiceInputGain.connect(voiceOutputGain);
      cleanupVoiceChain = () => {
        try {
          voiceInputGain.disconnect(voiceOutputGain);
        } catch {
          // Ignore
        }
      };
      return;
    }

    if (effect === 'deep' || effect === 'helium') {
      const pitchFactor = effect === 'deep' ? 0.72 : 1.46;
      const boostGain = ctx.createGain();
      boostGain.gain.value = 1.15;
      const filter = ctx.createBiquadFilter();
      if (effect === 'deep') {
        filter.type = 'lowshelf';
        filter.frequency.value = 260;
        filter.gain.value = 4.5;
      } else {
        filter.type = 'highshelf';
        filter.frequency.value = 950;
        filter.gain.value = 3.5;
      }
      const teardownPitch = createPitchShiftChain(ctx, voiceInputGain, filter, pitchFactor);
      filter.connect(boostGain);
      boostGain.connect(voiceOutputGain);

      cleanupVoiceChain = () => {
        teardownPitch();
        filter.disconnect();
        boostGain.disconnect();
      };
      return;
    }

    if (effect === 'robot') {
      const modGain = ctx.createGain();
      modGain.gain.value = 0.35;

      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = 56;
      const oscDepth = ctx.createGain();
      oscDepth.gain.value = 0.65;
      osc.connect(oscDepth);
      oscDepth.connect(modGain.gain);
      osc.start();

      const combDelay = ctx.createDelay(0.05);
      combDelay.delayTime.value = 0.0075;
      const combFeedback = ctx.createGain();
      combFeedback.gain.value = 0.52;

      const shaper = ctx.createWaveShaper();
      shaper.curve = makeDistortionCurve(28);
      shaper.oversample = '2x';

      const bandpass = ctx.createBiquadFilter();
      bandpass.type = 'bandpass';
      bandpass.frequency.value = 1250;
      bandpass.Q.value = 0.85;

      const outGain = ctx.createGain();
      outGain.gain.value = 1.35;

      voiceInputGain.connect(modGain);
      modGain.connect(combDelay);
      combDelay.connect(combFeedback);
      combFeedback.connect(combDelay);

      modGain.connect(shaper);
      combDelay.connect(shaper);
      shaper.connect(bandpass);
      bandpass.connect(outGain);
      outGain.connect(voiceOutputGain);

      cleanupVoiceChain = () => {
        try {
          osc.stop();
        } catch {
          // Ignore
        }
        osc.disconnect();
        oscDepth.disconnect();
        modGain.disconnect();
        combDelay.disconnect();
        combFeedback.disconnect();
        shaper.disconnect();
        bandpass.disconnect();
        outGain.disconnect();
      };
      return;
    }

    if (effect === 'echo') {
      const dryGain = ctx.createGain();
      dryGain.gain.value = 0.92;

      const delayNode = ctx.createDelay(1.0);
      delayNode.delayTime.value = 0.24;

      const feedbackGain = ctx.createGain();
      feedbackGain.gain.value = 0.44;

      const dampFilter = ctx.createBiquadFilter();
      dampFilter.type = 'lowpass';
      dampFilter.frequency.value = 2500;

      const wetGain = ctx.createGain();
      wetGain.gain.value = 0.6;

      voiceInputGain.connect(dryGain);
      dryGain.connect(voiceOutputGain);

      voiceInputGain.connect(delayNode);
      delayNode.connect(dampFilter);
      dampFilter.connect(feedbackGain);
      feedbackGain.connect(delayNode);
      dampFilter.connect(wetGain);
      wetGain.connect(voiceOutputGain);

      cleanupVoiceChain = () => {
        dryGain.disconnect();
        delayNode.disconnect();
        feedbackGain.disconnect();
        dampFilter.disconnect();
        wetGain.disconnect();
      };
      return;
    }

    // 'radio' (Walkietalkie)
    const highpass = ctx.createBiquadFilter();
    highpass.type = 'highpass';
    highpass.frequency.value = 420;

    const lowpass = ctx.createBiquadFilter();
    lowpass.type = 'lowpass';
    lowpass.frequency.value = 2200;

    const midPeak = ctx.createBiquadFilter();
    midPeak.type = 'peaking';
    midPeak.frequency.value = 1350;
    midPeak.Q.value = 1.4;
    midPeak.gain.value = 6;

    const shaper = ctx.createWaveShaper();
    shaper.curve = makeDistortionCurve(45);
    shaper.oversample = '2x';

    const radioGain = ctx.createGain();
    radioGain.gain.value = 1.1;

    voiceInputGain.connect(highpass);
    highpass.connect(lowpass);
    lowpass.connect(midPeak);
    midPeak.connect(shaper);
    shaper.connect(radioGain);
    radioGain.connect(voiceOutputGain);

    cleanupVoiceChain = () => {
      highpass.disconnect();
      lowpass.disconnect();
      midPeak.disconnect();
      shaper.disconnect();
      radioGain.disconnect();
    };
  };

  attachMicSource(initialMicTrack);
  rebuildVoiceEffect('none');

  const decodedSfxCache = new Map<SoundboardEffectId, AudioBuffer>();
  const decodedSfxPromises = new Map<SoundboardEffectId, Promise<AudioBuffer | null>>();
  const activeSfxSources = new Set<AudioBufferSourceNode>();

  const getDecodedSfxBuffer = async (effect: SoundboardEffectId): Promise<AudioBuffer | null> => {
    const cached = decodedSfxCache.get(effect);
    if (cached) {
      return cached;
    }
    let inflight = decodedSfxPromises.get(effect);
    if (!inflight) {
      inflight = (async () => {
        const bytes = await loadSoundboardAudioBytes(effect);
        if (!bytes || isDisposed || ctx.state === 'closed') {
          return null;
        }
        try {
          const decoded = await ctx.decodeAudioData(bytes);
          if (!isDisposed) {
            decodedSfxCache.set(effect, decoded);
          }
          return decoded;
        } catch {
          return null;
        }
      })().finally(() => {
        decodedSfxPromises.delete(effect);
      });
      decodedSfxPromises.set(effect, inflight);
    }
    return inflight;
  };

  // Warm the decoded buffer cache in the background for instant playback
  for (const item of SOUNDBOARD_EFFECTS) {
    void getDecodedSfxBuffer(item.id);
  }

  const routeSfxNode = (node: AudioNode) => {
    node.connect(remoteSfxGain);
    node.connect(localSfxGain);
  };

  const playSoundboardEffect = (effect: SoundboardEffectId) => {
    if (isDisposed) {
      return;
    }
    ensureContextRunning();
    void getDecodedSfxBuffer(effect).then((audioBuffer) => {
      if (!audioBuffer || isDisposed || ctx.state === 'closed') {
        return;
      }
      try {
        const src = ctx.createBufferSource();
        src.buffer = audioBuffer;
        routeSfxNode(src);
        activeSfxSources.add(src);
        src.onended = () => {
          activeSfxSources.delete(src);
          try {
            src.disconnect();
          } catch {
            // Ignore
          }
        };
        src.start(0);
      } catch {
        // Ignore playback failures
      }
    });
  };

  return {
    outgoingTrack,
    setMicTrack: (track) => {
      attachMicSource(track);
      if (track) {
        micMuteGain.gain.setTargetAtTime(track.enabled ? 1 : 0, ctx.currentTime, 0.01);
      } else {
        micMuteGain.gain.setTargetAtTime(0, ctx.currentTime, 0.01);
      }
    },
    setScreenAudioTrack: (track) => {
      ensureContextRunning();
      attachScreenAudioSource(track);
    },
    setMicMuted: (muted) => {
      if (currentMicTrack) {
        currentMicTrack.enabled = !muted;
      }
      micMuteGain.gain.setTargetAtTime(muted ? 0 : 1, ctx.currentTime, 0.015);
    },
    setVoiceEffect: (effect) => {
      ensureContextRunning();
      if (activeEffect !== effect) {
        rebuildVoiceEffect(effect);
      }
    },
    setMonitorVoice: (enabled) => {
      ensureContextRunning();
      monitorGain.gain.setTargetAtTime(enabled ? 0.72 : 0, ctx.currentTime, 0.02);
    },
    playSoundboardEffect,
    dispose: () => {
      if (isDisposed) {
        return;
      }
      isDisposed = true;
      for (const src of activeSfxSources) {
        try {
          src.stop();
        } catch {
          // Ignore
        }
        try {
          src.disconnect();
        } catch {
          // Ignore
        }
      }
      activeSfxSources.clear();
      decodedSfxCache.clear();
      if (cleanupVoiceChain) {
        cleanupVoiceChain();
        cleanupVoiceChain = null;
      }
      if (micSource) {
        try {
          micSource.disconnect();
        } catch {
          // Ignore
        }
        micSource = null;
      }
      if (screenSource) {
        try {
          screenSource.disconnect();
        } catch {
          // Ignore
        }
        screenSource = null;
      }
      try {
        destination.stream.getTracks().forEach((t) => t.stop());
      } catch {
        // Ignore
      }
      if (ctx.state !== 'closed') {
        void ctx.close().catch(() => {});
      }
    },
  };
}
