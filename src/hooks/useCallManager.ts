import {useCallback, useEffect, useRef, useState} from 'react';
import type {
  ActiveCallRoom,
  CallSignalPayload,
  CallStickerReaction,
  ChatConversation,
  ClientWsEvent,
  GuestLimitsStatus,
  UserSticker,
} from '../types.ts';
import {
  createCallAudioProcessor,
  type CallAudioProcessor,
  type SoundboardEffectId,
  type VoiceEffectId,
} from '../utils/callAudioEffects.ts';
import {
  type ActiveVirtualBackgroundConfig,
  createVirtualBackgroundProcessor,
  type CustomVirtualBackground,
  type CustomVirtualBackgroundId,
  encodeCustomBackgroundFile,
  isCustomVirtualBackgroundId,
  loadSavedCustomBackgrounds,
  saveCustomBackgrounds,
  type VirtualBackgroundId,
  type VirtualBackgroundProcessor,
} from '../utils/callVirtualBackground.ts';
import {isDataSaverEnabled} from '../utils/dataSaver.ts';
import {isPublicChatNotificationsEnabled, showCallBrowserNotification} from '../utils/notifications.ts';
import {tr, translateServerMessage} from '../i18n/index.tsx';
import type {CallEventHandlers, IncomingCallEvent} from './useTalkChat.ts';

export const MAX_CALL_PARTICIPANTS = 100;

const ICE_SERVERS: RTCIceServer[] = [
  {urls: 'stun:stun.l.google.com:19302'},
  {urls: 'stun:stun1.l.google.com:19302'},
  {urls: 'stun:stun2.l.google.com:19302'},
  {urls: 'stun:stun.cloudflare.com:3478'},
];

const MAX_PENDING_CANDIDATES = 100;
const MAX_ICE_RESTART_ATTEMPTS = 5;
const DISCONNECTED_RESTART_DELAY_MS = 2500;
const CALL_ABSENCE_GRACE_MS = 1500;

interface PeerEntry {
  connectionId: string;
  pc: RTCPeerConnection;
  remoteStream: MediaStream;
  remoteScreenStream: MediaStream;
  audioTransceiver: RTCRtpTransceiver | null;
  videoTransceiver: RTCRtpTransceiver | null;
  screenTransceiver: RTCRtpTransceiver | null;
  makingOffer: boolean;
  ignoreOffer: boolean;
  isSettingRemoteAnswerPending: boolean;
  needsNegotiation: boolean;
  pendingCandidates: RTCIceCandidateInit[];
  polite: boolean;
  signalQueue: Promise<void>;
  iceRestartTimer: number | null;
  iceRestartAttempts: number;
  closed: boolean;
}

export interface CallLogSyncEvent {
  action: 'start' | 'update' | 'end';
  chatId: string;
  status?: 'ongoing' | 'ended' | 'missed' | 'declined';
  hasVideo?: boolean;
  participantNames?: string[];
}

interface UseCallManagerOptions {
  myConnectionId: string;
  isConnected?: boolean;
  senderName: string;
  isGuest?: boolean;
  guestLimits?: GuestLimitsStatus | null;
  chats?: ChatConversation[];
  callsByChatId: Record<string, ActiveCallRoom>;
  sendWsEvent: (payload: ClientWsEvent) => boolean;
  subscribeCallEvents: (handlers: CallEventHandlers) => () => void;
  onSelectChat: (chatId: string) => void;
  onCallLogEvent?: (event: CallLogSyncEvent) => void;
}

export function useCallManager({
  myConnectionId,
  isConnected = true,
  senderName,
  isGuest = false,
  guestLimits = null,
  chats = [],
  callsByChatId,
  sendWsEvent,
  subscribeCallEvents,
  onSelectChat,
  onCallLogEvent,
}: UseCallManagerOptions) {
  const [activeCallChatId, setActiveCallChatId] = useState<string | null>(null);
  const [incomingCall, setIncomingCall] = useState<IncomingCallEvent | null>(null);
  const [declinedCallKeys, setDeclinedCallKeys] = useState<Set<string>>(() => new Set());
  const [isAudioEnabled, setIsAudioEnabled] = useState<boolean>(true);
  const [isVideoEnabled, setIsVideoEnabled] = useState<boolean>(false);
  const [isScreenSharing, setIsScreenSharing] = useState<boolean>(false);
  const [isCallMinimized, setIsCallMinimized] = useState<boolean>(false);
  const [callError, setCallError] = useState<string | null>(null);
  const [callNotice, setCallNotice] = useState<string | null>(null);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [localScreenStream, setLocalScreenStream] = useState<MediaStream | null>(null);
  const [remoteStreams, setRemoteStreams] = useState<Record<string, MediaStream>>({});
  const [remoteScreenStreams, setRemoteScreenStreams] = useState<Record<string, MediaStream>>({});
  const [virtualBackground, setVirtualBackgroundState] = useState<VirtualBackgroundId>('none');
  const [customBackgrounds, setCustomBackgrounds] = useState<CustomVirtualBackground[]>(() =>
    loadSavedCustomBackgrounds(),
  );
  const [isPreparingBackground, setIsPreparingBackground] = useState<boolean>(false);
  const [voiceEffect, setVoiceEffectState] = useState<VoiceEffectId>('none');
  const [monitorVoice, setMonitorVoiceState] = useState<boolean>(false);
  const [callStickers, setCallStickers] = useState<CallStickerReaction[]>([]);
  const callStickerTimersRef = useRef<Map<string, number>>(new Map());

  const peersRef = useRef<Map<string, PeerEntry>>(new Map());
  const localStreamRef = useRef<MediaStream | null>(null);
  const localScreenStreamRef = useRef<MediaStream | null>(null);
  const rawAudioTrackRef = useRef<MediaStreamTrack | null>(null);
  const rawScreenAudioTrackRef = useRef<MediaStreamTrack | null>(null);
  const audioProcessorRef = useRef<CallAudioProcessor | null>(null);
  const voiceEffectRef = useRef<VoiceEffectId>('none');
  const monitorVoiceRef = useRef<boolean>(false);
  const rawVideoTrackRef = useRef<MediaStreamTrack | null>(null);
  const bgProcessorRef = useRef<VirtualBackgroundProcessor | null>(null);
  const bgSwitchTokenRef = useRef<number>(0);
  const virtualBackgroundRef = useRef<VirtualBackgroundId>('none');
  const customBackgroundsRef = useRef<CustomVirtualBackground[]>(customBackgrounds);
  customBackgroundsRef.current = customBackgrounds;
  const activeCallChatIdRef = useRef<string | null>(activeCallChatId);
  const myConnectionIdRef = useRef<string>(myConnectionId);
  const isConnectedRef = useRef<boolean>(isConnected);
  const senderNameRef = useRef<string>(senderName);
  const isGuestRef = useRef<boolean>(isGuest);
  const guestLimitsRef = useRef<GuestLimitsStatus | null>(guestLimits);
  const isAudioEnabledRef = useRef<boolean>(isAudioEnabled);
  const isVideoEnabledRef = useRef<boolean>(isVideoEnabled);
  const isScreenSharingRef = useRef<boolean>(isScreenSharing);
  const chatsRef = useRef<ChatConversation[]>(chats);
  const callsByChatIdRef = useRef<Record<string, ActiveCallRoom>>(callsByChatId);
  const onCallLogEventRef = useRef(onCallLogEvent);
  const declineTimerRef = useRef<number | null>(null);
  const sawCallActiveRef = useRef<boolean>(false);
  const joinedConnectionIdRef = useRef<string>('');
  const isStartingCallRef = useRef<boolean>(false);
  const isTogglingAudioRef = useRef<boolean>(false);
  const isTogglingVideoRef = useRef<boolean>(false);
  const isTogglingScreenRef = useRef<boolean>(false);
  const callAbsenceTimerRef = useRef<number | null>(null);
  const isCallInitiatorRef = useRef<boolean>(false);
  const uniqueJoinersRef = useRef<Set<string>>(new Set());
  const hadVideoRef = useRef<boolean>(false);

  activeCallChatIdRef.current = activeCallChatId;
  myConnectionIdRef.current = myConnectionId;
  isConnectedRef.current = isConnected;
  senderNameRef.current = senderName;
  isGuestRef.current = isGuest;
  guestLimitsRef.current = guestLimits;
  isAudioEnabledRef.current = isAudioEnabled;
  isVideoEnabledRef.current = isVideoEnabled;
  isScreenSharingRef.current = isScreenSharing;
  chatsRef.current = chats;
  callsByChatIdRef.current = callsByChatId;
  onCallLogEventRef.current = onCallLogEvent;

  const applySenderBandwidthLimits = useCallback(async (peer: PeerEntry, saverEnabled: boolean) => {
    if (peer.closed || peer.pc.connectionState === 'closed') {
      return;
    }
    const applyForSender = async (
      sender: RTCRtpSender | undefined,
      maxBitrate: number,
      options?: {maxFramerate?: number; degradationPreference?: RTCDegradationPreference},
    ) => {
      if (!sender || !sender.track) {
        return;
      }
      try {
        const params = sender.getParameters();
        if (!params.encodings || params.encodings.length === 0) {
          return;
        }
        params.encodings = params.encodings.map((enc) => ({
          ...enc,
          maxBitrate,
          ...(typeof options?.maxFramerate === 'number'
            ? {maxFramerate: options.maxFramerate}
            : {}),
        }));
        if (options?.degradationPreference) {
          params.degradationPreference = options.degradationPreference;
        }
        await sender.setParameters(params);
      } catch {
        // Browser may not allow setParameters prior to negotiation
      }
    };
    await Promise.all([
      applyForSender(peer.videoTransceiver?.sender, saverEnabled ? 350_000 : 1_800_000, {
        maxFramerate: saverEnabled ? 20 : 30,
        degradationPreference: 'balanced',
      }),
      applyForSender(peer.screenTransceiver?.sender, saverEnabled ? 550_000 : 3_000_000, {
        maxFramerate: saverEnabled ? 15 : 30,
        degradationPreference: 'maintain-resolution',
      }),
      applyForSender(peer.audioTransceiver?.sender, saverEnabled ? 24_000 : 64_000),
    ]);
  }, []);

  const clearPeerTimers = useCallback((peer: PeerEntry) => {
    if (peer.iceRestartTimer !== null) {
      window.clearTimeout(peer.iceRestartTimer);
      peer.iceRestartTimer = null;
    }
  }, []);

  const sendOfferForPeer = useCallback(
    async (entry: PeerEntry, chatId: string, options?: {iceRestart?: boolean}) => {
      if (entry.closed || entry.pc.signalingState === 'closed') {
        return;
      }
      if (!entry.audioTransceiver && !entry.videoTransceiver && !entry.screenTransceiver) {
        return;
      }
      if (
        entry.makingOffer ||
        entry.isSettingRemoteAnswerPending ||
        entry.pc.signalingState !== 'stable'
      ) {
        entry.needsNegotiation = true;
        return;
      }
      entry.needsNegotiation = false;
      entry.makingOffer = true;
      try {
        if (options?.iceRestart) {
          const offer = await entry.pc.createOffer({iceRestart: true});
          if (entry.closed || entry.pc.signalingState !== 'stable') {
            return;
          }
          await entry.pc.setLocalDescription(offer);
        } else {
          await entry.pc.setLocalDescription();
        }
        if (entry.pc.localDescription && !entry.closed) {
          sendWsEvent({
            type: 'call:signal',
            chatId,
            targetConnectionId: entry.connectionId,
            signal: {
              type: 'offer',
              sdp: entry.pc.localDescription.toJSON(),
            },
          });
        }
      } catch {
        // Retry once stable if interrupted by a competing signal
        if (!entry.closed && (entry.pc.signalingState as RTCSignalingState) !== 'closed') {
          entry.needsNegotiation = true;
        }
      } finally {
        entry.makingOffer = false;
      }
    },
    [sendWsEvent],
  );

  const scheduleIceRestart = useCallback(
    (entry: PeerEntry, chatId: string, immediate: boolean) => {
      if (entry.closed || entry.pc.connectionState === 'closed') {
        return;
      }
      if (entry.iceRestartAttempts >= MAX_ICE_RESTART_ATTEMPTS) {
        return;
      }
      if (entry.iceRestartTimer !== null) {
        if (!immediate) {
          return;
        }
        window.clearTimeout(entry.iceRestartTimer);
        entry.iceRestartTimer = null;
      }
      const delayMs = immediate
        ? Math.min(4000, 400 * Math.pow(2, entry.iceRestartAttempts))
        : DISCONNECTED_RESTART_DELAY_MS;
      entry.iceRestartTimer = window.setTimeout(() => {
        entry.iceRestartTimer = null;
        if (entry.closed || entry.pc.connectionState === 'closed') {
          return;
        }
        const iceState = entry.pc.iceConnectionState;
        const connState = entry.pc.connectionState;
        if (
          iceState === 'connected' ||
          iceState === 'completed' ||
          connState === 'connected'
        ) {
          entry.iceRestartAttempts = 0;
          return;
        }
        entry.iceRestartAttempts += 1;
        void sendOfferForPeer(entry, chatId, {iceRestart: true});
      }, delayMs);
    },
    [sendOfferForPeer],
  );

  const disposeBackgroundProcessor = useCallback(() => {
    bgSwitchTokenRef.current += 1;
    if (bgProcessorRef.current) {
      bgProcessorRef.current.dispose();
      bgProcessorRef.current = null;
    }
    setIsPreparingBackground(false);
  }, []);

  const resolveBackgroundConfig = useCallback(
    (
      mode: VirtualBackgroundId,
      listOverride?: CustomVirtualBackground[],
    ): ActiveVirtualBackgroundConfig | null => {
      if (mode === 'none') {
        return null;
      }
      if (
        mode === 'beach' ||
        mode === 'beach-sea' ||
        mode === 'forest' ||
        mode === 'living-room' ||
        mode === 'office'
      ) {
        return {id: mode, kind: mode};
      }
      if (isCustomVirtualBackgroundId(mode)) {
        const list = listOverride ?? customBackgroundsRef.current;
        const match = list.find((item) => item.id === mode);
        if (match) {
          return {id: match.id, kind: 'custom-image', imageSrc: match.src};
        }
      }
      return null;
    },
    [],
  );

  const stopLocalMedia = useCallback(() => {
    disposeBackgroundProcessor();
    if (audioProcessorRef.current) {
      audioProcessorRef.current.dispose();
      audioProcessorRef.current = null;
    }
    if (rawAudioTrackRef.current) {
      try {
        rawAudioTrackRef.current.stop();
      } catch {
        // Ignore
      }
      rawAudioTrackRef.current = null;
    }
    if (rawScreenAudioTrackRef.current) {
      try {
        rawScreenAudioTrackRef.current.stop();
      } catch {
        // Ignore
      }
      rawScreenAudioTrackRef.current = null;
    }
    if (rawVideoTrackRef.current) {
      try {
        rawVideoTrackRef.current.stop();
      } catch {
        // Ignore
      }
      rawVideoTrackRef.current = null;
    }
    const stream = localStreamRef.current;
    if (stream) {
      for (const track of stream.getTracks()) {
        track.stop();
      }
    }
    localStreamRef.current = null;
    setLocalStream(null);
    const screenStream = localScreenStreamRef.current;
    if (screenStream) {
      for (const track of screenStream.getTracks()) {
        track.stop();
      }
    }
    localScreenStreamRef.current = null;
    setLocalScreenStream(null);
  }, [disposeBackgroundProcessor]);

  const applyOutgoingAudioTrack = useCallback(
    async (audioTrack: MediaStreamTrack | null) => {
      const keptVideo = localStreamRef.current?.getVideoTracks() ?? [];
      const nextTracks = audioTrack ? [audioTrack, ...keptVideo] : keptVideo;
      const nextStream = new MediaStream(nextTracks);
      localStreamRef.current = nextStream;
      setLocalStream(new MediaStream(nextStream.getTracks()));

      const saver = isDataSaverEnabled();
      const chatId = activeCallChatIdRef.current;
      for (const peer of peersRef.current.values()) {
        if (peer.closed || peer.pc.signalingState === 'closed' || !peer.audioTransceiver) {
          continue;
        }
        try {
          const prevDir = peer.audioTransceiver.direction;
          if (audioTrack && (prevDir === 'recvonly' || prevDir === 'inactive')) {
            peer.audioTransceiver.direction = 'sendrecv';
            if (chatId) {
              void sendOfferForPeer(peer, chatId);
            }
          }
          await peer.audioTransceiver.sender.replaceTrack(audioTrack);
          void applySenderBandwidthLimits(peer, saver);
        } catch {
          // Isolate per-peer failures so other participants remain unaffected
        }
      }
    },
    [applySenderBandwidthLimits, sendOfferForPeer],
  );

  const applyOutgoingVideoTrack = useCallback(
    async (videoTrack: MediaStreamTrack | null) => {
      const keptAudio = localStreamRef.current?.getAudioTracks() ?? [];
      const nextTracks = videoTrack ? [...keptAudio, videoTrack] : keptAudio;
      const nextStream = new MediaStream(nextTracks);
      localStreamRef.current = nextStream;
      setLocalStream(new MediaStream(nextStream.getTracks()));

      const saver = isDataSaverEnabled();
      const chatId = activeCallChatIdRef.current;
      for (const peer of peersRef.current.values()) {
        if (peer.closed || peer.pc.signalingState === 'closed' || !peer.videoTransceiver) {
          continue;
        }
        try {
          const prevDir = peer.videoTransceiver.direction;
          if (videoTrack && (prevDir === 'recvonly' || prevDir === 'inactive')) {
            peer.videoTransceiver.direction = 'sendrecv';
            if (chatId) {
              void sendOfferForPeer(peer, chatId);
            }
          }
          await peer.videoTransceiver.sender.replaceTrack(videoTrack);
          void applySenderBandwidthLimits(peer, saver);
        } catch {
          // Isolate per-peer failures so other participants remain unaffected
        }
      }
    },
    [applySenderBandwidthLimits, sendOfferForPeer],
  );

  const applyOutgoingScreenTrack = useCallback(
    async (screenTrack: MediaStreamTrack | null) => {
      const nextStream = screenTrack ? new MediaStream([screenTrack]) : null;
      localScreenStreamRef.current = nextStream;
      setLocalScreenStream(nextStream ? new MediaStream(nextStream.getTracks()) : null);

      const saver = isDataSaverEnabled();
      const chatId = activeCallChatIdRef.current;
      for (const peer of peersRef.current.values()) {
        if (peer.closed || peer.pc.signalingState === 'closed' || !peer.screenTransceiver) {
          continue;
        }
        try {
          const prevDir = peer.screenTransceiver.direction;
          if (screenTrack && (prevDir === 'recvonly' || prevDir === 'inactive')) {
            peer.screenTransceiver.direction = 'sendrecv';
            if (chatId) {
              void sendOfferForPeer(peer, chatId);
            }
          }
          await peer.screenTransceiver.sender.replaceTrack(screenTrack);
          void applySenderBandwidthLimits(peer, saver);
        } catch {
          // Isolate per-peer failures so other participants remain unaffected
        }
      }
    },
    [applySenderBandwidthLimits, sendOfferForPeer],
  );

  const closePeerEntry = useCallback(
    (peer: PeerEntry) => {
      peer.closed = true;
      clearPeerTimers(peer);
      peer.pc.onnegotiationneeded = null;
      peer.pc.onicecandidate = null;
      peer.pc.oniceconnectionstatechange = null;
      peer.pc.onconnectionstatechange = null;
      peer.pc.onsignalingstatechange = null;
      peer.pc.ontrack = null;
      try {
        peer.pc.close();
      } catch {
        // Ignore already-closed peer connection
      }
    },
    [clearPeerTimers],
  );

  const closeAllPeers = useCallback(() => {
    for (const peer of peersRef.current.values()) {
      closePeerEntry(peer);
    }
    peersRef.current.clear();
    setRemoteStreams({});
    setRemoteScreenStreams({});
  }, [closePeerEntry]);

  const leaveCall = useCallback(
    (endReason?: unknown, options?: {preserveNoticeOrError?: boolean}) => {
      if (declineTimerRef.current !== null) {
        window.clearTimeout(declineTimerRef.current);
        declineTimerRef.current = null;
      }
      if (callAbsenceTimerRef.current !== null) {
        window.clearTimeout(callAbsenceTimerRef.current);
        callAbsenceTimerRef.current = null;
      }
      const currentChatId = activeCallChatIdRef.current;
      if (currentChatId) {
        if (isCallInitiatorRef.current) {
          const validReason =
            endReason === 'ended' || endReason === 'missed' || endReason === 'declined'
              ? endReason
              : undefined;
          const finalStatus =
            validReason ?? (uniqueJoinersRef.current.size >= 2 ? 'ended' : 'missed');
          onCallLogEventRef.current?.({
            action: 'end',
            chatId: currentChatId,
            status: finalStatus,
            hasVideo: hadVideoRef.current,
            participantNames: Array.from(uniqueJoinersRef.current),
          });
        }
        sendWsEvent({type: 'call:leave', chatId: currentChatId});
      }
      sawCallActiveRef.current = false;
      joinedConnectionIdRef.current = '';
      isCallInitiatorRef.current = false;
      uniqueJoinersRef.current.clear();
      hadVideoRef.current = false;
      activeCallChatIdRef.current = null;
      setActiveCallChatId(null);
      setIsCallMinimized(false);
      setIsAudioEnabled(true);
      setIsVideoEnabled(false);
      isScreenSharingRef.current = false;
      setIsScreenSharing(false);
      virtualBackgroundRef.current = 'none';
      setVirtualBackgroundState('none');
      voiceEffectRef.current = 'none';
      setVoiceEffectState('none');
      monitorVoiceRef.current = false;
      setMonitorVoiceState(false);
      for (const timerId of callStickerTimersRef.current.values()) {
        window.clearTimeout(timerId);
      }
      callStickerTimersRef.current.clear();
      setCallStickers([]);
      if (!options?.preserveNoticeOrError) {
        setCallError(null);
        setCallNotice(null);
      }
      closeAllPeers();
      stopLocalMedia();
    },
    [closeAllPeers, sendWsEvent, stopLocalMedia],
  );

  const bindTransceiverTracks = useCallback(
    async (entry: PeerEntry) => {
      if (entry.closed || entry.pc.signalingState === 'closed') {
        return;
      }
      const currentLocal = localStreamRef.current;
      const audioTrack = currentLocal?.getAudioTracks()[0] ?? null;
      const videoTrack = currentLocal?.getVideoTracks()[0] ?? null;
      const screenTrack = localScreenStreamRef.current?.getVideoTracks()[0] ?? null;

      // Always keep transceivers sendrecv so toggling camera/screen share later uses instant replaceTrack without renegotiation storms.
      if (entry.audioTransceiver) {
        entry.audioTransceiver.direction = 'sendrecv';
        await entry.audioTransceiver.sender.replaceTrack(audioTrack).catch(() => {});
      }
      if (entry.videoTransceiver) {
        entry.videoTransceiver.direction = 'sendrecv';
        await entry.videoTransceiver.sender.replaceTrack(videoTrack).catch(() => {});
      }
      if (entry.screenTransceiver) {
        entry.screenTransceiver.direction = 'sendrecv';
        await entry.screenTransceiver.sender.replaceTrack(screenTrack).catch(() => {});
      }
      void applySenderBandwidthLimits(entry, isDataSaverEnabled());
    },
    [applySenderBandwidthLimits],
  );

  const createPeerConnection = useCallback(
    (remoteConnectionId: string, chatId: string, createLocalTransceivers: boolean): PeerEntry => {
      const pc = new RTCPeerConnection({
        iceServers: ICE_SERVERS,
        iceCandidatePoolSize: 4,
        bundlePolicy: 'max-bundle',
      });
      const remoteStream = new MediaStream();
      const remoteScreenStream = new MediaStream();
      const myConn = myConnectionIdRef.current;
      const polite = myConn < remoteConnectionId;

      let audioTransceiver: RTCRtpTransceiver | null = null;
      let videoTransceiver: RTCRtpTransceiver | null = null;
      let screenTransceiver: RTCRtpTransceiver | null = null;

      if (createLocalTransceivers) {
        const currentLocal = localStreamRef.current;
        const audioTrack = currentLocal?.getAudioTracks()[0] ?? null;
        const videoTrack = currentLocal?.getVideoTracks()[0] ?? null;
        const screenTrack = localScreenStreamRef.current?.getVideoTracks()[0] ?? null;

        audioTransceiver = pc.addTransceiver('audio', {direction: 'sendrecv'});
        if (audioTrack) {
          void audioTransceiver.sender.replaceTrack(audioTrack).catch(() => {});
        }

        videoTransceiver = pc.addTransceiver('video', {direction: 'sendrecv'});
        if (videoTrack) {
          void videoTransceiver.sender.replaceTrack(videoTrack).catch(() => {});
        }

        screenTransceiver = pc.addTransceiver('video', {direction: 'sendrecv'});
        if (screenTrack) {
          void screenTransceiver.sender.replaceTrack(screenTrack).catch(() => {});
        }
      }

      const entry: PeerEntry = {
        connectionId: remoteConnectionId,
        pc,
        remoteStream,
        remoteScreenStream,
        audioTransceiver,
        videoTransceiver,
        screenTransceiver,
        makingOffer: false,
        ignoreOffer: false,
        isSettingRemoteAnswerPending: false,
        needsNegotiation: false,
        pendingCandidates: [],
        polite,
        signalQueue: Promise.resolve(),
        iceRestartTimer: null,
        iceRestartAttempts: 0,
        closed: false,
      };

      const syncRemoteStreamState = () => {
        if (entry.closed) {
          return;
        }
        setRemoteStreams((prev) => ({
          ...prev,
          [remoteConnectionId]: new MediaStream(remoteStream.getTracks()),
        }));
      };

      const syncRemoteScreenStreamState = () => {
        if (entry.closed) {
          return;
        }
        setRemoteScreenStreams((prev) => ({
          ...prev,
          [remoteConnectionId]: new MediaStream(remoteScreenStream.getTracks()),
        }));
      };

      pc.ontrack = (event) => {
        if (entry.closed) {
          return;
        }
        const track = event.track;
        let isScreenTrack = false;

        if (track.kind === 'video') {
          if (entry.screenTransceiver && event.transceiver === entry.screenTransceiver) {
            isScreenTrack = true;
          } else if (entry.videoTransceiver && event.transceiver === entry.videoTransceiver) {
            isScreenTrack = false;
          } else {
            const negotiatedVideoTransceivers = pc
              .getTransceivers()
              .filter(
                (t) =>
                  t.mid !== null &&
                  (t.receiver.track?.kind === 'video' || t.sender.track?.kind === 'video'),
              );
            const videoIndex = negotiatedVideoTransceivers.indexOf(event.transceiver);
            isScreenTrack = videoIndex >= 1;
            if (videoIndex === 0 && !entry.videoTransceiver) {
              entry.videoTransceiver = event.transceiver;
            } else if (videoIndex === 1 && !entry.screenTransceiver) {
              entry.screenTransceiver = event.transceiver;
            }
          }
        } else if (track.kind === 'audio' && !entry.audioTransceiver) {
          entry.audioTransceiver = event.transceiver;
        }

        if (isScreenTrack) {
          if (remoteStream.getTracks().some((t) => t.id === track.id)) {
            remoteStream.removeTrack(track);
            syncRemoteStreamState();
          }
          if (!remoteScreenStream.getTracks().some((t) => t.id === track.id)) {
            remoteScreenStream.addTrack(track);
            syncRemoteScreenStreamState();
          }
          track.onended = () => {
            if (remoteScreenStream.getTracks().some((t) => t.id === track.id)) {
              remoteScreenStream.removeTrack(track);
              syncRemoteScreenStreamState();
            }
          };
        } else {
          if (remoteScreenStream.getTracks().some((t) => t.id === track.id)) {
            remoteScreenStream.removeTrack(track);
            syncRemoteScreenStreamState();
          }
          if (!remoteStream.getTracks().some((t) => t.id === track.id)) {
            remoteStream.addTrack(track);
            syncRemoteStreamState();
          }
          track.onended = () => {
            if (remoteStream.getTracks().some((t) => t.id === track.id)) {
              remoteStream.removeTrack(track);
              syncRemoteStreamState();
            }
          };
        }
      };

      pc.onicecandidate = (event) => {
        if (entry.closed || !event.candidate) {
          return;
        }
        sendWsEvent({
          type: 'call:signal',
          chatId,
          targetConnectionId: remoteConnectionId,
          signal: {
            type: 'ice',
            candidate: event.candidate.toJSON(),
          },
        });
      };

      pc.oniceconnectionstatechange = () => {
        if (entry.closed) {
          return;
        }
        const state = pc.iceConnectionState;
        if (state === 'connected' || state === 'completed') {
          clearPeerTimers(entry);
          entry.iceRestartAttempts = 0;
          void applySenderBandwidthLimits(entry, isDataSaverEnabled());
        } else if (state === 'disconnected') {
          scheduleIceRestart(entry, chatId, false);
        } else if (state === 'failed') {
          scheduleIceRestart(entry, chatId, true);
        }
      };

      pc.onconnectionstatechange = () => {
        if (entry.closed) {
          return;
        }
        const state = pc.connectionState;
        if (state === 'connected') {
          clearPeerTimers(entry);
          entry.iceRestartAttempts = 0;
          void applySenderBandwidthLimits(entry, isDataSaverEnabled());
        } else if (state === 'disconnected') {
          scheduleIceRestart(entry, chatId, false);
        } else if (state === 'failed') {
          scheduleIceRestart(entry, chatId, true);
        }
      };

      pc.onsignalingstatechange = () => {
        if (entry.closed) {
          return;
        }
        if (pc.signalingState === 'stable' && entry.needsNegotiation && !entry.makingOffer) {
          void sendOfferForPeer(entry, chatId);
        }
      };

      pc.onnegotiationneeded = () => {
        if (entry.closed) {
          return;
        }
        void sendOfferForPeer(entry, chatId);
      };

      peersRef.current.set(remoteConnectionId, entry);
      setRemoteStreams((prev) => ({
        ...prev,
        [remoteConnectionId]: remoteStream,
      }));
      setRemoteScreenStreams((prev) => ({
        ...prev,
        [remoteConnectionId]: remoteScreenStream,
      }));
      void applySenderBandwidthLimits(entry, isDataSaverEnabled());
      return entry;
    },
    [applySenderBandwidthLimits, clearPeerTimers, scheduleIceRestart, sendOfferForPeer, sendWsEvent],
  );

  const handleIncomingSignal = useCallback(
    ({
      chatId,
      fromConnectionId,
      signal,
    }: {
      chatId: string;
      fromConnectionId: string;
      signal: CallSignalPayload;
    }) => {
      if (activeCallChatIdRef.current !== chatId) {
        return;
      }
      let entry = peersRef.current.get(fromConnectionId);
      if (!entry) {
        entry = createPeerConnection(fromConnectionId, chatId, false);
      }

      const targetEntry = entry;
      targetEntry.signalQueue = targetEntry.signalQueue
        .then(async () => {
          if (targetEntry.closed || activeCallChatIdRef.current !== chatId) {
            return;
          }
          const {pc} = targetEntry;
          if (pc.signalingState === 'closed') {
            return;
          }

          if (signal.type === 'offer' && signal.sdp) {
            const readyForOffer =
              !targetEntry.makingOffer &&
              (pc.signalingState === 'stable' || targetEntry.isSettingRemoteAnswerPending);
            const offerCollision = !readyForOffer;

            targetEntry.ignoreOffer = !targetEntry.polite && offerCollision;
            if (targetEntry.ignoreOffer) {
              return;
            }

            await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));

            const negotiated = pc.getTransceivers().filter((t) => t.mid !== null);
            const audioTransceivers = negotiated.filter(
              (t) => t.receiver.track?.kind === 'audio' || t.sender.track?.kind === 'audio',
            );
            const videoTransceivers = negotiated.filter(
              (t) => t.receiver.track?.kind === 'video' || t.sender.track?.kind === 'video',
            );
            if (!targetEntry.audioTransceiver && audioTransceivers[0]) {
              targetEntry.audioTransceiver = audioTransceivers[0];
            }
            if (!targetEntry.videoTransceiver && videoTransceivers[0]) {
              targetEntry.videoTransceiver = videoTransceivers[0];
            }
            if (!targetEntry.screenTransceiver && videoTransceivers[1]) {
              targetEntry.screenTransceiver = videoTransceivers[1];
            }

            await bindTransceiverTracks(targetEntry);

            for (const candidate of targetEntry.pendingCandidates.splice(0)) {
              await pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
            }
            await pc.setLocalDescription();
            if (pc.localDescription && !targetEntry.closed) {
              sendWsEvent({
                type: 'call:signal',
                chatId,
                targetConnectionId: fromConnectionId,
                signal: {
                  type: 'answer',
                  sdp: pc.localDescription.toJSON(),
                },
              });
            }
            return;
          }

          if (signal.type === 'answer' && signal.sdp) {
            if (pc.signalingState !== 'have-local-offer') {
              return;
            }
            targetEntry.isSettingRemoteAnswerPending = true;
            try {
              await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
              for (const candidate of targetEntry.pendingCandidates.splice(0)) {
                await pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
              }
              void applySenderBandwidthLimits(targetEntry, isDataSaverEnabled());
            } finally {
              targetEntry.isSettingRemoteAnswerPending = false;
            }
            return;
          }

          if (signal.type === 'ice' && signal.candidate) {
            if (!pc.remoteDescription) {
              if (targetEntry.pendingCandidates.length < MAX_PENDING_CANDIDATES) {
                targetEntry.pendingCandidates.push(signal.candidate);
              }
              return;
            }
            try {
              await pc.addIceCandidate(new RTCIceCandidate(signal.candidate));
            } catch {
              if (!targetEntry.ignoreOffer) {
                // Ignore invalid late ICE candidates
              }
            }
          }
        })
        .catch(() => {
          // Keep the queue alive after stale signaling race conditions
        });
    },
    [applySenderBandwidthLimits, bindTransceiverTracks, createPeerConnection, sendWsEvent],
  );

  const startOrJoinCall = useCallback(
    async (chatId: string) => {
      if (isStartingCallRef.current) {
        return;
      }
      if (!senderName.trim()) {
        setCallError(tr('Stel eerst je naam in om te bellen.', 'Set your name first to start a call.'));
        return;
      }

      if (
        isGuestRef.current &&
        guestLimitsRef.current &&
        guestLimitsRef.current.callSecondsUsed >= guestLimitsRef.current.maxCallSeconds
      ) {
        setCallError(
          tr(
            'Dagelijkse bellimiet van 1 minuut bereikt zonder account. Log in om onbeperkt te bellen.',
            'Daily 1-minute call limit reached without an account. Sign in for unlimited calls.',
          ),
        );
        return;
      }

      const existingRoom = callsByChatIdRef.current[chatId];
      if (
        existingRoom &&
        existingRoom.participants.length >= MAX_CALL_PARTICIPANTS &&
        !existingRoom.participants.some((p) => p.connectionId === myConnectionIdRef.current)
      ) {
        setCallError(
          tr(
            `Dit gesprek zit vol (maximaal ${MAX_CALL_PARTICIPANTS} deelnemers tegelijk).`,
            `This call is full (maximum ${MAX_CALL_PARTICIPANTS} participants at once).`,
          ),
        );
        return;
      }

      if (activeCallChatIdRef.current === chatId) {
        setIsCallMinimized(false);
        return;
      }

      if (activeCallChatIdRef.current) {
        leaveCall();
      }

      isStartingCallRef.current = true;
      try {
        setCallError(null);
        setCallNotice(null);
        setIncomingCall(null);
        sawCallActiveRef.current = false;
        joinedConnectionIdRef.current = '';

        let audioOk = false;
        let rawAudioTrack: MediaStreamTrack | null = null;
        if (navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function') {
          try {
            const stream = await navigator.mediaDevices.getUserMedia({
              audio: {
                echoCancellation: true,
                noiseSuppression: true,
                autoGainControl: true,
              },
            });
            rawAudioTrack = stream.getAudioTracks()[0] ?? null;
            if (rawAudioTrack) {
              rawAudioTrack.onended = () => {
                if (rawAudioTrackRef.current !== rawAudioTrack) {
                  return;
                }
                rawAudioTrackRef.current = null;
                audioProcessorRef.current?.setMicTrack(null);
                audioProcessorRef.current?.setMicMuted(true);
                setIsAudioEnabled(false);
                const cid = activeCallChatIdRef.current;
                if (cid) {
                  setCallNotice(
                    tr(
                      'Microfoonverbinding verbroken — klik op de microfoon om opnieuw te verbinden.',
                      'Microphone disconnected — click the microphone button to reconnect.',
                    ),
                  );
                  sendWsEvent({
                    type: 'call:media-state',
                    chatId: cid,
                    audioEnabled: false,
                    videoEnabled: isVideoEnabledRef.current,
                    screenEnabled: isScreenSharingRef.current,
                  });
                }
              };
            }
            rawAudioTrackRef.current = rawAudioTrack;
            audioOk = Boolean(rawAudioTrack);
          } catch {
            rawAudioTrackRef.current = null;
            audioOk = false;
            setCallError(
              tr(
                'Geen microfoon gevonden of toegang geweigerd — je kunt wel meeluisteren en je camera aanzetten.',
                'No microphone found or access denied — you can still listen in and turn on your camera.',
              ),
            );
          }
        } else {
          rawAudioTrackRef.current = null;
          setCallError(
            tr(
              'Microfoon wordt niet ondersteund in deze browsercontext.',
              'Microphone is not supported in this browser context.',
            ),
          );
        }

        const audioProcessor = createCallAudioProcessor(rawAudioTrack);
        audioProcessorRef.current = audioProcessor;
        audioProcessor.setVoiceEffect(voiceEffectRef.current);
        audioProcessor.setMonitorVoice(monitorVoiceRef.current);
        audioProcessor.setMicMuted(!audioOk);

        const outgoingAudio = audioProcessor.outgoingTrack ?? rawAudioTrack;
        if (outgoingAudio) {
          const nextStream = new MediaStream([outgoingAudio]);
          localStreamRef.current = nextStream;
          setLocalStream(new MediaStream(nextStream.getTracks()));
        } else {
          localStreamRef.current = new MediaStream();
          setLocalStream(null);
        }

        setIsAudioEnabled(audioOk);
        setIsVideoEnabled(false);
        setIsCallMinimized(false);
        activeCallChatIdRef.current = chatId;
        setActiveCallChatId(chatId);

        const isNewCall = !callsByChatIdRef.current[chatId];
        isCallInitiatorRef.current = isNewCall;
        uniqueJoinersRef.current = new Set([senderName.trim()]);
        hadVideoRef.current = false;

        if (isNewCall) {
          onCallLogEventRef.current?.({
            action: 'start',
            chatId,
            hasVideo: false,
            participantNames: [senderName.trim()],
          });
        }

        const targetChat = chatsRef.current.find((c) => c.id === chatId);
        const myLower = senderName.trim().toLowerCase();
        const otherNames = (targetChat?.participantNames ?? []).filter(
          (n) => n.trim().toLowerCase() !== myLower,
        );
        const chatTitle =
          targetChat?.type === 'public'
            ? targetChat.name || tr('De publieke groepschat', 'The public group chat')
            : targetChat?.hasCustomName && targetChat.name.trim()
              ? targetChat.name.trim()
              : otherNames.length > 0
                ? otherNames.join(', ')
                : targetChat?.name || senderName.trim();

        const sent = sendWsEvent({
          type: 'call:join',
          chatId,
          audioEnabled: audioOk,
          videoEnabled: false,
          screenEnabled: false,
          chatTitle,
          chatType: targetChat?.type === 'private' ? 'private' : 'public',
          participantUids: targetChat?.participantUids,
        });
        joinedConnectionIdRef.current =
          sent && myConnectionIdRef.current ? myConnectionIdRef.current : '';
      } finally {
        isStartingCallRef.current = false;
      }
    },
    [leaveCall, sendWsEvent, senderName],
  );

  const toggleAudio = useCallback(async () => {
    const currentChatId = activeCallChatIdRef.current;
    if (!currentChatId || isTogglingAudioRef.current) {
      return;
    }

    const existingRawTrack = rawAudioTrackRef.current;
    if (existingRawTrack && existingRawTrack.readyState === 'live') {
      const next = !isAudioEnabledRef.current;
      existingRawTrack.enabled = next;
      audioProcessorRef.current?.setMicMuted(!next);
      setIsAudioEnabled(next);
      sendWsEvent({
        type: 'call:media-state',
        chatId: currentChatId,
        audioEnabled: next,
        videoEnabled: isVideoEnabledRef.current,
        screenEnabled: isScreenSharingRef.current,
      });
      return;
    }

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      setCallError(
        tr(
          'Microfoon wordt niet ondersteund in deze browser.',
          'Microphone is not supported in this browser.',
        ),
      );
      return;
    }

    isTogglingAudioRef.current = true;
    try {
      const audioStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      const newTrack = audioStream.getAudioTracks()[0];
      if (!newTrack) {
        return;
      }
      if (activeCallChatIdRef.current !== currentChatId) {
        audioStream.getTracks().forEach((t) => t.stop());
        return;
      }
      newTrack.onended = () => {
        if (rawAudioTrackRef.current !== newTrack) {
          return;
        }
        rawAudioTrackRef.current = null;
        audioProcessorRef.current?.setMicTrack(null);
        audioProcessorRef.current?.setMicMuted(true);
        setIsAudioEnabled(false);
        const cid = activeCallChatIdRef.current;
        if (cid) {
          setCallNotice(
            tr(
              'Microfoonverbinding verbroken — klik op de microfoon om opnieuw te verbinden.',
              'Microphone disconnected — click the microphone button to reconnect.',
            ),
          );
          sendWsEvent({
            type: 'call:media-state',
            chatId: cid,
            audioEnabled: false,
            videoEnabled: isVideoEnabledRef.current,
            screenEnabled: isScreenSharingRef.current,
          });
        }
      };
      rawAudioTrackRef.current = newTrack;

      if (audioProcessorRef.current) {
        audioProcessorRef.current.setMicTrack(newTrack);
        audioProcessorRef.current.setMicMuted(false);
        const outgoing = audioProcessorRef.current.outgoingTrack ?? newTrack;
        if (!localStreamRef.current?.getAudioTracks().some((t) => t.id === outgoing.id)) {
          await applyOutgoingAudioTrack(outgoing);
        }
      } else {
        const processor = createCallAudioProcessor(newTrack);
        audioProcessorRef.current = processor;
        processor.setVoiceEffect(voiceEffectRef.current);
        processor.setMonitorVoice(monitorVoiceRef.current);
        processor.setMicMuted(false);
        await applyOutgoingAudioTrack(processor.outgoingTrack ?? newTrack);
      }

      setCallError(null);
      setIsAudioEnabled(true);
      sendWsEvent({
        type: 'call:media-state',
        chatId: currentChatId,
        audioEnabled: true,
        videoEnabled: isVideoEnabledRef.current,
        screenEnabled: isScreenSharingRef.current,
      });
    } catch {
      setCallError(
        tr(
          'Kan microfoon niet inschakelen. Controleer de microfoontoestemming.',
          'Could not enable microphone. Check your microphone permission.',
        ),
      );
    } finally {
      isTogglingAudioRef.current = false;
    }
  }, [applyOutgoingAudioTrack, sendWsEvent]);

  const toggleVideo = useCallback(async () => {
    const currentChatId = activeCallChatIdRef.current;
    if (!currentChatId || isTogglingVideoRef.current) {
      return;
    }

    isTogglingVideoRef.current = true;
    try {
      const stream = localStreamRef.current;
      if (isVideoEnabledRef.current) {
        disposeBackgroundProcessor();
        if (rawVideoTrackRef.current) {
          rawVideoTrackRef.current.onended = null;
          try {
            rawVideoTrackRef.current.stop();
          } catch {
            // Ignore
          }
          rawVideoTrackRef.current = null;
        }
        if (stream) {
          for (const track of stream.getVideoTracks()) {
            track.stop();
            stream.removeTrack(track);
          }
        }
        await applyOutgoingVideoTrack(null);
        setIsVideoEnabled(false);
        sendWsEvent({
          type: 'call:media-state',
          chatId: currentChatId,
          audioEnabled: isAudioEnabledRef.current,
          videoEnabled: false,
          screenEnabled: isScreenSharingRef.current,
        });
        return;
      }

      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
        setCallError(
          tr(
            'Camera wordt niet ondersteund in deze browser.',
            'Camera is not supported in this browser.',
          ),
        );
        return;
      }

      const saverEnabled = isDataSaverEnabled();
      const videoStream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: {ideal: saverEnabled ? 640 : 1280},
          height: {ideal: saverEnabled ? 360 : 720},
          frameRate: {ideal: saverEnabled ? 20 : 30},
        },
      });
      const rawTrack = videoStream.getVideoTracks()[0];
      if (!rawTrack) {
        return;
      }
      if (activeCallChatIdRef.current !== currentChatId) {
        videoStream.getTracks().forEach((t) => t.stop());
        return;
      }
      if ('contentHint' in rawTrack) {
        try {
          rawTrack.contentHint = 'motion';
        } catch {
          // Ignore unsupported contentHint
        }
      }
      rawTrack.onended = () => {
        if (rawVideoTrackRef.current !== rawTrack) {
          return;
        }
        disposeBackgroundProcessor();
        rawVideoTrackRef.current = null;
        void applyOutgoingVideoTrack(null);
        setIsVideoEnabled(false);
        const cid = activeCallChatIdRef.current;
        if (cid) {
          sendWsEvent({
            type: 'call:media-state',
            chatId: cid,
            audioEnabled: isAudioEnabledRef.current,
            videoEnabled: false,
            screenEnabled: isScreenSharingRef.current,
          });
        }
      };
      rawVideoTrackRef.current = rawTrack;

      let outgoingTrack: MediaStreamTrack = rawTrack;
      const desiredBg = virtualBackgroundRef.current;
      const desiredConfig = resolveBackgroundConfig(desiredBg);
      if (desiredConfig) {
        const token = ++bgSwitchTokenRef.current;
        setIsPreparingBackground(true);
        try {
          const processor = await createVirtualBackgroundProcessor(rawTrack, desiredConfig);
          if (
            token !== bgSwitchTokenRef.current ||
            activeCallChatIdRef.current !== currentChatId
          ) {
            processor.dispose();
            return;
          }
          bgProcessorRef.current = processor;
          outgoingTrack = processor.track;
        } catch {
          if (
            token !== bgSwitchTokenRef.current ||
            activeCallChatIdRef.current !== currentChatId
          ) {
            return;
          }
          virtualBackgroundRef.current = 'none';
          setVirtualBackgroundState('none');
          setCallError(
            tr(
              'Virtuele achtergrond kon niet worden gestart; normale camera actief.',
              'Virtual background could not be started; normal camera is active.',
            ),
          );
        } finally {
          if (token === bgSwitchTokenRef.current) {
            setIsPreparingBackground(false);
          }
        }
      } else if (desiredBg !== 'none') {
        virtualBackgroundRef.current = 'none';
        setVirtualBackgroundState('none');
      }

      if (activeCallChatIdRef.current !== currentChatId) {
        rawTrack.onended = null;
        rawTrack.stop();
        if (rawVideoTrackRef.current === rawTrack) {
          rawVideoTrackRef.current = null;
        }
        disposeBackgroundProcessor();
        return;
      }

      await applyOutgoingVideoTrack(outgoingTrack);

      if (!desiredConfig) {
        setCallError(null);
      }
      setIsVideoEnabled(true);
      sendWsEvent({
        type: 'call:media-state',
        chatId: currentChatId,
        audioEnabled: isAudioEnabledRef.current,
        videoEnabled: true,
        screenEnabled: isScreenSharingRef.current,
      });
    } catch {
      setCallError(
        tr(
          'Kan camera niet aanzetten. Controleer de cameratoestemming.',
          'Could not turn on camera. Check your camera permission.',
        ),
      );
    } finally {
      isTogglingVideoRef.current = false;
    }
  }, [applyOutgoingVideoTrack, disposeBackgroundProcessor, resolveBackgroundConfig, sendWsEvent]);

  const stopScreenShareInternal = useCallback(
    async (notifyChatId?: string | null) => {
      audioProcessorRef.current?.setScreenAudioTrack(null);
      if (rawScreenAudioTrackRef.current) {
        rawScreenAudioTrackRef.current.onended = null;
        try {
          rawScreenAudioTrackRef.current.stop();
        } catch {
          // Ignore
        }
        rawScreenAudioTrackRef.current = null;
      }
      const existingScreen = localScreenStreamRef.current;
      if (existingScreen) {
        for (const track of existingScreen.getTracks()) {
          track.onended = null;
          try {
            track.stop();
          } catch {
            // Ignore
          }
        }
      }
      isScreenSharingRef.current = false;
      setIsScreenSharing(false);
      await applyOutgoingScreenTrack(null);
      if (notifyChatId && activeCallChatIdRef.current === notifyChatId) {
        sendWsEvent({
          type: 'call:media-state',
          chatId: notifyChatId,
          audioEnabled: isAudioEnabledRef.current,
          videoEnabled: isVideoEnabledRef.current,
          screenEnabled: false,
        });
      }
    },
    [applyOutgoingScreenTrack, sendWsEvent],
  );

  const toggleScreenShare = useCallback(async () => {
    const currentChatId = activeCallChatIdRef.current;
    if (!currentChatId || isTogglingScreenRef.current) {
      return;
    }

    isTogglingScreenRef.current = true;
    try {
      if (isScreenSharingRef.current) {
        await stopScreenShareInternal(currentChatId);
        return;
      }

      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getDisplayMedia !== 'function') {
        setCallError(
          tr(
            'Scherm delen wordt niet ondersteund op dit apparaat of in deze browser.',
            'Screen sharing is not supported on this device or in this browser.',
          ),
        );
        return;
      }

      const saverEnabled = isDataSaverEnabled();
      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          width: {ideal: saverEnabled ? 1280 : 1920},
          height: {ideal: saverEnabled ? 720 : 1080},
          frameRate: {ideal: saverEnabled ? 12 : 30},
        },
        audio: true,
      });

      const screenVideoTrack = displayStream.getVideoTracks()[0];
      if (!screenVideoTrack) {
        displayStream.getTracks().forEach((t) => t.stop());
        return;
      }

      if (activeCallChatIdRef.current !== currentChatId) {
        displayStream.getTracks().forEach((t) => t.stop());
        return;
      }

      if ('contentHint' in screenVideoTrack) {
        try {
          screenVideoTrack.contentHint = 'detail';
        } catch {
          // Ignore unsupported contentHint
        }
      }

      const screenAudioTrack = displayStream.getAudioTracks()[0] ?? null;
      if (screenAudioTrack) {
        screenAudioTrack.onended = () => {
          if (rawScreenAudioTrackRef.current !== screenAudioTrack) {
            return;
          }
          audioProcessorRef.current?.setScreenAudioTrack(null);
          rawScreenAudioTrackRef.current = null;
        };
        rawScreenAudioTrackRef.current = screenAudioTrack;
        if (!audioProcessorRef.current) {
          const processor = createCallAudioProcessor(rawAudioTrackRef.current);
          audioProcessorRef.current = processor;
          processor.setVoiceEffect(voiceEffectRef.current);
          processor.setMonitorVoice(monitorVoiceRef.current);
          processor.setMicMuted(!isAudioEnabledRef.current);
          if (processor.outgoingTrack) {
            await applyOutgoingAudioTrack(processor.outgoingTrack);
          }
        }
        audioProcessorRef.current.setScreenAudioTrack(screenAudioTrack);
      }

      screenVideoTrack.onended = () => {
        void stopScreenShareInternal(currentChatId);
      };

      isScreenSharingRef.current = true;
      setIsScreenSharing(true);
      await applyOutgoingScreenTrack(screenVideoTrack);
      setCallError(null);
      sendWsEvent({
        type: 'call:media-state',
        chatId: currentChatId,
        audioEnabled: isAudioEnabledRef.current,
        videoEnabled: isVideoEnabledRef.current,
        screenEnabled: true,
      });
    } catch (err) {
      const errName = err instanceof Error ? err.name : '';
      if (errName === 'AbortError' || errName === 'NotAllowedError') {
        return;
      }
      setCallError(
        tr(
          'Kan scherm delen niet starten. Controleer je browsertoestemming.',
          'Could not start screen sharing. Check your browser permission.',
        ),
      );
    } finally {
      isTogglingScreenRef.current = false;
    }
  }, [applyOutgoingAudioTrack, applyOutgoingScreenTrack, sendWsEvent, stopScreenShareInternal]);

  const applyVirtualBackground = useCallback(
    async (mode: VirtualBackgroundId, listOverride?: CustomVirtualBackground[]) => {
      const resolvedConfig = resolveBackgroundConfig(mode, listOverride);
      const effectiveMode: VirtualBackgroundId = resolvedConfig ? mode : 'none';

      virtualBackgroundRef.current = effectiveMode;
      setVirtualBackgroundState(effectiveMode);

      if (!activeCallChatIdRef.current) {
        return;
      }

      if (!isVideoEnabledRef.current || !rawVideoTrackRef.current) {
        if (resolvedConfig) {
          await toggleVideo();
        }
        return;
      }

      if (!resolvedConfig) {
        disposeBackgroundProcessor();
        await applyOutgoingVideoTrack(rawVideoTrackRef.current);
        return;
      }

      if (bgProcessorRef.current) {
        bgProcessorRef.current.setBackground(resolvedConfig);
        return;
      }

      const rawTrack = rawVideoTrackRef.current;
      const token = ++bgSwitchTokenRef.current;
      setIsPreparingBackground(true);
      try {
        const processor = await createVirtualBackgroundProcessor(rawTrack, resolvedConfig);
        if (
          token !== bgSwitchTokenRef.current ||
          !isVideoEnabledRef.current ||
          rawVideoTrackRef.current !== rawTrack
        ) {
          processor.dispose();
          return;
        }
        bgProcessorRef.current = processor;
        await applyOutgoingVideoTrack(processor.track);
        setCallError(null);
      } catch {
        if (token === bgSwitchTokenRef.current) {
          virtualBackgroundRef.current = 'none';
          setVirtualBackgroundState('none');
          setCallError(
            tr(
              'Kon virtuele achtergrond niet laden op dit apparaat.',
              'Could not load the virtual background on this device.',
            ),
          );
        }
      } finally {
        if (token === bgSwitchTokenRef.current) {
          setIsPreparingBackground(false);
        }
      }
    },
    [applyOutgoingVideoTrack, disposeBackgroundProcessor, resolveBackgroundConfig, toggleVideo],
  );

  const setVirtualBackground = useCallback(
    async (mode: VirtualBackgroundId) => {
      await applyVirtualBackground(mode);
    },
    [applyVirtualBackground],
  );

  const addCustomBackgroundFromFile = useCallback(
    async (
      file: File,
      options?: {label?: string; sourceType?: 'upload' | 'ai'},
    ): Promise<boolean> => {
      if (isGuestRef.current) {
        setCallError(
          tr(
            'Zonder account kun je geen eigen foto uploaden of genereren.',
            'You cannot upload or generate custom photos without an account.',
          ),
        );
        return false;
      }
      try {
        const src = await encodeCustomBackgroundFile(file);
        const sourceType = options?.sourceType ?? 'upload';
        const rawName = (options?.label || file.name.replace(/\.[^.]+$/, '') || '')
          .trim()
          .slice(0, 32);
        const label =
          rawName ||
          (sourceType === 'ai' ? tr('AI foto', 'AI photo') : tr('Eigen foto', 'Custom photo'));
        const id: CustomVirtualBackgroundId = `custom:${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

        const newItem: CustomVirtualBackground = {
          id,
          label,
          src,
          sourceType,
          createdAt: Date.now(),
        };

        const nextList = [newItem, ...customBackgroundsRef.current].slice(0, 8);
        customBackgroundsRef.current = nextList;
        setCustomBackgrounds(nextList);
        saveCustomBackgrounds(nextList);

        await applyVirtualBackground(id, nextList);
        return true;
      } catch (err) {
        setCallError(
          err instanceof Error && err.message
            ? translateServerMessage(err.message)
            : tr(
                'Kon gekozen foto niet instellen als achtergrond.',
                'Could not set the selected photo as background.',
              ),
        );
        return false;
      }
    },
    [applyVirtualBackground],
  );

  const removeCustomBackground = useCallback(
    async (id: CustomVirtualBackgroundId) => {
      const nextList = customBackgroundsRef.current.filter((item) => item.id !== id);
      customBackgroundsRef.current = nextList;
      setCustomBackgrounds(nextList);
      saveCustomBackgrounds(nextList);

      if (virtualBackgroundRef.current === id) {
        await applyVirtualBackground('none', nextList);
      }
    },
    [applyVirtualBackground],
  );

  const setVoiceEffect = useCallback((effect: VoiceEffectId) => {
    voiceEffectRef.current = effect;
    setVoiceEffectState(effect);
    audioProcessorRef.current?.setVoiceEffect(effect);
  }, []);

  const setMonitorVoice = useCallback((enabled: boolean) => {
    monitorVoiceRef.current = enabled;
    setMonitorVoiceState(enabled);
    audioProcessorRef.current?.setMonitorVoice(enabled);
  }, []);

  const playSoundboardEffect = useCallback(
    async (effect: SoundboardEffectId) => {
      if (!activeCallChatIdRef.current) {
        return;
      }
      if (!audioProcessorRef.current) {
        const processor = createCallAudioProcessor(rawAudioTrackRef.current);
        audioProcessorRef.current = processor;
        processor.setVoiceEffect(voiceEffectRef.current);
        processor.setMonitorVoice(monitorVoiceRef.current);
        processor.setMicMuted(!isAudioEnabledRef.current);
        if (processor.outgoingTrack) {
          await applyOutgoingAudioTrack(processor.outgoingTrack);
        }
      }
      audioProcessorRef.current?.playSoundboardEffect(effect);
    },
    [applyOutgoingAudioTrack],
  );

  useEffect(() => {
    const handleDataSaverChange = () => {
      const saver = isDataSaverEnabled();
      for (const peer of peersRef.current.values()) {
        void applySenderBandwidthLimits(peer, saver);
      }
      if (rawVideoTrackRef.current && rawVideoTrackRef.current.readyState === 'live') {
        void rawVideoTrackRef.current
          .applyConstraints({
            width: {ideal: saver ? 640 : 1280},
            height: {ideal: saver ? 360 : 720},
            frameRate: {ideal: saver ? 20 : 30},
          })
          .catch(() => {});
      }
      const screenTrack = localScreenStreamRef.current?.getVideoTracks()[0];
      if (screenTrack && screenTrack.readyState === 'live') {
        void screenTrack
          .applyConstraints({
            width: {ideal: saver ? 1280 : 1920},
            height: {ideal: saver ? 720 : 1080},
            frameRate: {ideal: saver ? 12 : 30},
          })
          .catch(() => {});
      }
    };
    window.addEventListener('opentalk-data-saver-change', handleDataSaverChange);
    return () => {
      window.removeEventListener('opentalk-data-saver-change', handleDataSaverChange);
    };
  }, [applySenderBandwidthLimits]);

  const acceptIncomingCall = useCallback(() => {
    if (!incomingCall) {
      return;
    }
    if (
      isGuestRef.current &&
      guestLimitsRef.current &&
      guestLimitsRef.current.callSecondsUsed >= guestLimitsRef.current.maxCallSeconds
    ) {
      sendWsEvent({type: 'call:decline', chatId: incomingCall.chatId});
      setIncomingCall(null);
      setCallError(
        tr(
          'Dagelijkse bellimiet van 1 minuut bereikt zonder account. Log in om onbeperkt te bellen.',
          'Daily 1-minute call limit reached without an account. Sign in for unlimited calls.',
        ),
      );
      return;
    }
    const targetChatId = incomingCall.chatId;
    setIncomingCall(null);
    onSelectChat(targetChatId);
    void startOrJoinCall(targetChatId);
  }, [incomingCall, onSelectChat, sendWsEvent, startOrJoinCall]);

  const declineCall = useCallback(
    (chatId: string) => {
      if (!chatId) {
        return;
      }
      const room = callsByChatIdRef.current[chatId];
      if (room?.startedAt) {
        const key = `${chatId}:${room.startedAt}`;
        setDeclinedCallKeys((prev) => {
          if (prev.has(key)) {
            return prev;
          }
          const next = new Set(prev);
          next.add(key);
          return next;
        });
      }
      sendWsEvent({type: 'call:decline', chatId});
      setIncomingCall((prev) => (prev && prev.chatId === chatId ? null : prev));
    },
    [sendWsEvent],
  );

  const declineIncomingCall = useCallback(() => {
    if (!incomingCall) {
      return;
    }
    declineCall(incomingCall.chatId);
  }, [declineCall, incomingCall]);

  useEffect(() => {
    return subscribeCallEvents({
      onIncomingCall: (event) => {
        if (activeCallChatIdRef.current) {
          return;
        }
        const myNameLower = senderNameRef.current.trim().toLowerCase();
        if (
          event.callerConnectionId === myConnectionIdRef.current ||
          (myNameLower && event.callerName.trim().toLowerCase() === myNameLower)
        ) {
          return;
        }
        const targetChat = chatsRef.current.find((c) => c.id === event.chatId);
        if (
          (event.chatId === 'public' || targetChat?.type === 'public') &&
          !isPublicChatNotificationsEnabled()
        ) {
          return;
        }
        setIncomingCall(event);
        showCallBrowserNotification({
          callerName: event.callerName,
          callerGuest: event.callerGuest,
          chatTitle: event.chatTitle,
          isGroup: event.isGroup,
          onClick: () => {
            onSelectChat(event.chatId);
          },
        });
      },
      onCallDeclined: ({chatId, declinedBy}) => {
        const myNameLower = senderNameRef.current.trim().toLowerCase();
        const declinedByLower = declinedBy.trim().toLowerCase();
        const isSelfDecline = Boolean(myNameLower && declinedByLower === myNameLower);
        if (isSelfDecline) {
          setIncomingCall((prev) => (prev && prev.chatId === chatId ? null : prev));
          const room = callsByChatIdRef.current[chatId];
          if (room?.startedAt) {
            const key = `${chatId}:${room.startedAt}`;
            setDeclinedCallKeys((prev) => {
              if (prev.has(key)) {
                return prev;
              }
              const next = new Set(prev);
              next.add(key);
              return next;
            });
          }
          return;
        }
        const targetChat = chatsRef.current.find((c) => c.id === chatId);
        const isPublicChat = chatId === 'public' || targetChat?.type === 'public';
        if (
          isPublicChat &&
          !isPublicChatNotificationsEnabled() &&
          activeCallChatIdRef.current !== chatId
        ) {
          return;
        }
        if (activeCallChatIdRef.current !== chatId) {
          return;
        }
        setCallNotice(
          tr(
            `${declinedBy} heeft het gesprek geweigerd.`,
            `${declinedBy} declined the call.`,
          ),
        );
        const isOneOnOnePrivate = Boolean(
          targetChat &&
            targetChat.type === 'private' &&
            !targetChat.hasCustomName &&
            (targetChat.participantNames?.length ?? 0) <= 2,
        );
        const room = callsByChatIdRef.current[chatId];
        if (isOneOnOnePrivate && (!room || room.participants.length <= 1)) {
          leaveCall('declined', {preserveNoticeOrError: true});
        }
        if (declineTimerRef.current !== null) {
          window.clearTimeout(declineTimerRef.current);
        }
        declineTimerRef.current = window.setTimeout(() => {
          declineTimerRef.current = null;
          setCallNotice(null);
        }, 3000);
      },
      onCallJoinRejected: ({chatId, message}) => {
        setIncomingCall(null);
        if (activeCallChatIdRef.current === chatId || activeCallChatIdRef.current) {
          leaveCall('ended', {preserveNoticeOrError: true});
        }
        setCallError(translateServerMessage(message));
      },
      onCallLimitReached: ({chatId, message}) => {
        setIncomingCall(null);
        if (activeCallChatIdRef.current === chatId || activeCallChatIdRef.current) {
          leaveCall('ended', {preserveNoticeOrError: true});
        }
        setCallError(translateServerMessage(message));
      },
      onCallSignal: (payload) => {
        void handleIncomingSignal(payload);
      },
      onCallSticker: ({chatId, reaction}) => {
        if (activeCallChatIdRef.current !== chatId) {
          return;
        }
        setCallStickers((prev) => [...prev.slice(-9), reaction]);
        const timerId = window.setTimeout(() => {
          callStickerTimersRef.current.delete(reaction.id);
          setCallStickers((prev) => prev.filter((item) => item.id !== reaction.id));
        }, 3800);
        callStickerTimersRef.current.set(reaction.id, timerId);
      },
    });
  }, [handleIncomingSignal, leaveCall, onSelectChat, subscribeCallEvents]);

  const sendCallSticker = useCallback(
    (sticker: UserSticker) => {
      const currentChatId = activeCallChatIdRef.current;
      if (!currentChatId || isGuestRef.current) {
        return;
      }
      const localId = `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const reaction: CallStickerReaction = {
        id: localId,
        chatId: currentChatId,
        connectionId: myConnectionIdRef.current,
        senderName: senderNameRef.current || tr('Jij', 'You'),
        stickerId: sticker.id,
        stickerUrl: sticker.url,
        stickerName: sticker.name || 'Sticker',
        createdAt: Date.now(),
      };
      setCallStickers((prev) => [...prev.slice(-9), reaction]);
      const timerId = window.setTimeout(() => {
        callStickerTimersRef.current.delete(localId);
        setCallStickers((prev) => prev.filter((item) => item.id !== localId));
      }, 3800);
      callStickerTimersRef.current.set(localId, timerId);

      sendWsEvent({
        type: 'call:sticker',
        chatId: currentChatId,
        stickerId: sticker.id,
        stickerUrl: sticker.url,
        stickerName: sticker.name || 'Sticker',
      });
    },
    [sendWsEvent],
  );

  useEffect(() => {
    if (incomingCall && !callsByChatId[incomingCall.chatId]) {
      setIncomingCall(null);
    }
  }, [callsByChatId, incomingCall]);

  useEffect(() => {
    if (!activeCallChatId || !isConnected || !myConnectionId) {
      return;
    }
    if (joinedConnectionIdRef.current === myConnectionId) {
      return;
    }
    // Re-register in the active call room after WebSocket reconnects or initial join completes
    sawCallActiveRef.current = false;
    const targetChat = chatsRef.current.find((c) => c.id === activeCallChatId);
    const myLower = senderNameRef.current.trim().toLowerCase();
    const otherNames = (targetChat?.participantNames ?? []).filter(
      (n) => n.trim().toLowerCase() !== myLower,
    );
    const chatTitle =
      targetChat?.type === 'public'
        ? targetChat.name || tr('De publieke groepschat', 'The public group chat')
        : targetChat?.hasCustomName && targetChat.name.trim()
          ? targetChat.name.trim()
          : otherNames.length > 0
            ? otherNames.join(', ')
            : targetChat?.name || senderNameRef.current.trim();

    const sent = sendWsEvent({
      type: 'call:join',
      chatId: activeCallChatId,
      audioEnabled: isAudioEnabledRef.current,
      videoEnabled: isVideoEnabledRef.current,
      screenEnabled: isScreenSharingRef.current,
      chatTitle,
      chatType: targetChat?.type === 'private' ? 'private' : 'public',
      participantUids: targetChat?.participantUids,
    });
    if (sent) {
      joinedConnectionIdRef.current = myConnectionId;
    }
  }, [activeCallChatId, isConnected, myConnectionId, sendWsEvent]);

  useEffect(() => {
    if (!activeCallChatId) {
      if (callAbsenceTimerRef.current !== null) {
        window.clearTimeout(callAbsenceTimerRef.current);
        callAbsenceTimerRef.current = null;
      }
      return;
    }

    const scheduleGraceLeave = () => {
      if (callAbsenceTimerRef.current !== null) {
        return;
      }
      callAbsenceTimerRef.current = window.setTimeout(() => {
        callAbsenceTimerRef.current = null;
        if (
          activeCallChatIdRef.current !== activeCallChatId ||
          !isConnectedRef.current ||
          !myConnectionIdRef.current ||
          joinedConnectionIdRef.current !== myConnectionIdRef.current ||
          !sawCallActiveRef.current
        ) {
          return;
        }
        const latestRoom = callsByChatIdRef.current[activeCallChatId];
        const stillPresent = Boolean(
          latestRoom?.participants.some((p) => p.connectionId === myConnectionIdRef.current),
        );
        if (!stillPresent) {
          leaveCall();
        }
      }, CALL_ABSENCE_GRACE_MS);
    };

    const room = callsByChatId[activeCallChatId];
    if (!room) {
      if (
        isConnected &&
        myConnectionId &&
        joinedConnectionIdRef.current === myConnectionId &&
        sawCallActiveRef.current
      ) {
        scheduleGraceLeave();
      }
      return;
    }

    const mePresent = room.participants.some((p) => p.connectionId === myConnectionId);
    if (mePresent) {
      sawCallActiveRef.current = true;
      if (callAbsenceTimerRef.current !== null) {
        window.clearTimeout(callAbsenceTimerRef.current);
        callAbsenceTimerRef.current = null;
      }
    } else if (
      isConnected &&
      myConnectionId &&
      joinedConnectionIdRef.current === myConnectionId &&
      sawCallActiveRef.current
    ) {
      scheduleGraceLeave();
      return;
    }

    const remoteIds = new Set(
      room.participants
        .map((p) => p.connectionId)
        .filter((cid) => cid && cid !== myConnectionId),
    );

    for (const [cid, peer] of peersRef.current.entries()) {
      if (!remoteIds.has(cid)) {
        closePeerEntry(peer);
        peersRef.current.delete(cid);
        setRemoteStreams((prev) => {
          if (!(cid in prev)) {
            return prev;
          }
          const next = {...prev};
          delete next[cid];
          return next;
        });
        setRemoteScreenStreams((prev) => {
          if (!(cid in prev)) {
            return prev;
          }
          const next = {...prev};
          delete next[cid];
          return next;
        });
      }
    }

    for (const cid of remoteIds) {
      if (!peersRef.current.has(cid)) {
        const shouldInitiateOffer = myConnectionId > cid;
        createPeerConnection(cid, activeCallChatId, shouldInitiateOffer);
      }
    }

    if (isCallInitiatorRef.current) {
      let changed = false;
      for (const p of room.participants) {
        const clean = p.senderName.trim();
        if (clean && !uniqueJoinersRef.current.has(clean)) {
          uniqueJoinersRef.current.add(clean);
          changed = true;
        }
        if ((p.videoEnabled || p.screenEnabled) && !hadVideoRef.current) {
          hadVideoRef.current = true;
          changed = true;
        }
      }
      if (changed) {
        onCallLogEventRef.current?.({
          action: 'update',
          chatId: activeCallChatId,
          hasVideo: hadVideoRef.current,
          participantNames: Array.from(uniqueJoinersRef.current),
        });
      }
    }
  }, [
    activeCallChatId,
    callsByChatId,
    closePeerEntry,
    createPeerConnection,
    isConnected,
    leaveCall,
    myConnectionId,
  ]);

  useEffect(() => {
    return () => {
      if (declineTimerRef.current !== null) {
        window.clearTimeout(declineTimerRef.current);
      }
      if (callAbsenceTimerRef.current !== null) {
        window.clearTimeout(callAbsenceTimerRef.current);
      }
      closeAllPeers();
      stopLocalMedia();
    };
  }, [closeAllPeers, stopLocalMedia]);

  const activeCallRoom = activeCallChatId ? callsByChatId[activeCallChatId] ?? null : null;

  return {
    activeCallChatId,
    activeCallRoom,
    incomingCall,
    isAudioEnabled,
    isVideoEnabled,
    isScreenSharing,
    virtualBackground,
    customBackgrounds,
    isPreparingBackground,
    voiceEffect,
    monitorVoice,
    isCallMinimized,
    callError,
    callNotice,
    localStream,
    localScreenStream,
    remoteStreams,
    remoteScreenStreams,
    callStickers,
    setIsCallMinimized,
    dismissCallError: () => setCallError(null),
    startOrJoinCall,
    acceptIncomingCall,
    declineIncomingCall,
    declineCall,
    declinedCallKeys,
    leaveCall,
    toggleAudio,
    toggleVideo,
    toggleScreenShare,
    setVirtualBackground,
    addCustomBackgroundFromFile,
    removeCustomBackground,
    setVoiceEffect,
    setMonitorVoice,
    playSoundboardEffect,
    sendCallSticker,
  };
}
