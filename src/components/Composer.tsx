import {
  ArrowUp,
  Camera,
  Images,
  Lock,
  Mic,
  Phone,
  Play,
  Plus,
  Scissors,
  Search,
  Smile,
  Sparkles,
  Sticker,
  X,
} from 'lucide-react';
import {AnimatePresence, motion} from 'motion/react';
import {
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type {DmFreezeInfo} from '../hooks/useTalkChat.ts';
import {tr, useLanguage} from '../i18n/index.tsx';
import type {
  BadgeColor,
  ChatMessage,
  FlightRect,
  GuestLimitsStatus,
  QueuedMedia,
  SendFlightOrigin,
  UserSticker,
  UserSummary,
} from '../types.ts';
import {optimizeMediaUrl, useDataSaver} from '../utils/dataSaver.ts';
import {getFileExtension, isNativeBrowserImage} from '../utils/fileTypes.ts';
import {markImageLoaded, setMediaAspectRatio} from '../utils/imagePreloader.ts';
import {
  EASE_ARCHITECTURAL,
  TRANSITION_MICRO_CONTROL,
  TRANSITION_POPOVER_REVEAL,
  TRANSITION_VIEW_CROSSFADE,
} from '../utils/motionPresets.ts';
import {FullEmojiPicker, QuickEmojiBar} from './EmojiPicker.tsx';
import {FileAttachmentIcon} from './FileAttachmentIcon.tsx';
import {UserAvatar} from './UserAvatar.tsx';
import {getEffectiveBadgeColor, GuestBadge, VerifiedBadge} from './VerifiedBadge.tsx';
import {VoiceRecorderBar} from './VoiceRecorderBar.tsx';

function getGuestMessageLimitError(): string {
  return tr(
    'Dagelijkse limiet bereikt: zonder account kun je maximaal 3 berichten per dag sturen. Log in voor onbeperkt chatten.',
    'Daily limit reached: without an account you can send up to 3 messages per day. Sign in for unlimited chat.',
  );
}
function getGuestMediaLockError(): string {
  return tr(
    'Zonder account kun je geen foto’s, video’s, audioberichten of bestanden versturen. Log in om media te delen.',
    'Without an account you cannot send photos, videos, voice messages, or files. Sign in to share media.',
  );
}

interface ComposerProps {
  chatId?: string;
  authToken?: string | null;
  messages?: ChatMessage[];
  pendingMessages?: ChatMessage[];
  isGroupChat?: boolean;
  partnerName?: string | null;
  queuedMedia: QueuedMedia[];
  stickers?: UserSticker[];
  mentionUsers?: UserSummary[];
  guestUsers?: Record<string, boolean>;
  currentSenderName?: string;
  isGuest?: boolean;
  guestLimits?: GuestLimitsStatus | null;
  verifiedBadges?: Record<string, BadgeColor>;
  onRefreshMentionUsers?: () => void;
  onAddFiles: (files: File[]) => void;
  onRemoveQueuedMedia: (localId: string) => void;
  onSendMessage: (
    text: string,
    items: QueuedMedia[],
    flightOrigin?: SendFlightOrigin,
  ) => boolean;
  onSendVoiceMessage?: (
    file: File,
    text: string,
    items: QueuedMedia[],
    flightOrigin?: SendFlightOrigin,
  ) => boolean;
  onSendSticker?: (sticker: UserSticker, originRect?: FlightRect) => void;
  onDeleteSticker?: (stickerId: string) => void;
  onOpenStickerMaker?: () => void;
  onOpenAiGenerator?: () => void;
  onTypingChange?: (isTyping: boolean) => void;
  externalError: string | null;
  onClearExternalError: () => void;
  onUserInteractForNotifications?: () => void;
  onOpenCamera?: () => void;
  onCallClick?: () => void;
  hasActiveCallInChat?: boolean;
  isInThisChatCall?: boolean;
  dmFreezeState?: DmFreezeInfo | null;
  onUnblockPartner?: (partnerName: string) => Promise<{ok: boolean; error?: string}>;
}

const MENTION_TRIGGER_RE = /(?:^|\s)(@(?:\[([^\]\n]*)|([^\s@[\]\n]*)))$/;

export function Composer({
  chatId = 'public',
  authToken = null,
  messages = [],
  pendingMessages = [],
  isGroupChat = true,
  partnerName = null,
  queuedMedia,
  stickers = [],
  mentionUsers = [],
  guestUsers = {},
  currentSenderName = '',
  isGuest = false,
  guestLimits = null,
  verifiedBadges,
  onRefreshMentionUsers,
  onAddFiles,
  onRemoveQueuedMedia,
  onSendMessage,
  onSendVoiceMessage,
  onSendSticker,
  onDeleteSticker,
  onOpenStickerMaker,
  onOpenAiGenerator,
  onTypingChange,
  externalError,
  onClearExternalError,
  onUserInteractForNotifications,
  onOpenCamera,
  onCallClick,
  hasActiveCallInChat = false,
  isInThisChatCall = false,
  dmFreezeState = null,
  onUnblockPartner,
}: ComposerProps) {
  const {t} = useLanguage();
  const [dataSaverEnabled] = useDataSaver();
  const [text, setText] = useState('');
  const [cursorPos, setCursorPos] = useState(0);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [dismissedMentionKey, setDismissedMentionKey] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [isAttachMenuOpen, setIsAttachMenuOpen] = useState(false);
  const [emojiMenuMode, setEmojiMenuMode] = useState<'closed' | 'quick' | 'full'>('closed');
  const [isStickerTrayOpen, setIsStickerTrayOpen] = useState(false);
  const [isManagingStickers, setIsManagingStickers] = useState(false);
  const [isRecordingAudio, setIsRecordingAudio] = useState(false);
  const [isUnblockingPartner, setIsUnblockingPartner] = useState(false);
  const [sendBurstKey, setSendBurstKey] = useState(0);
  const [replySuggestions, setReplySuggestions] = useState<string[]>([]);
  const [isLoadingSuggestions, setIsLoadingSuggestions] = useState(false);
  const [isSuggestionsExpanded, setIsSuggestionsExpanded] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const queuedStripRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const attachMenuRef = useRef<HTMLDivElement>(null);
  const emojiPopoverRef = useRef<HTMLDivElement>(null);
  const stickerTrayRef = useRef<HTMLDivElement>(null);
  const mentionMenuRef = useRef<HTMLDivElement>(null);
  const suggestionsCacheRef = useRef<Map<string, string[]>>(new Map());
  const failedSuggestionKeysRef = useRef<Set<string>>(new Set());
  const wasMentionOpenRef = useRef(false);
  const isTypingActiveRef = useRef(false);
  const lastTypingEmitAtRef = useRef(0);
  const typingIdleTimerRef = useRef<number | null>(null);
  const onTypingChangeRef = useRef(onTypingChange);
  onTypingChangeRef.current = onTypingChange;

  const displayError = localError || externalError;

  const mentionMatch = useMemo(() => {
    const safeCursor = Math.max(0, Math.min(cursorPos, text.length));
    const beforeCursor = text.slice(0, safeCursor);
    const match = MENTION_TRIGGER_RE.exec(beforeCursor);
    if (!match) {
      return null;
    }
    const token = match[1];
    const query = (match[2] ?? match[3] ?? '').trim().toLowerCase();
    const start = safeCursor - token.length;
    return {
      start,
      end: safeCursor,
      query,
      key: `${start}:${token}`,
    };
  }, [cursorPos, text]);

  const filteredMentionUsers = useMemo(() => {
    if (!mentionMatch) {
      return [];
    }
    const myLower = currentSenderName.trim().toLowerCase();
    const q = mentionMatch.query;
    const candidates = mentionUsers.filter((u) => {
      const uLower = u.name.trim().toLowerCase();
      if (!uLower || uLower === myLower) {
        return false;
      }
      if (!q) {
        return true;
      }
      return uLower.includes(q);
    });
    return candidates.slice(0, 8);
  }, [currentSenderName, mentionMatch, mentionUsers]);

  const isMentionMenuOpen = Boolean(
    mentionMatch &&
      dismissedMentionKey !== mentionMatch.key &&
      filteredMentionUsers.length > 0,
  );

  useEffect(() => {
    if (isMentionMenuOpen && !wasMentionOpenRef.current) {
      onRefreshMentionUsers?.();
    }
    wasMentionOpenRef.current = isMentionMenuOpen;
  }, [isMentionMenuOpen, onRefreshMentionUsers]);

  useEffect(() => {
    setMentionIndex(0);
  }, [mentionMatch?.query]);

  useEffect(() => {
    if (!mentionMatch) {
      setDismissedMentionKey(null);
    }
  }, [mentionMatch]);

  useEffect(() => {
    if (!isMentionMenuOpen) {
      return;
    }
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        mentionMenuRef.current &&
        !mentionMenuRef.current.contains(target) &&
        textareaRef.current &&
        !textareaRef.current.contains(target) &&
        mentionMatch
      ) {
        setDismissedMentionKey(mentionMatch.key);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [isMentionMenuOpen, mentionMatch]);

  useEffect(() => {
    if (!isStickerTrayOpen || stickers.length === 0) {
      setIsManagingStickers(false);
    }
  }, [isStickerTrayOpen, stickers.length]);

  useEffect(() => {
    if (!isAttachMenuOpen && !isStickerTrayOpen && emojiMenuMode === 'closed') {
      return;
    }
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (isAttachMenuOpen && attachMenuRef.current && !attachMenuRef.current.contains(target)) {
        setIsAttachMenuOpen(false);
      }
      if (isStickerTrayOpen && stickerTrayRef.current && !stickerTrayRef.current.contains(target)) {
        setIsStickerTrayOpen(false);
      }
      if (
        emojiMenuMode !== 'closed' &&
        emojiPopoverRef.current &&
        !emojiPopoverRef.current.contains(target) &&
        !(attachMenuRef.current && attachMenuRef.current.contains(target))
      ) {
        setEmojiMenuMode('closed');
      }
    };
    const handleKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsAttachMenuOpen(false);
        setIsStickerTrayOpen(false);
        setEmojiMenuMode('closed');
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [emojiMenuMode, isAttachMenuOpen, isStickerTrayOpen]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) {
      return;
    }
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
  }, [text]);

  useEffect(() => {
    if (dmFreezeState?.isFrozen) {
      setIsRecordingAudio(false);
      setIsAttachMenuOpen(false);
      setIsStickerTrayOpen(false);
      setEmojiMenuMode('closed');
    } else if (isGuest) {
      setIsRecordingAudio(false);
      setIsStickerTrayOpen(false);
    }
  }, [dmFreezeState?.isFrozen, isGuest]);

  const starterSuggestions = useMemo(
    () => [
      t('Hallo!', 'Hello!'),
      t('Hoe gaat het?', 'How are you?'),
      isGroupChat || !partnerName?.trim()
        ? t('Hallo, iedereen', 'Hello, everyone')
        : `${t('Hallo', 'Hello')}, ${partnerName.trim()}`,
    ],
    [isGroupChat, partnerName, t],
  );

  const mergedRelevantMessages = useMemo(() => {
    const base = messages.filter((m) => !m.deletedKind && !m.deletedBy && !m.callEvent);
    if (pendingMessages.length === 0) {
      return base;
    }
    const existingKeys = new Set(
      base.map((m) => m.clientId || m.id).filter(Boolean),
    );
    const extra = pendingMessages.filter((m) => {
      if (m.deletedKind || m.deletedBy || m.callEvent) {
        return false;
      }
      const key = m.clientId || m.id;
      return !key || !existingKeys.has(key);
    });
    return [...base, ...extra];
  }, [messages, pendingMessages]);

  useEffect(() => {
    setIsRecordingAudio(false);
    setIsUnblockingPartner(false);
    setIsSuggestionsExpanded(false);
    if (!isGuest && mergedRelevantMessages.length === 0) {
      setReplySuggestions(starterSuggestions);
    } else {
      setReplySuggestions([]);
    }
    return () => {
      if (typingIdleTimerRef.current !== null) {
        window.clearTimeout(typingIdleTimerRef.current);
        typingIdleTimerRef.current = null;
      }
      if (isTypingActiveRef.current) {
        isTypingActiveRef.current = false;
        onTypingChangeRef.current?.(false);
      }
    };
  }, [chatId, isGuest]);

  const suggestionContextKey = useMemo(() => {
    if (mergedRelevantMessages.length === 0) {
      const starterTag = isGroupChat || !partnerName?.trim() ? 'group' : partnerName.trim().toLowerCase();
      return `${chatId}:empty:${starterTag}`;
    }
    const last = mergedRelevantMessages[mergedRelevantMessages.length - 1];
    return `${chatId}:${last?.clientId || last?.id || 'msg'}:${last?.editedAt || last?.createdAt || 0}:${mergedRelevantMessages.length}`;
  }, [chatId, isGroupChat, mergedRelevantMessages, partnerName]);

  useEffect(() => {
    if (isGuest || dmFreezeState?.isFrozen || !chatId) {
      setReplySuggestions([]);
      setIsLoadingSuggestions(false);
      return;
    }

    if (mergedRelevantMessages.length === 0) {
      setReplySuggestions(starterSuggestions);
      setIsLoadingSuggestions(false);
      return;
    }

    const cached = suggestionsCacheRef.current.get(suggestionContextKey);
    if (cached && cached.length > 0) {
      setReplySuggestions(cached);
      setIsLoadingSuggestions(false);
      return;
    }

    const pendingPayload = pendingMessages
      .filter((m) => !m.deletedKind && !m.deletedBy && !m.callEvent)
      .slice(-5)
      .map((m) => ({
        clientId: m.clientId || m.id,
        text: m.text,
        createdAt: m.createdAt,
      }));

    const controller = new AbortController();
    setIsLoadingSuggestions(true);
    const timerId = window.setTimeout(async () => {
      try {
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
        };
        if (authToken) {
          headers.Authorization = `Bearer ${authToken}`;
        }
        const res = await fetch('/api/ai/reply-suggestions', {
          method: 'POST',
          headers,
          credentials: 'include',
          body: JSON.stringify({
            chatId,
            pendingMessages: pendingPayload,
          }),
          signal: controller.signal,
        });
        if (!res.ok) {
          return;
        }
        const data = (await res.json()) as {suggestions?: unknown};
        const nextSuggestions = Array.isArray(data.suggestions)
          ? data.suggestions
              .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
              .slice(0, 3)
          : [];
        if (nextSuggestions.length > 0) {
          suggestionsCacheRef.current.set(suggestionContextKey, nextSuggestions);
          if (suggestionsCacheRef.current.size > 60) {
            const firstKey = suggestionsCacheRef.current.keys().next().value;
            if (firstKey) {
              suggestionsCacheRef.current.delete(firstKey);
            }
          }
          setReplySuggestions(nextSuggestions);
        }
      } catch (err) {
        if ((err as {name?: string})?.name !== 'AbortError') {
          failedSuggestionKeysRef.current.add(suggestionContextKey);
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsLoadingSuggestions(false);
        }
      }
    }, 80);

    return () => {
      window.clearTimeout(timerId);
      controller.abort();
    };
  }, [
    authToken,
    chatId,
    dmFreezeState?.isFrozen,
    isGuest,
    mergedRelevantMessages.length,
    pendingMessages,
    starterSuggestions,
    suggestionContextKey,
  ]);

  const stopTypingSignal = () => {
    if (typingIdleTimerRef.current !== null) {
      window.clearTimeout(typingIdleTimerRef.current);
      typingIdleTimerRef.current = null;
    }
    if (isTypingActiveRef.current) {
      isTypingActiveRef.current = false;
      onTypingChangeRef.current?.(false);
    }
  };

  const notifyTypingActivity = (nextText: string) => {
    if (nextText.trim().length === 0) {
      stopTypingSignal();
      return;
    }
    const now = Date.now();
    if (!isTypingActiveRef.current || now - lastTypingEmitAtRef.current >= 2400) {
      isTypingActiveRef.current = true;
      lastTypingEmitAtRef.current = now;
      onTypingChangeRef.current?.(true);
    }
    if (typingIdleTimerRef.current !== null) {
      window.clearTimeout(typingIdleTimerRef.current);
    }
    typingIdleTimerRef.current = window.setTimeout(() => {
      typingIdleTimerRef.current = null;
      if (isTypingActiveRef.current) {
        isTypingActiveRef.current = false;
        onTypingChangeRef.current?.(false);
      }
    }, 3000);
  };

  const measureTypedTextOrigin = (
    textarea: HTMLTextAreaElement,
    textBox: DOMRect,
    formBox?: DOMRect,
  ): FlightRect => {
    const rawValue = textarea.value.trim();
    if (!rawValue) {
      return {
        left: textBox.left,
        top: textBox.top,
        width: textBox.width,
        height: textBox.height,
      };
    }

    let maxLineWidth = textBox.width;
    try {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const cs = window.getComputedStyle(textarea);
        ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
        const lines = rawValue.split('\n');
        let widest = 0;
        for (const line of lines) {
          const w = ctx.measureText(line).width;
          if (w > widest) {
            widest = w;
          }
        }
        maxLineWidth = Math.min(textBox.width, Math.max(24, Math.ceil(widest)));
      }
    } catch {
      // Ignore canvas measurement issues
    }

    const horizontalPad = 28;
    const verticalPad = 12;
    const minLeft = formBox ? formBox.left + 4 : textBox.left - 12;
    const snugLeft = Math.max(minLeft, textBox.left - 12);
    const snugWidth = Math.min(textBox.width + horizontalPad, Math.max(64, maxLineWidth + horizontalPad));
    const snugHeight = Math.max(40, textBox.height + verticalPad);

    return {
      left: snugLeft,
      top: textBox.top - verticalPad / 2,
      width: snugWidth,
      height: snugHeight,
    };
  };

  const captureFlightOrigin = (): SendFlightOrigin | undefined => {
    const formBox = formRef.current?.getBoundingClientRect();
    const textBox = textareaRef.current?.getBoundingClientRect();

    let mediaRect: FlightRect | null = null;
    const stripEl = queuedStripRef.current;
    if (stripEl && stripEl.children.length > 0) {
      let minL = Infinity;
      let minT = Infinity;
      let maxR = -Infinity;
      let maxB = -Infinity;
      for (const child of Array.from(stripEl.children)) {
        const r = child.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          minL = Math.min(minL, r.left);
          minT = Math.min(minT, r.top);
          maxR = Math.max(maxR, r.right);
          maxB = Math.max(maxB, r.bottom);
        }
      }
      if (Number.isFinite(minL) && maxR > minL && maxB > minT) {
        mediaRect = {
          left: minL,
          top: minT,
          width: maxR - minL,
          height: maxB - minT,
        };
      }
    } else if (stripEl) {
      const stripBox = stripEl.getBoundingClientRect();
      if (stripBox.width > 0 && stripBox.height > 0) {
        mediaRect = {
          left: stripBox.left,
          top: stripBox.top,
          width: stripBox.width,
          height: stripBox.height,
        };
      }
    }

    const fallbackBox = formBox ?? textBox ?? mediaRect;
    if (!fallbackBox) {
      return undefined;
    }

    const textOriginRect =
      textareaRef.current && textBox
        ? measureTypedTextOrigin(textareaRef.current, textBox, formBox)
        : null;

    return {
      originRect: {
        left: fallbackBox.left,
        top: fallbackBox.top,
        width: fallbackBox.width,
        height: fallbackBox.height,
      },
      textOriginRect,
      mediaOriginRect: mediaRect,
    };
  };

  const handleSubmit = (e?: FormEvent) => {
    e?.preventDefault();
    const trimmed = text.trim();
    const validQueued = queuedMedia.filter((q) => q.status !== 'error');
    if (!trimmed && validQueued.length === 0) {
      return;
    }

    if (isGuest) {
      if (validQueued.length > 0) {
        setLocalError(getGuestMediaLockError());
        return;
      }
      if (guestLimits && guestLimits.messagesUsed >= guestLimits.maxMessages) {
        setLocalError(getGuestMessageLimitError());
        return;
      }
    }

    const flightOrigin = captureFlightOrigin();
    stopTypingSignal();
    setLocalError(null);
    onClearExternalError();
    onUserInteractForNotifications?.();

    const ok = onSendMessage(trimmed, validQueued, flightOrigin);
    if (ok) {
      setSendBurstKey((k) => k + 1);
      setText('');
      setCursorPos(0);
      setDismissedMentionKey(null);
      setIsSuggestionsExpanded(false);
      if (textareaRef.current) {
        textareaRef.current.style.height = 'auto';
      }
    }
  };

  const handleSendVoiceFile = (file: File) => {
    if (isGuest) {
      setIsRecordingAudio(false);
      setLocalError(getGuestMediaLockError());
      return;
    }
    const flightOrigin = captureFlightOrigin();
    stopTypingSignal();
    setLocalError(null);
    onClearExternalError();
    onUserInteractForNotifications?.();

    const trimmed = text.trim();
    const validQueued = queuedMedia.filter((q) => q.status !== 'error');
    let ok = false;
    if (onSendVoiceMessage) {
      ok = onSendVoiceMessage(file, trimmed, validQueued, flightOrigin);
    } else {
      onAddFiles([file]);
      ok = true;
    }

    setIsRecordingAudio(false);
    if (ok) {
      setSendBurstKey((k) => k + 1);
      setText('');
      setCursorPos(0);
      setDismissedMentionKey(null);
      if (textareaRef.current) {
        textareaRef.current.style.height = 'auto';
      }
    }
  };

  const insertMention = (username: string) => {
    if (!mentionMatch) {
      return;
    }
    const insertion = `@[${username}] `;
    const before = text.slice(0, mentionMatch.start);
    const after = text.slice(mentionMatch.end);
    const nextText = `${before}${insertion}${after}`;
    const nextCursor = before.length + insertion.length;
    setText(nextText);
    setCursorPos(nextCursor);
    setDismissedMentionKey(null);
    setMentionIndex(0);
    window.requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(nextCursor, nextCursor);
      }
    });
  };

  const insertEmoji = (emoji: string) => {
    const safePos = Math.max(0, Math.min(cursorPos, text.length));
    const before = text.slice(0, safePos);
    const after = text.slice(safePos);
    const nextText = `${before}${emoji}${after}`;
    if (nextText.length > 4000) {
      return;
    }
    const nextCursor = before.length + emoji.length;
    setText(nextText);
    setCursorPos(nextCursor);
    notifyTypingActivity(nextText);
    window.requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(nextCursor, nextCursor);
      }
    });
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (isMentionMenuOpen && filteredMentionUsers.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setMentionIndex((prev) => (prev + 1) % filteredMentionUsers.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setMentionIndex((prev) => (prev - 1 + filteredMentionUsers.length) % filteredMentionUsers.length);
        return;
      }
      if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') {
        e.preventDefault();
        const safeIdx = Math.min(mentionIndex, filteredMentionUsers.length - 1);
        const picked = filteredMentionUsers[safeIdx];
        if (picked) {
          insertMention(picked.name);
        }
        return;
      }
      if (e.key === 'Escape' && mentionMatch) {
        e.preventDefault();
        setDismissedMentionKey(mentionMatch.key);
        return;
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData?.items ?? []);
    const pastedFiles: File[] = [];
    for (const item of items) {
      if (item.kind === 'file') {
        const file = item.getAsFile();
        if (file) {
          pastedFiles.push(file);
        }
      }
    }
    if (pastedFiles.length > 0) {
      if (isGuest) {
        e.preventDefault();
        setLocalError(getGuestMediaLockError());
        return;
      }
      onAddFiles(pastedFiles);
    }
  };

  const validCount = queuedMedia.filter((q) => q.status !== 'error').length;
  const canSend = text.trim().length > 0 || validCount > 0;
  const isTypingText = text.trim().length > 0;
  const remainingGuestMessages =
    isGuest && guestLimits
      ? Math.max(0, guestLimits.maxMessages - guestLimits.messagesUsed)
      : null;
  const remainingGuestCallSeconds =
    isGuest && guestLimits
      ? Math.max(0, guestLimits.maxCallSeconds - guestLimits.callSecondsUsed)
      : null;
  const guestMessagesExhausted = remainingGuestMessages !== null && remainingGuestMessages <= 0;
  const isChatFrozen = Boolean(dmFreezeState?.isFrozen);

  return (
    <motion.div
      initial={{opacity: 0, y: 16}}
      animate={{opacity: 1, y: 0}}
      transition={{duration: 0.28, ease: [0.16, 1, 0.3, 1], delay: 0.05}}
      className="relative z-10 flex-none bg-transparent px-2.5 sm:px-10 lg:px-14 pt-1.5 sm:pt-2 pb-[max(0.625rem,env(safe-area-inset-bottom))] sm:pb-[max(1.75rem,calc(env(safe-area-inset-bottom)+1rem))]"
    >
      <div className="max-w-5xl mx-auto w-full">
        {!isChatFrozen && isGuest && guestLimits && (
          <div className="mb-1.5 px-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-[11px] text-neutral-100 tabular-nums drop-shadow-[0_1px_6px_rgba(0,0,0,0.9)]">
            <span>
              {t('Zonder account', 'Guest mode')} · {t('nog', '')}{' '}
              {remainingGuestMessages}/{guestLimits.maxMessages} {t('berichten', 'messages left')} ·{' '}
              {t('nog', '')}{' '}
              {Math.floor((remainingGuestCallSeconds ?? 0) / 60)}:
              {String((remainingGuestCallSeconds ?? 0) % 60).padStart(2, '0')}{' '}
              {t('beltijd vandaag', 'call time left today')}
            </span>
            <span className="text-neutral-200">{t('Alleen tekst (geen media/audio)', 'Text only (no media/audio)')}</span>
          </div>
        )}
        <AnimatePresence>
          {displayError && (
            <motion.div
              initial={{opacity: 0, y: 6}}
              animate={{opacity: 1, y: 0}}
              exit={{opacity: 0, y: 4}}
              transition={TRANSITION_MICRO_CONTROL}
              className="mb-2 flex items-center justify-between gap-3 px-3.5 py-2 rounded-2xl bg-black border border-white/15 text-xs text-neutral-100"
            >
              <span className="min-w-0 break-words">{displayError}</span>
              <motion.button
                type="button"
                whileTap={{scale: 0.92}}
                onClick={() => {
                  setLocalError(null);
                  onClearExternalError();
                }}
                aria-label={t('Foutmelding sluiten', 'Dismiss error')}
                className="min-h-[38px] min-w-[38px] sm:min-h-[32px] sm:min-w-[32px] flex items-center justify-center rounded-lg hover:bg-neutral-900 text-neutral-200 hover:text-white transition-colors duration-150 shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </motion.button>
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence>
          {queuedMedia.length > 0 && (
            <motion.div
              ref={queuedStripRef}
              initial={{opacity: 0, y: 8, height: 0}}
              animate={{opacity: 1, y: 0, height: 'auto'}}
              exit={{opacity: 0, y: 6, height: 0}}
              transition={TRANSITION_VIEW_CROSSFADE}
              className="mb-2 flex items-center gap-2 overflow-x-auto no-scrollbar py-1 px-0.5 overflow-y-hidden"
            >
              <AnimatePresence initial={false}>
                {queuedMedia.map((item) => (
                  <motion.div
                    key={item.localId}
                    layout
                    initial={{opacity: 0, scale: 0.94, y: 6}}
                    animate={{opacity: 1, scale: 1, y: 0}}
                    exit={{opacity: 0, scale: 0.92, y: 4}}
                    transition={TRANSITION_MICRO_CONTROL}
                    className="relative shrink-0 w-14 h-14 sm:w-16 sm:h-16 rounded-2xl overflow-hidden bg-neutral-900"
                  >
                    {item.kind === 'video' ? (
                      <div className="relative w-full h-full bg-black">
                        <video
                          src={item.previewUrl}
                          muted
                          playsInline
                          preload="metadata"
                          onLoadedMetadata={(e) => {
                            const vid = e.currentTarget;
                            if (vid.videoWidth > 0 && vid.videoHeight > 0) {
                              setMediaAspectRatio(item.previewUrl, vid.videoWidth, vid.videoHeight);
                            }
                            if (vid.currentTime === 0) {
                              vid.currentTime = 0.01;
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
                        onLoad={(e) => {
                          const img = e.currentTarget;
                          if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                            setMediaAspectRatio(item.previewUrl, img.naturalWidth, img.naturalHeight);
                          }
                          markImageLoaded(item.previewUrl);
                        }}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div
                        title={item.file.name}
                        className="w-full h-full flex flex-col items-center justify-center gap-1 p-1.5 bg-neutral-900 border border-neutral-800 rounded-2xl text-neutral-300"
                      >
                        <FileAttachmentIcon kind={item.kind} className="w-5 h-5 text-white shrink-0" />
                        <span className="text-[9px] font-semibold uppercase tracking-wider text-neutral-400 truncate max-w-full">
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

                    <motion.button
                      type="button"
                      whileHover={{scale: 1.12}}
                      whileTap={{scale: 0.85}}
                      onClick={() => onRemoveQueuedMedia(item.localId)}
                      aria-label={t(`${item.file.name} verwijderen`, `Remove ${item.file.name}`)}
                      className="absolute top-1 right-1 w-6 h-6 sm:w-5 sm:h-5 rounded-full bg-black/85 text-white flex items-center justify-center hover:bg-white hover:text-black transition-colors duration-150"
                    >
                      <X className="w-3 h-3" />
                    </motion.button>
                  </motion.div>
                ))}
              </AnimatePresence>
            </motion.div>
          )}
        </AnimatePresence>

        {!isGuest &&
          !isChatFrozen &&
          !isRecordingAudio &&
          queuedMedia.length === 0 &&
          isSuggestionsExpanded &&
          (replySuggestions.length > 0 || isLoadingSuggestions) && (
            <div className="mb-1.5 flex flex-wrap items-center gap-1.5 px-0.5">
              {replySuggestions.length > 0 ? (
                <AnimatePresence initial={false} mode="popLayout">
                  {replySuggestions.slice(0, 3).map((suggestion) => (
                    <motion.button
                      key={suggestion}
                      layout="position"
                      type="button"
                      initial={{opacity: 0, y: 4, scale: 0.96}}
                      animate={{opacity: isLoadingSuggestions ? 0.65 : 1, y: 0, scale: 1}}
                      exit={{opacity: 0, y: 2, scale: 0.96}}
                      whileTap={{scale: 0.96}}
                      transition={TRANSITION_MICRO_CONTROL}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        setLocalError(null);
                        onClearExternalError();
                        onUserInteractForNotifications?.();
                        setText(suggestion);
                        setCursorPos(suggestion.length);
                        setDismissedMentionKey(null);
                        notifyTypingActivity(suggestion);
                        setIsSuggestionsExpanded(true);
                        window.requestAnimationFrame(() => {
                          const el = textareaRef.current;
                          if (el) {
                            el.focus();
                            el.setSelectionRange(suggestion.length, suggestion.length);
                          }
                        });
                      }}
                      className={`max-w-full rounded-full bg-black border border-white/25 hover:border-white/50 hover:bg-neutral-900 px-3.5 py-1.5 text-xs sm:text-[13px] leading-snug text-neutral-100 hover:text-white transition-all truncate ${
                        isLoadingSuggestions ? 'animate-pulse' : ''
                      }`}
                    >
                      {suggestion}
                    </motion.button>
                  ))}
                </AnimatePresence>
              ) : (
                <div className="flex flex-wrap items-center gap-1.5">
                  {[0, 1, 2].map((slot) => (
                    <div
                      key={slot}
                      aria-hidden="true"
                      className="h-[32px] px-4 rounded-full bg-black/90 border border-white/20 flex items-center justify-center text-neutral-300 text-xs animate-pulse"
                    >
                      ...
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

        {isChatFrozen && dmFreezeState ? (
          <div className="rounded-[24px] sm:rounded-[28px] bg-black border border-white/15 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-8 h-8 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-400 flex items-center justify-center shrink-0">
                <Lock className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <p className="text-xs sm:text-sm font-medium text-white">
                  {t('Deze chat is bevroren', 'This chat is frozen')}
                </p>
                <p className="text-[11px] sm:text-xs text-neutral-200">
                  {dmFreezeState.iBlocked
                    ? t(
                        `Je hebt ${dmFreezeState.partnerName} geblokkeerd. Deblokkeer om weer te chatten.`,
                        `You blocked ${dmFreezeState.partnerName}. Unblock to chat again.`,
                      )
                    : t(
                        `${dmFreezeState.partnerName} heeft je geblokkeerd. Jullie kunnen niet meer chatten tot de blokkade wordt opgeheven.`,
                        `${dmFreezeState.partnerName} blocked you. You cannot chat until the block is lifted.`,
                      )}
                </p>
              </div>
            </div>
            {dmFreezeState.iBlocked && onUnblockPartner && (
              <button
                type="button"
                disabled={isUnblockingPartner}
                onClick={async () => {
                  if (isUnblockingPartner) {
                    return;
                  }
                  setIsUnblockingPartner(true);
                  try {
                    const res = await onUnblockPartner(dmFreezeState.partnerName);
                    if (!res.ok && res.error) {
                      setLocalError(res.error);
                    }
                  } finally {
                    setIsUnblockingPartner(false);
                  }
                }}
                className="min-h-[38px] px-4 rounded-full bg-white text-black hover:bg-neutral-200 disabled:opacity-50 text-xs font-semibold transition-colors shrink-0"
              >
                {isUnblockingPartner ? t('Bezig...', 'Working...') : t('Deblokkeren', 'Unblock')}
              </button>
            )}
          </div>
        ) : (
        <div className="flex items-end gap-1.5 sm:gap-2.5">
          <form
            ref={formRef}
            onSubmit={handleSubmit}
            className="relative flex-1 min-w-0 flex items-end gap-1 sm:gap-1.5 rounded-[24px] sm:rounded-[28px] bg-black border border-white/20 p-1 sm:p-1.5 focus-within:bg-black focus-within:border-white/40 transition-colors duration-150"
          >
            {isRecordingAudio ? (
              <VoiceRecorderBar
                onCancel={() => setIsRecordingAudio(false)}
                onSendAudioFile={handleSendVoiceFile}
                onError={(msg) => setLocalError(msg)}
              />
            ) : (
              <>
            <AnimatePresence>
              {isMentionMenuOpen && (
                <motion.div
                  ref={mentionMenuRef}
                  role="listbox"
                  aria-label={t('Gebruiker taggen', 'Tag user')}
                  initial={{opacity: 0, y: 6, scale: 0.985}}
                  animate={{opacity: 1, y: 0, scale: 1}}
                  exit={{opacity: 0, y: 4, scale: 0.985}}
                  transition={TRANSITION_POPOVER_REVEAL}
                  style={{transformOrigin: 'bottom center'}}
                  className="absolute bottom-full left-0 right-0 mb-2.5 max-h-60 overflow-y-auto rounded-2xl border border-neutral-800 bg-neutral-950/95 backdrop-blur-md p-1.5 shadow-2xl z-30 flex flex-col gap-0.5"
                >
                  <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-neutral-500">
                    {t('Gebruiker taggen (@[naam])', 'Tag user (@[name])')}
                  </div>
                  {filteredMentionUsers.map((user, idx) => {
                    const isSelected =
                      idx === Math.min(mentionIndex, filteredMentionUsers.length - 1);
                    const userIsGuest = Boolean(
                      user.isGuest || guestUsers[user.name.trim().toLowerCase()],
                    );
                    const badgeColor = userIsGuest
                      ? null
                      : user.verifiedColor ?? getEffectiveBadgeColor(user.name, verifiedBadges);
                    return (
                      <button
                        key={user.name}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onMouseDown={(e) => e.preventDefault()}
                        onMouseEnter={() => setMentionIndex(idx)}
                        onClick={() => insertMention(user.name)}
                        className={`w-full min-h-[42px] px-2.5 py-1.5 rounded-xl text-left flex items-center justify-between gap-2.5 transition-colors duration-100 ${
                          isSelected
                            ? 'bg-neutral-800 text-white'
                            : 'text-neutral-200 hover:bg-neutral-900'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <UserAvatar
                            name={user.name}
                            avatarUrl={user.avatarUrl}
                            size="xs"
                          />
                          <span className="text-sm font-medium truncate">{user.name}</span>
                          <GuestBadge isGuest={userIsGuest} />
                          <VerifiedBadge color={badgeColor} size="xs" />
                        </div>
                        <span className="flex items-center gap-1.5 text-[11px] text-neutral-500 shrink-0">
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              user.online ? 'bg-emerald-400' : 'bg-neutral-600'
                            }`}
                          />
                          <span>{user.online ? 'Online' : 'Offline'}</span>
                        </span>
                      </button>
                    );
                  })}
                </motion.div>
              )}
            </AnimatePresence>

            {!isGuest && (
              <input
                ref={fileInputRef}
                type="file"
                multiple
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? []);
                  if (files.length > 0) {
                    setLocalError(null);
                    onAddFiles(files);
                  }
                  e.target.value = '';
                }}
                className="hidden"
              />
            )}

            <div ref={attachMenuRef} className="sm:relative shrink-0">
              <AnimatePresence>
                {isAttachMenuOpen && (
                  <motion.div
                    role="menu"
                    aria-label={
                      isGuest
                        ? t("Emoji's kiezen", 'Choose emojis')
                        : t('Bijlage kiezen', 'Choose attachment')
                    }
                    initial={{opacity: 0, y: 8, scale: 0.975}}
                    animate={{opacity: 1, y: 0, scale: 1}}
                    exit={{opacity: 0, y: 6, scale: 0.975}}
                    transition={TRANSITION_POPOVER_REVEAL}
                    style={{transformOrigin: 'bottom left'}}
                    className="absolute bottom-full left-0 mb-2.5 sm:mb-3 w-[min(calc(100vw-1.25rem),17rem)] sm:w-64 rounded-2xl border border-neutral-800 bg-neutral-950/95 backdrop-blur-md p-1.5 shadow-2xl z-30 flex flex-col gap-1"
                  >
                    {!isGuest && (
                      <>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setIsAttachMenuOpen(false);
                            fileInputRef.current?.click();
                          }}
                          className="w-full min-h-[48px] px-3 py-2 rounded-xl text-left hover:bg-neutral-900 active:bg-neutral-800 text-white transition-colors duration-150 flex items-center gap-3"
                        >
                          <span className="w-9 h-9 rounded-xl bg-neutral-900 border border-neutral-800 flex items-center justify-center text-neutral-200 shrink-0">
                            <Images className="w-4 h-4" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-sm font-medium text-white leading-tight">
                              {t('Uit galerij kiezen', 'Choose from gallery')}
                            </span>
                            <span className="block text-[11px] text-neutral-400 mt-0.5 truncate">
                              {t("Foto's, video's of bestanden", 'Photos, videos, or files')}
                            </span>
                          </span>
                        </button>

                        {onOpenCamera && (
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setIsAttachMenuOpen(false);
                              onUserInteractForNotifications?.();
                              onOpenCamera();
                            }}
                            className="w-full min-h-[48px] px-3 py-2 rounded-xl text-left hover:bg-neutral-900 active:bg-neutral-800 text-white transition-colors duration-150 flex items-center gap-3"
                          >
                            <span className="w-9 h-9 rounded-xl bg-neutral-900 border border-neutral-800 flex items-center justify-center text-neutral-200 shrink-0">
                              <Camera className="w-4 h-4" />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block text-sm font-medium text-white leading-tight">
                                {t('Zelf opnemen', 'Capture media')}
                              </span>
                              <span className="block text-[11px] text-neutral-400 mt-0.5 truncate">
                                {t('Foto of video maken', 'Take a photo or video')}
                              </span>
                            </span>
                          </button>
                        )}

                        {onOpenStickerMaker && (
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setIsAttachMenuOpen(false);
                              onUserInteractForNotifications?.();
                              onOpenStickerMaker();
                            }}
                            className="w-full min-h-[48px] px-3 py-2 rounded-xl text-left hover:bg-neutral-900 active:bg-neutral-800 text-white transition-colors duration-150 flex items-center gap-3"
                          >
                            <span className="w-9 h-9 rounded-xl bg-neutral-900 border border-neutral-800 flex items-center justify-center text-neutral-200 shrink-0">
                              <Scissors className="w-4 h-4" />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block text-sm font-medium text-white leading-tight">
                                {t('Sticker maken', 'Create sticker')}
                              </span>
                              <span className="block text-[11px] text-neutral-400 mt-0.5 truncate">
                                {t('Achtergrond uitknippen', 'Cut out background')}
                              </span>
                            </span>
                          </button>
                        )}

                        {onOpenAiGenerator && (
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setIsAttachMenuOpen(false);
                              onUserInteractForNotifications?.();
                              onOpenAiGenerator();
                            }}
                            className="w-full min-h-[48px] px-3 py-2 rounded-xl text-left hover:bg-neutral-900 active:bg-neutral-800 text-white transition-colors duration-150 flex items-center gap-3"
                          >
                            <span className="w-9 h-9 rounded-xl bg-neutral-900 border border-neutral-800 flex items-center justify-center text-neutral-200 shrink-0">
                              <Sparkles className="w-4 h-4 text-white" />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block text-sm font-medium text-white leading-tight">
                                {t('Foto genereren', 'Generate image')}
                              </span>
                              <span className="block text-[11px] text-neutral-400 mt-0.5 truncate">
                                {t('Maak AI afbeeldingen', 'Create AI images')}
                              </span>
                            </span>
                          </button>
                        )}

                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setIsAttachMenuOpen(false);
                            setLocalError(null);
                            onClearExternalError();
                            onUserInteractForNotifications?.();
                            setIsRecordingAudio(true);
                          }}
                          className="w-full min-h-[48px] px-3 py-2 rounded-xl text-left hover:bg-neutral-900 active:bg-neutral-800 text-white transition-colors duration-150 flex items-center gap-3"
                        >
                          <span className="w-9 h-9 rounded-xl bg-neutral-900 border border-neutral-800 flex items-center justify-center text-neutral-200 shrink-0">
                            <Mic className="w-4 h-4 text-white" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-sm font-medium text-white leading-tight">
                              {t('Audiobericht', 'Voice message')}
                            </span>
                            <span className="block text-[11px] text-neutral-400 mt-0.5 truncate">
                              {t('Stem opnemen en beluisteren', 'Record and preview voice')}
                            </span>
                          </span>
                        </button>
                      </>
                    )}

                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setIsAttachMenuOpen(false);
                            setIsStickerTrayOpen(false);
                            setEmojiMenuMode('quick');
                          }}
                          className="w-full min-h-[48px] px-3 py-2 rounded-xl text-left hover:bg-neutral-900 active:bg-neutral-800 text-white transition-colors duration-150 flex items-center gap-3"
                        >
                          <span className="w-9 h-9 rounded-xl bg-neutral-900 border border-neutral-800 flex items-center justify-center text-neutral-200 shrink-0">
                            <Smile className="w-4 h-4 text-white" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-sm font-medium text-white leading-tight">
                              {t("Emoji's", 'Emojis')}
                            </span>
                            <span className="block text-[11px] text-neutral-400 mt-0.5 truncate">
                              {t("Kies en verstuur emoji's", 'Pick and send emojis')}
                            </span>
                          </span>
                        </button>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  <AnimatePresence>
                    {emojiMenuMode !== 'closed' && (
                      <motion.div
                        ref={emojiPopoverRef}
                        key={`composer-emoji-${emojiMenuMode}`}
                        initial={{opacity: 0, y: 8, scale: 0.96}}
                        animate={{opacity: 1, y: 0, scale: 1}}
                        exit={{opacity: 0, y: 6, scale: 0.96}}
                        transition={TRANSITION_POPOVER_REVEAL}
                        style={{transformOrigin: 'bottom left'}}
                        className="absolute bottom-full left-0 mb-2.5 sm:mb-3 z-30"
                      >
                        {emojiMenuMode === 'quick' ? (
                          <QuickEmojiBar
                            ariaLabel={t('Emoji kiezen', 'Choose emoji')}
                            onSelectEmoji={(emoji) => insertEmoji(emoji)}
                            onExpand={() => setEmojiMenuMode('full')}
                          />
                        ) : (
                          <FullEmojiPicker
                            onSelectEmoji={(emoji) => insertEmoji(emoji)}
                            onClose={() => setEmojiMenuMode('closed')}
                          />
                        )}
                      </motion.div>
                    )}
                  </AnimatePresence>

                  <button
                    type="button"
                    onClick={() => {
                      setIsStickerTrayOpen(false);
                      setEmojiMenuMode('closed');
                      setIsAttachMenuOpen((prev) => !prev);
                    }}
                    aria-label={
                      isGuest
                        ? t("Emoji's kiezen", 'Choose emojis')
                        : t('Bestand of camera kiezen', 'Choose file or camera')
                    }
                    aria-expanded={isAttachMenuOpen}
                    aria-haspopup="menu"
                    title={
                      isGuest
                        ? t("Emoji's kiezen", 'Choose emojis')
                        : t('Bestand of camera kiezen', 'Choose file or camera')
                    }
                    className={`h-10 w-10 sm:h-[44px] sm:w-[44px] rounded-full flex items-center justify-center transition-colors duration-150 active:scale-95 ${
                      isAttachMenuOpen || emojiMenuMode !== 'closed'
                        ? 'bg-neutral-900 text-white'
                        : 'hover:bg-neutral-900 text-neutral-100 hover:text-white'
                    }`}
                  >
                    <Plus
                      className={`w-5 h-5 transition-transform duration-150 ${
                        isAttachMenuOpen || emojiMenuMode !== 'closed' ? 'rotate-45' : ''
                      }`}
                    />
                  </button>
                </div>

                {!isGuest && onSendSticker && (
                  <div
                    ref={stickerTrayRef}
                    className={`sm:relative shrink-0 ${
                      isTypingText && !isStickerTrayOpen ? 'hidden sm:block' : ''
                    }`}
                  >
                    <AnimatePresence>
                      {isStickerTrayOpen && (
                        <motion.div
                          role="dialog"
                          aria-label="Stickers"
                          initial={{opacity: 0, y: 8, scale: 0.975}}
                          animate={{opacity: 1, y: 0, scale: 1}}
                          exit={{opacity: 0, y: 6, scale: 0.975}}
                          transition={TRANSITION_POPOVER_REVEAL}
                          style={{transformOrigin: 'bottom left'}}
                          className="absolute bottom-full left-0 right-0 sm:right-auto sm:-left-10 mb-2.5 sm:mb-3 w-full sm:w-[320px] rounded-2xl border border-neutral-800 bg-neutral-950/95 backdrop-blur-md p-3 shadow-2xl z-30 flex flex-col gap-2.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-neutral-200">Stickers</span>
                            <div className="flex items-center gap-1.5">
                              {stickers.length > 0 && onDeleteSticker && (
                                <button
                                  type="button"
                                  onClick={() => setIsManagingStickers((prev) => !prev)}
                                  className={`min-h-[38px] sm:min-h-[30px] px-3 sm:px-2.5 py-1.5 sm:py-1 rounded-full text-xs sm:text-[11px] font-semibold transition-colors ${
                                    isManagingStickers
                                      ? 'bg-neutral-800 text-white'
                                      : 'bg-neutral-900 text-neutral-400 hover:text-white'
                                  }`}
                                >
                                  {isManagingStickers ? t('Klaar', 'Done') : t('Beheren', 'Manage')}
                                </button>
                              )}
                              {onOpenStickerMaker && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setIsStickerTrayOpen(false);
                                    onOpenStickerMaker();
                                  }}
                                  className="min-h-[38px] sm:min-h-[30px] px-3 sm:px-2.5 py-1.5 sm:py-1 rounded-full bg-white text-black hover:bg-neutral-200 text-xs sm:text-[11px] font-semibold transition-colors flex items-center gap-1"
                                >
                                  <Plus className="w-3.5 h-3.5 sm:w-3 sm:h-3" />
                                  <span>{t('Maken', 'Create')}</span>
                                </button>
                              )}
                            </div>
                          </div>

                          {stickers.length === 0 ? (
                            <div className="py-5 px-3 text-center flex flex-col items-center gap-2.5">
                              <Sticker className="w-6 h-6 text-neutral-500" />
                              <p className="text-xs text-neutral-400">
                                {t('Je hebt nog geen stickers gemaakt.', "You haven't created any stickers yet.")}
                              </p>
                              {onOpenStickerMaker && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setIsStickerTrayOpen(false);
                                    onOpenStickerMaker();
                                  }}
                                  className="min-h-[42px] sm:min-h-[36px] px-4 rounded-full bg-white text-black hover:bg-neutral-200 text-xs font-semibold transition-colors"
                                >
                                  {t('Eerste sticker maken', 'Create first sticker')}
                                </button>
                              )}
                            </div>
                          ) : (
                            <div className="grid grid-cols-4 gap-2 max-h-[40dvh] sm:max-h-60 overflow-y-auto no-scrollbar p-0.5">
                              {stickers.map((sticker) => (
                                <div key={sticker.id} className="group/stk relative aspect-square">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      if (isManagingStickers && onDeleteSticker) {
                                        onDeleteSticker(sticker.id);
                                        return;
                                      }
                                      const rect = e.currentTarget.getBoundingClientRect();
                                      onUserInteractForNotifications?.();
                                      onSendSticker(sticker, {
                                        left: rect.left,
                                        top: rect.top,
                                        width: rect.width,
                                        height: rect.height,
                                      });
                                    }}
                                    title={
                                      isManagingStickers
                                        ? t(`${sticker.name} verwijderen`, `Delete ${sticker.name}`)
                                        : t(`${sticker.name} versturen`, `Send ${sticker.name}`)
                                    }
                                    aria-label={
                                      isManagingStickers
                                        ? t(`Sticker ${sticker.name} verwijderen`, `Delete sticker ${sticker.name}`)
                                        : t(`Sticker ${sticker.name} versturen`, `Send sticker ${sticker.name}`)
                                    }
                                    className="w-full h-full rounded-xl bg-neutral-900/70 hover:bg-neutral-800/90 p-1.5 flex items-center justify-center transition-transform duration-100 active:scale-90"
                                  >
                                    <img
                                      src={optimizeMediaUrl(sticker.url, dataSaverEnabled)}
                                      alt={sticker.name}
                                      className="w-full h-full object-contain pointer-events-none select-none"
                                    />
                                  </button>
                                  {onDeleteSticker && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        onDeleteSticker(sticker.id);
                                      }}
                                      aria-label={t(`Sticker ${sticker.name} verwijderen`, `Delete sticker ${sticker.name}`)}
                                      title={t('Sticker verwijderen', 'Delete sticker')}
                                      className={`absolute -top-1 -right-1 w-6 h-6 sm:w-5 sm:h-5 rounded-full bg-black border border-neutral-700 text-neutral-300 hover:text-white hover:bg-neutral-800 flex items-center justify-center transition-opacity ${
                                        isManagingStickers
                                          ? 'opacity-100'
                                          : 'opacity-0 group-hover/stk:opacity-100 focus:opacity-100'
                                      }`}
                                    >
                                      <X className="w-3 h-3" />
                                    </button>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </motion.div>
                      )}
                    </AnimatePresence>

                    <button
                      type="button"
                      onClick={() => {
                        setIsAttachMenuOpen(false);
                        setEmojiMenuMode('closed');
                        setIsStickerTrayOpen((prev) => !prev);
                      }}
                      aria-label="Stickers"
                      aria-expanded={isStickerTrayOpen}
                      title="Stickers"
                      className={`h-10 w-10 sm:h-[44px] sm:w-[44px] rounded-full flex items-center justify-center transition-colors duration-150 active:scale-95 ${
                        isStickerTrayOpen
                          ? 'bg-neutral-900 text-white'
                          : 'hover:bg-neutral-900 text-neutral-100 hover:text-white'
                      }`}
                    >
                      <Sticker className="w-5 h-5" />
                    </button>
                  </div>
                )}

            <textarea
              ref={textareaRef}
              rows={1}
              value={text}
              onChange={(e) => {
                const nextVal = e.target.value;
                setText(nextVal);
                setCursorPos(e.target.selectionStart ?? nextVal.length);
                setDismissedMentionKey(null);
                notifyTypingActivity(nextVal);
              }}
              onFocus={() => {
                setIsSuggestionsExpanded(true);
              }}
              onBlur={() => {
                stopTypingSignal();
                setIsSuggestionsExpanded(false);
              }}
              onClick={(e) => {
                setIsSuggestionsExpanded(true);
                setCursorPos(e.currentTarget.selectionStart ?? e.currentTarget.value.length);
              }}
              onKeyUp={(e) => {
                setCursorPos(e.currentTarget.selectionStart ?? e.currentTarget.value.length);
              }}
              onKeyDown={handleKeyDown}
              onPaste={handlePaste}
              placeholder={
                guestMessagesExhausted
                  ? t(
                      'Daglimiet van 3 berichten bereikt — log in om door te chatten...',
                      'Daily limit of 3 messages reached — sign in to keep chatting...',
                    )
                  : t('Typ een bericht...', 'Type a message...')
              }
              maxLength={4000}
              enterKeyHint="send"
              autoCapitalize="sentences"
              autoCorrect="on"
              spellCheck
              aria-label={t('Typ een bericht', 'Type a message')}
              className="flex-1 min-w-0 min-h-[40px] sm:min-h-[44px] max-h-32 sm:max-h-36 resize-none bg-transparent focus:outline-none py-[9px] sm:py-2.5 px-2.5 sm:px-2 text-base sm:text-[15px] leading-[22px] sm:leading-snug text-white placeholder-neutral-300"
            />

            <AnimatePresence mode="wait" initial={false}>
              {canSend ? (
                <motion.button
                  key="composer-send-btn"
                  type="submit"
                  initial={{opacity: 0, scale: 0.82}}
                  animate={{opacity: 1, scale: 1}}
                  exit={{opacity: 0, scale: 0.82}}
                  whileTap={{scale: 0.9}}
                  transition={{duration: 0.14, ease: EASE_ARCHITECTURAL}}
                  onMouseDown={(e) => e.preventDefault()}
                  aria-label={t('Verstuur bericht', 'Send message')}
                  title={t('Verstuur', 'Send')}
                  className="h-10 w-10 sm:h-[44px] sm:w-[44px] rounded-full bg-white text-black hover:bg-neutral-200 flex items-center justify-center transition-colors duration-150 shrink-0 overflow-hidden"
                >
                  <motion.span
                    key={sendBurstKey}
                    initial={sendBurstKey > 0 ? {y: 12, opacity: 0} : false}
                    animate={{y: 0, opacity: 1}}
                    transition={{duration: 0.2, ease: EASE_ARCHITECTURAL}}
                    className="flex items-center justify-center"
                  >
                    <ArrowUp className="w-5 h-5" />
                  </motion.span>
                </motion.button>
              ) : (
                <motion.button
                  key="composer-mic-btn"
                  type="button"
                  initial={{opacity: 0, scale: 0.82}}
                  animate={{opacity: 1, scale: 1}}
                  exit={{opacity: 0, scale: 0.82}}
                  whileTap={{scale: isGuest ? 1 : 0.9}}
                  transition={{duration: 0.14, ease: EASE_ARCHITECTURAL}}
                  onClick={() => {
                    if (isGuest) {
                      setLocalError(
                        t(
                          'Zonder account kun je geen audioberichten versturen. Log in om spraak op te nemen.',
                          'Without an account you cannot send voice messages. Sign in to record audio.',
                        ),
                      );
                      return;
                    }
                    setIsAttachMenuOpen(false);
                    setIsStickerTrayOpen(false);
                    setLocalError(null);
                    onClearExternalError();
                    onUserInteractForNotifications?.();
                    setIsRecordingAudio(true);
                  }}
                  aria-label={
                    isGuest
                      ? t('Audiobericht vergrendeld zonder account', 'Voice message locked without an account')
                      : t('Audiobericht opnemen', 'Record voice message')
                  }
                  aria-disabled={isGuest}
                  title={
                    isGuest
                      ? t('Log in om audioberichten te versturen', 'Sign in to send voice messages')
                      : t('Audiobericht opnemen', 'Record voice message')
                  }
                  className={`h-10 w-10 sm:h-[44px] sm:w-[44px] rounded-full flex items-center justify-center transition-colors duration-150 shrink-0 ${
                    isGuest
                      ? 'bg-black border border-white/15 text-neutral-300 cursor-not-allowed'
                      : 'bg-neutral-900 hover:bg-neutral-800 text-white'
                  }`}
                >
                  <Mic className="w-5 h-5" />
                </motion.button>
              )}
            </AnimatePresence>
              </>
            )}
          </form>

          {onCallClick && (
            <button
              type="button"
              onClick={() => {
                onUserInteractForNotifications?.();
                onCallClick();
              }}
              aria-label={
                isInThisChatCall
                  ? t('Gesprek bekijken', 'View call')
                  : hasActiveCallInChat
                    ? t('Deelnemen aan gesprek', 'Join call')
                    : t('Bellen', 'Call')
              }
              title={
                isInThisChatCall
                  ? t('Gesprek bekijken', 'View call')
                  : hasActiveCallInChat
                    ? t('Deelnemen aan gesprek', 'Join call')
                    : t('Bellen', 'Call')
              }
              className={`h-[48px] w-[48px] sm:h-[56px] sm:w-[56px] rounded-full flex items-center justify-center transition-colors duration-150 active:scale-95 shrink-0 ${
                isInThisChatCall || hasActiveCallInChat
                  ? 'bg-emerald-500 text-black hover:bg-emerald-400'
                  : 'bg-black border border-white/20 hover:bg-neutral-900 text-white'
              }`}
            >
              <Phone className="w-5 h-5" />
            </button>
          )}
        </div>
        )}
      </div>
    </motion.div>
  );
}
