import {
  ArrowDown,
  BookmarkPlus,
  Check,
  Copy,
  Eye,
  Flag,
  ImageOff,
  Pencil,
  Phone,
  PhoneIncoming,
  PhoneMissed,
  PhoneOff,
  PhoneOutgoing,
  Play,
  Plus,
  SmilePlus,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import {AnimatePresence, motion} from 'motion/react';
import {
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type TouchEvent as ReactTouchEvent,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {startFileUploadTask, type UploadTask} from '../hooks/useTalkChat.ts';
import {getLocale, tr, useLanguage} from '../i18n/index.tsx';
import {optimizeMediaUrl, useDataSaver} from '../utils/dataSaver.ts';
import {
  TRANSITION_BACKDROP,
  TRANSITION_MICRO_CONTROL,
  TRANSITION_POPOVER_REVEAL,
  TRANSITION_SHEET_UP,
} from '../utils/motionPresets.ts';
import type {
  ActiveSendFlight,
  BadgeColor,
  ChatConversation,
  ChatMessage,
  DeletedMessageKind,
  FlightRect,
  MediaAttachment,
  QueuedMedia,
  UserSticker,
  UserSummary,
} from '../types.ts';
import {
  getMediaAspectRatio,
  isImagePreloaded,
  preloadImageUrl,
  setMediaAspectRatio,
  subscribeImageLoaded,
} from '../utils/imagePreloader.ts';
import {
  classifyAttachmentKind,
  formatFileSize,
  getCategoryLabel,
  getFileExtension,
  isNativeBrowserImage,
} from '../utils/fileTypes.ts';
import {getEmojiOnlyCount} from '../utils/emojis.ts';
import {FullEmojiPicker, QuickEmojiBar} from './EmojiPicker.tsx';
import {FileAttachmentIcon} from './FileAttachmentIcon.tsx';
import {InlineAudioPlayer} from './InlineAudioPlayer.tsx';
import {UserAvatar} from './UserAvatar.tsx';
import {getEffectiveBadgeColor, GuestBadge, VerifiedBadge} from './VerifiedBadge.tsx';

interface MessageListProps {
  messages: ChatMessage[];
  pendingMessages: ChatMessage[];
  pendingProgress: Record<string, number>;
  currentSenderId: string;
  currentSenderName?: string;
  activeChat?: ChatConversation | null;
  profiles?: Record<string, string>;
  guestUsers?: Record<string, boolean>;
  verifiedBadges?: Record<string, BadgeColor>;
  knownUsers?: UserSummary[];
  stickers?: UserSticker[];
  canDelete: boolean;
  canDeleteDeletedMessages?: boolean;
  isLoading: boolean;
  isConnected?: boolean;
  isInThisChatCall?: boolean;
  isChatFrozen?: boolean;
  onJoinCall?: () => void;
  onDeclineCall?: () => void;
  onMarkRead?: (readAt: number) => void;
  onRefreshKnownUsers?: () => void;
  onTagClick?: (username: string) => void;
  onSelectUserProfile?: (username: string, isGuest: boolean) => void;
  onOpenMedia: (
    items: MediaAttachment[],
    index: number,
    messageId: string,
    canDeleteMessage: boolean,
    originRect?: FlightRect,
  ) => void;
  onSaveStickerFromChat?: (
    attachment: MediaAttachment,
  ) => Promise<{ok: boolean; alreadySaved?: boolean; error?: string}>;
  onEditMessage: (
    messageId: string,
    text: string,
    attachments?: MediaAttachment[],
  ) => Promise<boolean> | boolean;
  onReactMessage?: (messageId: string, emoji: string) => void;
  onDeleteMessage: (messageId: string) => void;
  onReportUser?: (targetName: string) => void;
  activeFlights?: Record<string, ActiveSendFlight>;
  onReportFlightTarget?: (messageId: string, rect: FlightRect) => void;
  onOngoingCallVisibilityChange?: (visible: boolean) => void;
}

function formatTime(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString(getLocale(), {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatCallDuration(startedAt: number, endedAt?: number): string {
  const totalSec = Math.max(0, Math.round(((endedAt ?? Date.now()) - startedAt) / 1000));
  if (totalSec < 60) {
    return `${totalSec} sec`;
  }
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins < 60) {
    return secs > 0 ? `${mins} min ${secs} sec` : `${mins} min`;
  }
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  const hLabel = tr('u', 'h');
  return remMins > 0 ? `${hours} ${hLabel} ${remMins} min` : `${hours} ${hLabel}`;
}

function getDayKey(timestamp: number): string {
  const d = new Date(timestamp);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function formatDayLabel(timestamp: number): string {
  const date = new Date(timestamp);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const target = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const diffDays = Math.round((today.getTime() - target.getTime()) / 86400000);

  if (diffDays === 0) {
    return tr('Vandaag', 'Today');
  }
  if (diffDays === 1) {
    return tr('Gisteren', 'Yesterday');
  }
  return date.toLocaleDateString(getLocale(), {
    day: 'numeric',
    month: 'long',
    year: date.getFullYear() !== now.getFullYear() ? 'numeric' : undefined,
  });
}

function getDeletedLabel(kind: DeletedMessageKind): string {
  if (kind === 'video') {
    return tr('Deze video is verwijderd', 'This video was deleted');
  }
  if (kind === 'audio') {
    return tr('Dit audiobericht is verwijderd', 'This voice message was deleted');
  }
  if (kind === 'image') {
    return tr('Deze foto is verwijderd', 'This photo was deleted');
  }
  if (kind === 'file') {
    return tr('Dit bestand is verwijderd', 'This file was deleted');
  }
  return tr('Dit bericht is verwijderd', 'This message was deleted');
}

const TOKEN_SPLIT_RE = /(@\[[^\]\n]+\]|https?:\/\/[^\s<]+)/g;
const SAFE_URL_RE = /^https?:\/\/[^\s<]+$/i;
const MENTION_TAG_RE = /^@\[([^\]\n]+)\]$/;

function renderSafeText(
  text: string,
  isOwn: boolean,
  onTagClick?: (username: string) => void,
): ReactNode {
  const parts = text.split(TOKEN_SPLIT_RE);
  return parts.map((part, idx) => {
    const mentionMatch = MENTION_TAG_RE.exec(part);
    if (mentionMatch) {
      const taggedName = mentionMatch[1].trim();
      if (taggedName) {
        return (
          <button
            key={idx}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onTagClick?.(taggedName);
            }}
            title={tr(`Gesprek met ${taggedName} openen`, `Open chat with ${taggedName}`)}
            className={`inline font-semibold underline decoration-dotted underline-offset-2 hover:decoration-solid transition-colors cursor-pointer ${
              isOwn
                ? 'text-blue-700 hover:text-blue-900'
                : 'text-blue-400 hover:text-blue-300'
            }`}
          >
            @{taggedName}
          </button>
        );
      }
    }
    if (SAFE_URL_RE.test(part)) {
      return (
        <a
          key={idx}
          href={part}
          target="_blank"
          rel="noopener noreferrer"
          className={`underline underline-offset-2 break-all transition-opacity duration-150 hover:opacity-75 ${
            isOwn ? 'text-black' : 'text-white'
          }`}
        >
          {part}
        </a>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

function MediaImage({
  attachment,
  onOpen,
  inGrid = false,
}: {
  attachment: MediaAttachment;
  onOpen: (rect?: FlightRect) => void;
  inGrid?: boolean;
}) {
  const [dataSaverEnabled] = useDataSaver();
  const effectiveUrl = optimizeMediaUrl(attachment.url, dataSaverEnabled);
  const imgRef = useRef<HTMLImageElement>(null);
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(() => isImagePreloaded(effectiveUrl));
  const [aspectRatio, setAspectRatio] = useState<number | undefined>(() =>
    getMediaAspectRatio(attachment.url),
  );

  useEffect(() => {
    setFailed(false);
    setAspectRatio(getMediaAspectRatio(attachment.url));
    if (isImagePreloaded(effectiveUrl)) {
      setLoaded(true);
      return;
    }
    if (imgRef.current?.complete && imgRef.current.naturalWidth > 0) {
      setMediaAspectRatio(attachment.url, imgRef.current.naturalWidth, imgRef.current.naturalHeight);
      setAspectRatio(imgRef.current.naturalWidth / imgRef.current.naturalHeight);
      setLoaded(true);
      return;
    }
    setLoaded(false);
    preloadImageUrl(effectiveUrl);
    return subscribeImageLoaded(effectiveUrl, () => {
      setAspectRatio(getMediaAspectRatio(effectiveUrl) ?? getMediaAspectRatio(attachment.url));
      setLoaded(true);
    });
  }, [attachment.url, effectiveUrl]);

  if (failed) {
    return (
      <div
        className={`w-full ${
          inGrid ? 'h-full' : 'h-44 rounded-[20px]'
        } bg-neutral-950 flex flex-col items-center justify-center gap-2 text-neutral-500 text-xs px-4`}
      >
        <ImageOff className="w-5 h-5" />
        <span className="truncate max-w-full">{attachment.fileName}</span>
      </div>
    );
  }

  return (
    <button
      type="button"
      data-sticker-menu-root={attachment.isSticker ? 'true' : undefined}
      onClick={(e) => {
        const imgEl = imgRef.current;
        const rect = (imgEl ?? e.currentTarget).getBoundingClientRect();
        if (imgEl && imgEl.naturalWidth > 0 && imgEl.naturalHeight > 0) {
          setMediaAspectRatio(attachment.url, imgEl.naturalWidth, imgEl.naturalHeight);
        }
        onOpen({left: rect.left, top: rect.top, width: rect.width, height: rect.height});
      }}
      aria-label={
        attachment.isSticker
          ? tr(`Sticker opties: ${attachment.fileName}`, `Sticker options: ${attachment.fileName}`)
          : undefined
      }
      className={`group/img block w-full overflow-hidden ${
        attachment.isSticker ? 'bg-transparent cursor-pointer' : 'bg-neutral-950/30'
      } focus-visible:outline focus-visible:outline-2 focus-visible:outline-white ${
        inGrid ? 'h-full' : 'rounded-[20px]'
      }`}
    >
      <img
        ref={imgRef}
        src={effectiveUrl}
        alt={attachment.fileName}
        loading="eager"
        decoding="async"
        referrerPolicy="no-referrer"
        style={
          !inGrid && !attachment.isSticker && aspectRatio
            ? {aspectRatio: String(aspectRatio)}
            : undefined
        }
        onLoad={(e) => {
          const img = e.currentTarget;
          if (img.naturalWidth > 0 && img.naturalHeight > 0) {
            setMediaAspectRatio(attachment.url, img.naturalWidth, img.naturalHeight);
            setAspectRatio(img.naturalWidth / img.naturalHeight);
          }
          setLoaded(true);
        }}
        onError={() => setFailed(true)}
        className={`w-full ${
          attachment.isSticker ? 'object-contain' : 'object-cover'
        } transition-opacity duration-150 ${
          loaded ? 'opacity-100' : 'opacity-40'
        } ${inGrid ? 'h-full' : attachment.isSticker ? 'max-h-44' : 'max-h-80'}`}
      />
    </button>
  );
}

function MediaVideoPreview({
  attachment,
  onOpen,
  inGrid = false,
}: {
  attachment: MediaAttachment;
  onOpen: (rect?: FlightRect) => void;
  inGrid?: boolean;
}) {
  const [dataSaverEnabled] = useDataSaver();
  const effectiveUrl = optimizeMediaUrl(attachment.url, dataSaverEnabled);
  const [aspectRatio, setAspectRatio] = useState<number | undefined>(() =>
    getMediaAspectRatio(attachment.url),
  );

  useEffect(() => {
    setAspectRatio(getMediaAspectRatio(attachment.url));
  }, [attachment.url]);

  return (
    <button
      type="button"
      onClick={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        onOpen({left: rect.left, top: rect.top, width: rect.width, height: rect.height});
      }}
      aria-label={tr(`Video openen: ${attachment.fileName}`, `Open video: ${attachment.fileName}`)}
      className={`relative block w-full overflow-hidden bg-black group/vid focus-visible:outline focus-visible:outline-2 focus-visible:outline-white ${
        inGrid ? 'h-full' : 'rounded-[20px]'
      }`}
    >
      <video
        src={effectiveUrl}
        muted
        playsInline
        preload="metadata"
        style={!inGrid && aspectRatio ? {aspectRatio: String(aspectRatio)} : undefined}
        onLoadedMetadata={(e) => {
          const vid = e.currentTarget;
          if (vid.videoWidth > 0 && vid.videoHeight > 0) {
            setMediaAspectRatio(attachment.url, vid.videoWidth, vid.videoHeight);
            setAspectRatio(vid.videoWidth / vid.videoHeight);
          }
          if (vid.currentTime === 0) {
            vid.currentTime = 0.01;
          }
        }}
        className={`w-full object-cover pointer-events-none ${
          inGrid ? 'h-full' : 'max-h-80'
        }`}
      />
      <div className="absolute inset-0 flex items-center justify-center bg-black/25 group-hover/vid:bg-black/40 transition-colors duration-150">
        <div
          className={`rounded-full bg-black/80 border border-white/40 text-white flex items-center justify-center backdrop-blur-sm ${
            inGrid ? 'w-9 h-9' : 'w-12 h-12'
          }`}
        >
          <Play className={`${inGrid ? 'w-3.5 h-3.5' : 'w-5 h-5'} fill-white ml-0.5`} />
        </div>
      </div>
    </button>
  );
}

function isVisualGridAttachment(att: MediaAttachment): boolean {
  return (
    att.kind === 'video' ||
    (att.kind === 'image' && isNativeBrowserImage(att.fileName || att.url, att.mimeType))
  );
}

function MediaAlbum({
  attachments,
  mediaOnly,
  isOwn,
  hasText,
  onOpenMedia,
  onStickerClick,
}: {
  attachments: MediaAttachment[];
  mediaOnly: boolean;
  isOwn: boolean;
  hasText: boolean;
  onOpenMedia: (items: MediaAttachment[], index: number, originRect?: FlightRect) => void;
  onStickerClick?: (attachment: MediaAttachment) => void;
}) {
  const entries = attachments.map((att, idx) => ({att, idx}));
  const visualEntries = entries.filter(({att}) => isVisualGridAttachment(att));
  const audioEntries = entries.filter(({att}) => !isVisualGridAttachment(att) && att.kind === 'audio');
  const fileEntries = entries.filter(({att}) => !isVisualGridAttachment(att) && att.kind !== 'audio');
  const viewableAttachments = attachments.filter((att) => !att.isSticker);

  const openNonStickerAt = (att: MediaAttachment, originRect?: FlightRect) => {
    if (att.isSticker) {
      onStickerClick?.(att);
      return;
    }
    const targetIdx = viewableAttachments.findIndex((item) => item.id === att.id);
    if (targetIdx !== -1) {
      onOpenMedia(viewableAttachments, targetIdx, originRect);
    }
  };

  const renderVisualPart = () => {
    const count = visualEntries.length;
    if (count === 0) return null;

    if (count === 1) {
      const {att} = visualEntries[0];
      return (
        <div
          className={`w-[272px] sm:w-[400px] lg:w-[460px] max-w-full ${
            hasText || audioEntries.length > 0 || fileEntries.length > 0 ? 'mb-2' : ''
          }`}
        >
          {att.kind === 'video' ? (
            <MediaVideoPreview attachment={att} onOpen={(rect) => openNonStickerAt(att, rect)} />
          ) : (
            <MediaImage attachment={att} onOpen={(rect) => openNonStickerAt(att, rect)} />
          )}
        </div>
      );
    }

    const visibleItems = count > 6 ? visualEntries.slice(0, 6) : visualEntries;
    const remainingCount = count > 6 ? count - 5 : 0;

    const gridColsClass =
      count === 5 ? 'grid-cols-6' : count >= 6 ? 'grid-cols-3' : 'grid-cols-2';

    const gutterBgClass = mediaOnly
      ? 'bg-black/25'
      : isOwn
        ? 'bg-white'
        : 'bg-neutral-900';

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
      <div
        className={`grid gap-1 w-[272px] sm:w-[360px] max-w-full overflow-hidden ${
          mediaOnly ? 'rounded-[20px]' : 'rounded-xl'
        } ${gridColsClass} ${gutterBgClass} ${hasText || audioEntries.length > 0 || fileEntries.length > 0 ? 'mb-2' : ''}`}
      >
        {visibleItems.map(({att}, gridIdx) => {
          const showOverflowBadge = remainingCount > 0 && gridIdx === 5;
          return (
            <div key={att.id} className={`relative overflow-hidden bg-black ${getTileClass(gridIdx)}`}>
              {att.kind === 'video' ? (
                <MediaVideoPreview
                  attachment={att}
                  inGrid
                  onOpen={(rect) => openNonStickerAt(att, rect)}
                />
              ) : (
                <MediaImage
                  attachment={att}
                  inGrid
                  onOpen={(rect) => openNonStickerAt(att, rect)}
                />
              )}

              {showOverflowBadge && (
                <button
                  type="button"
                  onClick={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    openNonStickerAt(att, {
                      left: rect.left,
                      top: rect.top,
                      width: rect.width,
                      height: rect.height,
                    });
                  }}
                  aria-label={tr(
                    `Nog ${remainingCount} bestanden bekijken`,
                    `View ${remainingCount} more files`,
                  )}
                  className="absolute inset-0 bg-black/65 backdrop-blur-[2px] flex items-center justify-center text-white text-base sm:text-lg font-semibold tabular-nums transition-colors duration-150 hover:bg-black/55"
                >
                  +{remainingCount}
                </button>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div>
      {renderVisualPart()}
      {audioEntries.length > 0 && (
        <div className={`flex flex-col gap-2 ${hasText || fileEntries.length > 0 ? 'mb-2' : ''}`}>
          {audioEntries.map(({att}) => (
            <InlineAudioPlayer
              key={att.id}
              attachment={att}
              isOwn={isOwn}
              onOpenFullPlayer={() => openNonStickerAt(att)}
            />
          ))}
        </div>
      )}
      {fileEntries.length > 0 && (
        <div className={`flex flex-col gap-1.5 ${hasText ? 'mb-2' : ''}`}>
          {fileEntries.map(({att}) => {
            const extLabel = getFileExtension(att.fileName).replace('.', '').toUpperCase();
            const catLabel = getCategoryLabel(att.kind);
            return (
              <button
                key={att.id}
                type="button"
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  openNonStickerAt(att, {
                    left: rect.left,
                    top: rect.top,
                    width: rect.width,
                    height: rect.height,
                  });
                }}
                className={`w-full min-w-[210px] sm:min-w-[250px] flex items-center gap-3 px-3 py-2.5 rounded-xl text-left transition-colors duration-150 ${
                  isOwn
                    ? 'bg-neutral-100 hover:bg-neutral-200 text-black'
                    : 'bg-neutral-950/90 hover:bg-black border border-neutral-800 text-white'
                }`}
              >
                <div
                  className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                    isOwn ? 'bg-black text-white' : 'bg-neutral-900 border border-neutral-800 text-white'
                  }`}
                >
                  <FileAttachmentIcon kind={att.kind} className="w-4 h-4" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-xs font-semibold truncate">{att.fileName}</div>
                  <div
                    className={`text-[11px] truncate tabular-nums ${
                      isOwn ? 'text-neutral-600' : 'text-neutral-400'
                    }`}
                  >
                    {extLabel ? `${extLabel} · ` : ''}
                    {catLabel}
                    {att.size > 0 ? ` · ${formatFileSize(att.size)}` : ''}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function MessageList({
  messages,
  pendingMessages,
  pendingProgress,
  currentSenderId,
  currentSenderName = '',
  activeChat = null,
  profiles = {},
  guestUsers = {},
  verifiedBadges,
  knownUsers = [],
  stickers = [],
  canDelete,
  canDeleteDeletedMessages = false,
  isLoading,
  isConnected = true,
  isInThisChatCall = false,
  isChatFrozen = false,
  onJoinCall,
  onDeclineCall,
  onMarkRead,
  onRefreshKnownUsers,
  onTagClick,
  onSelectUserProfile,
  onOpenMedia,
  onSaveStickerFromChat,
  onEditMessage,
  onReactMessage,
  onDeleteMessage,
  onReportUser,
  activeFlights = {},
  onReportFlightTarget,
  onOngoingCallVisibilityChange,
}: MessageListProps) {
  const {t, locale} = useLanguage();
  const [dataSaverEnabled] = useDataSaver();
  const scrollRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const bubbleRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const ongoingCallRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const hadFlightRef = useRef<Set<string>>(new Set());
  const editTextareaRef = useRef<HTMLTextAreaElement>(null);
  const editFileInputRef = useRef<HTMLInputElement>(null);
  const editUploadTasksRef = useRef<Map<string, UploadTask>>(new Map());
  const editNewMediaRef = useRef<QueuedMedia[]>([]);
  const [isAtBottom, setIsAtBottom] = useState(true);
  const [unreadCount, setUnreadCount] = useState(0);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [editAttachments, setEditAttachments] = useState<MediaAttachment[]>([]);
  const [editNewMedia, setEditNewMedia] = useState<QueuedMedia[]>([]);
  const [editError, setEditError] = useState<string | null>(null);
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [activeStickerMenu, setActiveStickerMenu] = useState<{
    key: string;
    messageId: string;
    attachment: MediaAttachment;
    canDelete: boolean;
  } | null>(null);
  const [savingStickerKey, setSavingStickerKey] = useState<string | null>(null);
  const [stickerFeedback, setStickerFeedback] = useState<Record<string, {text: string; isError?: boolean}>>({});
  const [activeReactionBar, setActiveReactionBar] = useState<{
    messageId: string;
    mode: 'quick' | 'full';
  } | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    message: ChatMessage;
    x: number;
    y: number;
  } | null>(null);
  const prevTotalRef = useRef(0);
  const didInitialScrollRef = useRef(false);
  const knownMessageIdsRef = useRef<Set<string> | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressOriginRef = useRef<{x: number; y: number} | null>(null);
  const suppressClickAfterLongPressRef = useRef(false);

  editNewMediaRef.current = editNewMedia;

  const savedStickerUrlSet = useMemo(() => new Set(stickers.map((s) => s.url)), [stickers]);

  useEffect(() => {
    return () => {
      if (longPressTimerRef.current !== null) {
        window.clearTimeout(longPressTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!activeStickerMenu) {
      return;
    }
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (target?.closest('[data-sticker-menu-root="true"]')) {
        return;
      }
      setActiveStickerMenu(null);
    };
    const handleKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        setActiveStickerMenu(null);
      }
    };
    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [activeStickerMenu]);

  useEffect(() => {
    if (!activeReactionBar) {
      return;
    }
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (target?.closest('[data-reaction-picker-root="true"]')) {
        return;
      }
      setActiveReactionBar(null);
    };
    const handleKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        setActiveReactionBar(null);
      }
    };
    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [activeReactionBar]);

  useEffect(() => {
    if (!contextMenu) {
      return;
    }
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (target?.closest('[data-read-context-menu="true"]')) {
        return;
      }
      setContextMenu(null);
    };
    const handleKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        setContextMenu(null);
      }
    };
    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [contextMenu]);

  const getSelectedReactionSet = (msg: ChatMessage): Set<string> => {
    const myLower = currentSenderName.trim().toLowerCase();
    const selected = new Set<string>();
    if (!myLower || !msg.reactions) {
      return selected;
    }
    for (const [emoji, users] of Object.entries(msg.reactions)) {
      if (Array.isArray(users) && users.some((u) => u.trim().toLowerCase() === myLower)) {
        selected.add(emoji);
      }
    }
    return selected;
  };

  const handlePickReaction = (messageId: string, emoji: string) => {
    onReactMessage?.(messageId, emoji);
    setActiveReactionBar(null);
    setActiveStickerMenu(null);
    setContextMenu(null);
  };

  const handleMessageLeftClick = (
    e: ReactMouseEvent<HTMLDivElement>,
    msg: ChatMessage,
    disabled: boolean,
  ) => {
    if (disabled || !onReactMessage || isChatFrozen || editingId === msg.id) {
      return;
    }
    const target = e.target as Element | null;
    if (
      target?.closest('a, button, input, textarea, audio, video, [data-no-react="true"], [data-reaction-picker-root="true"], [data-sticker-menu-root="true"]')
    ) {
      return;
    }
    const selectionText = window.getSelection?.()?.toString?.() ?? '';
    if (selectionText.trim().length > 0) {
      return;
    }
    setActiveStickerMenu(null);
    setContextMenu(null);
    setActiveReactionBar((prev) =>
      prev?.messageId === msg.id ? null : {messageId: msg.id, mode: 'quick'},
    );
  };

  const openMessageMenuAt = (msg: ChatMessage, clientX: number, clientY: number) => {
    const menuWidth = 276;
    const menuMaxHeight = 360;
    const padding = 12;
    const maxX = Math.max(padding, window.innerWidth - menuWidth - padding);
    const maxY = Math.max(padding, window.innerHeight - menuMaxHeight - padding);
    const x = Math.min(Math.max(padding, clientX), maxX);
    const y = Math.min(Math.max(padding, clientY), maxY);
    setActiveStickerMenu(null);
    setContextMenu({message: msg, x, y});
    onRefreshKnownUsers?.();
  };

  const handleMessageContextMenu = (e: ReactMouseEvent<HTMLElement>, msg: ChatMessage) => {
    if (editingId === msg.id) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    openMessageMenuAt(msg, e.clientX, e.clientY);
  };

  const cancelLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressOriginRef.current = null;
  };

  const handleMessageTouchStart = (
    e: ReactTouchEvent<HTMLElement>,
    msg: ChatMessage,
    disabled: boolean,
  ) => {
    if (disabled || editingId === msg.id || e.touches.length !== 1) {
      cancelLongPress();
      return;
    }
    const touch = e.touches[0];
    longPressOriginRef.current = {x: touch.clientX, y: touch.clientY};
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
    }
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTimerRef.current = null;
      longPressOriginRef.current = null;
      suppressClickAfterLongPressRef.current = true;
      window.setTimeout(() => {
        suppressClickAfterLongPressRef.current = false;
      }, 400);
      try {
        window.getSelection()?.removeAllRanges();
      } catch {
        // Ignore selection errors
      }
      openMessageMenuAt(msg, touch.clientX, touch.clientY);
    }, 450);
  };

  const handleMessageTouchMove = (e: ReactTouchEvent<HTMLElement>) => {
    if (!longPressOriginRef.current || e.touches.length !== 1) {
      cancelLongPress();
      return;
    }
    const touch = e.touches[0];
    const dx = touch.clientX - longPressOriginRef.current.x;
    const dy = touch.clientY - longPressOriginRef.current.y;
    if (Math.hypot(dx, dy) > 10) {
      cancelLongPress();
    }
  };

  const handleMessageClickCapture = (e: ReactMouseEvent<HTMLElement>) => {
    if (suppressClickAfterLongPressRef.current) {
      e.preventDefault();
      e.stopPropagation();
      suppressClickAfterLongPressRef.current = false;
    }
  };

  const handleToggleStickerMenu = (
    messageId: string,
    attachment: MediaAttachment,
    canDeleteMsg: boolean,
  ) => {
    const key = `${messageId}:${attachment.id}`;
    setActiveStickerMenu((prev) =>
      prev?.key === key
        ? null
        : {
            key,
            messageId,
            attachment,
            canDelete: canDeleteMsg,
          },
    );
  };

  const handleSaveSticker = async (key: string, attachment: MediaAttachment) => {
    if (!onSaveStickerFromChat || savingStickerKey) {
      return;
    }
    setSavingStickerKey(key);
    try {
      const res = await onSaveStickerFromChat(attachment);
      if (res.ok) {
        setStickerFeedback((prev) => ({
          ...prev,
          [key]: {
            text: res.alreadySaved
              ? t('Al in je stickers', 'Already in your stickers')
              : t('Opgeslagen als sticker', 'Saved as sticker'),
          },
        }));
      } else {
        setStickerFeedback((prev) => ({
          ...prev,
          [key]: {text: res.error || t('Opslaan mislukt', 'Failed to save'), isError: true},
        }));
      }
    } finally {
      setSavingStickerKey(null);
    }
  };

  const combinedMessages = useMemo(() => {
    const map = new Map<string, ChatMessage>();
    const clientIds = new Set<string>();
    for (const m of messages) {
      map.set(m.id, m);
      if (m.clientId) {
        clientIds.add(m.clientId);
      }
    }
    for (const p of pendingMessages) {
      if (!map.has(p.id) && !(p.clientId && clientIds.has(p.clientId))) {
        map.set(p.id, p);
        if (p.clientId) {
          clientIds.add(p.clientId);
        }
      }
    }
    return Array.from(map.values()).sort(
      (a, b) => (a.createdAt - b.createdAt) || a.id.localeCompare(b.id),
    );
  }, [messages, pendingMessages]);

  if (knownMessageIdsRef.current === null && !isLoading) {
    knownMessageIdsRef.current = new Set(combinedMessages.map((m) => m.id));
  }

  useEffect(() => {
    if (isLoading) {
      return;
    }
    if (!knownMessageIdsRef.current) {
      knownMessageIdsRef.current = new Set(combinedMessages.map((m) => m.id));
      return;
    }
    for (const m of combinedMessages) {
      knownMessageIdsRef.current.add(m.id);
    }
  }, [combinedMessages, isLoading]);

  const latestOtherMessageCreatedAt = useMemo(() => {
    const myLower = currentSenderName.trim().toLowerCase();
    let maxTime = 0;
    for (const m of messages) {
      if (m.callEvent) continue;
      if (m.senderId === currentSenderId) continue;
      if (myLower && m.senderName.trim().toLowerCase() === myLower) continue;
      if (m.createdAt > maxTime) {
        maxTime = m.createdAt;
      }
    }
    return maxTime;
  }, [currentSenderId, currentSenderName, messages]);

  useEffect(() => {
    if (!onMarkRead || !isConnected || latestOtherMessageCreatedAt <= 0 || !isAtBottom) {
      return;
    }
    const emitIfVisible = () => {
      if (document.visibilityState === 'visible') {
        onMarkRead(latestOtherMessageCreatedAt);
      }
    };
    emitIfVisible();
    document.addEventListener('visibilitychange', emitIfVisible);
    window.addEventListener('focus', emitIfVisible);
    return () => {
      document.removeEventListener('visibilitychange', emitIfVisible);
      window.removeEventListener('focus', emitIfVisible);
    };
  }, [isAtBottom, isConnected, latestOtherMessageCreatedAt, onMarkRead]);

  const {lastReadOwnMessageId, readByTooltip} = useMemo(() => {
    const readBy = activeChat?.readBy;
    if (!readBy || !currentSenderId) {
      return {lastReadOwnMessageId: null as string | null, readByTooltip: ''};
    }
    const myLower = currentSenderName.trim().toLowerCase();
    const otherReaders = Object.entries(readBy).filter(
      ([readerLower, readAt]) => readerLower !== myLower && typeof readAt === 'number' && readAt > 0,
    );
    if (otherReaders.length === 0) {
      return {lastReadOwnMessageId: null as string | null, readByTooltip: ''};
    }

    let maxOtherReadAt = 0;
    for (const [, readAt] of otherReaders) {
      if (readAt > maxOtherReadAt) {
        maxOtherReadAt = readAt;
      }
    }

    const pendingIdSet = new Set(pendingMessages.map((p) => p.id));
    let targetMsg: ChatMessage | null = null;
    for (let i = combinedMessages.length - 1; i >= 0; i -= 1) {
      const m = combinedMessages[i];
      const mIsOwn =
        m.senderId === currentSenderId ||
        (Boolean(myLower) && m.senderName.trim().toLowerCase() === myLower);
      if (
        mIsOwn &&
        !m.callEvent &&
        !m.deletedKind &&
        !m.deletedBy &&
        typeof pendingProgress[m.id] !== 'number' &&
        !pendingIdSet.has(m.id) &&
        m.createdAt <= maxOtherReadAt
      ) {
        targetMsg = m;
        break;
      }
    }

    if (!targetMsg) {
      return {lastReadOwnMessageId: null as string | null, readByTooltip: ''};
    }

    const displayNameByLower = new Map<string, string>();
    for (const name of activeChat?.participantNames ?? []) {
      const cleaned = name.trim();
      if (cleaned) {
        displayNameByLower.set(cleaned.toLowerCase(), cleaned);
      }
    }
    for (const m of combinedMessages) {
      const cleaned = m.senderName.trim();
      if (cleaned) {
        displayNameByLower.set(cleaned.toLowerCase(), cleaned);
      }
    }

    const readerNames = otherReaders
      .filter(([, readAt]) => readAt >= targetMsg!.createdAt)
      .map(([readerLower]) => displayNameByLower.get(readerLower) ?? readerLower);

    return {
      lastReadOwnMessageId: targetMsg.id,
      readByTooltip:
        readerNames.length > 0
          ? t(`Gelezen door ${readerNames.join(', ')}`, `Read by ${readerNames.join(', ')}`)
          : t('Gelezen', 'Read'),
    };
  }, [activeChat, combinedMessages, currentSenderId, currentSenderName, pendingMessages, pendingProgress, t]);

  const contextMenuViewerData = useMemo(() => {
    if (!contextMenu) {
      return null;
    }
    const targetMsg = contextMenu.message;
    const senderLower = targetMsg.senderName.trim().toLowerCase();
    const readBy = activeChat?.readBy ?? {};
    const isPublicChat = !activeChat || activeChat.type === 'public';

    const knownByLower = new Map<string, UserSummary>();
    for (const u of knownUsers) {
      const lower = u.name.trim().toLowerCase();
      if (lower) {
        knownByLower.set(lower, u);
      }
    }

    const candidates = new Map<
      string,
      {lower: string; name: string; avatarUrl?: string; badgeColor: BadgeColor | null; isGuest: boolean}
    >();

    const addCandidate = (rawName: string) => {
      const cleaned = rawName.trim();
      if (!cleaned) return;
      const lower = cleaned.toLowerCase();
      if (lower === 'anoniem' || lower === senderLower) return;
      const known = knownByLower.get(lower);
      const displayName = known?.name || candidates.get(lower)?.name || cleaned;
      const avatarUrl = known?.avatarUrl || profiles[lower];
      const entryIsGuest = Boolean(
        known?.isGuest || guestUsers[lower] || activeChat?.guestParticipants?.includes(lower),
      );
      const badgeColor = entryIsGuest
        ? null
        : known?.verifiedColor ?? getEffectiveBadgeColor(displayName, verifiedBadges);
      candidates.set(lower, {lower, name: displayName, avatarUrl, badgeColor, isGuest: entryIsGuest});
    };

    for (const participantName of activeChat?.participantNames ?? []) {
      addCandidate(participantName);
    }

    if (isPublicChat) {
      for (const u of knownUsers) {
        addCandidate(u.name);
      }
      for (const m of combinedMessages) {
        addCandidate(m.senderName);
      }
    }

    for (const readerLower of Object.keys(readBy)) {
      addCandidate(readerLower);
    }

    const seen: Array<{lower: string; name: string; avatarUrl?: string; badgeColor: BadgeColor | null; isGuest: boolean; readAt: number}> = [];
    const unseen: Array<{lower: string; name: string; avatarUrl?: string; badgeColor: BadgeColor | null; isGuest: boolean}> = [];

    for (const entry of candidates.values()) {
      const readAt = typeof readBy[entry.lower] === 'number' ? readBy[entry.lower] : 0;
      if (readAt >= targetMsg.createdAt) {
        seen.push({...entry, readAt});
      } else {
        unseen.push(entry);
      }
    }

    seen.sort((a, b) => b.readAt - a.readAt || a.name.localeCompare(b.name, locale));
    unseen.sort((a, b) => a.name.localeCompare(b.name, locale));

    return {seen, unseen};
  }, [activeChat, combinedMessages, contextMenu, guestUsers, knownUsers, locale, profiles, verifiedBadges]);

  const cleanupEditUploads = () => {
    for (const item of editNewMediaRef.current) {
      editUploadTasksRef.current.get(item.localId)?.abort();
      URL.revokeObjectURL(item.previewUrl);
    }
    editUploadTasksRef.current.clear();
  };

  useEffect(() => {
    return () => {
      cleanupEditUploads();
    };
  }, []);

  useEffect(() => {
    if (!editingId) {
      return;
    }
    const target = combinedMessages.find((m) => m.id === editingId);
    if (!target || target.deletedKind || target.deletedBy) {
      cleanupEditUploads();
      setEditingId(null);
      setEditDraft('');
      setEditAttachments([]);
      setEditNewMedia([]);
      setEditError(null);
      setIsSavingEdit(false);
    }
  }, [combinedMessages, editingId]);

  useEffect(() => {
    if (!editingId) {
      return;
    }
    const el = editTextareaRef.current;
    if (el) {
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
      el.style.height = 'auto';
      el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
    }
  }, [editingId]);

  const startEditing = (msg: ChatMessage) => {
    cleanupEditUploads();
    setEditingId(msg.id);
    setEditDraft(msg.text);
    setEditAttachments(msg.attachments);
    setEditNewMedia([]);
    setEditError(null);
    setIsSavingEdit(false);
  };

  const cancelEditing = () => {
    cleanupEditUploads();
    setEditingId(null);
    setEditDraft('');
    setEditAttachments([]);
    setEditNewMedia([]);
    setEditError(null);
    setIsSavingEdit(false);
  };

  const handleAddEditFiles = (files: File[]) => {
    setEditError(null);
    const validToAdd: QueuedMedia[] = [];

    for (const file of files) {
      const kind = classifyAttachmentKind(file.name, file.type);
      const localId = `edit-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
      validToAdd.push({
        localId,
        file,
        previewUrl: URL.createObjectURL(file),
        kind,
        status: 'uploading',
        progress: 0,
      });
    }

    if (validToAdd.length > 0) {
      setEditNewMedia((prev) => [...prev, ...validToAdd]);

      for (const item of validToAdd) {
        const task = startFileUploadTask(item.file, (pct) => {
          setEditNewMedia((prev) =>
            prev.map((q) => (q.localId === item.localId ? {...q, progress: pct} : q)),
          );
        });
        editUploadTasksRef.current.set(item.localId, task);

        task.promise
          .then((attachment) => {
            setEditNewMedia((prev) =>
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
            setEditError(msg);
            setEditNewMedia((prev) => {
              const target = prev.find((q) => q.localId === item.localId);
              if (target) {
                URL.revokeObjectURL(target.previewUrl);
              }
              return prev.filter((q) => q.localId !== item.localId);
            });
            editUploadTasksRef.current.delete(item.localId);
          });
      }
    }
  };

  const handleRemoveExistingEditAttachment = (attId: string) => {
    setEditError(null);
    setEditAttachments((prev) => prev.filter((a) => a.id !== attId));
  };

  const handleRemoveNewEditMedia = (localId: string) => {
    setEditError(null);
    const task = editUploadTasksRef.current.get(localId);
    if (task) {
      task.abort();
      editUploadTasksRef.current.delete(localId);
    }
    setEditNewMedia((prev) => {
      const target = prev.find((q) => q.localId === localId);
      if (target) {
        URL.revokeObjectURL(target.previewUrl);
      }
      return prev.filter((q) => q.localId !== localId);
    });
  };

  const commitEdit = async (msg: ChatMessage) => {
    if (isSavingEdit) {
      return;
    }
    const trimmed = editDraft.trim();
    const totalMediaCount = editAttachments.length + editNewMedia.length;
    if (!trimmed && totalMediaCount === 0) {
      return;
    }

    const mediaUnchanged =
      editNewMedia.length === 0 &&
      editAttachments.length === msg.attachments.length &&
      editAttachments.every((a, i) => a.id === msg.attachments[i]?.id && a.url === msg.attachments[i]?.url);

    if (trimmed === msg.text.trim() && mediaUnchanged) {
      cancelEditing();
      return;
    }

    setIsSavingEdit(true);
    setEditError(null);

    try {
      const uploadedNew = await Promise.all(
        editNewMedia.map(async (item) => {
          if (item.attachment) {
            return item.attachment;
          }
          const task = editUploadTasksRef.current.get(item.localId);
          if (task) {
            return task.promise;
          }
          const fallbackTask = startFileUploadTask(item.file, () => {});
          return fallbackTask.promise;
        }),
      );

      const finalAttachments = [...editAttachments, ...uploadedNew];
      const ok = await onEditMessage(msg.id, trimmed, finalAttachments);
      if (ok) {
        cancelEditing();
      } else {
        setIsSavingEdit(false);
      }
    } catch (err) {
      if (err instanceof Error && err.message !== 'ABORTED') {
        setEditError(err.message || t('Uploaden van media mislukt.', 'Failed to upload media.'));
      }
      setIsSavingEdit(false);
    }
  };

  const handleEditKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>, msg: ChatMessage) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void commitEdit(msg);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      cancelEditing();
    }
  };

  const scrollToBottom = (behavior: ScrollBehavior = 'smooth') => {
    bottomRef.current?.scrollIntoView({behavior});
    setUnreadCount(0);
    setIsAtBottom(true);
  };

  const handleScroll = () => {
    setContextMenu((prev) => (prev ? null : prev));
    const el = scrollRef.current;
    if (!el) {
      return;
    }
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distanceFromBottom < 120;
    setIsAtBottom(nearBottom);
    if (nearBottom) {
      setUnreadCount(0);
    }
  };

  useLayoutEffect(() => {
    if (!onReportFlightTarget) {
      return;
    }
    const activeIds = Object.keys(activeFlights);
    if (activeIds.length === 0) {
      return;
    }
    const scroller = scrollRef.current;
    if (scroller) {
      scroller.scrollTop = scroller.scrollHeight;
    }
    for (const flightId of activeIds) {
      const flight = activeFlights[flightId];
      if (!flight || flight.targetRect !== null) {
        continue;
      }
      const el = bubbleRefs.current.get(flightId);
      if (el) {
        const rect = el.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          onReportFlightTarget(flightId, {
            left: rect.left,
            top: rect.top,
            width: rect.width,
            height: rect.height,
          });
        }
      }
    }
  }, [activeFlights, combinedMessages, onReportFlightTarget]);

  const activeFlightIdsKey = Object.keys(activeFlights).join('|');
  useEffect(() => {
    if (!onReportFlightTarget || !activeFlightIdsKey || typeof ResizeObserver === 'undefined') {
      return;
    }
    const ids = activeFlightIdsKey.split('|').filter(Boolean);
    const observer = new ResizeObserver(() => {
      const scroller = scrollRef.current;
      if (scroller) {
        scroller.scrollTop = scroller.scrollHeight;
      }
      for (const id of ids) {
        const el = bubbleRefs.current.get(id);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          onReportFlightTarget(id, {
            left: rect.left,
            top: rect.top,
            width: rect.width,
            height: rect.height,
          });
        }
      }
    });
    for (const id of ids) {
      const el = bubbleRefs.current.get(id);
      if (el) {
        observer.observe(el);
      }
    }
    return () => observer.disconnect();
  }, [activeFlightIdsKey, onReportFlightTarget]);

  const ongoingCallIdsKey = useMemo(
    () =>
      combinedMessages
        .filter((m) => m.callEvent?.status === 'ongoing')
        .map((m) => m.id)
        .join(','),
    [combinedMessages],
  );

  useEffect(() => {
    if (!onOngoingCallVisibilityChange) {
      return;
    }
    const ids = ongoingCallIdsKey ? ongoingCallIdsKey.split(',') : [];
    if (ids.length === 0) {
      onOngoingCallVisibilityChange(false);
      return;
    }
    const scroller = scrollRef.current;
    if (!scroller || typeof IntersectionObserver === 'undefined') {
      onOngoingCallVisibilityChange(false);
      return;
    }
    const visibleIds = new Set<string>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const id = (entry.target as HTMLElement).dataset.ongoingCallId;
          if (!id) {
            continue;
          }
          if (entry.isIntersecting) {
            visibleIds.add(id);
          } else {
            visibleIds.delete(id);
          }
        }
        onOngoingCallVisibilityChange(visibleIds.size > 0);
      },
      {
        root: scroller,
        threshold: 0.1,
      },
    );
    for (const id of ids) {
      const el = ongoingCallRefs.current.get(id);
      if (el) {
        observer.observe(el);
      }
    }
    return () => {
      observer.disconnect();
      onOngoingCallVisibilityChange(false);
    };
  }, [ongoingCallIdsKey, onOngoingCallVisibilityChange]);

  useEffect(() => {
    const total = combinedMessages.length;
    if (!didInitialScrollRef.current && total > 0) {
      didInitialScrollRef.current = true;
      prevTotalRef.current = total;
      bottomRef.current?.scrollIntoView({behavior: 'auto'});
      return;
    }

    if (total > prevTotalRef.current) {
      const lastMsg = combinedMessages[total - 1];
      const myLower = currentSenderName.trim().toLowerCase();
      const isOwnLatest =
        lastMsg?.senderId === currentSenderId ||
        (Boolean(myLower) && lastMsg?.senderName.trim().toLowerCase() === myLower);
      const hasActiveFlight = Boolean(lastMsg && activeFlights[lastMsg.id]);
      if (hasActiveFlight) {
        if (scrollRef.current) {
          scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
        }
        setUnreadCount(0);
        setIsAtBottom(true);
      } else if (isAtBottom || isOwnLatest) {
        window.requestAnimationFrame(() => {
          bottomRef.current?.scrollIntoView({behavior: 'smooth'});
        });
        setUnreadCount(0);
      } else {
        setUnreadCount((count) => count + (total - prevTotalRef.current));
      }
    }
    prevTotalRef.current = total;
  }, [activeFlights, combinedMessages, currentSenderId, currentSenderName, isAtBottom]);

  return (
    <div className="relative flex-1 min-h-0 bg-transparent">
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="h-full w-full overflow-x-hidden overflow-y-auto px-3.5 sm:px-10 lg:px-14 py-3 sm:py-4"
      >
        <div className="max-w-5xl mx-auto w-full min-h-full flex flex-col justify-start space-y-1">
          {isLoading && combinedMessages.length === 0 ? (
            <div className="flex-1 flex items-center justify-center">
              <span className="text-xs text-neutral-500">{t('Berichten laden...', 'Loading messages...')}</span>
            </div>
          ) : combinedMessages.length === 0 ? (
            <div className="flex-1" />
          ) : (
            <div>
              {combinedMessages.map((msg, index) => {
                const prev = index > 0 ? combinedMessages[index - 1] : null;
                const next = index < combinedMessages.length - 1 ? combinedMessages[index + 1] : null;

                const isCallEntry = Boolean(msg.callEvent);
                const myLower = currentSenderName.trim().toLowerCase();
                const isOwn =
                  msg.senderId === currentSenderId ||
                  (Boolean(myLower) && msg.senderName.trim().toLowerCase() === myLower);
                const showDayDivider = !prev || getDayKey(prev.createdAt) !== getDayKey(msg.createdAt);

                const isSamePrevSender =
                  !showDayDivider &&
                  !isCallEntry &&
                  prev !== null &&
                  !prev.callEvent &&
                  prev.senderId === msg.senderId &&
                  msg.createdAt - prev.createdAt < 180000;

                const isSameNextSender =
                  !isCallEntry &&
                  next !== null &&
                  !next.callEvent &&
                  getDayKey(next.createdAt) === getDayKey(msg.createdAt) &&
                  next.senderId === msg.senderId &&
                  next.createdAt - msg.createdAt < 180000;

                const isDeleted = Boolean(msg.deletedBy || msg.deletedKind);
                const isPending =
                  typeof pendingProgress[msg.id] === 'number' ||
                  pendingMessages.some((p) => p.id === msg.id);
                const isEditing = !isDeleted && !isCallEntry && editingId === msg.id;

                const hasText = msg.text.trim().length > 0;
                const hasMedia = msg.attachments.length > 0;
                const emojiOnlyCount =
                  !isEditing && !isDeleted && !hasMedia && hasText
                    ? getEmojiOnlyCount(msg.text)
                    : 0;
                const emojiOnly = emojiOnlyCount > 0;
                const stickerOnly =
                  !isEditing &&
                  !hasText &&
                  msg.attachments.length === 1 &&
                  msg.attachments[0]?.isSticker === true;
                const allVisualMedia =
                  hasMedia && msg.attachments.every((att) => isVisualGridAttachment(att));
                const mediaOnly = allVisualMedia && !hasText && !isEditing;
                const reactionEntries = !isDeleted && msg.reactions
                  ? Object.entries(msg.reactions).filter(
                      ([, users]) => Array.isArray(users) && users.length > 0,
                    )
                  : [];
                const canReactThis = !isChatFrozen && !isDeleted && !isPending && !isEditing && Boolean(onReactMessage);

                const canEditThis = !isChatFrozen && !isDeleted && !isPending && !isCallEntry && isOwn;
                const canDeleteThis =
                  !isPending &&
                  (isDeleted
                    ? canDeleteDeletedMessages
                    : isCallEntry
                      ? canDelete
                      : isOwn || canDelete);
                const isLastReadOwn = lastReadOwnMessageId === msg.id;

                const bubbleRadius = isOwn
                  ? isSamePrevSender
                    ? 'rounded-[20px]'
                    : 'rounded-[20px] rounded-tr-[6px]'
                  : isSamePrevSender
                    ? 'rounded-[20px]'
                    : 'rounded-[20px] rounded-tl-[6px]';

                if (msg.callEvent) {
                  const call = msg.callEvent;
                  const isOngoing = call.status === 'ongoing';
                  const isMissedOrDeclined = call.status === 'missed' || call.status === 'declined';
                  const callTitle = call.hasVideo
                    ? t('Videogesprek', 'Video call')
                    : t('Spraakoproep', 'Voice call');
                  const callStatusText = isOngoing
                    ? `${t('Bezig', 'Ongoing')} · ${call.participantNames.length} ${
                        call.participantNames.length === 1
                          ? t('deelnemer', 'participant')
                          : t('deelnemers', 'participants')
                      }`
                    : call.status === 'ended'
                      ? `${t('Beëindigd', 'Ended')} · ${formatCallDuration(call.startedAt, call.endedAt)}`
                      : call.status === 'declined'
                        ? t('Geweigerd', 'Declined')
                        : t('Gemiste oproep', 'Missed call');

                  const isNewlyArrived =
                    knownMessageIdsRef.current !== null && !knownMessageIdsRef.current.has(msg.id);

                  return (
                    <motion.div
                      key={msg.id}
                      initial={
                        isNewlyArrived
                          ? {opacity: 0, y: 16, x: isOwn ? 12 : -12, scale: 0.95}
                          : false
                      }
                      animate={{opacity: 1, y: 0, x: 0, scale: 1}}
                      transition={{type: 'spring', stiffness: 420, damping: 32, mass: 0.82}}
                      style={{transformOrigin: isOwn ? 'bottom right' : 'bottom left'}}
                    >
                      {showDayDivider && (
                        <div className="flex justify-center py-5">
                          <span className="text-xs font-medium text-neutral-600 select-none">
                            {formatDayLabel(msg.createdAt)}
                          </span>
                        </div>
                      )}

                      <div
                        className={`flex flex-col ${isOwn ? 'items-end' : 'items-start'} ${
                          index === 0 || showDayDivider ? 'mt-0' : 'mt-4'
                        }`}
                      >
                        <div className={`flex w-full ${isOwn ? 'justify-end' : 'justify-start'}`}>
                          <div className="group/msg relative flex items-center max-w-[85%] sm:max-w-[70%] lg:max-w-[54%]">
                            {isOwn && canDeleteThis && (
                              <div className="hidden sm:flex absolute right-full top-1/2 -translate-y-1/2 min-h-full py-2 pl-16 pr-1.5 items-center pointer-events-auto z-10">
                                <div className="opacity-0 pointer-events-none group-hover/msg:opacity-100 group-hover/msg:pointer-events-auto focus-within:opacity-100 focus-within:pointer-events-auto transition-opacity duration-150">
                                  <button
                                    type="button"
                                    onClick={() => onDeleteMessage(msg.id)}
                                    aria-label={t('Oproepmelding verwijderen', 'Delete call log')}
                                    title={t('Verwijderen', 'Delete')}
                                    className="w-7 h-7 rounded-full flex items-center justify-center text-neutral-500 hover:text-white hover:bg-neutral-900 transition-colors duration-150 shrink-0"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            )}

                            <div
                              ref={(el) => {
                                if (isOngoing && el) {
                                  ongoingCallRefs.current.set(msg.id, el);
                                } else {
                                  ongoingCallRefs.current.delete(msg.id);
                                }
                              }}
                              data-ongoing-call-id={isOngoing ? msg.id : undefined}
                              onContextMenu={(e) => {
                                if (!isPending) {
                                  handleMessageContextMenu(e, msg);
                                }
                              }}
                              onTouchStart={(e) => handleMessageTouchStart(e, msg, isPending)}
                              onTouchMove={handleMessageTouchMove}
                              onTouchEnd={cancelLongPress}
                              onTouchCancel={cancelLongPress}
                              onClickCapture={handleMessageClickCapture}
                              className={`flex flex-wrap items-center gap-3 rounded-2xl border px-3.5 py-2.5 ${
                                isOwn
                                  ? 'bg-neutral-900 border-neutral-800 text-white'
                                  : 'bg-neutral-950 border-neutral-800 text-white'
                              }`}
                            >
                              <div
                                className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${
                                  isOngoing
                                    ? 'bg-emerald-500/20 text-emerald-400'
                                    : isMissedOrDeclined
                                      ? 'bg-red-500/15 text-red-400'
                                      : 'bg-neutral-800 text-white'
                                }`}
                              >
                                {call.hasVideo ? (
                                  <Video className="w-4 h-4" />
                                ) : isOngoing ? (
                                  <Phone className="w-4 h-4" />
                                ) : isMissedOrDeclined ? (
                                  <PhoneMissed className="w-4 h-4" />
                                ) : isOwn ? (
                                  <PhoneOutgoing className="w-4 h-4" />
                                ) : (
                                  <PhoneIncoming className="w-4 h-4" />
                                )}
                              </div>

                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2">
                                  <span className="text-sm font-semibold text-white truncate">
                                    {callTitle}
                                  </span>
                                  <span className="text-[11px] text-neutral-500 tabular-nums shrink-0">
                                    {formatTime(msg.createdAt)}
                                  </span>
                                </div>
                                <div className="flex items-center gap-1.5 text-xs text-neutral-300 truncate">
                                  <span className="truncate">{t('Door', 'By')} {call.initiatorName}</span>
                                  {(() => {
                                    const initiatorIsGuest = Boolean(
                                      call.initiatorGuest ||
                                        guestUsers[call.initiatorName.trim().toLowerCase()],
                                    );
                                    return initiatorIsGuest ? (
                                      <GuestBadge isGuest />
                                    ) : (
                                      <VerifiedBadge
                                        color={getEffectiveBadgeColor(call.initiatorName, verifiedBadges)}
                                        size="xs"
                                      />
                                    );
                                  })()}
                                </div>
                                <div
                                  className={`text-[11px] tabular-nums truncate ${
                                    isOngoing
                                      ? 'text-emerald-400 font-medium'
                                      : isMissedOrDeclined
                                        ? 'text-red-400/90'
                                        : 'text-neutral-400'
                                  }`}
                                >
                                  {callStatusText}
                                </div>
                              </div>

                              {isOngoing && !isInThisChatCall && !isChatFrozen && (onJoinCall || (!isOwn && onDeclineCall)) && (
                                <div className="flex items-center gap-1.5 shrink-0">
                                  {!isOwn && onDeclineCall && (
                                    <button
                                      type="button"
                                      onClick={onDeclineCall}
                                      className="min-h-[32px] px-3 rounded-full bg-red-500/90 hover:bg-red-500 text-white text-xs font-semibold flex items-center gap-1 transition-colors shrink-0"
                                    >
                                      <PhoneOff className="w-3 h-3" />
                                      <span>{t('Weigeren', 'Decline')}</span>
                                    </button>
                                  )}
                                  {onJoinCall && (
                                    <button
                                      type="button"
                                      onClick={onJoinCall}
                                      className="min-h-[32px] px-3 rounded-full bg-emerald-500 hover:bg-emerald-400 text-black text-xs font-semibold transition-colors shrink-0"
                                    >
                                      {t('Deelnemen', 'Join')}
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>

                            {!isOwn && canDeleteThis && (
                              <div className="hidden sm:flex absolute left-full top-1/2 -translate-y-1/2 min-h-full py-2 pr-16 pl-1.5 items-center pointer-events-auto z-10">
                                <div className="opacity-0 pointer-events-none group-hover/msg:opacity-100 group-hover/msg:pointer-events-auto focus-within:opacity-100 focus-within:pointer-events-auto transition-opacity duration-150">
                                  <button
                                    type="button"
                                    onClick={() => onDeleteMessage(msg.id)}
                                    aria-label={t('Oproepmelding verwijderen', 'Delete call log')}
                                    title={t('Verwijderen', 'Delete')}
                                    className="w-7 h-7 rounded-full flex items-center justify-center text-neutral-500 hover:text-white hover:bg-neutral-900 transition-colors duration-150 shrink-0"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    </motion.div>
                  );
                }

                const isNewlyArrived =
                  knownMessageIdsRef.current !== null && !knownMessageIdsRef.current.has(msg.id);

                const isFlying = Boolean(activeFlights[msg.id]);
                if (isFlying) {
                  hadFlightRef.current.add(msg.id);
                }
                const skipFlightEntrance = isFlying || hadFlightRef.current.has(msg.id);

                return (
                  <motion.div
                    key={msg.id}
                    initial={
                      isNewlyArrived && !skipFlightEntrance
                        ? stickerOnly
                          ? {opacity: 0, y: 20, scale: 0.78}
                          : isOwn
                            ? {opacity: 0, y: 22, x: 14, scale: 0.92}
                            : {opacity: 0, y: 18, x: -16, scale: 0.93}
                        : false
                    }
                    animate={{
                      opacity: isFlying ? 0 : 1,
                      y: 0,
                      x: 0,
                      scale: 1,
                    }}
                    transition={
                      skipFlightEntrance
                        ? {duration: 0}
                        : isOwn
                          ? {type: 'spring', stiffness: 460, damping: 32, mass: 0.78}
                          : {type: 'spring', stiffness: 410, damping: 30, mass: 0.84}
                    }
                    style={{transformOrigin: isOwn ? 'bottom right' : 'bottom left'}}
                  >
                    {showDayDivider && (
                      <div className="flex justify-center py-5">
                        <span className="text-xs font-medium text-neutral-600 select-none">
                          {formatDayLabel(msg.createdAt)}
                        </span>
                      </div>
                    )}

                    <div
                      className={`flex flex-col ${isOwn ? 'items-end' : 'items-start'} ${
                        isSamePrevSender ? 'mt-1' : index === 0 || showDayDivider ? 'mt-0' : 'mt-4'
                      }`}
                    >
                      {!isOwn && !isSamePrevSender && (() => {
                        const senderLower = msg.senderName.trim().toLowerCase();
                        const senderIsGuest = Boolean(
                          msg.senderGuest || guestUsers[senderLower],
                        );
                        const isClickableSender = Boolean(onSelectUserProfile && senderLower !== 'anoniem');
                        const content = (
                          <>
                            <UserAvatar
                              name={msg.senderName}
                              avatarUrl={profiles[senderLower]}
                              size="xs"
                            />
                            <span
                              className={`text-xs font-medium text-neutral-500 truncate transition-colors ${
                                isClickableSender
                                  ? 'group-hover/sender:text-neutral-200 group-hover/sender:underline underline-offset-2'
                                  : ''
                              }`}
                            >
                              {msg.senderName}
                            </span>
                            {senderIsGuest ? (
                              <GuestBadge isGuest />
                            ) : (
                              <VerifiedBadge
                                color={getEffectiveBadgeColor(msg.senderName, verifiedBadges)}
                                size="xs"
                              />
                            )}
                          </>
                        );
                        return isClickableSender ? (
                          <button
                            type="button"
                            onClick={() => onSelectUserProfile?.(msg.senderName, senderIsGuest)}
                            className="group/sender flex items-center gap-1.5 mb-1.5 px-1 max-w-[85%] rounded-lg text-left cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
                          >
                            {content}
                          </button>
                        ) : (
                          <div className="flex items-center gap-1.5 mb-1.5 px-1 max-w-[85%]">
                            {content}
                          </div>
                        );
                      })()}

                          <div
                            className={`flex w-full ${
                              isOwn ? 'justify-end' : 'justify-start'
                            }`}
                          >
                            <div className="group/msg relative flex flex-col max-w-[80%] sm:max-w-[68%] lg:max-w-[58%]">
                              <div className="relative flex items-center">
                              <AnimatePresence>
                                {activeReactionBar?.messageId === msg.id && (
                                  <motion.div
                                    key={`reaction-bar-${msg.id}-${activeReactionBar.mode}`}
                                    data-reaction-picker-root="true"
                                    initial={{opacity: 0, scale: 0.92, y: index === 0 ? -4 : 6}}
                                    animate={{opacity: 1, scale: 1, y: 0}}
                                    exit={{opacity: 0, scale: 0.94, y: index === 0 ? -4 : 6}}
                                    transition={TRANSITION_POPOVER_REVEAL}
                                    style={{
                                      transformOrigin:
                                        index === 0
                                          ? isOwn
                                            ? 'top right'
                                            : 'top left'
                                          : isOwn
                                            ? 'bottom right'
                                            : 'bottom left',
                                    }}
                                    className={`absolute ${
                                      index === 0 ? 'top-full mt-2' : 'bottom-full mb-2'
                                    } ${isOwn ? 'right-0' : 'left-0'} z-40`}
                                  >
                                    {activeReactionBar.mode === 'quick' ? (
                                      <QuickEmojiBar
                                        ariaLabel={t('Reageer met een emoji', 'React with an emoji')}
                                        selectedEmojis={getSelectedReactionSet(msg)}
                                        onSelectEmoji={(emoji) => handlePickReaction(msg.id, emoji)}
                                        onExpand={() =>
                                          setActiveReactionBar({messageId: msg.id, mode: 'full'})
                                        }
                                      />
                                    ) : (
                                      <FullEmojiPicker
                                        selectedEmojis={getSelectedReactionSet(msg)}
                                        onSelectEmoji={(emoji) => handlePickReaction(msg.id, emoji)}
                                        onClose={() => setActiveReactionBar(null)}
                                      />
                                    )}
                                  </motion.div>
                                )}
                              </AnimatePresence>

                              <AnimatePresence>
                                {activeStickerMenu?.messageId === msg.id && (
                                  <motion.div
                                    key={`desktop-sticker-menu-${msg.id}`}
                                    data-sticker-menu-root="true"
                                    initial={{opacity: 0, scale: 0.94, y: index === 0 ? -4 : 4}}
                                    animate={{opacity: 1, scale: 1, y: 0}}
                                    exit={{opacity: 0, scale: 0.95, y: index === 0 ? -4 : 4}}
                                    transition={TRANSITION_POPOVER_REVEAL}
                                    style={{
                                      transformOrigin:
                                        index === 0
                                          ? isOwn
                                            ? 'top right'
                                            : 'top left'
                                          : isOwn
                                            ? 'bottom right'
                                            : 'bottom left',
                                    }}
                                    className={`hidden sm:block absolute ${
                                      index === 0 ? 'top-full mt-2' : 'bottom-full mb-2'
                                    } ${
                                      isOwn ? 'right-0' : 'left-0'
                                    } z-30 min-w-[216px] rounded-2xl border border-neutral-800 bg-neutral-950/95 backdrop-blur-md p-1.5 shadow-2xl`}
                                  >
                                    {canReactThis && (
                                      <div className="mb-1.5 pb-1.5 border-b border-neutral-800/80 flex justify-center">
                                        <QuickEmojiBar
                                          ariaLabel={t('Reageer op sticker', 'React to sticker')}
                                          selectedEmojis={getSelectedReactionSet(msg)}
                                          onSelectEmoji={(emoji) => handlePickReaction(msg.id, emoji)}
                                          onExpand={() => {
                                            setActiveStickerMenu(null);
                                            setActiveReactionBar({messageId: msg.id, mode: 'full'});
                                          }}
                                        />
                                      </div>
                                    )}
                                    {(() => {
                                      const menuKey = activeStickerMenu.key;
                                      const att = activeStickerMenu.attachment;
                                      const isSaved = savedStickerUrlSet.has(att.url);
                                      const isSavingThis = savingStickerKey === menuKey;
                                      const feedback = stickerFeedback[menuKey];

                                      return (
                                        <>
                                          {isSaved ? (
                                            <div className="w-full px-3 py-2 rounded-xl text-xs font-medium text-neutral-300 flex items-center gap-2 select-none">
                                              <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                                              <span>
                                                {feedback && !feedback.isError
                                                  ? feedback.text
                                                  : t('Al in je stickers', 'Already in your stickers')}
                                              </span>
                                            </div>
                                          ) : (
                                            <button
                                              type="button"
                                              disabled={isSavingThis || !onSaveStickerFromChat}
                                              onClick={() => void handleSaveSticker(menuKey, att)}
                                              className="w-full px-3 py-2 rounded-xl text-left text-xs font-medium text-white hover:bg-neutral-800 disabled:opacity-50 transition-colors flex items-center gap-2"
                                            >
                                              <BookmarkPlus className="w-3.5 h-3.5 shrink-0" />
                                              <span>
                                                {isSavingThis
                                                  ? t('Opslaan...', 'Saving...')
                                                  : t('Opslaan als sticker', 'Save as sticker')}
                                              </span>
                                            </button>
                                          )}

                                          {feedback?.isError && (
                                            <p className="px-3 py-1 text-[11px] text-neutral-400">
                                              {feedback.text}
                                            </p>
                                          )}

                                          {activeStickerMenu.canDelete && (
                                            <button
                                              type="button"
                                              onClick={() => {
                                                setActiveStickerMenu(null);
                                                onDeleteMessage(msg.id);
                                              }}
                                              className="w-full mt-0.5 px-3 py-2 rounded-xl text-left text-xs font-medium text-neutral-400 hover:text-white hover:bg-neutral-900 transition-colors flex items-center gap-2"
                                            >
                                              <Trash2 className="w-3.5 h-3.5 shrink-0" />
                                              <span>{t('Verwijderen', 'Delete')}</span>
                                            </button>
                                          )}
                                        </>
                                      );
                                    })()}
                                  </motion.div>
                                )}
                              </AnimatePresence>

                              {isOwn && !isEditing && (canReactThis || canEditThis || canDeleteThis) && (
                                <div className="hidden sm:flex absolute right-full top-1/2 -translate-y-1/2 min-h-full py-2 pl-28 pr-1.5 items-center pointer-events-auto z-10">
                                  <div className="flex items-center gap-0.5 opacity-0 pointer-events-none group-hover/msg:opacity-100 group-hover/msg:pointer-events-auto focus-within:opacity-100 focus-within:pointer-events-auto transition-opacity duration-150">
                                    {canReactThis && (
                                      <button
                                        type="button"
                                        data-reaction-picker-root="true"
                                        onClick={() => {
                                          setActiveStickerMenu(null);
                                          setActiveReactionBar((prev) =>
                                            prev?.messageId === msg.id ? null : {messageId: msg.id, mode: 'quick'},
                                          );
                                        }}
                                        aria-label={t('Reageer met emoji', 'React with emoji')}
                                        title={t('Reageren', 'React')}
                                        className="w-7 h-7 rounded-full flex items-center justify-center text-neutral-500 hover:text-white hover:bg-neutral-900 transition-colors duration-150 shrink-0"
                                      >
                                        <SmilePlus className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                    {canEditThis && (
                                      <button
                                        type="button"
                                        onClick={() => startEditing(msg)}
                                        aria-label={t('Bericht bewerken', 'Edit message')}
                                        title={t('Bewerken', 'Edit')}
                                        className="w-7 h-7 rounded-full flex items-center justify-center text-neutral-500 hover:text-white hover:bg-neutral-900 transition-colors duration-150 shrink-0"
                                      >
                                        <Pencil className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                    {canDeleteThis && (
                                      <button
                                        type="button"
                                        onClick={() => onDeleteMessage(msg.id)}
                                        aria-label={t('Bericht verwijderen', 'Delete message')}
                                        title={t('Verwijderen', 'Delete')}
                                        className="w-7 h-7 rounded-full flex items-center justify-center text-neutral-500 hover:text-white hover:bg-neutral-900 transition-colors duration-150 shrink-0"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                  </div>
                                </div>
                              )}

                              {isDeleted ? (
                                <div
                                  onContextMenu={(e) => {
                                    if (!isPending) {
                                      handleMessageContextMenu(e, msg);
                                    }
                                  }}
                                  onTouchStart={(e) => handleMessageTouchStart(e, msg, isPending)}
                                  onTouchMove={handleMessageTouchMove}
                                  onTouchEnd={cancelLongPress}
                                  onTouchCancel={cancelLongPress}
                                  onClickCapture={handleMessageClickCapture}
                                  className={`relative px-1 py-0.5 ${
                                    isSameNextSender ? '' : 'mb-0.5'
                                  }`}
                                >
                                  <div className="flex items-center gap-2 text-[14px] leading-relaxed text-neutral-500 italic select-none">
                                    <span>
                                      {msg.deletedBy?.trim().toLowerCase() === 'admin'
                                        ? t('Dit bericht is verwijderd door Admin', 'This message was deleted by Admin')
                                        : msg.deletedBy
                                          ? t('Dit bericht is verwijderd', 'This message was deleted')
                                          : msg.deletedKind
                                            ? getDeletedLabel(msg.deletedKind)
                                            : t('Dit bericht is verwijderd', 'This message was deleted')}
                                    </span>
                                    <span className="text-[11px] not-italic text-neutral-600 tabular-nums shrink-0">
                                      {formatTime(msg.createdAt)}
                                    </span>
                                    {canDeleteThis && (
                                      <button
                                        type="button"
                                        onClick={() => onDeleteMessage(msg.id)}
                                        aria-label={t('Verwijderd bericht uit chat weghalen', 'Remove deleted message from chat')}
                                        title={t('Uit chat verwijderen', 'Remove from chat')}
                                        className="sm:hidden w-7 h-7 rounded-full flex items-center justify-center text-neutral-500 hover:text-white hover:bg-neutral-900 transition-colors shrink-0 not-italic"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                  </div>
                                </div>
                              ) : (
                                <div
                                  ref={(el) => {
                                    if (isOwn && el) {
                                      bubbleRefs.current.set(msg.id, el);
                                    } else {
                                      bubbleRefs.current.delete(msg.id);
                                    }
                                  }}
                                  onContextMenu={(e) => {
                                    if (!isPending) {
                                      handleMessageContextMenu(e, msg);
                                    }
                                  }}
                                  onTouchStart={(e) =>
                                    handleMessageTouchStart(e, msg, isPending || isEditing)
                                  }
                                  onTouchMove={handleMessageTouchMove}
                                  onTouchEnd={cancelLongPress}
                                  onTouchCancel={cancelLongPress}
                                  onClick={(e) => handleMessageLeftClick(e, msg, isPending || isEditing)}
                                  onClickCapture={handleMessageClickCapture}
                                  className={`relative w-full ${bubbleRadius} ${
                                    canReactThis ? 'cursor-pointer' : ''
                                  } ${
                                    stickerOnly || emojiOnly
                                      ? 'bg-transparent'
                                      : mediaOnly
                                        ? 'bg-transparent overflow-hidden'
                                        : isOwn
                                          ? 'bg-white text-black px-4 py-2.5'
                                          : 'bg-neutral-900 text-neutral-100 px-4 py-2.5'
                                  } ${isSameNextSender ? '' : 'mb-0.5'}`}
                                >
                                  {emojiOnly ? (
                                    <div className="px-1 py-0.5 select-none">
                                      <div
                                        aria-label={msg.text}
                                        className={`leading-tight whitespace-nowrap ${
                                          emojiOnlyCount === 1
                                            ? 'text-6xl'
                                            : emojiOnlyCount === 2
                                              ? 'text-5xl'
                                              : emojiOnlyCount === 3
                                                ? 'text-4xl'
                                                : 'text-3xl'
                                        } ${isOwn ? 'text-right' : 'text-left'}`}
                                      >
                                        {msg.text}
                                      </div>
                                      <div
                                        className={`flex items-center gap-1 mt-1 text-[11px] text-neutral-500 tabular-nums select-none ${
                                          isOwn ? 'justify-end' : 'justify-start'
                                        }`}
                                      >
                                        {typeof msg.editedAt === 'number' && (
                                          <span
                                            title={t('Bewerkt', 'Edited')}
                                            aria-label={t('Bewerkt', 'Edited')}
                                            className="inline-flex items-center"
                                          >
                                            <Pencil className="w-3 h-3" />
                                          </span>
                                        )}
                                        <span>
                                          {typeof pendingProgress[msg.id] === 'number'
                                            ? `${pendingProgress[msg.id]}%`
                                            : formatTime(msg.createdAt)}
                                        </span>
                                        {isLastReadOwn && (
                                          <motion.span
                                            initial={{opacity: 0, scale: 0.6}}
                                            animate={{opacity: 1, scale: 1}}
                                            transition={TRANSITION_MICRO_CONTROL}
                                            title={readByTooltip}
                                            aria-label={readByTooltip}
                                            className="inline-flex items-center"
                                          >
                                            <Eye className="w-3.5 h-3.5" />
                                          </motion.span>
                                        )}
                                      </div>
                                    </div>
                                  ) : stickerOnly ? (
                                    <button
                                      type="button"
                                      data-sticker-menu-root="true"
                                      onClick={() =>
                                        handleToggleStickerMenu(
                                          msg.id,
                                          msg.attachments[0],
                                          canDeleteThis,
                                        )
                                      }
                                      aria-label={t(
                                        `Sticker opties: ${msg.attachments[0].fileName}`,
                                        `Sticker options: ${msg.attachments[0].fileName}`,
                                      )}
                                      className="block rounded-2xl bg-transparent focus-visible:outline focus-visible:outline-2 focus-visible:outline-white transition-transform duration-150 hover:scale-[1.03] active:scale-95"
                                    >
                                      <img
                                        src={msg.attachments[0].url}
                                        alt={msg.attachments[0].fileName}
                                        loading="eager"
                                        decoding="async"
                                        referrerPolicy="no-referrer"
                                        className="w-36 h-36 sm:w-44 sm:h-44 object-contain select-none"
                                      />
                                    </button>
                                  ) : (
                                    !isEditing &&
                                    hasMedia && (
                                      <MediaAlbum
                                        attachments={msg.attachments}
                                        mediaOnly={mediaOnly}
                                        isOwn={isOwn}
                                        hasText={hasText}
                                        onOpenMedia={(items, idx, originRect) =>
                                          onOpenMedia(items, idx, msg.id, canDeleteThis, originRect)
                                        }
                                        onStickerClick={(att) =>
                                          handleToggleStickerMenu(msg.id, att, canDeleteThis)
                                        }
                                      />
                                    )
                                  )}

                                  {isEditing ? (
                                    <div className="min-w-[220px] sm:min-w-[300px]">
                                      <input
                                        ref={editFileInputRef}
                                        type="file"
                                        multiple
                                        onChange={(e) => {
                                          const files = Array.from(e.target.files ?? []);
                                          if (files.length > 0) {
                                            handleAddEditFiles(files);
                                          }
                                          e.target.value = '';
                                        }}
                                        className="hidden"
                                      />

                                      {(editAttachments.length > 0 || editNewMedia.length > 0) && (
                                        <div className="mb-2.5 flex flex-wrap items-center gap-2 max-h-48 overflow-y-auto py-0.5">
                                          {editAttachments.map((att) => (
                                            <div
                                              key={att.id}
                                              className="relative w-16 h-16 rounded-xl overflow-hidden bg-black shrink-0"
                                            >
                                              {att.kind === 'video' ? (
                                                <div className="relative w-full h-full bg-black">
                                                  <video
                                                    src={optimizeMediaUrl(att.url, dataSaverEnabled)}
                                                    muted
                                                    playsInline
                                                    preload="metadata"
                                                    onLoadedMetadata={(e) => {
                                                      if (e.currentTarget.currentTime === 0) {
                                                        e.currentTarget.currentTime = 0.01;
                                                      }
                                                    }}
                                                    className="w-full h-full object-cover pointer-events-none"
                                                  />
                                                  <div className="absolute inset-0 flex items-center justify-center bg-black/20 pointer-events-none">
                                                    <div className="w-6 h-6 rounded-full bg-black/75 border border-white/40 flex items-center justify-center">
                                                      <Play className="w-3 h-3 fill-white text-white ml-0.5" />
                                                    </div>
                                                  </div>
                                                </div>
                                              ) : att.kind === 'image' && isNativeBrowserImage(att.fileName || att.url, att.mimeType) ? (
                                                <img
                                                  src={optimizeMediaUrl(att.url, dataSaverEnabled)}
                                                  alt={att.fileName}
                                                  className="w-full h-full object-cover"
                                                />
                                              ) : (
                                                <div
                                                  title={att.fileName}
                                                  className="w-full h-full flex flex-col items-center justify-center gap-1 p-1 bg-neutral-900 text-neutral-300"
                                                >
                                                  <FileAttachmentIcon kind={att.kind} className="w-4 h-4 text-white" />
                                                  <span className="text-[8px] font-semibold uppercase text-neutral-400 truncate max-w-full">
                                                    {getFileExtension(att.fileName).replace('.', '') || 'FILE'}
                                                  </span>
                                                </div>
                                              )}
                                              <button
                                                type="button"
                                                onClick={() => handleRemoveExistingEditAttachment(att.id)}
                                                aria-label={t(`${att.fileName} verwijderen`, `Remove ${att.fileName}`)}
                                                className="absolute top-1 right-1 w-6 h-6 sm:w-5 sm:h-5 rounded-full bg-black/85 text-white flex items-center justify-center hover:bg-white hover:text-black transition-colors duration-150"
                                              >
                                                <X className="w-3 h-3" />
                                              </button>
                                            </div>
                                          ))}

                                          {editNewMedia.map((item) => (
                                            <div
                                              key={item.localId}
                                              className="relative w-16 h-16 rounded-xl overflow-hidden bg-black shrink-0"
                                            >
                                              {item.kind === 'video' ? (
                                                <div className="relative w-full h-full bg-black">
                                                  <video
                                                    src={item.previewUrl}
                                                    muted
                                                    playsInline
                                                    preload="metadata"
                                                    onLoadedMetadata={(e) => {
                                                      if (e.currentTarget.currentTime === 0) {
                                                        e.currentTarget.currentTime = 0.01;
                                                      }
                                                    }}
                                                    className="w-full h-full object-cover pointer-events-none"
                                                  />
                                                  <div className="absolute inset-0 flex items-center justify-center bg-black/20 pointer-events-none">
                                                    <div className="w-6 h-6 rounded-full bg-black/75 border border-white/40 flex items-center justify-center">
                                                      <Play className="w-3 h-3 fill-white text-white ml-0.5" />
                                                    </div>
                                                  </div>
                                                </div>
                                              ) : item.kind === 'image' && isNativeBrowserImage(item.file.name, item.file.type) ? (
                                                <img
                                                  src={item.previewUrl}
                                                  alt={item.file.name}
                                                  className="w-full h-full object-cover"
                                                />
                                              ) : (
                                                <div
                                                  title={item.file.name}
                                                  className="w-full h-full flex flex-col items-center justify-center gap-1 p-1 bg-neutral-900 text-neutral-300"
                                                >
                                                  <FileAttachmentIcon kind={item.kind} className="w-4 h-4 text-white" />
                                                  <span className="text-[8px] font-semibold uppercase text-neutral-400 truncate max-w-full">
                                                    {getFileExtension(item.file.name).replace('.', '') || 'FILE'}
                                                  </span>
                                                </div>
                                              )}
                                              {item.status === 'uploading' && (
                                                <div className="absolute inset-x-0 bottom-0 h-1 bg-black/70 pointer-events-none">
                                                  <div
                                                    className="h-full bg-white transition-[width] duration-150"
                                                    style={{width: `${item.progress}%`}}
                                                  />
                                                </div>
                                              )}
                                              <button
                                                type="button"
                                                onClick={() => handleRemoveNewEditMedia(item.localId)}
                                                aria-label={t(`${item.file.name} verwijderen`, `Remove ${item.file.name}`)}
                                                className="absolute top-1 right-1 w-6 h-6 sm:w-5 sm:h-5 rounded-full bg-black/85 text-white flex items-center justify-center hover:bg-white hover:text-black transition-colors duration-150"
                                              >
                                                <X className="w-3 h-3" />
                                              </button>
                                            </div>
                                          ))}

                                          <button
                                            type="button"
                                            onClick={() => editFileInputRef.current?.click()}
                                            aria-label={t('Bestand toevoegen', 'Add file')}
                                            title={t('Bestand toevoegen', 'Add file')}
                                            className="w-16 h-16 rounded-xl border border-dashed border-neutral-300 text-neutral-600 hover:border-black hover:text-black flex items-center justify-center transition-colors duration-150 shrink-0"
                                          >
                                            <Plus className="w-5 h-5" />
                                          </button>
                                        </div>
                                      )}

                                      <textarea
                                        ref={editTextareaRef}
                                        value={editDraft}
                                        rows={1}
                                        maxLength={4000}
                                        aria-label={t('Bericht bewerken', 'Edit message')}
                                        placeholder={
                                          editAttachments.length + editNewMedia.length > 0
                                            ? t('Optioneel bijschrift...', 'Optional caption...')
                                            : t('Typ je bericht...', 'Type your message...')
                                        }
                                        onChange={(e) => {
                                          setEditDraft(e.target.value);
                                          const el = e.currentTarget;
                                          el.style.height = 'auto';
                                          el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
                                        }}
                                        onKeyDown={(e) => handleEditKeyDown(e, msg)}
                                        className="w-full resize-none bg-transparent text-base sm:text-[15px] leading-relaxed text-black placeholder-neutral-400 focus:outline-none"
                                      />

                                      {editError && (
                                        <p className="mt-1 text-[11px] text-neutral-600">{editError}</p>
                                      )}

                                      <div className="mt-2 flex items-center justify-between gap-2">
                                        <div>
                                          {editAttachments.length + editNewMedia.length === 0 && (
                                            <button
                                              type="button"
                                              onClick={() => editFileInputRef.current?.click()}
                                              aria-label={t('Foto of video toevoegen', 'Add photo or video')}
                                              title={t('Foto of video toevoegen', 'Add photo or video')}
                                              className="w-9 h-9 sm:w-7 sm:h-7 rounded-full flex items-center justify-center text-neutral-600 hover:text-black hover:bg-neutral-100 transition-colors duration-150"
                                            >
                                              <Plus className="w-4 h-4" />
                                            </button>
                                          )}
                                        </div>
                                        <div className="flex items-center gap-2">
                                          <button
                                            type="button"
                                            onClick={cancelEditing}
                                            disabled={isSavingEdit}
                                            className="min-h-[38px] sm:min-h-0 px-3 sm:px-2.5 py-1.5 sm:py-1 rounded-full text-xs font-medium text-neutral-600 hover:text-black transition-colors duration-150 disabled:opacity-50"
                                          >
                                            {t('Annuleer', 'Cancel')}
                                          </button>
                                          <button
                                            type="button"
                                            disabled={
                                              isSavingEdit ||
                                              (!editDraft.trim() &&
                                                editAttachments.length + editNewMedia.length === 0)
                                            }
                                            onClick={() => void commitEdit(msg)}
                                            className="min-h-[38px] sm:min-h-0 px-4 sm:px-3 py-1.5 sm:py-1 rounded-full text-xs font-medium bg-black text-white hover:bg-neutral-800 disabled:bg-neutral-300 disabled:text-neutral-500 transition-colors duration-150"
                                          >
                                            {isSavingEdit ? t('Opslaan...', 'Saving...') : t('Opslaan', 'Save')}
                                          </button>
                                        </div>
                                      </div>
                                    </div>
                                  ) : (
                                    !emojiOnly &&
                                    hasText && (
                                      <div className="text-[15px] leading-relaxed whitespace-pre-wrap break-words">
                                        {renderSafeText(msg.text, isOwn, onTagClick)}
                                        <span className="inline-flex items-center gap-1 ml-2.5 align-bottom text-[11px] text-neutral-500 tabular-nums select-none translate-y-[1px]">
                                          {typeof msg.editedAt === 'number' && (
                                            <span
                                              title={t('Bewerkt', 'Edited')}
                                              aria-label={t('Bewerkt', 'Edited')}
                                              className="inline-flex items-center"
                                            >
                                              <Pencil className="w-3 h-3" />
                                            </span>
                                          )}
                                          <span>
                                            {typeof pendingProgress[msg.id] === 'number'
                                              ? `${pendingProgress[msg.id]}%`
                                              : formatTime(msg.createdAt)}
                                          </span>
                                          {isLastReadOwn && (
                                            <motion.span
                                              initial={{opacity: 0, scale: 0.6}}
                                              animate={{opacity: 1, scale: 1}}
                                              transition={TRANSITION_MICRO_CONTROL}
                                              title={readByTooltip}
                                              aria-label={readByTooltip}
                                              className="inline-flex items-center"
                                            >
                                              <Eye className="w-3.5 h-3.5" />
                                            </motion.span>
                                          )}
                                        </span>
                                      </div>
                                    )
                                  )}

                                  {mediaOnly && (
                                    <div className="pointer-events-none absolute bottom-2 right-2 z-10 flex items-center gap-1 rounded-lg bg-black/55 backdrop-blur-md px-2 py-0.5 text-[11px] font-medium tabular-nums text-white/95 shadow-sm select-none">
                                      {typeof msg.editedAt === 'number' && (
                                        <span
                                          title={t('Bewerkt', 'Edited')}
                                          aria-label={t('Bewerkt', 'Edited')}
                                          className="inline-flex items-center"
                                        >
                                          <Pencil className="w-3 h-3" />
                                        </span>
                                      )}
                                      <span>
                                        {typeof pendingProgress[msg.id] === 'number'
                                          ? `${pendingProgress[msg.id]}%`
                                          : formatTime(msg.createdAt)}
                                      </span>
                                      {isLastReadOwn && (
                                        <motion.span
                                          initial={{opacity: 0, scale: 0.6}}
                                          animate={{opacity: 1, scale: 1}}
                                          transition={TRANSITION_MICRO_CONTROL}
                                          title={readByTooltip}
                                          aria-label={readByTooltip}
                                          className="inline-flex items-center"
                                        >
                                          <Eye className="w-3.5 h-3.5" />
                                        </motion.span>
                                      )}
                                    </div>
                                  )}

                                  {!hasText && !mediaOnly && !isEditing && hasMedia && (
                                    <div className="flex items-center justify-end gap-1.5 mt-1.5 text-[11px] tabular-nums text-neutral-500 select-none">
                                      {typeof msg.editedAt === 'number' && (
                                        <span
                                          title={t('Bewerkt', 'Edited')}
                                          aria-label={t('Bewerkt', 'Edited')}
                                          className="inline-flex items-center"
                                        >
                                          <Pencil className="w-3 h-3" />
                                        </span>
                                      )}
                                      <span>
                                        {typeof pendingProgress[msg.id] === 'number'
                                          ? `${pendingProgress[msg.id]}%`
                                          : formatTime(msg.createdAt)}
                                      </span>
                                      {isLastReadOwn && (
                                        <motion.span
                                          initial={{opacity: 0, scale: 0.6}}
                                          animate={{opacity: 1, scale: 1}}
                                          transition={TRANSITION_MICRO_CONTROL}
                                          title={readByTooltip}
                                          aria-label={readByTooltip}
                                          className="inline-flex items-center"
                                        >
                                          <Eye className="w-3.5 h-3.5" />
                                        </motion.span>
                                      )}
                                    </div>
                                  )}

                                  {!hasText && !mediaOnly && !isEditing && !hasMedia && !isDeleted && (
                                    <div className="flex items-center gap-2 text-[13px] italic leading-relaxed text-neutral-500 select-none">
                                      <span>{t('Bericht kon niet worden geladen', 'Message could not be loaded')}</span>
                                      <span className="text-[11px] not-italic text-neutral-600 tabular-nums shrink-0">
                                        {formatTime(msg.createdAt)}
                                      </span>
                                    </div>
                                  )}

                                  {typeof pendingProgress[msg.id] === 'number' && (
                                    <div className="absolute inset-x-0 bottom-0 h-[2px] bg-neutral-700/50 pointer-events-none">
                                      <div
                                        className={`h-full transition-[width] duration-150 ${
                                          isOwn && !mediaOnly ? 'bg-black' : 'bg-white'
                                        }`}
                                        style={{width: `${pendingProgress[msg.id]}%`}}
                                      />
                                    </div>
                                  )}
                                </div>
                              )}

                              {!isOwn && !isEditing && (canReactThis || canDeleteThis) && (
                                <div className="hidden sm:flex absolute left-full top-1/2 -translate-y-1/2 min-h-full py-2 pr-16 pl-1.5 items-center pointer-events-auto z-10">
                                  <div className="flex items-center gap-0.5 opacity-0 pointer-events-none group-hover/msg:opacity-100 group-hover/msg:pointer-events-auto focus-within:opacity-100 focus-within:pointer-events-auto transition-opacity duration-150">
                                    {canReactThis && (
                                      <button
                                        type="button"
                                        data-reaction-picker-root="true"
                                        onClick={() => {
                                          setActiveStickerMenu(null);
                                          setActiveReactionBar((prev) =>
                                            prev?.messageId === msg.id ? null : {messageId: msg.id, mode: 'quick'},
                                          );
                                        }}
                                        aria-label={t('Reageer met emoji', 'React with emoji')}
                                        title={t('Reageren', 'React')}
                                        className="w-7 h-7 rounded-full flex items-center justify-center text-neutral-500 hover:text-white hover:bg-neutral-900 transition-colors duration-150 shrink-0"
                                      >
                                        <SmilePlus className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                    {canDeleteThis && (
                                      <button
                                        type="button"
                                        onClick={() => onDeleteMessage(msg.id)}
                                        aria-label={t('Bericht verwijderen', 'Delete message')}
                                        title={t('Verwijderen', 'Delete')}
                                        className="w-7 h-7 rounded-full flex items-center justify-center text-neutral-500 hover:text-white hover:bg-neutral-900 transition-colors duration-150 shrink-0"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                  </div>
                                </div>
                              )}
                              </div>

                              {reactionEntries.length > 0 && (
                                <div
                                  className={`relative z-10 ${emojiOnly ? 'mt-0.5' : '-mt-2'} flex flex-wrap gap-1 ${
                                    isOwn ? 'justify-end pr-1' : 'justify-start pl-1'
                                  }`}
                                >
                                  {reactionEntries.map(([emoji, users]) => {
                                    const myLower = currentSenderName.trim().toLowerCase();
                                    const reactedByMe =
                                      Boolean(myLower) &&
                                      users.some((u) => u.trim().toLowerCase() === myLower);
                                    const tooltip = users
                                      .map((u) =>
                                        myLower && u.trim().toLowerCase() === myLower ? t('Jij', 'You') : u,
                                      )
                                      .join(', ');
                                    return (
                                      <button
                                        key={emoji}
                                        type="button"
                                        data-no-react="true"
                                        disabled={isChatFrozen || !onReactMessage}
                                        onClick={() => onReactMessage?.(msg.id, emoji)}
                                        title={tooltip}
                                        aria-label={`${emoji} (${users.length}): ${tooltip}`}
                                        aria-pressed={reactedByMe}
                                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium shadow-md transition-transform duration-100 active:scale-95 ${
                                          reactedByMe
                                            ? 'border-white/50 bg-neutral-800 text-white'
                                            : 'border-neutral-800 bg-neutral-950/95 text-neutral-200 hover:bg-neutral-900'
                                        }`}
                                      >
                                        <span className="text-[13px] leading-none">{emoji}</span>
                                        {users.length > 1 && (
                                          <span className="text-[11px] tabular-nums text-neutral-300">
                                            {users.length}
                                          </span>
                                        )}
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      </motion.div>
                    );
                  })}
                </div>
              )}
          <div ref={bottomRef} className="h-2" />
        </div>
      </div>

      <AnimatePresence>
        {!isAtBottom && (
          <motion.button
            key="scroll-to-bottom-btn"
            type="button"
            onClick={() => scrollToBottom('smooth')}
            aria-label={t('Naar nieuwste berichten', 'Jump to latest messages')}
            initial={{opacity: 0, y: 8, scale: 0.94}}
            animate={{opacity: 1, y: 0, scale: 1}}
            exit={{opacity: 0, y: 8, scale: 0.94}}
            transition={TRANSITION_MICRO_CONTROL}
            className="absolute bottom-4 right-5 sm:right-10 lg:right-14 min-h-[44px] min-w-[44px] px-3 rounded-full bg-neutral-900 text-white hover:bg-neutral-800 flex items-center justify-center gap-1.5 shadow-xl transition-colors duration-150"
          >
            {unreadCount > 0 && (
              <span className="text-xs font-semibold tabular-nums">
                {unreadCount}
              </span>
            )}
            <ArrowDown className="w-4 h-4" />
          </motion.button>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {activeStickerMenu && (
          <motion.div
            key="mobile-sticker-menu-overlay"
            initial={{opacity: 0}}
            animate={{opacity: 1}}
            exit={{opacity: 0}}
            transition={TRANSITION_BACKDROP}
            onClick={() => setActiveStickerMenu(null)}
            className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-end sm:hidden"
          >
            <motion.div
              data-sticker-menu-root="true"
              role="dialog"
              aria-modal="true"
              aria-label={t('Sticker opties', 'Sticker options')}
              initial={{y: '100%'}}
              animate={{y: 0}}
              exit={{y: '100%'}}
              transition={TRANSITION_SHEET_UP}
              onClick={(e) => e.stopPropagation()}
              className="w-full rounded-t-3xl border-t border-neutral-800 bg-neutral-950 px-5 pt-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] flex flex-col gap-3"
            >
            {(() => {
              const menuKey = activeStickerMenu.key;
              const att = activeStickerMenu.attachment;
              const isSaved = savedStickerUrlSet.has(att.url);
              const isSavingThis = savingStickerKey === menuKey;
              const feedback = stickerFeedback[menuKey];

              return (
                <>
                  <div className="flex items-center justify-between gap-3 pb-2 border-b border-neutral-900">
                    <div className="flex items-center gap-3 min-w-0">
                      <img
                        src={optimizeMediaUrl(att.url, dataSaverEnabled)}
                        alt={att.fileName}
                        className="w-12 h-12 rounded-xl object-contain bg-neutral-900 p-1 shrink-0"
                      />
                      <span className="text-sm font-semibold text-white truncate">Sticker</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveStickerMenu(null)}
                      aria-label={t('Sluiten', 'Close')}
                      className="w-11 h-11 -mr-2 rounded-xl flex items-center justify-center text-neutral-400 hover:text-white hover:bg-neutral-900 transition-colors"
                    >
                      <X className="w-5 h-5" />
                    </button>
                  </div>

                  {!isChatFrozen && onReactMessage && (() => {
                    const targetMsg = combinedMessages.find((m) => m.id === activeStickerMenu.messageId);
                    if (!targetMsg) return null;
                    return (
                      <div className="flex justify-center py-0.5">
                        <QuickEmojiBar
                          ariaLabel={t('Reageer op sticker', 'React to sticker')}
                          selectedEmojis={getSelectedReactionSet(targetMsg)}
                          onSelectEmoji={(emoji) => handlePickReaction(targetMsg.id, emoji)}
                          onExpand={() => {
                            setActiveStickerMenu(null);
                            setActiveReactionBar({messageId: targetMsg.id, mode: 'full'});
                          }}
                        />
                      </div>
                    );
                  })()}

                  {isSaved ? (
                    <div className="w-full min-h-[48px] px-4 rounded-2xl bg-neutral-900 text-sm font-medium text-neutral-200 flex items-center gap-3 select-none">
                      <Check className="w-4 h-4 text-emerald-400 shrink-0" />
                      <span>
                        {feedback && !feedback.isError
                          ? feedback.text
                          : t('Al in je stickers', 'Already in your stickers')}
                      </span>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={isSavingThis || !onSaveStickerFromChat}
                      onClick={() => void handleSaveSticker(menuKey, att)}
                      className="w-full min-h-[48px] px-4 rounded-2xl bg-white text-black hover:bg-neutral-200 disabled:opacity-50 transition-colors flex items-center justify-center gap-2 text-sm font-semibold"
                    >
                      <BookmarkPlus className="w-4 h-4 shrink-0" />
                      <span>
                        {isSavingThis
                          ? t('Opslaan...', 'Saving...')
                          : t('Opslaan als sticker', 'Save as sticker')}
                      </span>
                    </button>
                  )}

                  {feedback?.isError && (
                    <p className="px-1 text-xs text-neutral-400 text-center">{feedback.text}</p>
                  )}

                  {activeStickerMenu.canDelete && (
                    <button
                      type="button"
                      onClick={() => {
                        const targetMsgId = activeStickerMenu.messageId;
                        setActiveStickerMenu(null);
                        onDeleteMessage(targetMsgId);
                      }}
                      className="w-full min-h-[48px] px-4 rounded-2xl bg-neutral-900 border border-neutral-800 text-red-400 hover:bg-red-500/15 transition-colors flex items-center justify-center gap-2 text-sm font-medium"
                    >
                      <Trash2 className="w-4 h-4 shrink-0" />
                      <span>{t('Verwijderen', 'Delete')}</span>
                    </button>
                  )}
                </>
              );
            })()}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {contextMenu && contextMenuViewerData && (
          <motion.div
            key="context-menu-root"
            initial={{opacity: 0}}
            animate={{opacity: 1}}
            exit={{opacity: 0}}
            transition={TRANSITION_BACKDROP}
          >
            <div
              onClick={() => setContextMenu(null)}
              className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-end sm:hidden"
            >
              <motion.div
                data-read-context-menu="true"
                role="dialog"
                aria-modal="true"
                aria-label={t('Berichtopties', 'Message options')}
                initial={{y: '100%'}}
                animate={{y: 0}}
                exit={{y: '100%'}}
                transition={TRANSITION_SHEET_UP}
                onClick={(e) => e.stopPropagation()}
                className="w-full max-h-[82dvh] rounded-t-3xl border-t border-neutral-800 bg-neutral-950 flex flex-col overflow-hidden pb-[max(1rem,env(safe-area-inset-bottom))]"
              >
              {(() => {
                const msg = contextMenu.message;
                const myLower = currentSenderName.trim().toLowerCase();
                const isOwn =
                  msg.senderId === currentSenderId ||
                  (Boolean(myLower) && msg.senderName.trim().toLowerCase() === myLower);
                const isDeleted = Boolean(msg.deletedBy || msg.deletedKind);
                const isCallEntry = Boolean(msg.callEvent);
                const isPendingMsg =
                  typeof pendingProgress[msg.id] === 'number' ||
                  pendingMessages.some((p) => p.id === msg.id);
                const canEditMsg = !isChatFrozen && !isDeleted && !isPendingMsg && !isCallEntry && isOwn;
                const canDeleteMsg =
                  !isPendingMsg &&
                  (isDeleted
                    ? canDeleteDeletedMessages
                    : isCallEntry
                      ? canDelete
                      : isOwn || canDelete);
                const canCopyMsg = !isDeleted && !isCallEntry && Boolean(msg.text.trim());
                const canReportMsg =
                  !isOwn &&
                  !isDeleted &&
                  Boolean(onReportUser) &&
                  msg.senderName.trim().toLowerCase() !== 'anoniem';

                return (
                  <>
                    <div className="flex items-center justify-between gap-2 px-5 pt-4 pb-3 border-b border-neutral-800/80 shrink-0">
                      <div className="flex items-center gap-2 text-sm font-semibold text-white">
                        <Eye className="w-4 h-4 text-neutral-400" />
                        <span>{t('Berichtopties', 'Message options')}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setContextMenu(null)}
                        aria-label={t('Sluiten', 'Close')}
                        className="w-11 h-11 -mr-2 rounded-xl text-neutral-400 hover:text-white hover:bg-neutral-900 flex items-center justify-center transition-colors"
                      >
                        <X className="w-5 h-5" />
                      </button>
                    </div>

                    <div className="overflow-y-auto p-4 space-y-4 text-left">
                      {!isChatFrozen && !isDeleted && !isPendingMsg && onReactMessage && (
                        <div className="flex justify-center pb-1">
                          <QuickEmojiBar
                            ariaLabel={t('Reageer met een emoji', 'React with an emoji')}
                            selectedEmojis={getSelectedReactionSet(msg)}
                            onSelectEmoji={(emoji) => handlePickReaction(msg.id, emoji)}
                            onExpand={() => {
                              setContextMenu(null);
                              setActiveReactionBar({messageId: msg.id, mode: 'full'});
                            }}
                          />
                        </div>
                      )}
                      {(canEditMsg || canCopyMsg || canReportMsg || canDeleteMsg) && (
                        <div className="grid grid-cols-2 gap-2">
                          {canEditMsg && (
                            <button
                              type="button"
                              onClick={() => {
                                setContextMenu(null);
                                startEditing(msg);
                              }}
                              className="min-h-[46px] px-3.5 rounded-2xl bg-neutral-900 border border-neutral-800 text-sm font-medium text-white hover:bg-neutral-800 flex items-center gap-2.5 transition-colors"
                            >
                              <Pencil className="w-4 h-4 text-neutral-300 shrink-0" />
                              <span>{t('Bewerken', 'Edit')}</span>
                            </button>
                          )}

                          {canCopyMsg && (
                            <button
                              type="button"
                              onClick={() => {
                                setContextMenu(null);
                                void navigator.clipboard?.writeText(msg.text).catch(() => {});
                              }}
                              className="min-h-[46px] px-3.5 rounded-2xl bg-neutral-900 border border-neutral-800 text-sm font-medium text-white hover:bg-neutral-800 flex items-center gap-2.5 transition-colors"
                            >
                              <Copy className="w-4 h-4 text-neutral-300 shrink-0" />
                              <span>{t('Kopiëren', 'Copy')}</span>
                            </button>
                          )}

                          {canReportMsg && (
                            <button
                              type="button"
                              onClick={() => {
                                setContextMenu(null);
                                onReportUser?.(msg.senderName);
                              }}
                              className="min-h-[46px] px-3.5 rounded-2xl bg-neutral-900 border border-neutral-800 text-sm font-medium text-white hover:bg-neutral-800 flex items-center gap-2.5 transition-colors"
                            >
                              <Flag className="w-4 h-4 text-neutral-300 shrink-0" />
                              <span>{t('Melden', 'Report')}</span>
                            </button>
                          )}

                          {canDeleteMsg && (
                            <button
                              type="button"
                              onClick={() => {
                                setContextMenu(null);
                                onDeleteMessage(msg.id);
                              }}
                              className="min-h-[46px] px-3.5 rounded-2xl bg-neutral-900 border border-neutral-800 text-sm font-medium text-red-400 hover:bg-red-500/15 flex items-center gap-2.5 transition-colors"
                            >
                              <Trash2 className="w-4 h-4 shrink-0" />
                              <span>{t('Verwijderen', 'Delete')}</span>
                            </button>
                          )}
                        </div>
                      )}

                      <div>
                        <p className="px-1 mb-2 text-[11px] font-semibold uppercase tracking-wider text-neutral-400 tabular-nums">
                          {t('Bekeken door', 'Seen by')} ({contextMenuViewerData.seen.length})
                        </p>
                        {contextMenuViewerData.seen.length === 0 ? (
                          <p className="px-1 py-1 text-xs text-neutral-500">{t('Nog door niemand bekeken', 'Not seen by anyone yet')}</p>
                        ) : (
                          <div className="space-y-1.5">
                            {contextMenuViewerData.seen.map((viewer) => (
                              <div
                                key={`m-seen-${viewer.lower}`}
                                className="flex items-center justify-between gap-2 px-3 py-2 rounded-2xl bg-neutral-900/70"
                              >
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <UserAvatar
                                    name={viewer.name}
                                    avatarUrl={viewer.avatarUrl}
                                    size="xs"
                                  />
                                  <span className="text-sm font-medium text-white truncate">
                                    {viewer.name}
                                  </span>
                                  <GuestBadge isGuest={viewer.isGuest} />
                                  {!viewer.isGuest && (
                                    <VerifiedBadge color={viewer.badgeColor} size="xs" />
                                  )}
                                </div>
                                <span className="text-xs text-neutral-400 tabular-nums shrink-0">
                                  {formatTime(viewer.readAt)}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="pt-3 border-t border-neutral-800/80">
                        <p className="px-1 mb-2 text-[11px] font-semibold uppercase tracking-wider text-neutral-500 tabular-nums">
                          {t('Nog niet bekeken', 'Not seen yet')} ({contextMenuViewerData.unseen.length})
                        </p>
                        {contextMenuViewerData.unseen.length === 0 ? (
                          <p className="px-1 py-1 text-xs text-neutral-500">{t('Iedereen heeft dit bekeken', 'Everyone has seen this')}</p>
                        ) : (
                          <div className="space-y-1.5">
                            {contextMenuViewerData.unseen.map((viewer) => (
                              <div
                                key={`m-unseen-${viewer.lower}`}
                                className="flex items-center gap-2.5 px-3 py-2 rounded-2xl"
                              >
                                <UserAvatar
                                  name={viewer.name}
                                  avatarUrl={viewer.avatarUrl}
                                  size="xs"
                                />
                                <span className="text-sm text-neutral-400 truncate">
                                  {viewer.name}
                                </span>
                                <GuestBadge isGuest={viewer.isGuest} />
                                {!viewer.isGuest && (
                                  <VerifiedBadge color={viewer.badgeColor} size="xs" />
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </>
                );
              })()}
            </motion.div>
          </div>

          <motion.div
            data-read-context-menu="true"
            role="dialog"
            aria-label={t('Leesstatus van bericht', 'Message read status')}
            initial={{opacity: 0, scale: 0.94, y: -4}}
            animate={{opacity: 1, scale: 1, y: 0}}
            exit={{opacity: 0, scale: 0.95, y: -4}}
            transition={TRANSITION_POPOVER_REVEAL}
            style={{left: contextMenu.x, top: contextMenu.y, transformOrigin: 'top left'}}
            className="hidden sm:flex fixed z-50 w-[276px] max-h-[360px] flex-col rounded-2xl border border-neutral-800 bg-neutral-950/95 backdrop-blur-md shadow-2xl overflow-hidden"
          >
            <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-neutral-800/80">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                <Eye className="w-3.5 h-3.5 text-neutral-400" />
                <span>{t('Wie dit bericht zag', 'Seen by')}</span>
              </div>
              <button
                type="button"
                onClick={() => setContextMenu(null)}
                aria-label={t('Sluiten', 'Close')}
                className="p-1 rounded-lg text-neutral-500 hover:text-white hover:bg-neutral-900 transition-colors"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="overflow-y-auto p-2.5 space-y-3 text-left">
              {!isChatFrozen &&
                !contextMenu.message.deletedBy &&
                !contextMenu.message.deletedKind &&
                onReactMessage && (
                  <div className="flex justify-center pb-1">
                    <QuickEmojiBar
                      ariaLabel={t('Reageer met een emoji', 'React with an emoji')}
                      selectedEmojis={getSelectedReactionSet(contextMenu.message)}
                      onSelectEmoji={(emoji) =>
                        handlePickReaction(contextMenu.message.id, emoji)
                      }
                      onExpand={() => {
                        const targetId = contextMenu.message.id;
                        setContextMenu(null);
                        setActiveReactionBar({messageId: targetId, mode: 'full'});
                      }}
                    />
                  </div>
                )}
              <div>
                <p className="px-1.5 mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-neutral-400 tabular-nums">
                  {t('Bekeken door', 'Seen by')} ({contextMenuViewerData.seen.length})
                </p>
                {contextMenuViewerData.seen.length === 0 ? (
                  <p className="px-1.5 py-1 text-xs text-neutral-500">{t('Nog door niemand bekeken', 'Not seen by anyone yet')}</p>
                ) : (
                  <div className="space-y-1">
                    {contextMenuViewerData.seen.map((viewer) => (
                      <div
                        key={`seen-${viewer.lower}`}
                        className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-xl bg-neutral-900/70"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <UserAvatar
                            name={viewer.name}
                            avatarUrl={viewer.avatarUrl}
                            size="xs"
                          />
                          <span className="text-xs font-medium text-white truncate">
                            {viewer.name}
                          </span>
                          <GuestBadge isGuest={viewer.isGuest} />
                          {!viewer.isGuest && <VerifiedBadge color={viewer.badgeColor} size="xs" />}
                        </div>
                        <span className="text-[10px] text-neutral-400 tabular-nums shrink-0">
                          {formatTime(viewer.readAt)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="pt-2 border-t border-neutral-800/80">
                <p className="px-1.5 mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-neutral-500 tabular-nums">
                  {t('Nog niet bekeken', 'Not seen yet')} ({contextMenuViewerData.unseen.length})
                </p>
                {contextMenuViewerData.unseen.length === 0 ? (
                  <p className="px-1.5 py-1 text-xs text-neutral-500">{t('Iedereen heeft dit bekeken', 'Everyone has seen this')}</p>
                ) : (
                  <div className="space-y-1">
                    {contextMenuViewerData.unseen.map((viewer) => (
                      <div
                        key={`unseen-${viewer.lower}`}
                        className="flex items-center gap-2 px-2 py-1.5 rounded-xl"
                      >
                        <UserAvatar
                          name={viewer.name}
                          avatarUrl={viewer.avatarUrl}
                          size="xs"
                        />
                        <span className="text-xs text-neutral-400 truncate">
                          {viewer.name}
                        </span>
                        <GuestBadge isGuest={viewer.isGuest} />
                        {!viewer.isGuest && <VerifiedBadge color={viewer.badgeColor} size="xs" />}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
      </AnimatePresence>
    </div>
  );
}
