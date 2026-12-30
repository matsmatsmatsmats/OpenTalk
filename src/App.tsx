import {Bell, Phone, PhoneOff, X} from 'lucide-react';
import {AnimatePresence, MotionConfig, motion} from 'motion/react';
import {type DragEvent, useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {AiImageGeneratorModal} from './components/AiImageGeneratorModal.tsx';
import {CallOverlay} from './components/CallOverlay.tsx';
import {CameraCaptureModal} from './components/CameraCaptureModal.tsx';
import {ChatsSidebar, getChatDisplayName, isChatGroup} from './components/ChatsSidebar.tsx';
import {Composer} from './components/Composer.tsx';
import {CreateChatModal} from './components/CreateChatModal.tsx';
import {GroupSettingsModal} from './components/GroupSettingsModal.tsx';
import {Header} from './components/Header.tsx';
import {LegalDocumentModal, type LegalDocType} from './components/LegalDocumentModal.tsx';
import {Lightbox} from './components/Lightbox.tsx';
import {MessageList} from './components/MessageList.tsx';
import {NamePrompt} from './components/NamePrompt.tsx';
import {ProfileSettingsModal} from './components/ProfileSettingsModal.tsx';
import {ReportUserModal} from './components/ReportUserModal.tsx';
import {SendFlightOverlay} from './components/SendFlightOverlay.tsx';
import {StickerMakerModal} from './components/StickerMakerModal.tsx';
import {UserProfileModal} from './components/UserProfileModal.tsx';
import {getEffectiveBadgeColor, GuestBadge, VerifiedBadge} from './components/VerifiedBadge.tsx';
import {useCallManager} from './hooks/useCallManager.ts';
import {
  startFileUploadTask,
  type TesterAccountChoiceId,
  type UploadTask,
  useTalkChat,
} from './hooks/useTalkChat.ts';
import {useLanguage} from './i18n/index.tsx';
import type {
  ActiveSendFlight,
  FlightRect,
  MediaAttachment,
  QueuedMedia,
  SendFlightAttachmentPreview,
  SendFlightOrigin,
} from './types.ts';
import {initDataSaverCookie, isDataSaverEnabled, optimizeMediaUrl} from './utils/dataSaver.ts';
import {classifyAttachmentKind, isNativeBrowserImage} from './utils/fileTypes.ts';
import {
  copyMediaAspectRatio,
  preloadImageUrl,
  probeMediaAspectRatio,
} from './utils/imagePreloader.ts';
import {
  TRANSITION_BACKDROP,
  TRANSITION_BANNER_DROP,
  TRANSITION_MICRO_CONTROL,
  TRANSITION_VIEW_CROSSFADE,
} from './utils/motionPresets.ts';
import {preloadSelfieSegmenter} from './utils/stickerSegmenter.ts';
import {preloadU2NetpCutout} from './utils/u2netpCutout.ts';

type StyleId = 'none' | 'handheld' | 'photorealistic' | 'sticker' | '3d-render' | 'pixel-art';

function getLegalDocFromPath(pathname: string): LegalDocType | null {
  const clean = pathname.replace(/\/+$/, '').toLowerCase();
  if (clean === '/privacy' || clean === '/privacybeleid') {
    return 'privacy';
  }
  if (clean === '/algemene-voorwaarden' || clean === '/voorwaarden' || clean === '/terms') {
    return 'terms';
  }
  return null;
}

export default function App() {
  const {t} = useLanguage();
  useEffect(() => {
    preloadSelfieSegmenter();
    preloadU2NetpCutout();
    initDataSaverCookie();
  }, []);
  const {
    authToken,
    isAuthenticated,
    senderId,
    senderName,
    isGuest,
    guestLimits,
    hasPassword,
    userEmail,
    googleEmail,
    pendingGoogleSetup,
    pendingEmailChallenge,
    blockedAccount,
    clearBlockedAccount,
    needsNamePrompt,
    isSubmittingAuth,
    isMats,
    isModerator,
    canDeleteDeletedMessages,
    canVerifyUsers,
    nameError,
    clearNameError,
    requestAuthCode,
    verifyAuthCode,
    resendAuthCode,
    cancelEmailChallenge,
    continueAsGuest,
    verifyTesterCode,
    unlockTesterAccount,
    signInWithGoogle,
    completeGoogleSignup,
    cancelGoogleSignup,
    linkGoogleAccount,
    unlinkGoogleAccount,
    logout,
    updateProfileName,
    changePassword,
    chats,
    activeChatId,
    unreadByChatId,
    profiles,
    bios,
    guestUsers,
    verifiedBadges,
    knownUsers,
    blockedUsers,
    blockedByUsers,
    frozenDmByChatId,
    activeDmFreezeInfo,
    reports,
    adminUsers,
    stickers,
    myAvatarUrl,
    myBio,
    uploadAvatar,
    removeAvatar,
    updateBio,
    selectChat,
    markChatAsRead,
    createChat,
    openDirectChatWithUser,
    refreshKnownUsers,
    deleteChat,
    updateChatName,
    uploadChatAvatar,
    removeChatAvatar,
    messages,
    pendingMessages,
    pendingProgress,
    onlineCount,
    isConnected,
    isWsConnected,
    isLoading,
    errorMessage,
    clearError,
    ensureNotificationsRequested,
    inAppNotification,
    dismissInAppNotification,
    subscribeCallEvents,
    myConnectionId,
    callsByChatId,
    typingByChatId,
    typingUsersForActiveChat,
    setTyping,
    sendWsEvent,
    sendMessage,
    sendSticker,
    createSticker,
    saveStickerFromAttachment,
    deleteSticker,
    editMessage,
    toggleMessageReaction,
    deleteMessage,
    reportUser,
    blockPersonalUser,
    unblockPersonalUser,
    unblockRequests,
    fetchUnblockRequests,
    adminUnblockUser,
    rejectUnblockRequest,
    deleteUnblockRequest,
    fetchReports,
    deleteReport,
    fetchAdminUsers,
    verifyUser,
    blockUser,
    deleteUser,
  } = useTalkChat();

  const {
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
    dismissCallError,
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
  } = useCallManager({
    myConnectionId,
    isConnected: isWsConnected,
    senderName,
    isGuest,
    guestLimits,
    chats,
    callsByChatId,
    sendWsEvent,
    subscribeCallEvents,
    onSelectChat: selectChat,
  });

  const [queuedMedia, setQueuedMedia] = useState<QueuedMedia[]>([]);
  const [dropError, setDropError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [isDesktopSidebarOpen, setIsDesktopSidebarOpen] = useState<boolean>(() => {
    if (typeof window === 'undefined') {
      return true;
    }
    try {
      return window.localStorage.getItem('opentalk_sidebar_open') !== '0';
    } catch {
      return true;
    }
  });
  const setDesktopSidebarOpenPersisted = useCallback((nextOpen: boolean) => {
    setIsDesktopSidebarOpen(nextOpen);
    try {
      window.localStorage.setItem('opentalk_sidebar_open', nextOpen ? '1' : '0');
    } catch {
      // Ignore storage errors
    }
  }, []);
  const [isCreateChatOpen, setIsCreateChatOpen] = useState(false);
  const [isProfileSettingsOpen, setIsProfileSettingsOpen] = useState(false);
  const [isGroupSettingsOpen, setIsGroupSettingsOpen] = useState(false);
  const [isOngoingCallBubbleVisible, setIsOngoingCallBubbleVisible] = useState(false);
  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [cameraPurpose, setCameraPurpose] = useState<'chat' | 'sticker'>('chat');
  const [isStickerMakerOpen, setIsStickerMakerOpen] = useState(false);
  const [stickerInitialFile, setStickerInitialFile] = useState<File | null>(null);
  const [aiCachedPrompt, setAiCachedPrompt] = useState('');
  const [aiCachedStyle, setAiCachedStyle] = useState<StyleId>('none');
  const [aiCachedImages, setAiCachedImages] = useState<(string | null)[]>([null, null]);
  const [stickerOrigin, setStickerOrigin] = useState<'ai' | 'upload' | 'camera' | 'chat'>('upload');
  const [isAiGeneratorOpen, setIsAiGeneratorOpen] = useState(false);
  const [aiGeneratorPurpose, setAiGeneratorPurpose] = useState<'chat' | 'sticker' | 'background'>('chat');
  const [profileTarget, setProfileTarget] = useState<{name: string; isGuest: boolean} | null>(null);
  const [reportTargetName, setReportTargetName] = useState<string | null>(null);
  const [legalDocState, setLegalDocState] = useState<{
    type: LegalDocType;
    standalone: boolean;
  } | null>(() => {
    if (typeof window === 'undefined') {
      return null;
    }
    const initialDoc = getLegalDocFromPath(window.location.pathname);
    return initialDoc ? {type: initialDoc, standalone: true} : null;
  });

  useEffect(() => {
    const handlePopState = () => {
      const routeDoc = getLegalDocFromPath(window.location.pathname);
      setLegalDocState((prev) =>
        routeDoc
          ? {type: routeDoc, standalone: prev?.standalone ?? false}
          : null,
      );
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const openLegalDoc = useCallback((type: LegalDocType) => {
    const targetPath = type === 'privacy' ? '/privacy' : '/algemene-voorwaarden';
    if (typeof window !== 'undefined' && window.location.pathname !== targetPath) {
      window.history.pushState({legalDoc: type}, '', targetPath);
    }
    setLegalDocState({type, standalone: false});
  }, []);

  const changeLegalDocType = useCallback((type: LegalDocType) => {
    const targetPath = type === 'privacy' ? '/privacy' : '/algemene-voorwaarden';
    if (typeof window !== 'undefined' && window.location.pathname !== targetPath) {
      window.history.replaceState({legalDoc: type}, '', targetPath);
    }
    setLegalDocState((prev) => ({type, standalone: Boolean(prev?.standalone)}));
  }, []);

  const closeLegalDoc = useCallback(() => {
    if (typeof window !== 'undefined' && getLegalDocFromPath(window.location.pathname)) {
      window.history.replaceState(null, '', '/');
    }
    setLegalDocState(null);
  }, []);

  const handleSelectTesterAccount = useCallback(
    async (grantToken: string, account: TesterAccountChoiceId) => {
      const result = await unlockTesterAccount(grantToken, account);
      if (result.ok) {
        closeLegalDoc();
      }
      return result;
    },
    [closeLegalDoc, unlockTesterAccount],
  );
  const [lightboxState, setLightboxState] = useState<{
    items: MediaAttachment[];
    index: number;
    messageId: string;
    canDelete: boolean;
    originRect?: FlightRect;
  } | null>(null);
  const [activeFlights, setActiveFlights] = useState<Record<string, ActiveSendFlight>>({});
  const flightTimersRef = useRef<Map<string, number>>(new Map());
  const dragDepthRef = useRef(0);
  const queuedRef = useRef<QueuedMedia[]>([]);
  const uploadTasksRef = useRef<Map<string, UploadTask>>(new Map());
  queuedRef.current = queuedMedia;

  const completeFlight = useCallback((messageId: string) => {
    const timer = flightTimersRef.current.get(messageId);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      flightTimersRef.current.delete(messageId);
    }
    setActiveFlights((prev) => {
      if (!(messageId in prev)) {
        return prev;
      }
      const next = {...prev};
      delete next[messageId];
      return next;
    });
  }, []);

  const reportFlightTarget = useCallback((messageId: string, rect: FlightRect) => {
    setActiveFlights((prev) => {
      const existing = prev[messageId];
      if (!existing) {
        return prev;
      }
      const cur = existing.targetRect;
      if (
        cur &&
        Math.abs(cur.left - rect.left) <= 1 &&
        Math.abs(cur.top - rect.top) <= 1 &&
        Math.abs(cur.width - rect.width) <= 1 &&
        Math.abs(cur.height - rect.height) <= 1
      ) {
        return prev;
      }
      return {
        ...prev,
        [messageId]: {...existing, targetRect: rect},
      };
    });
  }, []);

  const launchFlight = useCallback(
    (
      messageId: string,
      text: string,
      attachments: SendFlightAttachmentPreview[],
      flightOrigin?: SendFlightOrigin,
    ) => {
      if (!flightOrigin) {
        return;
      }
      if (
        typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      ) {
        return;
      }
      setActiveFlights((prev) => ({
        ...prev,
        [messageId]: {
          messageId,
          text,
          attachments,
          originRect: flightOrigin.originRect,
          textOriginRect: flightOrigin.textOriginRect ?? null,
          mediaOriginRect: flightOrigin.mediaOriginRect ?? null,
          targetRect: null,
          createdAt: Date.now(),
        },
      }));
      const timer = window.setTimeout(() => {
        completeFlight(messageId);
      }, 950);
      flightTimersRef.current.set(messageId, timer);
    },
    [completeFlight],
  );

  useEffect(() => {
    for (const timer of flightTimersRef.current.values()) {
      window.clearTimeout(timer);
    }
    flightTimersRef.current.clear();
    setActiveFlights({});
  }, [activeChatId]);

  useEffect(() => {
    const timers = flightTimersRef.current;
    return () => {
      for (const timer of timers.values()) {
        window.clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  const activeChat = useMemo(
    () => chats.find((c) => c.id === activeChatId) ?? null,
    [chats, activeChatId],
  );

  const activeChatTitle = useMemo(() => {
    if (!activeChat) {
      return t('De publieke groepschat', 'The public group chat');
    }
    return getChatDisplayName(activeChat, senderName);
  }, [activeChat, senderName, t]);

  const activeCallTitle = useMemo(() => {
    if (!activeCallChatId) {
      return '';
    }
    const callChat = chats.find((c) => c.id === activeCallChatId);
    if (!callChat) {
      return t('De publieke groepschat', 'The public group chat');
    }
    return getChatDisplayName(callChat, senderName);
  }, [activeCallChatId, chats, senderName, t]);

  const activeChatOngoingCall = callsByChatId[activeChatId];
  const isActiveChatCallDeclined = Boolean(
    activeChatOngoingCall?.startedAt &&
      declinedCallKeys.has(`${activeChatId}:${activeChatOngoingCall.startedAt}`),
  );
  const isAlreadyInActiveChatCall = Boolean(
    activeChatOngoingCall &&
      senderName.trim() &&
      activeChatOngoingCall.participants.some(
        (p) => p.senderName.trim().toLowerCase() === senderName.trim().toLowerCase(),
      ),
  );
  useEffect(() => {
    setIsOngoingCallBubbleVisible(false);
  }, [activeChatId]);
  const isActiveGroupChat = Boolean(activeChat && isChatGroup(activeChat));
  const activeDmPartnerName =
    activeChat && !isActiveGroupChat ? activeChatTitle : null;
  const activeChatIsGuest = Boolean(
    activeDmPartnerName &&
      (guestUsers[activeDmPartnerName.trim().toLowerCase()] ||
        activeChat?.guestParticipants?.includes(activeDmPartnerName.trim().toLowerCase())),
  );
  const activeChatBadgeColor =
    activeDmPartnerName && !activeChatIsGuest
      ? getEffectiveBadgeColor(activeDmPartnerName, verifiedBadges)
      : null;

  const handleLogout = useCallback(async () => {
    leaveCall();
    setQueuedMedia([]);
    setDropError(null);
    setIsCreateChatOpen(false);
    setIsProfileSettingsOpen(false);
    setIsGroupSettingsOpen(false);
    setIsCameraOpen(false);
    setCameraPurpose('chat');
    setIsStickerMakerOpen(false);
    setStickerInitialFile(null);
    setIsAiGeneratorOpen(false);
    setAiGeneratorPurpose('chat');
    setProfileTarget(null);
    setReportTargetName(null);
    setLightboxState(null);
    setActiveFlights({});
    await logout();
  }, [leaveCall, logout]);

  const handleDeleteLightboxAttachment = useCallback(
    async (attIndex: number) => {
      if (!lightboxState) {
        return;
      }
      const targetMsg = messages.find((m) => m.id === lightboxState.messageId);
      if (!targetMsg) {
        setLightboxState(null);
        return;
      }
      const isOwnMsg =
        targetMsg.senderId === senderId ||
        (Boolean(senderName.trim()) &&
          targetMsg.senderName.trim().toLowerCase() === senderName.trim().toLowerCase());
      const targetItem = lightboxState.items[attIndex];
      const remainingAttachments = targetMsg.attachments.filter((a) =>
        targetItem ? a.id !== targetItem.id || a.url !== targetItem.url : true,
      );

      if (remainingAttachments.length === 0 && !targetMsg.text.trim()) {
        await deleteMessage(targetMsg.id);
        setLightboxState(null);
        return;
      }

      if (isOwnMsg && (remainingAttachments.length > 0 || targetMsg.text.trim().length > 0)) {
        const ok = await editMessage(targetMsg.id, targetMsg.text, remainingAttachments);
        if (ok) {
          if (remainingAttachments.length === 0) {
            setLightboxState(null);
          } else {
            setLightboxState({
              items: remainingAttachments,
              index: Math.min(attIndex, remainingAttachments.length - 1),
              messageId: targetMsg.id,
              canDelete: lightboxState.canDelete,
            });
          }
        }
        return;
      }

      if (isModerator) {
        await deleteMessage(targetMsg.id);
        setLightboxState(null);
      }
    },
    [deleteMessage, editMessage, isModerator, lightboxState, messages, senderId, senderName],
  );

  useEffect(() => {
    if (!lightboxState) {
      return;
    }
    const activeMedia = lightboxState.items[lightboxState.index];
    if (!activeMedia || !activeMedia.url.startsWith('/uploads/')) {
      return;
    }
    const stillExists =
      messages.some((m) => m.attachments.some((a) => a.url === activeMedia.url)) ||
      pendingMessages.some((m) => m.attachments.some((a) => a.url === activeMedia.url));
    if (!stillExists) {
      setLightboxState(null);
    }
  }, [lightboxState, messages, pendingMessages]);

  useEffect(() => {
    const tasks = uploadTasksRef.current;
    return () => {
      for (const item of queuedRef.current) {
        tasks.get(item.localId)?.abort();
        URL.revokeObjectURL(item.previewUrl);
      }
      tasks.clear();
    };
  }, []);

  const handleAddFiles = useCallback(
    (files: File[]) => {
      if (activeDmFreezeInfo?.isFrozen) {
        setDropError(
          t(
            'Deze chat is bevroren omdat een van jullie de ander heeft geblokkeerd.',
            'This chat is frozen because one of you blocked the other.',
          ),
        );
        return;
      }
      if (isGuest) {
        setDropError(
          t(
            'Zonder account kun je geen foto’s, video’s, audioberichten of bestanden versturen. Log in om media te delen.',
            'Without an account you cannot send photos, videos, voice messages, or files. Sign in to share media.',
          ),
        );
        return;
      }
      setDropError(null);
    const validToAdd: QueuedMedia[] = [];

    for (const file of files) {
      const kind = classifyAttachmentKind(file.name, file.type);
      const localId = `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
      const previewUrl = URL.createObjectURL(file);
      probeMediaAspectRatio(previewUrl, kind);
      validToAdd.push({
        localId,
        file,
        previewUrl,
        kind,
        status: 'uploading',
        progress: 0,
      });
    }

    if (validToAdd.length > 0) {
      setQueuedMedia((prev) => [...prev, ...validToAdd]);

      for (const item of validToAdd) {
        const task = startFileUploadTask(item.file, (pct) => {
          setQueuedMedia((prev) =>
            prev.map((q) => (q.localId === item.localId ? {...q, progress: pct} : q)),
          );
        });
        uploadTasksRef.current.set(item.localId, task);

        task.promise
          .then((attachment) => {
            copyMediaAspectRatio(item.previewUrl, attachment.url);
            if (
              attachment.kind === 'image' &&
              isNativeBrowserImage(attachment.fileName || attachment.url, attachment.mimeType)
            ) {
              preloadImageUrl(optimizeMediaUrl(attachment.url, isDataSaverEnabled()));
            }
            setQueuedMedia((prev) =>
              prev.map((q) =>
                q.localId === item.localId
                  ? {...q, status: 'ready', progress: 100, attachment}
                  : q,
              ),
            );
          })
          .catch((err) => {
            if (err instanceof Error && err.message === 'ABORTED') {
              return;
            }
            const msg =
              err instanceof Error
                ? err.message
                : t('Uploaden van media mislukt.', 'Failed to upload media.');
            setDropError(msg);
            setQueuedMedia((prev) => {
              const target = prev.find((q) => q.localId === item.localId);
              if (target) {
                URL.revokeObjectURL(target.previewUrl);
              }
              return prev.filter((q) => q.localId !== item.localId);
            });
            uploadTasksRef.current.delete(item.localId);
          });
      }
    }
  }, [activeDmFreezeInfo?.isFrozen, isGuest, t]);

  const handleRemoveQueuedMedia = useCallback((localId: string) => {
    const task = uploadTasksRef.current.get(localId);
    if (task) {
      task.abort();
      uploadTasksRef.current.delete(localId);
    }
    setQueuedMedia((prev) => {
      const target = prev.find((item) => item.localId === localId);
      if (target) {
        URL.revokeObjectURL(target.previewUrl);
      }
      return prev.filter((item) => item.localId !== localId);
    });
  }, []);

  const handleSendFromComposer = useCallback(
    (text: string, items: QueuedMedia[], flightOrigin?: SendFlightOrigin): boolean => {
      const msgId = sendMessage(text, items, uploadTasksRef.current);
      if (msgId) {
        launchFlight(
          msgId,
          text.trim(),
          items.map((item) => ({
            id: item.localId,
            kind: item.kind,
            previewUrl: item.previewUrl || item.attachment?.url || '',
            fileName: item.file.name,
            mimeType: item.file.type || 'application/octet-stream',
          })),
          flightOrigin,
        );
        setQueuedMedia([]);
        return true;
      }
      return false;
    },
    [launchFlight, sendMessage],
  );

  const handleSendVoiceFromComposer = useCallback(
    (
      file: File,
      text: string,
      items: QueuedMedia[],
      flightOrigin?: SendFlightOrigin,
    ): boolean => {
      if (isGuest) {
        setDropError(
          t(
            'Zonder account kun je geen audioberichten versturen. Log in om spraak op te nemen.',
            'Without an account you cannot send voice messages. Sign in to record audio.',
          ),
        );
        return false;
      }
      const localId = `voice-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
      const voicePreviewUrl = URL.createObjectURL(file);
      const voiceItem: QueuedMedia = {
        localId,
        file,
        previewUrl: voicePreviewUrl,
        kind: 'audio',
        status: 'uploading',
        progress: 0,
      };
      const validExisting = items.filter((q) => q.status !== 'error');
      const allItems = [...validExisting, voiceItem];
      const msgId = sendMessage(text, allItems, uploadTasksRef.current);
      if (msgId) {
        launchFlight(
          msgId,
          text.trim(),
          allItems.map((item) => ({
            id: item.localId,
            kind: item.kind,
            previewUrl: item.previewUrl || item.attachment?.url || '',
            fileName: item.file.name,
            mimeType: item.file.type || 'audio/webm',
          })),
          flightOrigin,
        );
        if (validExisting.length > 0) {
          setQueuedMedia([]);
        }
        return true;
      }
      return false;
    },
    [isGuest, launchFlight, sendMessage, t],
  );

  const isModalBlockingChatDrop =
    isAiGeneratorOpen ||
    isStickerMakerOpen ||
    isCameraOpen ||
    isCreateChatOpen ||
    isProfileSettingsOpen ||
    isGroupSettingsOpen ||
    needsNamePrompt ||
    Boolean(activeDmFreezeInfo?.isFrozen) ||
    Boolean(lightboxState) ||
    Boolean(profileTarget) ||
    Boolean(reportTargetName);

  useEffect(() => {
    if (isModalBlockingChatDrop) {
      dragDepthRef.current = 0;
      setIsDragging(false);
    }
  }, [isModalBlockingChatDrop]);

  useEffect(() => {
    const resetDragState = () => {
      dragDepthRef.current = 0;
      setIsDragging(false);
    };
    window.addEventListener('drop', resetDragState, true);
    window.addEventListener('dragend', resetDragState, true);
    window.addEventListener('blur', resetDragState);
    return () => {
      window.removeEventListener('drop', resetDragState, true);
      window.removeEventListener('dragend', resetDragState, true);
      window.removeEventListener('blur', resetDragState);
    };
  }, []);

  const handleDragEnter = (e: DragEvent<HTMLDivElement>) => {
    if (isGuest || isModalBlockingChatDrop || !e.dataTransfer?.types?.includes('Files')) {
      return;
    }
    e.preventDefault();
    dragDepthRef.current += 1;
    setIsDragging(true);
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (isGuest || isModalBlockingChatDrop || !e.dataTransfer?.types?.includes('Files')) {
      return;
    }
    e.preventDefault();
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    if (isGuest || !e.dataTransfer?.types?.includes('Files')) {
      return;
    }
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragging(false);
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    dragDepthRef.current = 0;
    setIsDragging(false);
    if (isModalBlockingChatDrop) {
      return;
    }
    e.preventDefault();
    const files = Array.from(e.dataTransfer?.files ?? []);
    if (files.length > 0) {
      handleAddFiles(files);
    }
  };

  if (legalDocState?.standalone) {
    return (
      <MotionConfig reducedMotion="user">
        <LegalDocumentModal
          open
          standalone
          docType={legalDocState.type}
          onChangeDocType={changeLegalDocType}
          onClose={closeLegalDoc}
          onVerifyTesterCode={verifyTesterCode}
          onSelectTesterAccount={handleSelectTesterAccount}
        />
      </MotionConfig>
    );
  }

  return (
    <MotionConfig reducedMotion="user">
      <div
        onClick={ensureNotificationsRequested}
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className="relative h-dvh w-full bg-black text-white flex overflow-hidden"
      >
        <ChatsSidebar
          chats={chats}
          activeChatId={activeChatId}
          currentSenderName={senderName}
          isGuest={isGuest}
          myAvatarUrl={myAvatarUrl}
          unreadByChatId={unreadByChatId}
          typingByChatId={typingByChatId}
          callsByChatId={callsByChatId}
          profiles={profiles}
          guestUsers={guestUsers}
          verifiedBadges={verifiedBadges}
          frozenDmByChatId={frozenDmByChatId}
          onSelectChat={selectChat}
          onOpenCreateChat={() => {
            void refreshKnownUsers();
            setIsCreateChatOpen(true);
          }}
          onOpenProfileSettings={() => setIsProfileSettingsOpen(true)}
          onLogout={() => void handleLogout()}
          onDeleteChat={deleteChat}
          isOpenMobile={isMobileSidebarOpen}
          onCloseMobile={() => setIsMobileSidebarOpen(false)}
          isOpenDesktop={isDesktopSidebarOpen}
          onCloseDesktop={() => setDesktopSidebarOpenPersisted(false)}
        />

        <div className="relative h-full w-full flex-1 flex flex-col bg-black min-w-0 overflow-hidden">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-[38%] min-h-[200px] max-h-[380px] z-0 bg-[linear-gradient(to_top,rgba(255,255,255,0.22)_0%,rgba(255,255,255,0.10)_38%,rgba(255,255,255,0.03)_70%,rgba(0,0,0,0)_100%)]"
          />
          <Header
            onlineCount={onlineCount}
            isConnected={isConnected}
            activeChatTitle={activeChatTitle}
            activeChatBadgeColor={activeChatBadgeColor}
            activeChatIsGuest={activeChatIsGuest}
            dmPartnerName={activeDmPartnerName}
            isGroupChat={isActiveGroupChat}
            isDmFrozen={Boolean(activeDmFreezeInfo?.isFrozen)}
            isDesktopSidebarOpen={isDesktopSidebarOpen}
            onToggleMobileSidebar={() => setIsMobileSidebarOpen(true)}
            onToggleDesktopSidebar={() => setDesktopSidebarOpenPersisted(!isDesktopSidebarOpen)}
            onOpenGroupSettings={() => setIsGroupSettingsOpen(true)}
            onReportUser={(target) => setReportTargetName(target)}
          />

          <AnimatePresence>
            {activeChatOngoingCall &&
              activeCallChatId !== activeChatId &&
              !activeDmFreezeInfo?.isFrozen &&
              !isOngoingCallBubbleVisible &&
              !isActiveChatCallDeclined && (
              <motion.div
                key={`call-banner-${activeChatId}`}
                initial={{opacity: 0, height: 0, y: -6}}
                animate={{opacity: 1, height: 'auto', y: 0}}
                exit={{opacity: 0, height: 0, y: -4}}
                transition={TRANSITION_BANNER_DROP}
                className="flex-none px-4 sm:px-8 lg:px-12 pb-2 overflow-hidden"
              >
                <div className="max-w-5xl mx-auto flex flex-wrap items-center justify-between gap-2.5 rounded-2xl bg-neutral-900 border border-neutral-800 px-4 py-2.5">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-7 h-7 rounded-full bg-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0">
                      <Phone className="w-3.5 h-3.5" />
                    </span>
                    <span className="text-xs font-medium text-neutral-200 truncate tabular-nums">
                      {t('Actief gesprek', 'Active call')} · {activeChatOngoingCall.participants.length}{' '}
                      {activeChatOngoingCall.participants.length === 1
                        ? t('deelnemer', 'participant')
                        : t('deelnemers', 'participants')}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {!isAlreadyInActiveChatCall && (
                      <button
                        type="button"
                        onClick={() => declineCall(activeChatId)}
                        className="min-h-[34px] px-3.5 rounded-full bg-red-500/90 hover:bg-red-500 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors shrink-0"
                      >
                        <PhoneOff className="w-3.5 h-3.5" />
                        <span>{t('Weigeren', 'Decline')}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void startOrJoinCall(activeChatId)}
                      className="min-h-[34px] px-4 rounded-full bg-emerald-500 hover:bg-emerald-400 text-black text-xs font-semibold transition-colors shrink-0"
                    >
                      {t('Deelnemen', 'Join')}
                    </button>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={activeChatId}
              initial={{opacity: 0, y: 6}}
              animate={{opacity: 1, y: 0}}
              exit={{opacity: 0, y: -4}}
              transition={TRANSITION_VIEW_CROSSFADE}
              className="relative z-10 flex-1 min-h-0 flex flex-col"
            >
              <MessageList
                messages={messages}
                pendingMessages={pendingMessages}
                pendingProgress={pendingProgress}
                currentSenderId={senderId}
                currentSenderName={senderName}
                activeChat={activeChat}
                profiles={profiles}
                guestUsers={guestUsers}
                verifiedBadges={verifiedBadges}
                knownUsers={knownUsers}
                stickers={stickers}
                canDelete={isModerator}
                canDeleteDeletedMessages={canDeleteDeletedMessages}
                isLoading={isLoading}
                isConnected={isConnected}
                isInThisChatCall={activeCallChatId === activeChatId}
                isChatFrozen={Boolean(activeDmFreezeInfo?.isFrozen)}
                onJoinCall={
                  activeDmFreezeInfo?.isFrozen
                    ? undefined
                    : () => void startOrJoinCall(activeChatId)
                }
                onDeclineCall={
                  activeDmFreezeInfo?.isFrozen || isAlreadyInActiveChatCall || isActiveChatCallDeclined
                    ? undefined
                    : () => declineCall(activeChatId)
                }
                onMarkRead={(readAt) => markChatAsRead(activeChatId, readAt)}
                onRefreshKnownUsers={() => void refreshKnownUsers()}
                onTagClick={(username) => void openDirectChatWithUser(username)}
                onSelectUserProfile={(name, isGuestUser) =>
                  setProfileTarget({name, isGuest: isGuestUser})
                }
                onOpenMedia={(items, index, messageId, canDeleteMessage, originRect) => {
                  const targetItem = items[index];
                  if (targetItem?.isSticker) {
                    return;
                  }
                  const nonStickerItems = items.filter((item) => !item.isSticker);
                  if (nonStickerItems.length === 0) {
                    return;
                  }
                  const nextIndex = targetItem
                    ? Math.max(
                        0,
                        nonStickerItems.findIndex((item) => item.id === targetItem.id),
                      )
                    : 0;
                  setLightboxState({
                    items: nonStickerItems,
                    index: nextIndex,
                    messageId,
                    canDelete: canDeleteMessage,
                    originRect,
                  });
                }}
                onSaveStickerFromChat={saveStickerFromAttachment}
                onEditMessage={editMessage}
                onReactMessage={toggleMessageReaction}
                onDeleteMessage={(id) => void deleteMessage(id)}
                onReportUser={(target) => setReportTargetName(target)}
                activeFlights={activeFlights}
                onReportFlightTarget={reportFlightTarget}
                onOngoingCallVisibilityChange={setIsOngoingCallBubbleVisible}
              />
            </motion.div>
          </AnimatePresence>

          <AnimatePresence>
            {typingUsersForActiveChat.length > 0 && (
              <motion.div
                key={`typing-${activeChatId}`}
                initial={{opacity: 0, height: 0}}
                animate={{opacity: 1, height: 'auto'}}
                exit={{opacity: 0, height: 0}}
                transition={TRANSITION_MICRO_CONTROL}
                className="relative z-10 flex-none overflow-hidden px-4 sm:px-10 lg:px-14"
              >
                <div className="max-w-5xl mx-auto pb-1 flex items-center gap-2 text-xs text-neutral-400">
                  <span className="inline-flex items-center gap-1" aria-hidden="true">
                    <motion.span
                      animate={{opacity: [0.3, 1, 0.3]}}
                      transition={{duration: 1.2, repeat: Infinity, delay: 0, ease: 'easeInOut'}}
                      className="w-1 h-1 rounded-full bg-neutral-300"
                    />
                    <motion.span
                      animate={{opacity: [0.3, 1, 0.3]}}
                      transition={{duration: 1.2, repeat: Infinity, delay: 0.2, ease: 'easeInOut'}}
                      className="w-1 h-1 rounded-full bg-neutral-300"
                    />
                    <motion.span
                      animate={{opacity: [0.3, 1, 0.3]}}
                      transition={{duration: 1.2, repeat: Infinity, delay: 0.4, ease: 'easeInOut'}}
                      className="w-1 h-1 rounded-full bg-neutral-300"
                    />
                  </span>
                  <span className="truncate font-medium">
                    {typingUsersForActiveChat.length === 1
                      ? `${typingUsersForActiveChat[0]} ${t('is aan het typen', 'is typing')}`
                      : typingUsersForActiveChat.length === 2
                        ? `${typingUsersForActiveChat[0]} ${t('en', 'and')} ${typingUsersForActiveChat[1]} ${t('zijn aan het typen', 'are typing')}`
                        : `${typingUsersForActiveChat.length} ${t('mensen zijn aan het typen', 'people are typing')}`}
                  </span>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          <Composer
            chatId={activeChatId}
            authToken={authToken}
            messages={messages}
            pendingMessages={pendingMessages}
            isGroupChat={!activeChat || activeChat.type === 'public' || isActiveGroupChat}
            partnerName={activeDmPartnerName}
            queuedMedia={queuedMedia}
            stickers={stickers}
            mentionUsers={knownUsers}
            guestUsers={guestUsers}
            currentSenderName={senderName}
            isGuest={isGuest}
            guestLimits={guestLimits}
            verifiedBadges={verifiedBadges}
            onRefreshMentionUsers={() => void refreshKnownUsers()}
            onAddFiles={handleAddFiles}
            onRemoveQueuedMedia={handleRemoveQueuedMedia}
            onSendMessage={handleSendFromComposer}
            onSendVoiceMessage={handleSendVoiceFromComposer}
            onSendSticker={
              isGuest
                ? undefined
                : (sticker, originRect) => {
                    const msgId = sendSticker(sticker);
                    if (msgId && originRect) {
                      launchFlight(
                        msgId,
                        '',
                        [
                          {
                            id: sticker.id,
                            kind: 'image',
                            previewUrl: sticker.url,
                            fileName: sticker.name || 'Sticker',
                            mimeType: sticker.url.toLowerCase().endsWith('.webp')
                              ? 'image/webp'
                              : 'image/png',
                            isSticker: true,
                          },
                        ],
                        {originRect},
                      );
                    }
                  }
            }
            onDeleteSticker={(stickerId) => {
              void deleteSticker(stickerId);
            }}
            onOpenStickerMaker={
              isGuest
                ? undefined
                : () => {
                    setStickerInitialFile(null);
                    setIsStickerMakerOpen(true);
                  }
            }
            onOpenAiGenerator={
              isGuest
                ? undefined
                : () => {
                    setAiGeneratorPurpose('chat');
                    setIsAiGeneratorOpen(true);
                  }
            }
            onTypingChange={(isTyping) => setTyping(activeChatId, isTyping)}
            externalError={dropError || errorMessage || (!activeCallChatId ? callError : null)}
            onClearExternalError={() => {
              setDropError(null);
              clearError();
              if (!activeCallChatId) {
                dismissCallError();
              }
            }}
            onUserInteractForNotifications={ensureNotificationsRequested}
            onOpenCamera={
              isGuest
                ? undefined
                : () => {
                    setCameraPurpose('chat');
                    setIsCameraOpen(true);
                  }
            }
            onCallClick={() => void startOrJoinCall(activeChatId)}
            hasActiveCallInChat={Boolean(activeChatOngoingCall)}
            isInThisChatCall={activeCallChatId === activeChatId}
            dmFreezeState={activeDmFreezeInfo}
            onUnblockPartner={unblockPersonalUser}
          />

          <CallOverlay
            activeCallChatId={activeCallChatId}
            activeCallRoom={activeCallRoom}
            activeCallTitle={activeCallTitle}
            myConnectionId={myConnectionId}
            senderName={senderName}
            isGuest={isGuest}
            guestLimits={guestLimits}
            myAvatarUrl={myAvatarUrl}
            profiles={profiles}
            guestUsers={guestUsers}
            verifiedBadges={verifiedBadges}
            isAudioEnabled={isAudioEnabled}
            isVideoEnabled={isVideoEnabled}
            isScreenSharing={isScreenSharing}
            virtualBackground={virtualBackground}
            customBackgrounds={customBackgrounds}
            isPreparingBackground={isPreparingBackground}
            voiceEffect={voiceEffect}
            monitorVoice={monitorVoice}
            isCallMinimized={isCallMinimized}
            callError={callError}
            callNotice={callNotice}
            localStream={localStream}
            localScreenStream={localScreenStream}
            remoteStreams={remoteStreams}
            remoteScreenStreams={remoteScreenStreams}
            stickers={stickers}
            callStickers={callStickers}
            incomingCall={incomingCall}
            onDismissError={dismissCallError}
            onToggleMinimize={setIsCallMinimized}
            isDesktopSidebarOpen={isDesktopSidebarOpen}
            onOpenMobileSidebar={() => setIsMobileSidebarOpen(true)}
            onToggleDesktopSidebar={() => setDesktopSidebarOpenPersisted(!isDesktopSidebarOpen)}
            onToggleAudio={() => void toggleAudio()}
            onToggleVideo={() => void toggleVideo()}
            onToggleScreenShare={() => void toggleScreenShare()}
            onSelectVirtualBackground={(mode) => void setVirtualBackground(mode)}
            onUploadCustomBackground={(file) =>
              void addCustomBackgroundFromFile(file, {sourceType: 'upload'})
            }
            onRemoveCustomBackground={(id) => void removeCustomBackground(id)}
            onRequestAiBackground={() => {
              if (isGuest) {
                return;
              }
              setAiGeneratorPurpose('background');
              setIsAiGeneratorOpen(true);
            }}
            onSelectVoiceEffect={setVoiceEffect}
            onToggleMonitorVoice={setMonitorVoice}
            onTriggerSoundboard={(soundId) => void playSoundboardEffect(soundId)}
            onSendCallSticker={sendCallSticker}
            onOpenStickerMaker={
              isGuest
                ? undefined
                : () => {
                    setStickerInitialFile(null);
                    setIsStickerMakerOpen(true);
                  }
            }
            onLeaveCall={leaveCall}
            onAcceptIncoming={acceptIncomingCall}
            onDeclineIncoming={declineIncomingCall}
          />
        </div>

        <SendFlightOverlay flights={activeFlights} onCompleteFlight={completeFlight} />

        <AnimatePresence>
          {inAppNotification && (
            <motion.div
              key={inAppNotification.id}
              initial={{opacity: 0, y: -14, scale: 0.985}}
              animate={{opacity: 1, y: 0, scale: 1}}
              exit={{opacity: 0, y: -10, scale: 0.985}}
              transition={TRANSITION_BANNER_DROP}
              className="fixed top-[max(1rem,env(safe-area-inset-top))] sm:top-4 right-3 sm:right-4 z-50 w-[min(92vw,340px)]"
            >
              <div className="flex items-start gap-3 rounded-2xl border border-neutral-800 bg-neutral-950/95 p-3.5 shadow-2xl backdrop-blur-md">
                <button
                  type="button"
                  onClick={() => {
                    selectChat(inAppNotification.chatId);
                    dismissInAppNotification();
                  }}
                  className="flex min-w-0 flex-1 items-start gap-3 text-left"
                >
                  <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white text-black">
                    <Bell className="h-4 w-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-white">
                      <span className="truncate">{inAppNotification.senderName}</span>
                      {(() => {
                        const toastIsGuest = Boolean(
                          inAppNotification.senderGuest ||
                            guestUsers[inAppNotification.senderName.trim().toLowerCase()],
                        );
                        return toastIsGuest ? (
                          <GuestBadge isGuest />
                        ) : (
                          <VerifiedBadge
                            color={getEffectiveBadgeColor(inAppNotification.senderName, verifiedBadges)}
                            size="xs"
                          />
                        );
                      })()}
                      {inAppNotification.chatTitle &&
                        inAppNotification.chatTitle.toLowerCase() !==
                          inAppNotification.senderName.toLowerCase() && (
                          <span className="truncate font-normal text-neutral-400">
                            · {inAppNotification.chatTitle}
                          </span>
                        )}
                    </span>
                    <span className="mt-0.5 block truncate text-xs text-neutral-300">
                      {inAppNotification.body}
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={dismissInAppNotification}
                  aria-label={t('Melding sluiten', 'Dismiss notification')}
                  className="shrink-0 rounded-lg p-1 text-neutral-400 transition hover:bg-neutral-800 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence>
          {isDragging && (
            <motion.div
              initial={{opacity: 0}}
              animate={{opacity: 1}}
              exit={{opacity: 0}}
              transition={TRANSITION_BACKDROP}
              className="fixed inset-0 z-40 bg-black/90 backdrop-blur-sm flex items-center justify-center p-6 pointer-events-none"
            >
              <motion.div
                initial={{opacity: 0, scale: 0.97}}
                animate={{opacity: 1, scale: 1}}
                exit={{opacity: 0, scale: 0.98}}
                transition={TRANSITION_MICRO_CONTROL}
                className="w-full max-w-md rounded-3xl border border-dashed border-white/60 bg-neutral-950 p-10 text-center"
              >
                <p className="text-base font-semibold text-white">{t('Sleep bestanden hierheen', 'Drop files here')}</p>
                <p className="mt-1 text-xs text-neutral-400">{t('Alle bestandstypen zonder groottelimiet', 'All file types with no size limit')}</p>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        <Lightbox
          items={lightboxState?.items ?? []}
          index={lightboxState?.index ?? 0}
          originRect={lightboxState?.originRect}
          canDelete={Boolean(lightboxState?.canDelete)}
          onDeleteAttachment={(attIdx) => void handleDeleteLightboxAttachment(attIdx)}
          onChangeIndex={(nextIdx) =>
            setLightboxState((prev) => (prev ? {...prev, index: nextIdx} : null))
          }
          onClose={() => setLightboxState(null)}
          onOpenSticker={
            isGuest
              ? undefined
              : async (media) => {
                  try {
                    const res = await fetch(media.url);
                    const blob = await res.blob();
                    const file = new File([blob], media.fileName || 'sticker.png', {
                      type: blob.type || media.mimeType || 'image/png',
                    });
                    setLightboxState(null);
                    setStickerInitialFile(file);
                    setIsStickerMakerOpen(true);
                  } catch {
                    // Ignore
                  }
                }
          }
        />

        <CameraCaptureModal
          open={isCameraOpen}
          onClose={() => {
            setIsCameraOpen(false);
            setCameraPurpose('chat');
          }}
          onCaptureFile={(file) => {
            const isStickerImage =
              file.type.startsWith('image/') ||
              /\.(jpe?g|png|webp|gif|bmp|avif)$/i.test(file.name);
            if (cameraPurpose === 'sticker' && isStickerImage) {
              setStickerInitialFile(file);
              setIsStickerMakerOpen(true);
              setCameraPurpose('chat');
              return;
            }
            handleAddFiles([file]);
          }}
        />

        <StickerMakerModal
          open={isStickerMakerOpen}
          initialFile={stickerInitialFile}
          stickerOrigin={stickerOrigin}
          onClose={() => {
            setIsStickerMakerOpen(false);
            setStickerInitialFile(null);
            setStickerOrigin('upload');
          }}
          onRequestCameraCapture={() => {
            setIsStickerMakerOpen(false);
            setStickerInitialFile(null);
            setStickerOrigin('upload');
            setCameraPurpose('sticker');
            setIsCameraOpen(true);
          }}
          onRequestAiGenerate={() => {
            setIsStickerMakerOpen(false);
            setStickerInitialFile(null);
            setStickerOrigin('upload');
            setAiGeneratorPurpose('sticker');
            setIsAiGeneratorOpen(true);
          }}
          onRequestBackToAiGenerator={() => {
            setIsStickerMakerOpen(false);
            setStickerInitialFile(null);
            setStickerOrigin('upload');
            setAiGeneratorPurpose('sticker');
            setIsAiGeneratorOpen(true);
          }}
          onSaveSticker={async (file, name) => {
            const res = await createSticker(file, name);
            return {ok: res.ok, error: res.error};
          }}
          onSaveAndSendSticker={async (file, name) => {
            const res = await createSticker(file, name);
            if (!res.ok || !res.sticker) {
              return {ok: false, error: res.error};
            }
            const targetChatId = activeCallChatId || activeChatId;
            const sticker = res.sticker;
            const msgId = sendSticker(sticker);
            if (msgId) {
              launchFlight(
                msgId,
                '',
                [
                  {
                    id: sticker.id,
                    kind: 'image',
                    previewUrl: sticker.url,
                    fileName: sticker.name || 'Sticker',
                    mimeType: 'image/webp',
                    isSticker: true,
                  },
                ],
                {
                  originRect: {
                    left: window.innerWidth / 2 - 40,
                    top: window.innerHeight - 120,
                    width: 80,
                    height: 80,
                  },
                },
              );
            }
            return {ok: true};
          }}
        />

        <AiImageGeneratorModal
          open={isAiGeneratorOpen}
          purpose={aiGeneratorPurpose}
          initialPrompt={aiCachedPrompt}
          initialStyle={aiCachedStyle}
          initialImages={aiCachedImages}
          onStateChange={(prompt, style, images) => {
            setAiCachedPrompt(prompt);
            setAiCachedStyle(style);
            setAiCachedImages(images);
          }}
          onClose={() => {
            setIsAiGeneratorOpen(false);
            setAiGeneratorPurpose('chat');
          }}
          onSelectGeneratedImage={(file, promptText) => {
            if (aiGeneratorPurpose === 'sticker') {
              setStickerInitialFile(file);
              setStickerOrigin('ai');
              setIsStickerMakerOpen(true);
              setAiGeneratorPurpose('chat');
              return;
            }
            if (aiGeneratorPurpose === 'background') {
              void addCustomBackgroundFromFile(file, {
                label: promptText,
                sourceType: 'ai',
              });
              setAiGeneratorPurpose('chat');
              return;
            }
            handleAddFiles([file]);
            setAiGeneratorPurpose('chat');
          }}
        />


        <CreateChatModal
          open={isCreateChatOpen}
          isAuthenticated={isAuthenticated}
          authToken={authToken}
          knownUsers={knownUsers}
          guestUsers={guestUsers}
          currentSenderName={senderName}
          verifiedBadges={verifiedBadges}
          onClose={() => setIsCreateChatOpen(false)}
          onViewProfile={(user) =>
            setProfileTarget({name: user.name, isGuest: Boolean(user.isGuest)})
          }
          onCreateChat={createChat}
        />

        <ProfileSettingsModal
          open={isProfileSettingsOpen}
          senderName={senderName}
          isGuest={isGuest}
          avatarUrl={myAvatarUrl}
          bio={myBio}
          nameError={nameError}
          isMats={isMats}
          isModerator={isModerator}
          canVerifyUsers={canVerifyUsers}
          profiles={profiles}
          verifiedBadges={verifiedBadges}
          blockedUsers={blockedUsers}
          reports={reports}
          adminUsers={adminUsers}
          onClearNameError={clearNameError}
          onChangeName={updateProfileName}
          onUpdateBio={updateBio}
          onChangePassword={changePassword}
          hasPassword={hasPassword}
          userEmail={userEmail}
          googleEmail={googleEmail}
          onLinkGoogle={linkGoogleAccount}
          onUnlinkGoogle={unlinkGoogleAccount}
          onLogout={handleLogout}
          onClose={() => setIsProfileSettingsOpen(false)}
          onUploadAvatar={uploadAvatar}
          onRemoveAvatar={removeAvatar}
          onFetchReports={fetchReports}
          onDeleteReport={deleteReport}
          onFetchAdminUsers={fetchAdminUsers}
          onVerifyUser={verifyUser}
          onBlockUser={blockUser}
          onDeleteUser={deleteUser}
          onUnblockPersonalUser={unblockPersonalUser}
          unblockRequests={unblockRequests}
          onFetchUnblockRequests={fetchUnblockRequests}
          onAdminUnblockUser={adminUnblockUser}
          onRejectUnblockRequest={rejectUnblockRequest}
          onDeleteUnblockRequest={deleteUnblockRequest}
          onOpenLegal={openLegalDoc}
        />

        <UserProfileModal
          targetName={profileTarget?.name ?? null}
          targetAvatarUrl={
            profileTarget ? profiles[profileTarget.name.trim().toLowerCase()] : undefined
          }
          targetBio={
            profileTarget ? bios[profileTarget.name.trim().toLowerCase()] : undefined
          }
          targetIsGuest={Boolean(
            profileTarget &&
              (profileTarget.isGuest || guestUsers[profileTarget.name.trim().toLowerCase()]),
          )}
          verifiedBadges={verifiedBadges}
          isBlockedByMe={Boolean(
            profileTarget && blockedUsers.includes(profileTarget.name.trim().toLowerCase()),
          )}
          hasBlockedMe={Boolean(
            profileTarget && blockedByUsers.includes(profileTarget.name.trim().toLowerCase()),
          )}
          hasExistingDm={Boolean(
            profileTarget &&
              senderName.trim() &&
              chats.some(
                (c) =>
                  c.type === 'private' &&
                  !c.hasCustomName &&
                  c.participants?.length === 2 &&
                  c.participants.includes(senderName.trim().toLowerCase()) &&
                  c.participants.includes(profileTarget.name.trim().toLowerCase()),
              ),
          )}
          onClose={() => setProfileTarget(null)}
          onStartChat={async (targetName) => {
            const res = await openDirectChatWithUser(targetName);
            if (res.ok) {
              setIsMobileSidebarOpen(false);
            }
            return res;
          }}
          onBlockUser={blockPersonalUser}
          onUnblockUser={unblockPersonalUser}
          onReportAndBlock={(targetName) => setReportTargetName(targetName)}
        />

        <ReportUserModal
          targetName={reportTargetName}
          targetAvatarUrl={
            reportTargetName ? profiles[reportTargetName.trim().toLowerCase()] : undefined
          }
          targetIsGuest={Boolean(
            reportTargetName && guestUsers[reportTargetName.trim().toLowerCase()],
          )}
          verifiedBadges={verifiedBadges}
          onClose={() => setReportTargetName(null)}
          onSubmitReport={reportUser}
        />

        <GroupSettingsModal
          open={isGroupSettingsOpen && Boolean(activeChat && isActiveGroupChat)}
          chat={activeChat}
          displayName={activeChatTitle}
          onClose={() => setIsGroupSettingsOpen(false)}
          onUpdateName={updateChatName}
          onUploadAvatar={uploadChatAvatar}
          onRemoveAvatar={removeChatAvatar}
        />

        <NamePrompt
          open={needsNamePrompt}
          isSubmitting={isSubmittingAuth}
          errorMessage={nameError}
          blockedAccount={blockedAccount}
          pendingGoogleSetup={pendingGoogleSetup}
          pendingEmailChallenge={pendingEmailChallenge}
          onClearError={clearNameError}
          onClearBlockedAccount={clearBlockedAccount}
          onRequestAuthCode={requestAuthCode}
          onVerifyAuthCode={verifyAuthCode}
          onResendAuthCode={resendAuthCode}
          onCancelEmailChallenge={cancelEmailChallenge}
          onContinueAsGuest={continueAsGuest}
          onGoogleSignIn={signInWithGoogle}
          onCompleteGoogleSignup={completeGoogleSignup}
          onCancelGoogleSignup={cancelGoogleSignup}
          onOpenLegal={openLegalDoc}
          onUserInteractForNotifications={ensureNotificationsRequested}
        />

        <LegalDocumentModal
          open={Boolean(legalDocState && !legalDocState.standalone)}
          docType={legalDocState?.type ?? 'privacy'}
          onChangeDocType={changeLegalDocType}
          onClose={closeLegalDoc}
          onVerifyTesterCode={verifyTesterCode}
          onSelectTesterAccount={handleSelectTesterAccount}
        />
      </div>
    </MotionConfig>
  );
}
