import {
  AudioLines,
  Ban,
  Check,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  Menu,
  Mic,
  MicOff,
  Minimize2,
  PanelLeftOpen,
  Phone,
  PhoneOff,
  ScreenShare,
  ScreenShareOff,
  Sparkles,
  Sticker,
  Upload,
  Users,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {AnimatePresence, motion} from 'motion/react';
import {useEffect, useRef, useState} from 'react';
import type {IncomingCallEvent} from '../hooks/useTalkChat.ts';
import {tr, useLanguage} from '../i18n/index.tsx';
import type {
  ActiveCallRoom,
  BadgeColor,
  CallParticipant,
  CallStickerReaction,
  GuestLimitsStatus,
  UserSticker,
} from '../types.ts';
import {optimizeMediaUrl, useDataSaver} from '../utils/dataSaver.ts';
import {
  SOUNDBOARD_EFFECTS,
  type SoundboardEffectId,
  VOICE_EFFECTS,
  type VoiceEffectId,
} from '../utils/callAudioEffects.ts';
import {
  type CustomVirtualBackground,
  type CustomVirtualBackgroundId,
  VIRTUAL_BACKGROUNDS,
  type VirtualBackgroundId,
} from '../utils/callVirtualBackground.ts';
import {
  TRANSITION_BANNER_DROP,
  TRANSITION_MICRO_CONTROL,
  TRANSITION_MODAL_DIALOG,
  TRANSITION_POPOVER_REVEAL,
  TRANSITION_STUDIO_APERTURE,
  TRANSITION_VIEW_CROSSFADE,
} from '../utils/motionPresets.ts';
import {preloadSelfieSegmenter} from '../utils/stickerSegmenter.ts';
import {UserAvatar} from './UserAvatar.tsx';
import {getEffectiveBadgeColor, GuestBadge, VerifiedBadge} from './VerifiedBadge.tsx';

function formatCallDuration(startedAt: number | undefined, nowMs: number): string {
  if (!startedAt) {
    return '00:00';
  }
  const totalSeconds = Math.max(0, Math.floor((nowMs - startedAt) / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

function StreamMediaElement({
  stream,
  muted,
  className,
  onVideoDimensionsChange,
}: {
  stream: MediaStream | null | undefined;
  muted?: boolean;
  className?: string;
  onVideoDimensionsChange?: (dims: {width: number; height: number} | null) => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const onDimsRef = useRef(onVideoDimensionsChange);
  onDimsRef.current = onVideoDimensionsChange;

  const emitCurrentDims = () => {
    const el = videoRef.current;
    if (!el) {
      return;
    }
    if (el.videoWidth > 0 && el.videoHeight > 0) {
      onDimsRef.current?.({width: el.videoWidth, height: el.videoHeight});
    }
  };

  useEffect(() => {
    const el = videoRef.current;
    if (!el) {
      return;
    }
    if (!stream) {
      el.srcObject = null;
      onDimsRef.current?.(null);
      return;
    }
    if (el.srcObject !== stream) {
      el.srcObject = stream;
    }
    if (el.videoWidth > 0 && el.videoHeight > 0) {
      onDimsRef.current?.({width: el.videoWidth, height: el.videoHeight});
    } else {
      const settings = stream.getVideoTracks()[0]?.getSettings?.();
      if (settings?.width && settings?.height && settings.width > 0 && settings.height > 0) {
        onDimsRef.current?.({width: settings.width, height: settings.height});
      }
    }

    const tryPlay = () => {
      if (el.srcObject !== stream) {
        return;
      }
      if (el.paused) {
        void el.play().catch(() => {
          // Autoplay handled by user gesture starting/answering the call
        });
      }
    };

    tryPlay();

    const videoTracks = stream.getVideoTracks();
    const handleTrackUnmute = () => {
      tryPlay();
      emitCurrentDims();
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && videoTracks.some((t) => t.readyState === 'live')) {
        tryPlay();
      }
    };
    for (const track of videoTracks) {
      track.addEventListener('unmute', handleTrackUnmute);
    }
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      for (const track of videoTracks) {
        track.removeEventListener('unmute', handleTrackUnmute);
      }
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [stream]);

  return (
    <video
      ref={videoRef}
      autoPlay
      playsInline
      muted={muted}
      onLoadedMetadata={emitCurrentDims}
      onPlaying={emitCurrentDims}
      onResize={emitCurrentDims}
      className={className}
    />
  );
}

function RemoteAudioTrackPlayer({stream}: {stream: MediaStream | null | undefined}) {
  const audioRef = useRef<HTMLAudioElement>(null);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) {
      return;
    }
    if (!stream) {
      el.srcObject = null;
      return;
    }
    if (el.srcObject !== stream) {
      el.srcObject = stream;
    }

    const tryPlay = () => {
      if (el.srcObject !== stream) {
        return;
      }
      void el.play().catch(() => {
        // Autoplay may be deferred until next user gesture
      });
    };

    tryPlay();

    const handleUserUnlock = () => {
      if (el.paused && el.srcObject === stream) {
        tryPlay();
      }
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && el.paused && el.srcObject === stream) {
        tryPlay();
      }
    };

    document.addEventListener('pointerdown', handleUserUnlock, {passive: true});
    document.addEventListener('keydown', handleUserUnlock);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      document.removeEventListener('pointerdown', handleUserUnlock);
      document.removeEventListener('keydown', handleUserUnlock);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [stream]);

  return <audio ref={audioRef} autoPlay playsInline className="hidden" aria-hidden="true" />;
}

function SeamlessVideoThumbnail({src}: {src: string}) {
  const videoARef = useRef<HTMLVideoElement>(null);
  const videoBRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const vA = videoARef.current;
    const vB = videoBRef.current;
    if (!vA || !vB) {
      return;
    }

    let disposed = false;
    let activeIdx: 0 | 1 = 0;
    let crossfading = false;
    let rafId = 0;

    vA.style.opacity = '1';
    vA.style.zIndex = '2';
    vB.style.opacity = '0';
    vB.style.zIndex = '1';
    vA.currentTime = 0;
    vB.currentTime = 0;
    void vA.play().catch(() => {});

    const tick = () => {
      if (disposed) {
        return;
      }
      const active = activeIdx === 0 ? vA : vB;
      const standby = activeIdx === 0 ? vB : vA;
      const dur = Number.isFinite(active.duration) && active.duration > 2 ? active.duration : 10;
      const fadeEnd = Math.max(1.2, dur - 0.35);
      const fadeStart = Math.max(0.4, fadeEnd - 1.1);
      const t = active.currentTime;

      if (t >= fadeStart || active.ended) {
        if (!crossfading) {
          crossfading = true;
          if (standby.currentTime > 0.08) {
            standby.currentTime = 0;
          }
          void standby.play().catch(() => {});
        }
        const progress = active.ended ? 1 : Math.min(1, Math.max(0, (t - fadeStart) / (fadeEnd - fadeStart)));
        const eased = progress * progress * (3 - 2 * progress);
        active.style.zIndex = '1';
        active.style.opacity = '1';
        standby.style.zIndex = '2';
        standby.style.opacity = String(eased);

        if (progress >= 1 && standby.readyState >= 2) {
          activeIdx = activeIdx === 0 ? 1 : 0;
          crossfading = false;
          standby.style.zIndex = '2';
          standby.style.opacity = '1';
          active.style.zIndex = '1';
          active.style.opacity = '0';
          active.pause();
          try {
            active.currentTime = 0;
          } catch {
            // Ignore
          }
        }
      } else {
        if (!standby.paused) {
          standby.pause();
        }
        active.style.zIndex = '2';
        active.style.opacity = '1';
        standby.style.zIndex = '1';
        standby.style.opacity = '0';
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      disposed = true;
      window.cancelAnimationFrame(rafId);
      vA.pause();
      vB.pause();
    };
  }, [src]);

  return (
    <div className="relative w-full h-full bg-neutral-900 overflow-hidden pointer-events-none">
      <video
        ref={videoARef}
        src={src}
        muted
        playsInline
        preload="auto"
        className="absolute inset-0 w-full h-full object-cover"
      />
      <video
        ref={videoBRef}
        src={src}
        muted
        playsInline
        preload="auto"
        className="absolute inset-0 w-full h-full object-cover"
      />
    </div>
  );
}

function ParticipantTile({
  name,
  avatarUrl,
  badgeColor,
  isGuest = false,
  stream,
  audioEnabled,
  videoEnabled,
  isLocal,
  isActiveSpeaker,
  compact = false,
  fitToSlot = false,
  isSolo = false,
}: {
  name: string;
  avatarUrl?: string;
  badgeColor?: BadgeColor | null;
  isGuest?: boolean;
  stream: MediaStream | null | undefined;
  audioEnabled: boolean;
  videoEnabled: boolean;
  isLocal?: boolean;
  isActiveSpeaker?: boolean;
  compact?: boolean;
  fitToSlot?: boolean;
  isSolo?: boolean;
}) {
  const hasVideoTrack = Boolean(
    stream?.getVideoTracks().some((t) => t.readyState === 'live' && t.enabled),
  );
  const showVideo = videoEnabled && hasVideoTrack;
  const [videoDims, setVideoDims] = useState<{width: number; height: number} | null>(null);
  const slotRef = useRef<HTMLDivElement>(null);
  const [slotSize, setSlotSize] = useState<{width: number; height: number}>({width: 0, height: 0});

  useEffect(() => {
    if (!showVideo) {
      setVideoDims(null);
    }
  }, [showVideo]);

  useEffect(() => {
    if (!fitToSlot || compact) {
      return;
    }
    const el = slotRef.current;
    if (!el) {
      return;
    }
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      const w = Math.floor(rect.width);
      const h = Math.floor(rect.height);
      setSlotSize((prev) => (prev.width === w && prev.height === h ? prev : {width: w, height: h}));
    };
    updateSize();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', updateSize);
      return () => window.removeEventListener('resize', updateSize);
    }
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [fitToSlot, compact]);

  const hasValidDims = Boolean(showVideo && videoDims && videoDims.width > 0 && videoDims.height > 0);
  let fittedBoxStyle: {width?: string; height?: string; aspectRatio?: string} | undefined;
  if (hasValidDims && videoDims) {
    if (fitToSlot && !compact && slotSize.width > 0 && slotSize.height > 0) {
      const scale = Math.min(slotSize.width / videoDims.width, slotSize.height / videoDims.height);
      const fittedW = Math.max(120, Math.floor(videoDims.width * scale));
      const fittedH = Math.max(90, Math.floor(videoDims.height * scale));
      fittedBoxStyle = {
        width: `${fittedW}px`,
        height: `${fittedH}px`,
      };
    } else {
      fittedBoxStyle = {
        aspectRatio: `${videoDims.width} / ${videoDims.height}`,
      };
    }
  }

  const cardElement = (
    <motion.div
      initial={{opacity: 0, scale: 0.985}}
      animate={{opacity: 1, scale: 1}}
      transition={TRANSITION_MODAL_DIALOG}
      style={fittedBoxStyle}
      className={`relative ${
        fittedBoxStyle?.width
          ? 'rounded-3xl'
          : compact
            ? hasValidDims
              ? 'w-full rounded-2xl'
              : 'w-full aspect-video min-h-[130px] rounded-2xl'
            : hasValidDims
              ? 'w-full rounded-3xl'
              : isSolo
                ? 'w-full max-w-2xl min-h-[240px] sm:min-h-[320px] rounded-3xl'
                : 'w-full h-full min-h-[210px] sm:min-h-[260px] rounded-3xl'
      } ${showVideo ? 'bg-black' : 'bg-neutral-900'} overflow-hidden flex items-center justify-center transition-all ${
        isActiveSpeaker
          ? 'border-4 border-blue-500 ring-4 ring-blue-500/60 shadow-2xl shadow-blue-500/50 scale-[1.01]'
          : 'border border-neutral-800'
      }`}
    >
      <StreamMediaElement
        stream={stream}
        muted
        onVideoDimensionsChange={(dims) => {
          setVideoDims((prev) => {
            if (!dims && !prev) return prev;
            if (dims && prev && dims.width === prev.width && dims.height === prev.height) {
              return prev;
            }
            return dims;
          });
        }}
        className={`absolute inset-0 w-full h-full ${
          hasValidDims ? 'object-cover' : 'object-contain'
        } bg-black transition-opacity duration-200 ${
          showVideo ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      />

      {!showVideo && (
        <div className="flex flex-col items-center justify-center gap-3 p-4">
          <UserAvatar name={name} avatarUrl={avatarUrl} size={compact ? 'md' : 'lg'} />
        </div>
      )}

      <div
        className={`absolute ${
          compact ? 'bottom-2 left-2 right-2' : 'bottom-3 left-3 right-3'
        } flex items-center justify-between gap-2 pointer-events-none`}
      >
        <div
          className={`inline-flex items-center gap-1.5 rounded-full bg-black/70 backdrop-blur-md ${
            compact ? 'px-2.5 py-1 text-[11px]' : 'px-3 py-1.5 text-xs'
          } font-medium text-white max-w-full`}
        >
          <span className="truncate">{isLocal ? `${name} (${tr('jij', 'you')})` : name}</span>
          <GuestBadge isGuest={isGuest} className="!text-neutral-400" />
          {!isGuest && <VerifiedBadge color={badgeColor} size="xs" />}
          {!audioEnabled && <MicOff className="w-3.5 h-3.5 text-red-400 shrink-0" />}
        </div>
      </div>
    </motion.div>
  );

  if (fitToSlot && !compact) {
    return (
      <div
        ref={slotRef}
        className={`w-full h-full ${
          isSolo ? 'min-h-[240px] sm:min-h-[320px]' : 'min-h-[210px] sm:min-h-[260px]'
        } flex items-center justify-center min-w-0`}
      >
        {cardElement}
      </div>
    );
  }

  return cardElement;
}

function ScreenShareTile({
  name,
  badgeColor,
  isGuest = false,
  stream,
  isLocal,
}: {
  name: string;
  badgeColor?: BadgeColor | null;
  isGuest?: boolean;
  stream: MediaStream;
  isLocal?: boolean;
}) {
  return (
    <motion.div
      initial={{opacity: 0, scale: 0.985}}
      animate={{opacity: 1, scale: 1}}
      transition={TRANSITION_MODAL_DIALOG}
      className="relative w-full h-full min-h-[240px] sm:min-h-[360px] rounded-3xl bg-neutral-950 border border-neutral-800 overflow-hidden flex items-center justify-center"
    >
      <StreamMediaElement
        stream={stream}
        muted
        className="w-full h-full object-contain bg-black"
      />

      <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between gap-2 pointer-events-none">
        <div className="inline-flex items-center gap-1.5 rounded-full bg-black/75 backdrop-blur-md px-3 py-1.5 text-xs font-medium text-white max-w-full border border-white/10">
          <ScreenShare className="w-3.5 h-3.5 text-blue-400 shrink-0" />
          <span className="truncate">{isLocal ? tr('Jouw scherm', 'Your screen') : `${name} · ${tr('Scherm', 'Screen')}`}</span>
          {!isLocal && (
            <>
              <GuestBadge isGuest={isGuest} className="!text-neutral-400" />
              {!isGuest && <VerifiedBadge color={badgeColor} size="xs" />}
            </>
          )}
        </div>
      </div>
    </motion.div>
  );
}

interface CallOverlayProps {
  activeCallChatId: string | null;
  activeCallRoom: ActiveCallRoom | null;
  activeCallTitle: string;
  myConnectionId: string;
  senderName: string;
  isGuest?: boolean;
  guestLimits?: GuestLimitsStatus | null;
  myAvatarUrl?: string;
  profiles: Record<string, string>;
  guestUsers?: Record<string, boolean>;
  verifiedBadges?: Record<string, BadgeColor>;
  isAudioEnabled: boolean;
  isVideoEnabled: boolean;
  isScreenSharing: boolean;
  virtualBackground: VirtualBackgroundId;
  customBackgrounds: CustomVirtualBackground[];
  isPreparingBackground?: boolean;
  voiceEffect: VoiceEffectId;
  monitorVoice: boolean;
  isCallMinimized: boolean;
  callError: string | null;
  callNotice: string | null;
  localStream: MediaStream | null;
  localScreenStream: MediaStream | null;
  remoteStreams: Record<string, MediaStream>;
  remoteScreenStreams: Record<string, MediaStream>;
  stickers: UserSticker[];
  callStickers: CallStickerReaction[];
  incomingCall: IncomingCallEvent | null;
  onDismissError: () => void;
  onToggleMinimize: (minimized: boolean) => void;
  isDesktopSidebarOpen?: boolean;
  onOpenMobileSidebar?: () => void;
  onToggleDesktopSidebar?: () => void;
  onToggleAudio: () => void;
  onToggleVideo: () => void;
  onToggleScreenShare: () => void;
  onSelectVirtualBackground: (mode: VirtualBackgroundId) => void;
  onUploadCustomBackground: (file: File) => void;
  onRemoveCustomBackground: (id: CustomVirtualBackgroundId) => void;
  onRequestAiBackground: () => void;
  onSelectVoiceEffect: (effect: VoiceEffectId) => void;
  onToggleMonitorVoice: (enabled: boolean) => void;
  onTriggerSoundboard: (effect: SoundboardEffectId) => void;
  onSendCallSticker: (sticker: UserSticker) => void;
  onOpenStickerMaker?: () => void;
  onLeaveCall: () => void;
  onAcceptIncoming: () => void;
  onDeclineIncoming: () => void;
}

function useActiveSpeaker(
  localStream: MediaStream | null,
  remoteStreams: Record<string, MediaStream>,
  isAudioEnabled: boolean,
): string | null {
  const [activeSpeakerId, setActiveSpeakerId] = useState<string | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const nodesRef = useRef<
    Map<string, {source: MediaStreamAudioSourceNode; analyser: AnalyserNode; trackId: string}>
  >(new Map());
  const isAudioEnabledRef = useRef<boolean>(isAudioEnabled);
  isAudioEnabledRef.current = isAudioEnabled;

  useEffect(() => {
    const AudioCtxClass = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtxClass) {
      return;
    }

    const resumeIfNeeded = () => {
      const ctx = audioCtxRef.current;
      if (ctx && ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
    };

    const dataArray = new Uint8Array(128);
    const intervalId = window.setInterval(() => {
      const ctx = audioCtxRef.current;
      if (!ctx || ctx.state !== 'running') {
        return;
      }
      let maxVol = 0;
      let loudestId: string | null = null;

      for (const [id, entry] of nodesRef.current.entries()) {
        if (id === 'local' && !isAudioEnabledRef.current) {
          continue;
        }
        entry.analyser.getByteFrequencyData(dataArray);
        let sum = 0;
        for (let i = 0; i < dataArray.length; i++) {
          sum += dataArray[i];
        }
        const avg = sum / dataArray.length;
        if (avg > maxVol) {
          maxVol = avg;
          loudestId = id;
        }
      }

      const nextSpeaker = maxVol > 5 ? loudestId : null;
      setActiveSpeakerId((prev) => (prev === nextSpeaker ? prev : nextSpeaker));
    }, 100);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        resumeIfNeeded();
      }
    };

    document.addEventListener('pointerdown', resumeIfNeeded, {passive: true});
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('pointerdown', resumeIfNeeded);
      document.removeEventListener('visibilitychange', handleVisibility);
      for (const entry of nodesRef.current.values()) {
        try {
          entry.source.disconnect();
          entry.analyser.disconnect();
        } catch {
          // Ignore
        }
      }
      nodesRef.current.clear();
      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        void audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const activeEntries = new Map<string, {stream: MediaStream; trackId: string}>();
    const localAudioTrack = localStream?.getAudioTracks()[0];
    if (localStream && localAudioTrack && isAudioEnabled) {
      activeEntries.set('local', {stream: localStream, trackId: localAudioTrack.id});
    }
    for (const [cid, stream] of Object.entries(remoteStreams)) {
      const track = stream.getAudioTracks()[0];
      if (track) {
        activeEntries.set(cid, {stream, trackId: track.id});
      }
    }

    if (activeEntries.size === 0) {
      for (const entry of nodesRef.current.values()) {
        try {
          entry.source.disconnect();
          entry.analyser.disconnect();
        } catch {
          // Ignore
        }
      }
      nodesRef.current.clear();
      setActiveSpeakerId(null);
      return;
    }

    const AudioCtxClass = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtxClass) {
      return;
    }
    let ctx = audioCtxRef.current;
    if (!ctx || ctx.state === 'closed') {
      try {
        ctx = new AudioCtxClass();
        audioCtxRef.current = ctx;
      } catch {
        return;
      }
    }
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    for (const [id, existing] of Array.from(nodesRef.current.entries())) {
      const desired = activeEntries.get(id);
      if (!desired || desired.trackId !== existing.trackId) {
        try {
          existing.source.disconnect();
          existing.analyser.disconnect();
        } catch {
          // Ignore
        }
        nodesRef.current.delete(id);
      }
    }

    for (const [id, {stream, trackId}] of activeEntries.entries()) {
      if (nodesRef.current.has(id)) {
        continue;
      }
      try {
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);
        nodesRef.current.set(id, {source, analyser, trackId});
      } catch {
        // Ignore stream source errors for inactive tracks
      }
    }
  }, [localStream, remoteStreams, isAudioEnabled]);

  return activeSpeakerId;
}

export function CallOverlay({
  activeCallChatId,
  activeCallRoom,
  activeCallTitle,
  myConnectionId,
  senderName,
  isGuest = false,
  guestLimits = null,
  myAvatarUrl,
  profiles,
  guestUsers = {},
  verifiedBadges,
  isAudioEnabled,
  isVideoEnabled,
  isScreenSharing,
  virtualBackground,
  customBackgrounds,
  isPreparingBackground = false,
  voiceEffect,
  monitorVoice,
  isCallMinimized,
  callError,
  callNotice,
  localStream,
  localScreenStream,
  remoteStreams,
  remoteScreenStreams,
  stickers,
  callStickers,
  incomingCall,
  onDismissError,
  onToggleMinimize,
  isDesktopSidebarOpen = true,
  onOpenMobileSidebar,
  onToggleDesktopSidebar,
  onToggleAudio,
  onToggleVideo,
  onToggleScreenShare,
  onSelectVirtualBackground,
  onUploadCustomBackground,
  onRemoveCustomBackground,
  onRequestAiBackground,
  onSelectVoiceEffect,
  onToggleMonitorVoice,
  onTriggerSoundboard,
  onSendCallSticker,
  onOpenStickerMaker,
  onLeaveCall,
  onAcceptIncoming,
  onDeclineIncoming,
}: CallOverlayProps) {
  const {t} = useLanguage();
  const [dataSaverEnabled] = useDataSaver();
  const activeSpeakerId = useActiveSpeaker(localStream, remoteStreams, isAudioEnabled);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [isBgMenuOpen, setIsBgMenuOpen] = useState(false);
  const [isEffectsMenuOpen, setIsEffectsMenuOpen] = useState(false);
  const [isStickersMenuOpen, setIsStickersMenuOpen] = useState(false);
  const [activeSoundId, setActiveSoundId] = useState<SoundboardEffectId | null>(null);
  const bgMenuRef = useRef<HTMLDivElement>(null);
  const effectsMenuRef = useRef<HTMLDivElement>(null);
  const stickersMenuRef = useRef<HTMLDivElement>(null);
  const soundFlashTimerRef = useRef<number | null>(null);
  const bgUploadInputRef = useRef<HTMLInputElement>(null);
  const limitsSyncedAtRef = useRef<number>(Date.now());

  useEffect(() => {
    limitsSyncedAtRef.current = Date.now();
  }, [guestLimits?.callSecondsUsed, guestLimits?.date, activeCallChatId]);

  useEffect(() => {
    if (!activeCallChatId) {
      setIsBgMenuOpen(false);
      setIsEffectsMenuOpen(false);
      setIsStickersMenuOpen(false);
      return;
    }
    preloadSelfieSegmenter();
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [activeCallChatId]);

  useEffect(() => {
    if (isCallMinimized) {
      setIsBgMenuOpen(false);
      setIsEffectsMenuOpen(false);
      setIsStickersMenuOpen(false);
    }
  }, [isCallMinimized]);

  useEffect(() => {
    return () => {
      if (soundFlashTimerRef.current !== null) {
        window.clearTimeout(soundFlashTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!isBgMenuOpen && !isEffectsMenuOpen && !isStickersMenuOpen) {
      return;
    }
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (isBgMenuOpen && bgMenuRef.current && !bgMenuRef.current.contains(target)) {
        setIsBgMenuOpen(false);
      }
      if (isEffectsMenuOpen && effectsMenuRef.current && !effectsMenuRef.current.contains(target)) {
        setIsEffectsMenuOpen(false);
      }
      if (isStickersMenuOpen && stickersMenuRef.current && !stickersMenuRef.current.contains(target)) {
        setIsStickersMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsBgMenuOpen(false);
        setIsEffectsMenuOpen(false);
        setIsStickersMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isBgMenuOpen, isEffectsMenuOpen, isStickersMenuOpen]);

  const remoteParticipants: CallParticipant[] = (activeCallRoom?.participants ?? []).filter(
    (p) => p.connectionId !== myConnectionId,
  );
  const totalCount = 1 + remoteParticipants.length;

  const elapsedSinceLimitsSync = activeCallChatId
    ? Math.max(0, Math.floor((nowMs - limitsSyncedAtRef.current) / 1000))
    : 0;
  const remainingGuestCallSec =
    isGuest && guestLimits
      ? Math.max(
          0,
          guestLimits.maxCallSeconds - guestLimits.callSecondsUsed - elapsedSinceLimitsSync,
        )
      : null;
  const guestRemainingLabel =
    remainingGuestCallSec !== null
      ? `${Math.floor(remainingGuestCallSec / 60)}:${String(remainingGuestCallSec % 60).padStart(2, '0')}`
      : null;

  const gridClass =
    totalCount <= 1
      ? 'grid-cols-1 max-w-2xl'
      : totalCount === 2
        ? 'grid-cols-1 md:grid-cols-2 max-w-5xl'
        : totalCount <= 4
          ? 'grid-cols-1 sm:grid-cols-2 max-w-5xl'
          : totalCount <= 9
            ? 'grid-cols-2 lg:grid-cols-3 max-w-6xl'
            : totalCount <= 16
              ? 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 max-w-7xl'
              : totalCount <= 36
                ? 'grid-cols-3 sm:grid-cols-4 lg:grid-cols-6 max-w-7xl'
                : 'grid-cols-3 sm:grid-cols-5 lg:grid-cols-8 xl:grid-cols-10 max-w-7xl';
  const useCompactGridTiles = totalCount > 9;

  const activeScreenTiles: Array<{
    key: string;
    name: string;
    stream: MediaStream;
    isLocal: boolean;
    badgeColor?: BadgeColor | null;
    isGuest?: boolean;
  }> = [];

  if (
    isScreenSharing &&
    localScreenStream &&
    localScreenStream.getVideoTracks().some((t) => t.readyState === 'live' && t.enabled)
  ) {
    activeScreenTiles.push({
      key: 'local-screen',
      name: senderName || t('Jij', 'You'),
      stream: localScreenStream,
      isLocal: true,
      badgeColor: isGuest ? null : getEffectiveBadgeColor(senderName, verifiedBadges),
      isGuest,
    });
  }

  for (const participant of remoteParticipants) {
    const rScreen = remoteScreenStreams[participant.connectionId];
    const hasLiveScreen = Boolean(
      rScreen?.getVideoTracks().some((t) => t.readyState === 'live' && t.enabled),
    );
    if (participant.screenEnabled && rScreen && hasLiveScreen) {
      const participantIsGuest = Boolean(
        participant.isGuest || guestUsers[participant.senderName.trim().toLowerCase()],
      );
      activeScreenTiles.push({
        key: `screen-${participant.connectionId}`,
        name: participant.senderName,
        stream: rScreen,
        isLocal: false,
        badgeColor: participantIsGuest
          ? null
          : getEffectiveBadgeColor(participant.senderName, verifiedBadges),
        isGuest: participantIsGuest,
      });
    }
  }

  const hasActiveScreenShare = activeScreenTiles.length > 0;

  return (
    <>
      {/* Single persistent audio element per remote participant (never torn down on mute/video/minimize) */}
      {activeCallChatId && (
        <div className="sr-only" aria-hidden="true">
          {remoteParticipants.map((participant) => (
            <RemoteAudioTrackPlayer
              key={participant.connectionId}
              stream={remoteStreams[participant.connectionId]}
            />
          ))}
        </div>
      )}

      {/* Incoming Call Banner */}
      <AnimatePresence>
        {incomingCall && !activeCallChatId && (
          <motion.div
            key={`${incomingCall.chatId}-${incomingCall.startedAt}`}
            initial={{opacity: 0, y: -20, scale: 0.985}}
            animate={{opacity: 1, y: 0, scale: 1}}
            exit={{opacity: 0, y: -14, scale: 0.985}}
            transition={TRANSITION_BANNER_DROP}
            className="absolute top-[max(1rem,env(safe-area-inset-top))] sm:top-4 left-1/2 -translate-x-1/2 z-40 w-[min(94vw,420px)]"
          >
            <div className="rounded-3xl border border-neutral-800 bg-neutral-950/95 p-4 shadow-2xl backdrop-blur-md">
              <div className="flex items-center gap-3.5">
                {incomingCall.isGroup ? (
                  <div className="w-11 h-11 rounded-full bg-neutral-800 border border-neutral-700 text-white flex items-center justify-center shrink-0">
                    <Users className="w-5 h-5" />
                  </div>
                ) : (
                  <UserAvatar
                    name={incomingCall.callerName}
                    avatarUrl={profiles[incomingCall.callerName.trim().toLowerCase()]}
                    size="md"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-1.5 text-sm font-semibold text-white">
                    <span className="truncate">{incomingCall.callerName}</span>
                    {(() => {
                      const callerIsGuest = Boolean(
                        incomingCall.callerGuest ||
                          guestUsers[incomingCall.callerName.trim().toLowerCase()],
                      );
                      return callerIsGuest ? (
                        <GuestBadge isGuest />
                      ) : (
                        <VerifiedBadge
                          color={getEffectiveBadgeColor(incomingCall.callerName, verifiedBadges)}
                          size="xs"
                        />
                      );
                    })()}
                    <span className="shrink-0">{t('belt', 'is calling')}</span>
                  </p>
                  <p className="text-xs text-neutral-400 truncate">
                    {incomingCall.isGroup ? incomingCall.chatTitle : t('Privégesprek', 'Private call')}
                  </p>
                </div>
              </div>

              <div className="mt-4 flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={onDeclineIncoming}
                  className="flex-1 min-h-[44px] rounded-full bg-red-500/90 hover:bg-red-500 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
                >
                  <PhoneOff className="w-4 h-4" />
                  <span>{t('Weigeren', 'Decline')}</span>
                </button>
                <button
                  type="button"
                  onClick={onAcceptIncoming}
                  className="flex-1 min-h-[44px] rounded-full bg-emerald-500 hover:bg-emerald-400 text-black text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
                >
                  <Phone className="w-4 h-4" />
                  <span>{t('Opnemen', 'Accept')}</span>
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Minimized Call Bar */}
      <AnimatePresence>
        {activeCallChatId && isCallMinimized && (
          <motion.div
            initial={{opacity: 0, y: -10, scale: 0.98}}
            animate={{opacity: 1, y: 0, scale: 1}}
            exit={{opacity: 0, y: -8, scale: 0.98}}
            transition={TRANSITION_VIEW_CROSSFADE}
            className="absolute top-[max(4.75rem,calc(env(safe-area-inset-top)+4rem))] sm:top-20 left-1/2 -translate-x-1/2 z-40 w-[min(94vw,540px)]"
          >
            <div className="flex items-center justify-between gap-3 rounded-2xl border border-neutral-800 bg-neutral-950/95 px-3.5 py-2.5 shadow-2xl backdrop-blur-md">
              <button
                type="button"
                onClick={() => onToggleMinimize(false)}
                className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
              >
                <span className="w-8 h-8 rounded-full bg-emerald-500/15 text-emerald-400 flex items-center justify-center shrink-0">
                  <Phone className="w-4 h-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-semibold text-white">
                    {activeCallTitle}
                  </span>
                  <span className="block text-[11px] text-neutral-400 tabular-nums">
                    {remoteParticipants.length === 0
                      ? t('Bellen...', 'Calling...')
                      : `${totalCount} ${t('in gesprek', 'in call')} · ${formatCallDuration(activeCallRoom?.startedAt, nowMs)}`}
                    {guestRemainingLabel !== null && (
                      <span
                        className={
                          remainingGuestCallSec !== null && remainingGuestCallSec <= 15
                            ? ' text-amber-400 font-medium'
                            : ''
                        }
                      >
                        {t(` · nog ${guestRemainingLabel}/dag`, ` · ${guestRemainingLabel}/day left`)}
                      </span>
                    )}
                  </span>
                </span>
              </button>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={onToggleAudio}
                  aria-label={
                    isAudioEnabled
                      ? t('Microfoon dempen', 'Mute microphone')
                      : t('Microfoon aanzetten', 'Unmute microphone')
                  }
                  title={
                    isAudioEnabled
                      ? t('Microfoon dempen', 'Mute microphone')
                      : t('Microfoon aanzetten', 'Unmute microphone')
                  }
                  className={`min-h-[40px] min-w-[40px] rounded-full flex items-center justify-center transition-colors ${
                    isAudioEnabled
                      ? 'bg-neutral-800 text-white hover:bg-neutral-700'
                      : 'bg-red-500/20 text-red-400 hover:bg-red-500/30'
                  }`}
                >
                  {isAudioEnabled ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
                </button>
                <button
                  type="button"
                  onClick={onToggleVideo}
                  aria-label={
                    isVideoEnabled
                      ? t('Videobeeld uitzetten', 'Turn off camera')
                      : t('Videobeeld aanzetten', 'Turn on camera')
                  }
                  title={
                    isVideoEnabled
                      ? t('Videobeeld uitzetten', 'Turn off camera')
                      : t('Videobeeld aanzetten', 'Turn on camera')
                  }
                  className={`min-h-[40px] min-w-[40px] rounded-full flex items-center justify-center transition-colors ${
                    isVideoEnabled
                      ? 'bg-white text-black hover:bg-neutral-200'
                      : 'bg-neutral-800 text-neutral-300 hover:bg-neutral-700'
                  }`}
                >
                  {isVideoEnabled ? <Video className="w-4 h-4" /> : <VideoOff className="w-4 h-4" />}
                </button>
                <button
                  type="button"
                  onClick={onToggleScreenShare}
                  aria-label={
                    isScreenSharing
                      ? t('Scherm delen stoppen', 'Stop sharing screen')
                      : t('Scherm delen', 'Share screen')
                  }
                  title={
                    isScreenSharing
                      ? t('Scherm delen stoppen', 'Stop sharing screen')
                      : t('Scherm delen', 'Share screen')
                  }
                  className={`min-h-[40px] min-w-[40px] rounded-full flex items-center justify-center transition-colors ${
                    isScreenSharing
                      ? 'bg-blue-500 text-white hover:bg-blue-400'
                      : 'bg-neutral-800 text-neutral-300 hover:bg-neutral-700'
                  }`}
                >
                  {isScreenSharing ? (
                    <ScreenShareOff className="w-4 h-4" />
                  ) : (
                    <ScreenShare className="w-4 h-4" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => onToggleMinimize(false)}
                  aria-label={t('Gesprek vergroten', 'Expand call')}
                  title={t('Gesprek vergroten', 'Expand call')}
                  className="min-h-[40px] min-w-[40px] rounded-full bg-neutral-800 text-neutral-300 hover:text-white hover:bg-neutral-700 flex items-center justify-center transition-colors"
                >
                  <Maximize2 className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={onLeaveCall}
                  aria-label={t('Ophangen', 'Hang up')}
                  title={t('Ophangen', 'Hang up')}
                  className="min-h-[40px] min-w-[40px] rounded-full bg-red-500 hover:bg-red-600 text-white flex items-center justify-center transition-colors"
                >
                  <PhoneOff className="w-4 h-4" />
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Expanded Call Screen */}
      <AnimatePresence>
        {activeCallChatId && !isCallMinimized && (
          <motion.div
            initial={{opacity: 0, scale: 1.015}}
            animate={{opacity: 1, scale: 1}}
            exit={{opacity: 0, scale: 1.01}}
            transition={TRANSITION_STUDIO_APERTURE}
            className="absolute inset-0 z-30 bg-black/95 backdrop-blur-md flex flex-col"
          >
            <div className="relative flex items-center justify-between gap-3 px-4 sm:px-8 pt-[max(1rem,env(safe-area-inset-top))] pb-4 sm:py-4 border-b border-neutral-900">
              <div className="flex items-center gap-2.5 min-w-0">
                {onOpenMobileSidebar && (
                  <button
                    type="button"
                    onClick={onOpenMobileSidebar}
                    aria-label={t('Gesprekkenlijst openen', 'Open chats list')}
                    className="md:hidden min-h-[42px] min-w-[42px] rounded-xl bg-neutral-900 hover:bg-neutral-800 text-neutral-300 hover:text-white flex items-center justify-center transition-colors shrink-0"
                  >
                    <Menu className="w-5 h-5" />
                  </button>
                )}
                {onToggleDesktopSidebar && !isDesktopSidebarOpen && (
                  <button
                    type="button"
                    onClick={onToggleDesktopSidebar}
                    aria-label={t('Zijbalk openen', 'Open sidebar')}
                    title={t('Zijbalk openen', 'Open sidebar')}
                    className="hidden md:flex min-h-[38px] min-w-[38px] rounded-xl bg-neutral-900 hover:bg-neutral-800 text-neutral-300 hover:text-white items-center justify-center transition-colors shrink-0"
                  >
                    <PanelLeftOpen className="w-4.5 h-4.5" />
                  </button>
                )}
                <div className="min-w-0">
                  <h2 className="text-base sm:text-lg font-semibold text-white truncate">
                    {activeCallTitle}
                  </h2>
                  <p className="text-xs text-neutral-400 tabular-nums">
                    {remoteParticipants.length === 0
                      ? t('Bellen · wachten op anderen...', 'Calling · waiting for others...')
                      : `${totalCount}/100 ${t('deelnemers', 'participants')} · ${formatCallDuration(activeCallRoom?.startedAt, nowMs)}`}
                    {guestRemainingLabel !== null && (
                      <span
                        className={
                          remainingGuestCallSec !== null && remainingGuestCallSec <= 15
                            ? ' text-amber-400 font-medium'
                            : ''
                        }
                      >
                        {t(
                          ` · nog ${guestRemainingLabel} vandaag zonder account`,
                          ` · ${guestRemainingLabel} left today in guest mode`,
                        )}
                      </span>
                    )}
                  </p>
                </div>
              </div>

              <div className="hidden lg:flex absolute left-1/2 -translate-x-1/2 w-[124px] h-[34px] overflow-hidden items-center justify-center select-none pointer-events-none">
                <img
                  src="/assets/aistudio/logo-optimized.jpg"
                  alt="Opentalk"
                  draggable={false}
                  loading="eager"
                  decoding="sync"
                  className="w-full h-full object-contain object-center contrast-110 mix-blend-screen select-none"
                />
              </div>

              <button
                type="button"
                onClick={() => onToggleMinimize(true)}
                aria-label={t('Gesprek minimaliseren', 'Minimize call')}
                title={t('Minimaliseren om te chatten', 'Minimize to chat')}
                className="min-h-[44px] px-3.5 rounded-xl bg-neutral-900 hover:bg-neutral-800 text-neutral-300 hover:text-white text-xs font-medium flex items-center gap-2 transition-colors shrink-0"
              >
                <Minimize2 className="w-4 h-4" />
                <span className="hidden sm:inline">{t('Minimaliseren', 'Minimize')}</span>
              </button>
            </div>

            {(callError || callNotice) && (
              <div className="px-5 sm:px-8 pt-3">
                <div className="max-w-3xl mx-auto flex items-center justify-between gap-3 rounded-2xl bg-neutral-900 border border-neutral-800 px-4 py-2.5 text-xs text-neutral-200">
                  <span>{callError || callNotice}</span>
                  {callError && (
                    <button
                      type="button"
                      onClick={onDismissError}
                      aria-label={t('Melding sluiten', 'Dismiss message')}
                      className="p-1 rounded-lg text-neutral-400 hover:text-white hover:bg-neutral-800"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            )}

            <div className="relative flex-1 min-h-0 flex flex-col">
              <div className="flex-1 overflow-y-auto p-3 sm:p-6 flex items-stretch justify-center min-h-0">
                {hasActiveScreenShare ? (
                  <div className="w-full max-w-7xl mx-auto flex flex-col lg:flex-row gap-4 items-stretch justify-center min-h-0">
                    <div
                      className={`flex-1 min-w-0 min-h-[260px] sm:min-h-[380px] grid gap-4 auto-rows-fr ${
                        activeScreenTiles.length > 1 ? 'grid-cols-1 xl:grid-cols-2' : 'grid-cols-1'
                      }`}
                    >
                      {activeScreenTiles.map((screen) => (
                        <ScreenShareTile
                          key={screen.key}
                          name={screen.name}
                          badgeColor={screen.badgeColor}
                          isGuest={screen.isGuest}
                          stream={screen.stream}
                          isLocal={screen.isLocal}
                        />
                      ))}
                    </div>

                    <div
                      className={`shrink-0 w-full lg:w-64 xl:w-76 grid gap-3 ${
                        totalCount === 1
                          ? 'grid-cols-1 max-w-xs mx-auto lg:max-w-none'
                          : 'grid-cols-2 lg:grid-cols-1'
                      } lg:content-start lg:overflow-y-auto no-scrollbar`}
                    >
                      <ParticipantTile
                        name={senderName || t('Jij', 'You')}
                        avatarUrl={myAvatarUrl}
                        badgeColor={isGuest ? null : getEffectiveBadgeColor(senderName, verifiedBadges)}
                        isGuest={isGuest}
                        stream={localStream}
                        audioEnabled={isAudioEnabled}
                        videoEnabled={isVideoEnabled}
                        isLocal
                        isActiveSpeaker={activeSpeakerId === 'local'}
                        compact
                      />

                      {remoteParticipants.map((participant) => {
                        const participantIsGuest = Boolean(
                          participant.isGuest ||
                            guestUsers[participant.senderName.trim().toLowerCase()],
                        );
                        return (
                          <ParticipantTile
                            key={participant.connectionId}
                            name={participant.senderName}
                            avatarUrl={
                              participant.avatarUrl ||
                              profiles[participant.senderName.trim().toLowerCase()]
                            }
                            badgeColor={
                              participantIsGuest
                                ? null
                                : getEffectiveBadgeColor(participant.senderName, verifiedBadges)
                            }
                            isGuest={participantIsGuest}
                            stream={remoteStreams[participant.connectionId]}
                            audioEnabled={participant.audioEnabled}
                            videoEnabled={participant.videoEnabled}
                            isActiveSpeaker={activeSpeakerId === participant.connectionId}
                            compact
                          />
                        );
                      })}
                    </div>
                  </div>
                ) : totalCount === 1 ? (
                  <div className="flex-1 w-full h-full min-h-0 flex items-center justify-center">
                    <ParticipantTile
                      name={senderName || t('Jij', 'You')}
                      avatarUrl={myAvatarUrl}
                      badgeColor={isGuest ? null : getEffectiveBadgeColor(senderName, verifiedBadges)}
                      isGuest={isGuest}
                      stream={localStream}
                      audioEnabled={isAudioEnabled}
                      videoEnabled={isVideoEnabled}
                      isLocal
                      isActiveSpeaker={activeSpeakerId === 'local'}
                      fitToSlot
                      isSolo
                    />
                  </div>
                ) : (
                  <div
                    className={`flex-1 flex ${
                      totalCount > 6 ? 'items-start' : 'items-center'
                    } justify-center min-h-0`}
                  >
                    <div
                      className={`grid ${gridClass} w-full ${
                        totalCount <= 6 ? 'h-full min-h-0' : ''
                      } ${
                        useCompactGridTiles ? 'gap-2.5' : 'gap-4'
                      } auto-rows-fr`}
                    >
                      <ParticipantTile
                        name={senderName || t('Jij', 'You')}
                        avatarUrl={myAvatarUrl}
                        badgeColor={isGuest ? null : getEffectiveBadgeColor(senderName, verifiedBadges)}
                        isGuest={isGuest}
                        stream={localStream}
                        audioEnabled={isAudioEnabled}
                        videoEnabled={isVideoEnabled}
                        isLocal
                        isActiveSpeaker={activeSpeakerId === 'local'}
                        compact={useCompactGridTiles}
                        fitToSlot={totalCount <= 6}
                      />

                      {remoteParticipants.map((participant) => {
                        const participantIsGuest = Boolean(
                          participant.isGuest ||
                            guestUsers[participant.senderName.trim().toLowerCase()],
                        );
                        return (
                          <ParticipantTile
                            key={participant.connectionId}
                            name={participant.senderName}
                            avatarUrl={
                              participant.avatarUrl ||
                              profiles[participant.senderName.trim().toLowerCase()]
                            }
                            badgeColor={
                              participantIsGuest
                                ? null
                                : getEffectiveBadgeColor(participant.senderName, verifiedBadges)
                            }
                            isGuest={participantIsGuest}
                            stream={remoteStreams[participant.connectionId]}
                            audioEnabled={participant.audioEnabled}
                            videoEnabled={participant.videoEnabled}
                            isActiveSpeaker={activeSpeakerId === participant.connectionId}
                            compact={useCompactGridTiles}
                            fitToSlot={totalCount <= 6}
                          />
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Live Call Sticker Reactions */}
              <div className="pointer-events-none absolute inset-x-0 bottom-4 z-20 flex flex-wrap items-end justify-center gap-4 px-4">
                <AnimatePresence>
                  {callStickers.map((reaction) => (
                    <motion.div
                      key={reaction.id}
                      initial={{opacity: 0, scale: 0.45, y: 26}}
                      animate={{opacity: 1, scale: 1, y: 0}}
                      exit={{opacity: 0, scale: 0.78, y: -22}}
                      transition={{type: 'spring', stiffness: 420, damping: 24}}
                      className="flex flex-col items-center gap-1.5"
                    >
                      <img
                        src={optimizeMediaUrl(reaction.stickerUrl, dataSaverEnabled)}
                        alt={reaction.stickerName}
                        draggable={false}
                        className="w-24 h-24 sm:w-28 sm:h-28 object-contain drop-shadow-[0_12px_28px_rgba(0,0,0,0.9)] select-none"
                      />
                      <span className="inline-flex items-center gap-1 rounded-full bg-black/75 backdrop-blur-md border border-white/10 px-2.5 py-0.5 text-[11px] font-medium text-white shadow-lg">
                        <span className="truncate max-w-[140px]">
                          {reaction.connectionId === myConnectionId
                            ? `${reaction.senderName} (${t('jij', 'you')})`
                            : reaction.senderName}
                        </span>
                      </span>
                    </motion.div>
                  ))}
                </AnimatePresence>
              </div>
            </div>

            <div className="relative flex flex-wrap items-center justify-center gap-2 sm:gap-3.5 px-4 sm:px-6 pt-3 pb-[max(2rem,calc(env(safe-area-inset-bottom)+1rem))] border-t border-neutral-900 bg-black/80">
              <button
                type="button"
                onClick={onToggleAudio}
                aria-label={
                  isAudioEnabled
                    ? t('Microfoon dempen', 'Mute microphone')
                    : t('Microfoon aanzetten', 'Unmute microphone')
                }
                title={
                  isAudioEnabled
                    ? t('Microfoon dempen', 'Mute microphone')
                    : t('Microfoon aanzetten', 'Unmute microphone')
                }
                className={`min-h-[52px] min-w-[52px] px-4 sm:px-5 rounded-full text-sm font-medium flex items-center justify-center gap-2.5 transition-colors ${
                  isAudioEnabled
                    ? 'bg-neutral-800 hover:bg-neutral-700 text-white'
                    : 'bg-red-500/20 hover:bg-red-500/30 text-red-400 border border-red-500/40'
                }`}
              >
                {isAudioEnabled ? <Mic className="w-5 h-5" /> : <MicOff className="w-5 h-5" />}
                <span className="hidden sm:inline">
                  {isAudioEnabled ? t('Microfoon aan', 'Mic on') : t('Gedempt', 'Muted')}
                </span>
              </button>

              <button
                type="button"
                onClick={onToggleVideo}
                aria-label={
                  isVideoEnabled
                    ? t('Videobeeld uitzetten', 'Turn off camera')
                    : t('Videobeeld aanzetten', 'Turn on camera')
                }
                title={
                  isVideoEnabled
                    ? t('Videobeeld uitzetten', 'Turn off camera')
                    : t('Videobeeld aanzetten', 'Turn on camera')
                }
                className={`min-h-[52px] min-w-[52px] px-4 sm:px-5 rounded-full text-sm font-medium flex items-center justify-center gap-2.5 transition-colors ${
                  isVideoEnabled
                    ? 'bg-white hover:bg-neutral-200 text-black'
                    : 'bg-neutral-800 hover:bg-neutral-700 text-neutral-200'
                }`}
              >
                {isVideoEnabled ? <Video className="w-5 h-5" /> : <VideoOff className="w-5 h-5" />}
                <span className="hidden sm:inline">
                  {isVideoEnabled ? t('Videobeeld aan', 'Camera on') : t('Videobeeld uit', 'Camera off')}
                </span>
              </button>

              <button
                type="button"
                onClick={onToggleScreenShare}
                aria-label={
                  isScreenSharing
                    ? t('Scherm delen stoppen', 'Stop sharing screen')
                    : t('Scherm delen', 'Share screen')
                }
                title={
                  isScreenSharing
                    ? t('Scherm delen stoppen', 'Stop sharing screen')
                    : t('Scherm delen', 'Share screen')
                }
                className={`min-h-[52px] min-w-[52px] px-4 sm:px-5 rounded-full text-sm font-medium flex items-center justify-center gap-2.5 transition-colors ${
                  isScreenSharing
                    ? 'bg-blue-500 hover:bg-blue-400 text-white'
                    : 'bg-neutral-800 hover:bg-neutral-700 text-neutral-200'
                }`}
              >
                {isScreenSharing ? (
                  <ScreenShareOff className="w-5 h-5" />
                ) : (
                  <ScreenShare className="w-5 h-5" />
                )}
                <span className="hidden sm:inline">
                  {isScreenSharing ? t('Stop delen', 'Stop sharing') : t('Scherm delen', 'Share screen')}
                </span>
              </button>

              <div ref={bgMenuRef} className="sm:relative">
                <input
                  ref={bgUploadInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file) {
                      onUploadCustomBackground(file);
                      setIsBgMenuOpen(false);
                    }
                  }}
                />
                <AnimatePresence>
                  {isBgMenuOpen && (
                    <motion.div
                      role="dialog"
                      aria-label={t('Virtuele achtergrond kiezen', 'Choose virtual background')}
                      initial={{opacity: 0, y: 10, scale: 0.975}}
                      animate={{opacity: 1, y: 0, scale: 1}}
                      exit={{opacity: 0, y: 8, scale: 0.975}}
                      transition={TRANSITION_POPOVER_REVEAL}
                      style={{transformOrigin: 'bottom center'}}
                      className="fixed sm:absolute bottom-24 sm:bottom-full left-1/2 -translate-x-1/2 sm:mb-3 z-50 w-[min(calc(100vw-1.5rem),24rem)] rounded-2xl border border-neutral-800 bg-neutral-950/95 backdrop-blur-md p-3.5 shadow-2xl"
                    >
                      <div className="flex items-center justify-between gap-2 mb-2.5">
                        <span className="text-xs font-semibold text-white">{t('Achtergrond', 'Background')}</span>
                        {isPreparingBackground && (
                          <span className="inline-flex items-center gap-1.5 text-[11px] text-neutral-400">
                            <Loader2 className="w-3 h-3 animate-spin" />
                            <span>{t('Laden...', 'Loading...')}</span>
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-3 gap-2 max-h-60 overflow-y-auto no-scrollbar">
                        <motion.button
                          type="button"
                          whileTap={{scale: 0.96}}
                          transition={TRANSITION_MICRO_CONTROL}
                          onClick={() => {
                            onSelectVirtualBackground('none');
                            setIsBgMenuOpen(false);
                          }}
                          className={`relative aspect-[4/3] rounded-xl overflow-hidden bg-neutral-900 border flex flex-col items-center justify-center gap-1.5 transition-all ${
                            virtualBackground === 'none'
                              ? 'border-white ring-2 ring-white text-white'
                              : 'border-neutral-800 hover:border-neutral-600 text-neutral-400 hover:text-white'
                          }`}
                        >
                          <Ban className="w-4 h-4" />
                          <span className="text-[11px] font-medium">{t('Geen', 'None')}</span>
                          {virtualBackground === 'none' && (
                            <span className="absolute top-1.5 right-1.5 w-4 h-4 rounded-full bg-white text-black flex items-center justify-center">
                              <Check className="w-2.5 h-2.5 stroke-[3]" />
                            </span>
                          )}
                        </motion.button>

                        {VIRTUAL_BACKGROUNDS.map((bg) => {
                          const isSelected = virtualBackground === bg.id;
                          return (
                            <motion.button
                              key={bg.id}
                              type="button"
                              whileTap={{scale: 0.96}}
                              transition={TRANSITION_MICRO_CONTROL}
                              onClick={() => {
                                onSelectVirtualBackground(bg.id);
                                setIsBgMenuOpen(false);
                              }}
                              className={`relative aspect-[4/3] rounded-xl overflow-hidden bg-neutral-900 border transition-all ${
                                isSelected
                                  ? 'border-white ring-2 ring-white'
                                  : 'border-neutral-800 hover:border-neutral-600'
                              }`}
                            >
                              {bg.type === 'video' ? (
                                <SeamlessVideoThumbnail src={bg.src} />
                              ) : (
                                <img
                                  src={bg.src}
                                  alt={t(bg.label, bg.labelEn)}
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-cover pointer-events-none"
                                />
                              )}
                              <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/25 to-transparent pointer-events-none" />
                              <span className="absolute bottom-1.5 left-2 right-2 text-left text-[11px] font-semibold text-white truncate pointer-events-none">
                                {t(bg.label, bg.labelEn)}
                              </span>
                              {isSelected && (
                                <span className="absolute top-1.5 right-1.5 w-4 h-4 rounded-full bg-white text-black flex items-center justify-center">
                                  <Check className="w-2.5 h-2.5 stroke-[3]" />
                                </span>
                              )}
                            </motion.button>
                          );
                        })}

                        {customBackgrounds.map((bg) => {
                          const isSelected = virtualBackground === bg.id;
                          return (
                            <div
                              key={bg.id}
                              className={`relative aspect-[4/3] rounded-xl overflow-hidden bg-neutral-900 border group transition-all ${
                                isSelected
                                  ? 'border-white ring-2 ring-white'
                                  : 'border-neutral-800 hover:border-neutral-600'
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  onSelectVirtualBackground(bg.id);
                                  setIsBgMenuOpen(false);
                                }}
                                aria-label={t(`${bg.label} kiezen`, `Choose ${bg.label}`)}
                                className="w-full h-full block focus-visible:outline-none"
                              >
                                <img
                                  src={bg.src}
                                  alt={bg.label}
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-cover"
                                />
                              </button>
                              <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/25 to-transparent pointer-events-none" />
                              <span className="absolute bottom-1.5 left-2 right-2 text-left text-[11px] font-semibold text-white truncate pointer-events-none">
                                {bg.label}
                              </span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onRemoveCustomBackground(bg.id);
                                }}
                                aria-label={t(`${bg.label} verwijderen`, `Remove ${bg.label}`)}
                                title={t('Verwijderen', 'Remove')}
                                className="absolute top-1 left-1 w-6 h-6 rounded-full bg-black/75 hover:bg-black text-neutral-300 hover:text-white flex items-center justify-center transition-colors sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100"
                              >
                                <X className="w-3 h-3" />
                              </button>
                              {isSelected && (
                                <span className="absolute top-1.5 right-1.5 w-4 h-4 rounded-full bg-white text-black flex items-center justify-center pointer-events-none">
                                  <Check className="w-2.5 h-2.5 stroke-[3]" />
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      {isGuest ? (
                        <p className="mt-2.5 pt-2.5 border-t border-neutral-800/80 text-[11px] text-neutral-400 text-center">
                          {t(
                            'Log in om eigen achtergronden te uploaden of genereren.',
                            'Sign in to upload or generate custom backgrounds.',
                          )}
                        </p>
                      ) : (
                        <div className="mt-2.5 pt-2.5 border-t border-neutral-800/80 grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => bgUploadInputRef.current?.click()}
                            className="min-h-[44px] px-3 rounded-xl bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-white text-xs font-medium flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                          >
                            <Upload className="w-3.5 h-3.5 shrink-0" />
                            <span>{t('Foto uploaden', 'Upload photo')}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setIsBgMenuOpen(false);
                              onRequestAiBackground();
                            }}
                            className="min-h-[44px] px-3 rounded-xl bg-white hover:bg-neutral-200 text-black text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                          >
                            <Sparkles className="w-3.5 h-3.5 shrink-0" />
                            <span>{t('Genereren', 'Generate')}</span>
                          </button>
                        </div>
                      )}
                    </motion.div>
                  )}
                </AnimatePresence>

                <button
                  type="button"
                  onClick={() => {
                    setIsEffectsMenuOpen(false);
                    setIsStickersMenuOpen(false);
                    setIsBgMenuOpen((prev) => !prev);
                  }}
                  aria-label={t('Achtergrond kiezen', 'Choose background')}
                  aria-expanded={isBgMenuOpen}
                  title={t('Virtuele achtergrond', 'Virtual background')}
                  className={`min-h-[52px] min-w-[52px] px-4 sm:px-5 rounded-full text-sm font-medium flex items-center justify-center gap-2.5 transition-colors ${
                    virtualBackground !== 'none'
                      ? 'bg-white hover:bg-neutral-200 text-black'
                      : isBgMenuOpen
                        ? 'bg-neutral-700 text-white'
                        : 'bg-neutral-800 hover:bg-neutral-700 text-neutral-200'
                  }`}
                >
                  {isPreparingBackground ? (
                    <Loader2 className="w-5 h-5 animate-spin" />
                  ) : (
                    <ImageIcon className="w-5 h-5" />
                  )}
                  <span className="hidden sm:inline max-w-[120px] truncate">
                    {virtualBackground === 'beach'
                      ? t('Strand (zonsondergang)', 'Beach (sunset)')
                      : virtualBackground === 'beach-sea'
                        ? t('Strand (zee)', 'Beach (sea)')
                        : virtualBackground === 'forest'
                          ? t('Bos', 'Forest')
                          : virtualBackground === 'living-room'
                            ? t('Woonkamer', 'Living room')
                            : virtualBackground === 'office'
                              ? t('Kantoor', 'Office')
                              : virtualBackground !== 'none'
                                ? customBackgrounds.find((bg) => bg.id === virtualBackground)?.label ||
                                  t('Eigen foto', 'Custom photo')
                                : t('Achtergrond', 'Background')}
                  </span>
                </button>
              </div>

              <div ref={effectsMenuRef} className="sm:relative">
                <AnimatePresence>
                  {isEffectsMenuOpen && (
                    <motion.div
                      role="dialog"
                      aria-label={t('Stemvervormer en soundboard', 'Voice changer and soundboard')}
                      initial={{opacity: 0, y: 10, scale: 0.975}}
                      animate={{opacity: 1, y: 0, scale: 1}}
                      exit={{opacity: 0, y: 8, scale: 0.975}}
                      transition={TRANSITION_POPOVER_REVEAL}
                      style={{transformOrigin: 'bottom center'}}
                      className="fixed sm:absolute bottom-24 sm:bottom-full left-1/2 -translate-x-1/2 sm:left-auto sm:right-0 sm:translate-x-0 lg:left-1/2 lg:right-auto lg:-translate-x-1/2 sm:mb-3 z-50 w-[min(calc(100vw-1.5rem),25rem)] rounded-2xl border border-neutral-800 bg-neutral-950/95 backdrop-blur-md p-3.5 shadow-2xl space-y-3.5"
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2 mb-2">
                          <span className="text-xs font-semibold text-white">{t('Stemvervormer', 'Voice changer')}</span>
                          <button
                            type="button"
                            onClick={() => onToggleMonitorVoice(!monitorVoice)}
                            aria-pressed={monitorVoice}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors ${
                              monitorVoice
                                ? 'bg-white text-black border-white'
                                : 'bg-neutral-900 text-neutral-300 border-neutral-800 hover:text-white'
                            }`}
                          >
                            {monitorVoice ? (
                              <Volume2 className="w-3 h-3" />
                            ) : (
                              <VolumeX className="w-3 h-3" />
                            )}
                            <span>{t('Zelf horen', 'Hear yourself')}</span>
                          </button>
                        </div>

                        <div className="grid grid-cols-3 gap-1.5">
                          {VOICE_EFFECTS.map((effect) => {
                            const isSelected = voiceEffect === effect.id;
                            return (
                              <motion.button
                                key={effect.id}
                                type="button"
                                whileTap={{scale: 0.96}}
                                transition={TRANSITION_MICRO_CONTROL}
                                onClick={() => onSelectVoiceEffect(effect.id)}
                                className={`relative rounded-xl border px-2.5 py-2.5 text-center transition-colors ${
                                  isSelected
                                    ? 'bg-white text-black border-white'
                                    : 'bg-neutral-900/90 text-white border-neutral-800 hover:border-neutral-600'
                                }`}
                              >
                                <div className="text-[11px] font-semibold truncate">
                                  {t(effect.label, effect.labelEn)}
                                </div>
                              </motion.button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="pt-3 border-t border-neutral-800/80">
                        <div className="flex items-center justify-between gap-2 mb-2">
                          <span className="text-xs font-semibold text-white">Soundboard</span>
                          <span className="text-[11px] text-neutral-500">{t('Live in gesprek', 'Live in call')}</span>
                        </div>

                        <div className="grid grid-cols-3 gap-1.5">
                          {SOUNDBOARD_EFFECTS.map((sound) => {
                            const isFlashing = activeSoundId === sound.id;
                            return (
                              <motion.button
                                key={sound.id}
                                type="button"
                                whileTap={{scale: 0.94}}
                                transition={TRANSITION_MICRO_CONTROL}
                                onClick={() => {
                                  onTriggerSoundboard(sound.id);
                                  setActiveSoundId(sound.id);
                                  if (soundFlashTimerRef.current !== null) {
                                    window.clearTimeout(soundFlashTimerRef.current);
                                  }
                                  soundFlashTimerRef.current = window.setTimeout(() => {
                                    soundFlashTimerRef.current = null;
                                    setActiveSoundId(null);
                                  }, 420);
                                }}
                                className={`rounded-xl border px-2.5 py-2.5 text-center text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 ${
                                  isFlashing
                                    ? 'bg-white text-black border-white'
                                    : 'bg-neutral-900/90 text-neutral-200 border-neutral-800 hover:bg-neutral-800 hover:text-white'
                                }`}
                              >
                                <Volume2 className="w-3.5 h-3.5 shrink-0 opacity-75" />
                                <span className="truncate">{t(sound.label, sound.labelEn)}</span>
                              </motion.button>
                            );
                          })}
                        </div>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>

                <button
                  type="button"
                  onClick={() => {
                    setIsBgMenuOpen(false);
                    setIsStickersMenuOpen(false);
                    setIsEffectsMenuOpen((prev) => !prev);
                  }}
                  aria-label={t('Stemvervormer en soundboard', 'Voice changer and soundboard')}
                  aria-expanded={isEffectsMenuOpen}
                  title={t('Stemvervormer & soundboard', 'Voice changer & soundboard')}
                  className={`min-h-[52px] min-w-[52px] px-4 sm:px-5 rounded-full text-sm font-medium flex items-center justify-center gap-2.5 transition-colors ${
                    voiceEffect !== 'none'
                      ? 'bg-white hover:bg-neutral-200 text-black'
                      : isEffectsMenuOpen
                        ? 'bg-neutral-700 text-white'
                        : 'bg-neutral-800 hover:bg-neutral-700 text-neutral-200'
                  }`}
                >
                  <AudioLines className="w-5 h-5" />
                  <span className="hidden sm:inline max-w-[110px] truncate">
                    {voiceEffect !== 'none'
                      ? (() => {
                          const found = VOICE_EFFECTS.find((v) => v.id === voiceEffect);
                          return found ? t(found.label, found.labelEn) : t('Effecten', 'Effects');
                        })()
                      : t('Effecten', 'Effects')}
                  </span>
                </button>
              </div>

              <div ref={stickersMenuRef} className="sm:relative">
                <AnimatePresence>
                  {isStickersMenuOpen && (
                    <motion.div
                      role="dialog"
                      aria-label={t('Sticker sturen in gesprek', 'Send sticker in call')}
                      initial={{opacity: 0, y: 10, scale: 0.975}}
                      animate={{opacity: 1, y: 0, scale: 1}}
                      exit={{opacity: 0, y: 8, scale: 0.975}}
                      transition={TRANSITION_POPOVER_REVEAL}
                      style={{transformOrigin: 'bottom right'}}
                      className="fixed sm:absolute bottom-24 sm:bottom-full left-1/2 -translate-x-1/2 sm:left-auto sm:right-0 sm:translate-x-0 sm:mb-3 z-50 w-[min(calc(100vw-1.5rem),22rem)] rounded-2xl border border-neutral-800 bg-neutral-950/95 backdrop-blur-md p-3.5 shadow-2xl"
                    >
                      <div className="flex items-center justify-between gap-2 mb-2.5">
                        <span className="text-xs font-semibold text-white">Stickers</span>
                        {!isGuest && onOpenStickerMaker && (
                          <button
                            type="button"
                            onClick={() => {
                              setIsStickersMenuOpen(false);
                              onOpenStickerMaker();
                            }}
                            className="text-[11px] font-medium text-neutral-300 hover:text-white transition-colors"
                          >
                            + {t('Nieuwe sticker', 'New sticker')}
                          </button>
                        )}
                      </div>

                      {isGuest ? (
                        <p className="py-5 text-center text-xs text-neutral-400">
                          {t(
                            'Log in om stickers uit je galerij te sturen tijdens het videobellen.',
                            'Sign in to send stickers from your gallery during video calls.',
                          )}
                        </p>
                      ) : stickers.length === 0 ? (
                        <div className="py-5 text-center space-y-2.5">
                          <p className="text-xs text-neutral-400">
                            {t('Je sticker galerij is nog leeg.', 'Your sticker gallery is empty.')}
                          </p>
                          {onOpenStickerMaker && (
                            <button
                              type="button"
                              onClick={() => {
                                setIsStickersMenuOpen(false);
                                onOpenStickerMaker();
                              }}
                              className="px-3.5 py-2 rounded-xl bg-white hover:bg-neutral-200 text-black text-xs font-semibold transition-colors"
                            >
                              {t('Sticker maken', 'Create sticker')}
                            </button>
                          )}
                        </div>
                      ) : (
                        <div className="grid grid-cols-4 gap-2 max-h-56 overflow-y-auto no-scrollbar">
                          {stickers.map((sticker) => (
                            <motion.button
                              key={sticker.id}
                              type="button"
                              whileTap={{scale: 0.92}}
                              transition={TRANSITION_MICRO_CONTROL}
                              onClick={() => {
                                onSendCallSticker(sticker);
                                setIsStickersMenuOpen(false);
                              }}
                              title={sticker.name || t('Sticker sturen', 'Send sticker')}
                              aria-label={t(
                                `${sticker.name || 'Sticker'} sturen`,
                                `Send ${sticker.name || 'Sticker'}`,
                              )}
                              className="aspect-square rounded-xl bg-neutral-900/90 hover:bg-neutral-800 border border-neutral-800 hover:border-neutral-600 p-1.5 flex items-center justify-center transition-colors"
                            >
                              <img
                                src={optimizeMediaUrl(sticker.url, dataSaverEnabled)}
                                alt={sticker.name || 'Sticker'}
                                loading="lazy"
                                className="w-full h-full object-contain pointer-events-none"
                              />
                            </motion.button>
                          ))}
                        </div>
                      )}
                    </motion.div>
                  )}
                </AnimatePresence>

                <button
                  type="button"
                  onClick={() => {
                    setIsBgMenuOpen(false);
                    setIsEffectsMenuOpen(false);
                    setIsStickersMenuOpen((prev) => !prev);
                  }}
                  aria-label="Stickers"
                  aria-expanded={isStickersMenuOpen}
                  title={t('Stickers sturen', 'Send stickers')}
                  className={`min-h-[52px] min-w-[52px] px-4 sm:px-5 rounded-full text-sm font-medium flex items-center justify-center gap-2.5 transition-colors ${
                    isStickersMenuOpen
                      ? 'bg-neutral-700 text-white'
                      : 'bg-neutral-800 hover:bg-neutral-700 text-neutral-200'
                  }`}
                >
                  <Sticker className="w-5 h-5" />
                  <span className="hidden sm:inline">Stickers</span>
                </button>
              </div>

              <button
                type="button"
                onClick={onLeaveCall}
                aria-label={t('Ophangen', 'Hang up')}
                title={t('Ophangen', 'Hang up')}
                className="w-[52px] h-[52px] rounded-full bg-red-500 hover:bg-red-600 text-white flex items-center justify-center transition-colors shrink-0"
              >
                <PhoneOff className="w-5 h-5" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
