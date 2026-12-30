import {
  Camera,
  Check,
  Mic,
  MicOff,
  RotateCcw,
  SwitchCamera,
  Video,
  X,
} from 'lucide-react';
import {AnimatePresence, motion} from 'motion/react';
import {useCallback, useEffect, useRef, useState} from 'react';
import {tr, useLanguage} from '../i18n/index.tsx';
import {SimpleVideoPlayer} from './SimpleVideoPlayer.tsx';
import {
  TRANSITION_BANNER_DROP,
  TRANSITION_MICRO_CONTROL,
  TRANSITION_STUDIO_APERTURE,
  TRANSITION_VIEW_CROSSFADE,
} from '../utils/motionPresets.ts';

type CaptureMode = 'photo' | 'video';
type FacingMode = 'user' | 'environment';

interface CapturedMedia {
  file: File;
  previewUrl: string;
  kind: 'image' | 'video';
}

interface CameraCaptureModalProps {
  open: boolean;
  onClose: () => void;
  onCaptureFile: (file: File) => void;
}

function formatRecordingDuration(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function pickSupportedVideoMimeType(): string {
  if (typeof MediaRecorder === 'undefined') {
    return '';
  }
  const candidates = [
    'video/mp4;codecs=avc1,mp4a.40.2',
    'video/mp4',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ];
  for (const mime of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) {
        return mime;
      }
    } catch {
      // Ignore unsupported probe errors
    }
  }
  return '';
}

function mapMediaErrorMessage(err: unknown): string {
  if (!navigator.mediaDevices?.getUserMedia) {
    return tr(
      'Camera wordt niet ondersteund in deze browser of vereist een beveiligde verbinding.',
      'Camera is not supported in this browser or requires a secure connection.',
    );
  }
  const name = err instanceof Error ? err.name : '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return tr(
      'Cameratoegang is geweigerd. Sta toegang tot je camera toe in de browserinstellingen.',
      'Camera access was denied. Allow camera access in your browser settings.',
    );
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return tr('Er is geen camera gevonden op dit apparaat.', 'No camera was found on this device.');
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return tr(
      'De camera is al in gebruik door een andere app of browser-tab.',
      'The camera is already in use by another app or browser tab.',
    );
  }
  return tr('Kon de camera niet starten. Probeer het opnieuw.', 'Could not start the camera. Please try again.');
}

export function CameraCaptureModal({
  open,
  onClose,
  onCaptureFile,
}: CameraCaptureModalProps) {
  const {t} = useLanguage();
  const [mode, setMode] = useState<CaptureMode>('photo');
  const [facingMode, setFacingMode] = useState<FacingMode>('user');
  const [hasMultipleCameras, setHasMultipleCameras] = useState(false);
  const [isMicEnabled, setIsMicEnabled] = useState(true);
  const [isStartingCamera, setIsStartingCamera] = useState(false);
  const [isSwitchingCamera, setIsSwitchingCamera] = useState(false);
  const [flipCount, setFlipCount] = useState(0);
  const [transitionPosterUrl, setTransitionPosterUrl] = useState<string | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraRetryKey, setCameraRetryKey] = useState(0);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [capturedMedia, setCapturedMedia] = useState<CapturedMedia | null>(null);

  const liveVideoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const videoDevicesRef = useRef<MediaDeviceInfo[]>([]);
  const activeDeviceIdRef = useRef<string | undefined>(undefined);
  const streamSessionRef = useRef(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const discardRecordingRef = useRef(false);
  const recordingIntervalRef = useRef<number | null>(null);
  const compositorCleanupRef = useRef<(() => void) | null>(null);
  const capturedUrlRef = useRef<string | null>(null);
  const isRecordingRef = useRef(isRecording);
  const isMicEnabledRef = useRef(isMicEnabled);
  const modeRef = useRef(mode);
  const facingModeRef = useRef(facingMode);
  const openRef = useRef(open);
  const onCloseRef = useRef(onClose);

  isRecordingRef.current = isRecording;
  isMicEnabledRef.current = isMicEnabled;
  modeRef.current = mode;
  facingModeRef.current = facingMode;
  openRef.current = open;
  onCloseRef.current = onClose;

  const stopRecordingTimer = useCallback(() => {
    if (recordingIntervalRef.current !== null) {
      window.clearInterval(recordingIntervalRef.current);
      recordingIntervalRef.current = null;
    }
  }, []);

  const stopActiveStream = useCallback(() => {
    const stream = streamRef.current;
    if (stream) {
      for (const track of stream.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (liveVideoRef.current) {
      liveVideoRef.current.srcObject = null;
    }
  }, []);

  const stopCompositor = useCallback(() => {
    if (compositorCleanupRef.current) {
      compositorCleanupRef.current();
      compositorCleanupRef.current = null;
    }
  }, []);

  const abortActiveRecorder = useCallback(() => {
    stopRecordingTimer();
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      discardRecordingRef.current = true;
      try {
        recorder.stop();
      } catch {
        // Ignore stop error during teardown
      }
    }
    stopCompositor();
    recorderRef.current = null;
    recordedChunksRef.current = [];
    setIsRecording(false);
    setRecordingSeconds(0);
  }, [stopCompositor, stopRecordingTimer]);

  const clearCapturedPreview = useCallback(() => {
    if (capturedUrlRef.current) {
      URL.revokeObjectURL(capturedUrlRef.current);
      capturedUrlRef.current = null;
    }
    setCapturedMedia(null);
  }, []);

  const captureFreezeFrameDataUrl = useCallback((): string | null => {
    const videoEl = liveVideoRef.current;
    if (!videoEl || videoEl.videoWidth === 0 || videoEl.videoHeight === 0) {
      return null;
    }
    try {
      const canvas = document.createElement('canvas');
      canvas.width = videoEl.videoWidth;
      canvas.height = videoEl.videoHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        return null;
      }
      if (facingModeRef.current === 'user') {
        ctx.translate(canvas.width, 0);
        ctx.scale(-1, 1);
      }
      ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/jpeg', 0.75);
    } catch {
      return null;
    }
  }, []);

  // Reset modal state on close
  useEffect(() => {
    if (!open) {
      streamSessionRef.current += 1;
      abortActiveRecorder();
      stopActiveStream();
      clearCapturedPreview();
      setTransitionPosterUrl(null);
      setCameraError(null);
      setIsStartingCamera(false);
      setIsSwitchingCamera(false);
      setMode('photo');
      setIsMicEnabled(true);
      activeDeviceIdRef.current = undefined;
      return;
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isRecordingRef.current) {
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, abortActiveRecorder, stopActiveStream, clearCapturedPreview]);

  // Start initial live camera stream when modal opens or returns from review
  useEffect(() => {
    if (!open || capturedMedia) {
      stopActiveStream();
      setTransitionPosterUrl(null);
      return;
    }

    const session = ++streamSessionRef.current;
    let cancelled = false;
    setIsStartingCamera(true);
    setCameraError(null);

    const startStream = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        if (!cancelled) {
          setCameraError(
            tr(
              'Camera wordt niet ondersteund in deze browser of vereist een beveiligde verbinding.',
              'Camera is not supported in this browser or requires a secure connection.',
            ),
          );
          setIsStartingCamera(false);
        }
        return;
      }

      const wantAudio = modeRef.current === 'video';
      const preferredDeviceId = activeDeviceIdRef.current;
      const videoConstraints: MediaTrackConstraints = preferredDeviceId
        ? {
            deviceId: {ideal: preferredDeviceId},
            width: {ideal: 1920},
            height: {ideal: 1080},
          }
        : {
            facingMode: {ideal: facingModeRef.current},
            width: {ideal: 1920},
            height: {ideal: 1080},
          };

      let stream: MediaStream | null = null;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraints,
          audio: wantAudio,
        });
      } catch (err) {
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: wantAudio ? videoConstraints : true,
            audio: false,
          });
        } catch (fallbackErr) {
          if (!cancelled && streamSessionRef.current === session) {
            setCameraError(mapMediaErrorMessage(fallbackErr ?? err));
            setIsStartingCamera(false);
          }
          return;
        }
      }

      if (cancelled || streamSessionRef.current !== session) {
        for (const track of stream.getTracks()) {
          track.stop();
        }
        return;
      }

      stopActiveStream();
      for (const track of stream.getAudioTracks()) {
        track.enabled = isMicEnabledRef.current;
      }
      streamRef.current = stream;

      const activeVideoTrack = stream.getVideoTracks()[0];
      const settings = activeVideoTrack?.getSettings?.();
      if (settings?.deviceId) {
        activeDeviceIdRef.current = settings.deviceId;
      }
      if (settings?.facingMode === 'user' || settings?.facingMode === 'environment') {
        setFacingMode(settings.facingMode);
      }

      const videoEl = liveVideoRef.current;
      if (videoEl) {
        videoEl.srcObject = stream;
        try {
          await videoEl.play();
        } catch {
          // Ignore autoplay promise rejection; muted playsInline starts automatically
        }
      }

      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        if (!cancelled && streamSessionRef.current === session) {
          const videoInputs = devices.filter((d) => d.kind === 'videoinput');
          videoDevicesRef.current = videoInputs;
          setHasMultipleCameras(videoInputs.length > 1);
        }
      } catch {
        // Ignore device enumeration errors
      }

      if (!cancelled && streamSessionRef.current === session) {
        setIsStartingCamera(false);
      }
    };

    void startStream();

    return () => {
      cancelled = true;
      streamSessionRef.current += 1;
      stopActiveStream();
    };
  }, [open, cameraRetryKey, capturedMedia, stopActiveStream]);

  // Toggle audio track mute live when in video mode
  useEffect(() => {
    if (!open || mode !== 'video' || !streamRef.current) {
      return;
    }
    for (const track of streamRef.current.getAudioTracks()) {
      track.enabled = isMicEnabled;
    }
  }, [open, mode, isMicEnabled]);

  const handleModeChange = useCallback(async (nextMode: CaptureMode) => {
    if (isRecordingRef.current || nextMode === modeRef.current) {
      return;
    }
    setMode(nextMode);

    const stream = streamRef.current;
    if (!stream) {
      return;
    }

    if (nextMode === 'video') {
      if (stream.getAudioTracks().length === 0 && navigator.mediaDevices?.getUserMedia) {
        const session = streamSessionRef.current;
        try {
          const audioStream = await navigator.mediaDevices.getUserMedia({
            audio: true,
            video: false,
          });
          if (!openRef.current || streamSessionRef.current !== session || modeRef.current !== 'video') {
            for (const track of audioStream.getTracks()) {
              track.stop();
            }
            return;
          }
          for (const audioTrack of audioStream.getAudioTracks()) {
            audioTrack.enabled = isMicEnabledRef.current;
            stream.addTrack(audioTrack);
          }
        } catch {
          // Continue with silent video if mic permission denied or unavailable
        }
      } else {
        for (const audioTrack of stream.getAudioTracks()) {
          audioTrack.enabled = isMicEnabledRef.current;
        }
      }
    } else {
      for (const audioTrack of stream.getAudioTracks()) {
        audioTrack.stop();
        stream.removeTrack(audioTrack);
      }
    }
  }, []);

  const handleSwitchCamera = useCallback(async () => {
    if (isStartingCamera || isSwitchingCamera) {
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      return;
    }

    setIsSwitchingCamera(true);
    setFlipCount((c) => c + 1);
    const session = ++streamSessionRef.current;
    const prevStream = streamRef.current;
    const prevVideoTracks = prevStream ? prevStream.getVideoTracks() : [];
    const existingAudioTracks = prevStream ? prevStream.getAudioTracks() : [];
    const nextFacing: FacingMode = facingModeRef.current === 'user' ? 'environment' : 'user';

    // Pick next exact video deviceId if we know the available cameras (skips browser probing)
    let devices = videoDevicesRef.current;
    if (devices.length === 0) {
      try {
        devices = (await navigator.mediaDevices.enumerateDevices()).filter(
          (d) => d.kind === 'videoinput',
        );
        videoDevicesRef.current = devices;
      } catch {
        devices = [];
      }
    }

    const currentDeviceId =
      prevVideoTracks[0]?.getSettings?.().deviceId ?? activeDeviceIdRef.current;
    let targetDeviceId: string | undefined;
    if (devices.length > 1) {
      const currentIdx = devices.findIndex((d) => d.deviceId === currentDeviceId);
      const preferredByLabel = devices.find((d) => {
        if (d.deviceId === currentDeviceId) {
          return false;
        }
        const label = d.label.toLowerCase();
        if (nextFacing === 'environment') {
          return label.includes('back') || label.includes('rear') || label.includes('environment') || label.includes('achter');
        }
        return label.includes('front') || label.includes('user') || label.includes('facetime') || label.includes('voor');
      });
      targetDeviceId =
        preferredByLabel?.deviceId ??
        devices[currentIdx >= 0 ? (currentIdx + 1) % devices.length : 1 % devices.length]?.deviceId;
    }

    const primaryVideoConstraint: MediaTrackConstraints = targetDeviceId
      ? {
          deviceId: {exact: targetDeviceId},
          width: {ideal: 1920},
          height: {ideal: 1080},
        }
      : {
          facingMode: {exact: nextFacing},
          width: {ideal: 1920},
          height: {ideal: 1080},
        };

    let newVideoStream: MediaStream | null = null;
    try {
      // Fast path: acquire new camera while old stream stays live (zero black frames)
      newVideoStream = await navigator.mediaDevices.getUserMedia({
        video: primaryVideoConstraint,
        audio: false,
      });
    } catch {
      // Single-camera-lock fallback (e.g. iOS Safari): freeze current frame visually, release old track, then acquire
      const poster = captureFreezeFrameDataUrl();
      if (poster) {
        setTransitionPosterUrl(poster);
      }
      for (const track of prevVideoTracks) {
        track.stop();
      }
      try {
        newVideoStream = await navigator.mediaDevices.getUserMedia({
          video: primaryVideoConstraint,
          audio: false,
        });
      } catch {
        try {
          newVideoStream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: {ideal: nextFacing},
              width: {ideal: 1920},
              height: {ideal: 1080},
            },
            audio: false,
          });
        } catch (err) {
          if (streamSessionRef.current === session && openRef.current) {
            setTransitionPosterUrl(null);
            setCameraError(mapMediaErrorMessage(err));
            setIsSwitchingCamera(false);
          }
          return;
        }
      }
    }

    if (!openRef.current || streamSessionRef.current !== session) {
      for (const track of newVideoStream.getTracks()) {
        track.stop();
      }
      return;
    }

    const newVideoTracks = newVideoStream.getVideoTracks();
    const combinedStream = new MediaStream([...newVideoTracks, ...existingAudioTracks]);
    streamRef.current = combinedStream;

    const newTrack = newVideoTracks[0];
    const settings = newTrack?.getSettings?.();
    if (settings?.deviceId) {
      activeDeviceIdRef.current = settings.deviceId;
    }
    if (settings?.facingMode === 'user' || settings?.facingMode === 'environment') {
      setFacingMode(settings.facingMode);
    } else {
      setFacingMode(nextFacing);
    }

    const videoEl = liveVideoRef.current;
    if (videoEl) {
      videoEl.srcObject = combinedStream;
      try {
        await videoEl.play();
      } catch {
        // Ignore autoplay promise rejection
      }
    }

    for (const oldTrack of prevVideoTracks) {
      if (!newVideoTracks.includes(oldTrack)) {
        oldTrack.stop();
      }
    }

    setTransitionPosterUrl(null);
    setIsSwitchingCamera(false);
  }, [captureFreezeFrameDataUrl, isStartingCamera, isSwitchingCamera]);

  const handleTakePhoto = () => {
    const videoEl = liveVideoRef.current;
    if (!videoEl || !streamRef.current || isStartingCamera || cameraError) {
      return;
    }

    const width = videoEl.videoWidth || 1280;
    const height = videoEl.videoHeight || 720;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return;
    }

    if (facingMode === 'user') {
      ctx.translate(width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(videoEl, 0, 0, width, height);

    canvas.toBlob(
      (blob) => {
        if (!blob) {
          setCameraError(tr('Foto opslaan is mislukt.', 'Failed to save photo.'));
          return;
        }
        const file = new File([blob], `photo-${Date.now()}.jpg`, {
          type: 'image/jpeg',
        });
        const previewUrl = URL.createObjectURL(file);
        clearCapturedPreview();
        capturedUrlRef.current = previewUrl;
        stopActiveStream();
        setCapturedMedia({file, previewUrl, kind: 'image'});
      },
      'image/jpeg',
      0.92,
    );
  };

  const handleStartRecording = () => {
    const stream = streamRef.current;
    const videoEl = liveVideoRef.current;
    if (!stream || !videoEl || isRecording || isStartingCamera || cameraError) {
      return;
    }
    if (typeof MediaRecorder === 'undefined') {
      setCameraError(
        tr(
          'Video opnemen wordt niet ondersteund in deze browser.',
          'Video recording is not supported in this browser.',
        ),
      );
      return;
    }

    stopCompositor();

    // Record through an offscreen compositor canvas so camera flips mid-take never interrupt MediaRecorder
    let recordingStream: MediaStream = stream;
    const rawWidth = videoEl.videoWidth || 1280;
    const rawHeight = videoEl.videoHeight || 720;
    const maxDim = 1280;
    const scale = Math.min(1, maxDim / Math.max(rawWidth, rawHeight));
    const canvasWidth = Math.max(2, Math.round((rawWidth * scale) / 2) * 2);
    const canvasHeight = Math.max(2, Math.round((rawHeight * scale) / 2) * 2);

    const canvas = document.createElement('canvas');
    canvas.width = canvasWidth;
    canvas.height = canvasHeight;
    const ctx = canvas.getContext('2d');

    if (ctx && typeof canvas.captureStream === 'function') {
      let rafId = 0;
      let stopped = false;

      const drawFrame = () => {
        if (stopped) {
          return;
        }
        const currentVideo = liveVideoRef.current;
        if (currentVideo && currentVideo.readyState >= 2 && currentVideo.videoWidth > 0 && currentVideo.videoHeight > 0) {
          const vw = currentVideo.videoWidth;
          const vh = currentVideo.videoHeight;
          const targetRatio = canvasWidth / canvasHeight;
          const sourceRatio = vw / vh;

          let sx = 0;
          let sy = 0;
          let sw = vw;
          let sh = vh;
          if (sourceRatio > targetRatio) {
            sw = vh * targetRatio;
            sx = (vw - sw) / 2;
          } else {
            sh = vw / targetRatio;
            sy = (vh - sh) / 2;
          }

          ctx.save();
          if (facingModeRef.current === 'user') {
            ctx.translate(canvasWidth, 0);
            ctx.scale(-1, 1);
          }
          ctx.drawImage(currentVideo, sx, sy, sw, sh, 0, 0, canvasWidth, canvasHeight);
          ctx.restore();
        }
        rafId = window.requestAnimationFrame(drawFrame);
      };

      drawFrame();
      const canvasStream = canvas.captureStream(30);
      recordingStream = new MediaStream([
        ...canvasStream.getVideoTracks(),
        ...stream.getAudioTracks(),
      ]);

      compositorCleanupRef.current = () => {
        stopped = true;
        if (rafId) {
          window.cancelAnimationFrame(rafId);
        }
        for (const track of canvasStream.getTracks()) {
          track.stop();
        }
      };
    }

    const mimeType = pickSupportedVideoMimeType();
    let recorder: MediaRecorder;
    try {
      recorder = mimeType
        ? new MediaRecorder(recordingStream, {mimeType})
        : new MediaRecorder(recordingStream);
    } catch {
      try {
        recorder = new MediaRecorder(recordingStream);
      } catch {
        stopCompositor();
        setCameraError(tr('Kon geen video-opname starten op dit apparaat.', 'Could not start video recording on this device.'));
        return;
      }
    }

    recordedChunksRef.current = [];
    discardRecordingRef.current = false;
    recorderRef.current = recorder;

    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) {
        recordedChunksRef.current.push(event.data);
      }
    };

    recorder.onstop = () => {
      stopRecordingTimer();
      stopCompositor();
      setIsRecording(false);
      setRecordingSeconds(0);

      if (discardRecordingRef.current) {
        recordedChunksRef.current = [];
        return;
      }

      const chunks = recordedChunksRef.current;
      recordedChunksRef.current = [];
      if (chunks.length === 0) {
        setCameraError(tr('Opname bevatte geen beeldgegevens. Probeer opnieuw.', 'Recording contained no video data. Please try again.'));
        return;
      }

      const finalMime = recorder.mimeType || mimeType || 'video/webm';
      const blob = new Blob(chunks, {type: finalMime});
      const ext = finalMime.includes('mp4') ? '.mp4' : '.webm';
      const file = new File([blob], `video-${Date.now()}${ext}`, {type: finalMime});
      const previewUrl = URL.createObjectURL(file);

      clearCapturedPreview();
      capturedUrlRef.current = previewUrl;
      stopActiveStream();
      setCapturedMedia({file, previewUrl, kind: 'video'});
    };

    recorder.onerror = () => {
      stopRecordingTimer();
      stopCompositor();
      setIsRecording(false);
      setRecordingSeconds(0);
      setCameraError(tr('Er trad een fout op tijdens de opname.', 'An error occurred during recording.'));
    };

    recorder.start(250);
    setIsRecording(true);
    setRecordingSeconds(0);
    const startedAt = Date.now();
    stopRecordingTimer();
    recordingIntervalRef.current = window.setInterval(() => {
      setRecordingSeconds(Math.floor((Date.now() - startedAt) / 1000));
    }, 250);
  };

  const handleStopRecording = () => {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state === 'inactive') {
      return;
    }
    discardRecordingRef.current = false;
    try {
      recorder.stop();
    } catch {
      stopRecordingTimer();
      setIsRecording(false);
    }
  };

  const handleRetake = () => {
    clearCapturedPreview();
    setCameraError(null);
  };

  const handleConfirmCapture = () => {
    if (!capturedMedia) {
      return;
    }
    onCaptureFile(capturedMedia.file);
    onClose();
  };

  const handleCloseModal = () => {
    abortActiveRecorder();
    stopActiveStream();
    clearCapturedPreview();
    onClose();
  };

  const isVideoReview = capturedMedia?.kind === 'video';

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="camera-capture-overlay"
          role="dialog"
          aria-modal="true"
          aria-label={capturedMedia ? t('Media controleren', 'Review media') : t('Camera', 'Camera')}
          initial={{opacity: 0, scale: 1.02}}
          animate={{opacity: 1, scale: 1}}
          exit={{opacity: 0, scale: 1.01}}
          transition={TRANSITION_STUDIO_APERTURE}
          className="fixed inset-0 z-50 bg-black flex flex-col h-dvh w-full overflow-hidden select-none"
        >
          {/* Minimal Top Bar */}
          <div
            className={
              isVideoReview
                ? 'flex-none flex items-center justify-between gap-3 px-4 sm:px-6 pt-[max(0.875rem,env(safe-area-inset-top))] pb-3 bg-black'
                : 'absolute inset-x-0 top-0 z-20 flex items-center justify-between gap-3 px-4 sm:px-6 pt-[max(1rem,env(safe-area-inset-top))] pb-8 bg-gradient-to-b from-black/65 via-black/25 to-transparent pointer-events-none'
            }
          >
            <div className="pointer-events-auto">
              <button
                type="button"
                onClick={handleCloseModal}
                aria-label={t('Sluiten', 'Close')}
                className="w-11 h-11 rounded-full bg-black/45 backdrop-blur-md text-white hover:bg-black/70 flex items-center justify-center transition-colors duration-150"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex items-center justify-center">
              <AnimatePresence>
                {isRecording && (
                  <motion.div
                    key="camera-recording-indicator"
                    initial={{opacity: 0, y: -8}}
                    animate={{opacity: 1, y: 0}}
                    exit={{opacity: 0, y: -6}}
                    transition={TRANSITION_BANNER_DROP}
                    className="flex items-center gap-2 text-sm font-semibold text-white tabular-nums drop-shadow"
                  >
                    <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse" />
                    <span>{formatRecordingDuration(recordingSeconds)}</span>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <div className="w-11 flex justify-end pointer-events-auto">
              {!capturedMedia && mode === 'video' && (
                <button
                  type="button"
                  onClick={() => setIsMicEnabled((prev) => !prev)}
                  disabled={isRecording}
                  aria-label={isMicEnabled ? t('Microfoon uitschakelen', 'Mute microphone') : t('Microfoon inschakelen', 'Unmute microphone')}
                  title={isMicEnabled ? t('Microfoon uit', 'Mute microphone') : t('Microfoon aan', 'Unmute microphone')}
                  className="w-11 h-11 rounded-full bg-black/45 backdrop-blur-md text-white hover:bg-black/70 disabled:opacity-40 flex items-center justify-center transition-colors duration-150"
                >
                  {isMicEnabled ? (
                    <Mic className="w-5 h-5" />
                  ) : (
                    <MicOff className="w-5 h-5 text-neutral-400" />
                  )}
                </button>
              )}
            </div>
          </div>

          {/* Full-screen Viewfinder / Review */}
          <div className="relative flex-1 min-h-0 w-full bg-black flex items-center justify-center overflow-hidden">
            <AnimatePresence mode="wait" initial={false}>
              {capturedMedia ? (
                <motion.div
                  key={`review-${capturedMedia.kind}`}
                  initial={{opacity: 0, scale: 0.985}}
                  animate={{opacity: 1, scale: 1}}
                  exit={{opacity: 0, scale: 0.99}}
                  transition={TRANSITION_VIEW_CROSSFADE}
                  className="w-full h-full flex items-center justify-center"
                >
                  {capturedMedia.kind === 'image' ? (
                    <img
                      src={capturedMedia.previewUrl}
                      alt={t('Vastgelegde foto', 'Captured photo')}
                      className="w-full h-full object-contain"
                    />
                  ) : (
                    <SimpleVideoPlayer
                      src={capturedMedia.previewUrl}
                      autoPlay
                      className="w-full h-full"
                    />
                  )}
                </motion.div>
              ) : cameraError ? (
                <motion.div
                  key="camera-error-view"
                  initial={{opacity: 0, y: 6}}
                  animate={{opacity: 1, y: 0}}
                  exit={{opacity: 0, y: -4}}
                  transition={TRANSITION_VIEW_CROSSFADE}
                  className="p-6 max-w-sm text-center flex flex-col items-center gap-4"
                >
                  <div className="w-12 h-12 rounded-2xl bg-neutral-900 flex items-center justify-center text-neutral-300">
                    {mode === 'photo' ? (
                      <Camera className="w-5 h-5" />
                    ) : (
                      <Video className="w-5 h-5" />
                    )}
                  </div>
                  <p className="text-sm text-neutral-300 leading-relaxed">{cameraError}</p>
                  <button
                    type="button"
                    onClick={() => setCameraRetryKey((k) => k + 1)}
                    className="min-h-[44px] px-5 rounded-full bg-white text-black text-sm font-semibold hover:bg-neutral-200 transition-colors"
                  >
                    {t('Opnieuw proberen', 'Try again')}
                  </button>
                </motion.div>
              ) : (
                <motion.div
                  key="camera-live-viewfinder"
                  initial={{opacity: 0}}
                  animate={{opacity: 1}}
                  exit={{opacity: 0}}
                  transition={TRANSITION_VIEW_CROSSFADE}
                  className="relative w-full h-full"
                >
                  <video
                    ref={liveVideoRef}
                    autoPlay
                    muted
                    playsInline
                    className={`absolute inset-0 w-full h-full object-cover ${
                      facingMode === 'user' ? '-scale-x-100' : ''
                    }`}
                  />
                  {transitionPosterUrl && (
                    <img
                      src={transitionPosterUrl}
                      alt=""
                      aria-hidden="true"
                      className="absolute inset-0 w-full h-full object-cover pointer-events-none"
                    />
                  )}
                  <AnimatePresence>
                    {isStartingCamera && (
                      <motion.div
                        key="camera-starting-scrim"
                        initial={{opacity: 0}}
                        animate={{opacity: 1}}
                        exit={{opacity: 0}}
                        transition={TRANSITION_MICRO_CONTROL}
                        className="absolute inset-0 bg-black/70 flex items-center justify-center"
                      >
                        <span className="text-xs font-medium text-neutral-300">
                          {t('Camera starten...', 'Starting camera...')}
                        </span>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Minimal Bottom Controls */}
          <div
            className={
              isVideoReview
                ? 'flex-none px-5 sm:px-6 py-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] bg-black'
                : 'absolute inset-x-0 bottom-0 z-20 px-5 sm:px-6 pt-14 pb-[max(1.75rem,env(safe-area-inset-bottom))] bg-gradient-to-t from-black/80 via-black/35 to-transparent'
            }
          >
            <AnimatePresence mode="wait" initial={false}>
              {capturedMedia ? (
                <motion.div
                  key="camera-review-actions"
                  initial={{opacity: 0, y: 8}}
                  animate={{opacity: 1, y: 0}}
                  exit={{opacity: 0, y: 6}}
                  transition={TRANSITION_VIEW_CROSSFADE}
                  className="max-w-sm mx-auto w-full flex items-center gap-3"
                >
                  <button
                    type="button"
                    onClick={handleRetake}
                    className="flex-1 min-h-[48px] rounded-full bg-white/15 backdrop-blur-md text-white text-sm font-medium hover:bg-white/25 transition-colors duration-150 flex items-center justify-center gap-2"
                  >
                    <RotateCcw className="w-4 h-4" />
                    <span>{t('Opnieuw', 'Retake')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmCapture}
                    className="flex-1 min-h-[48px] rounded-full bg-white text-black text-sm font-semibold hover:bg-neutral-200 transition-colors duration-150 flex items-center justify-center gap-2"
                  >
                    <Check className="w-4 h-4" />
                    <span>{t('Toevoegen', 'Add')}</span>
                  </button>
                </motion.div>
              ) : (
                <motion.div
                  key="camera-live-actions"
                  initial={{opacity: 0, y: 6}}
                  animate={{opacity: 1, y: 0}}
                  exit={{opacity: 0, y: 4}}
                  transition={TRANSITION_VIEW_CROSSFADE}
                  className="max-w-sm mx-auto w-full flex flex-col items-center gap-5"
                >
                {!isRecording && (
                  <div
                    role="tablist"
                    aria-label={t('Opnamemodus', 'Capture mode')}
                    className="flex items-center justify-center gap-7"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={mode === 'photo'}
                      onClick={() => void handleModeChange('photo')}
                      className={`relative py-1 text-sm transition-colors duration-150 ${
                        mode === 'photo'
                          ? 'text-white font-semibold'
                          : 'text-white/55 hover:text-white/85 font-medium'
                      }`}
                    >
                      {t('Foto', 'Photo')}
                      {mode === 'photo' && (
                        <motion.span
                          layoutId="camera-mode-dot"
                          transition={TRANSITION_MICRO_CONTROL}
                          className="absolute -bottom-0.5 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full bg-white"
                        />
                      )}
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={mode === 'video'}
                      onClick={() => void handleModeChange('video')}
                      className={`relative py-1 text-sm transition-colors duration-150 ${
                        mode === 'video'
                          ? 'text-white font-semibold'
                          : 'text-white/55 hover:text-white/85 font-medium'
                      }`}
                    >
                      Video
                      {mode === 'video' && (
                        <motion.span
                          layoutId="camera-mode-dot"
                          transition={TRANSITION_MICRO_CONTROL}
                          className="absolute -bottom-0.5 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full bg-white"
                        />
                      )}
                    </button>
                  </div>
                )}

                <div className="grid grid-cols-3 items-center w-full">
                  <div />

                  <div className="flex items-center justify-center">
                    {mode === 'photo' ? (
                      <button
                        type="button"
                        onClick={handleTakePhoto}
                        disabled={isStartingCamera || Boolean(cameraError)}
                        aria-label={t('Foto maken', 'Take photo')}
                        className="w-[74px] h-[74px] rounded-full border-[3.5px] border-white p-1.5 flex items-center justify-center disabled:opacity-35 transition-transform active:scale-90"
                      >
                        <span className="w-full h-full rounded-full bg-white hover:bg-neutral-200 transition-colors" />
                      </button>
                    ) : isRecording ? (
                      <button
                        type="button"
                        onClick={handleStopRecording}
                        aria-label={t('Opname stoppen', 'Stop recording')}
                        className="w-[74px] h-[74px] rounded-full border-[3.5px] border-white flex items-center justify-center transition-transform active:scale-90"
                      >
                        <span className="w-6 h-6 rounded-[6px] bg-red-500" />
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={handleStartRecording}
                        disabled={isStartingCamera || Boolean(cameraError)}
                        aria-label={t('Video-opname starten', 'Start video recording')}
                        className="w-[74px] h-[74px] rounded-full border-[3.5px] border-white p-1.5 flex items-center justify-center disabled:opacity-35 transition-transform active:scale-90"
                      >
                        <span className="w-full h-full rounded-full bg-red-500 hover:bg-red-400 transition-colors" />
                      </button>
                    )}
                  </div>

                  <div className="flex items-center justify-end">
                    {hasMultipleCameras && (
                      <button
                        type="button"
                        onClick={() => void handleSwitchCamera()}
                        disabled={isStartingCamera || isSwitchingCamera}
                        aria-label={t('Camera omdraaien', 'Switch camera')}
                        title={t('Camera omdraaien', 'Switch camera')}
                        className="w-12 h-12 rounded-full bg-white/15 backdrop-blur-md text-white hover:bg-white/25 disabled:opacity-40 flex items-center justify-center transition-all duration-150 active:scale-90"
                      >
                        <SwitchCamera
                          className="w-5 h-5 transition-transform duration-150"
                          style={{transform: `rotate(${flipCount * 180}deg)`}}
                        />
                      </button>
                    )}
                  </div>
                </div>
              </motion.div>
            )}
            </AnimatePresence>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
