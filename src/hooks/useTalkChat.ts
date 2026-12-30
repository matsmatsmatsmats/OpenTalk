import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  signInWithGoogleForIdToken,
  signOutFirebaseAuth,
  subscribeFirebaseAuth,
} from '../firebase.ts';
import {
  type BackupSyncCache,
  createBackupSyncCache,
  deleteChatBackupFromFirestore,
  loadChatsBackupFromFirestore,
  seedBackupCacheFromRestored,
  syncChatsBackupToFirestore,
} from '../utils/firestoreChatBackup.ts';
import type {
  ActiveCallRoom,
  AdminUserRecord,
  BadgeColor,
  CallSignalPayload,
  CallStickerReaction,
  ChatConversation,
  ChatMessage,
  ClientWsEvent,
  GuestLimitsStatus,
  MediaAttachment,
  QueuedMedia,
  ServerWsEvent,
  StoredReport,
  UnblockRequest,
  UserSticker,
  UserSummary,
} from '../types.ts';
import {preloadAttachments, preloadMessagesImages} from '../utils/imagePreloader.ts';
import {
  formatMessageNotificationBody,
  getNotificationState,
  isNotificationSupported,
  isPublicChatNotificationsEnabled,
  type NotificationState,
  PUBLIC_CHAT_NOTIF_EVENT,
  PUBLIC_CHAT_NOTIF_KEY,
  requestNotificationPermission,
  setStoredEnabledPreference,
  showMessageBrowserNotification,
  showNotificationsEnabledConfirmation,
} from '../utils/notifications.ts';
import {tr, translateServerMessage} from '../i18n/index.tsx';

export interface InAppNotification {
  id: string;
  chatId: string;
  chatTitle: string;
  senderName: string;
  senderGuest?: boolean;
  body: string;
}

export interface IncomingCallEvent {
  chatId: string;
  callerConnectionId: string;
  callerName: string;
  callerGuest?: boolean;
  chatTitle: string;
  isGroup: boolean;
  startedAt: number;
}

export interface CallEventHandlers {
  onIncomingCall?: (event: IncomingCallEvent) => void;
  onCallDeclined?: (event: {chatId: string; declinedBy: string}) => void;
  onCallJoinRejected?: (event: {
    chatId: string;
    reason?: string;
    maxParticipants?: number;
    message: string;
  }) => void;
  onCallLimitReached?: (event: {
    chatId: string;
    message: string;
    guestLimits: GuestLimitsStatus;
  }) => void;
  onCallSignal?: (event: {
    chatId: string;
    fromConnectionId: string;
    signal: CallSignalPayload;
  }) => void;
  onCallSticker?: (event: {chatId: string; reaction: CallStickerReaction}) => void;
}

export interface PendingGoogleSetup {
  idToken: string;
  email: string;
  suggestedName: string;
  avatarUrl: string | null;
}

export interface PendingEmailChallenge {
  purpose: 'login' | 'register';
  username: string;
  email: string;
  password: string;
  challengeId: string;
  maskedEmail: string;
  resendAvailableAt: number;
  expiresAt: number;
}

export interface BlockedAccountInfo {
  username: string;
  suspendedUntil?: number | null;
}

export interface DmFreezeInfo {
  isFrozen: boolean;
  partnerName: string;
  iBlocked: boolean;
  theyBlocked: boolean;
}

interface AuthApiSuccess {
  status?: 'ok';
  token: string;
  senderId: string;
  username: string;
  isGuest?: boolean;
  isTester?: boolean;
  avatarUrl?: string | null;
  bio?: string | null;
  verifiedColor?: BadgeColor | null;
  blockedUsers?: string[];
  blockedByUsers?: string[];
  isBlocked?: boolean;
  suspendedUntil?: number | null;
  hasPassword?: boolean;
  email?: string | null;
  googleEmail?: string | null;
  onlineCount?: number;
  guestLimits?: GuestLimitsStatus;
}

export type TesterAccountChoiceId = 'admin' | 'mats' | 'tester';

export interface TesterAccountChoice {
  id: TesterAccountChoiceId;
  name: string;
  badgeColor: BadgeColor;
  avatarUrl?: string | null;
}

function getChatDisplayLabel(chat: ChatConversation | undefined, myName: string): string {
  if (!chat) {
    return tr('De publieke groepschat', 'The public group chat');
  }
  if (chat.type === 'public') {
    return chat.name || tr('De publieke groepschat', 'The public group chat');
  }
  const myLower = myName.trim().toLowerCase();
  const names = Array.isArray(chat.participantNames) ? chat.participantNames : [];
  const otherNames = names.filter((n) => n.trim().toLowerCase() !== myLower);
  if (chat.hasCustomName && chat.name.trim()) {
    return chat.name.trim();
  }
  if (otherNames.length === 1 && names.length <= 2) {
    return otherNames[0];
  }
  if (otherNames.length > 0) {
    return otherNames.join(', ');
  }
  return chat.name || tr('Groepschat', 'Group chat');
}

const DEFAULT_PUBLIC_CHAT: ChatConversation = {
  id: 'public',
  name: 'De publieke groepschat',
  type: 'public',
  createdAt: 0,
};

let inMemoryAuthToken: string | null = null;

export function getInMemoryAuthToken(): string | null {
  return inMemoryAuthToken;
}

function setInMemoryAuthToken(token: string | null): void {
  inMemoryAuthToken = token;
}

function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
}

const MAX_CLIENT_MESSAGES_PER_CHAT = 10000;

function compareMessagesDeterministic(a: ChatMessage, b: ChatMessage): number {
  return (a.createdAt - b.createdAt) || a.id.localeCompare(b.id);
}

function normalizeAndCapMessages(list: ChatMessage[]): ChatMessage[] {
  const byId = new Map<string, ChatMessage>();
  const idByClientId = new Map<string, string>();
  for (const m of list) {
    if (!m || !m.id) {
      continue;
    }
    const normalizedMsg: ChatMessage = {
      ...m,
      text: typeof m.text === 'string' ? m.text : '',
      attachments: Array.isArray(m.attachments) ? m.attachments : [],
    };
    const existingForClient = normalizedMsg.clientId ? idByClientId.get(normalizedMsg.clientId) : undefined;
    if (existingForClient && existingForClient !== normalizedMsg.id && byId.has(existingForClient)) {
      byId.delete(existingForClient);
    }
    byId.set(normalizedMsg.id, normalizedMsg);
    if (normalizedMsg.clientId) {
      idByClientId.set(normalizedMsg.clientId, normalizedMsg.id);
    }
  }
  const sorted = Array.from(byId.values()).sort(compareMessagesDeterministic);
  // Per-chat cap so busy chats never erase quieter chats
  const counts = new Map<string, number>();
  for (const m of sorted) {
    const cId = m.chatId || 'public';
    counts.set(cId, (counts.get(cId) ?? 0) + 1);
  }
  const toDropByChat = new Map<string, number>();
  for (const [cId, count] of counts.entries()) {
    if (count > MAX_CLIENT_MESSAGES_PER_CHAT) {
      toDropByChat.set(cId, count - MAX_CLIENT_MESSAGES_PER_CHAT);
    }
  }
  if (toDropByChat.size === 0) {
    return sorted;
  }
  return sorted.filter((m) => {
    const cId = m.chatId || 'public';
    const drop = toDropByChat.get(cId) ?? 0;
    if (drop > 0) {
      toDropByChat.set(cId, drop - 1);
      return false;
    }
    return true;
  });
}

function applyDeletedStateToMessage(
  msg: ChatMessage,
  deletedKind?: ChatMessage['deletedKind'],
  deletedBy?: string,
): ChatMessage {
  return {
    ...msg,
    text: '',
    attachments: [],
    callEvent: undefined,
    editedAt: undefined,
    deletedKind: deletedKind ?? msg.deletedKind ?? 'text',
    deletedBy: deletedBy ?? msg.deletedBy,
  };
}

export interface UploadTask {
  promise: Promise<MediaAttachment>;
  abort: () => void;
}

export function startFileUploadTask(
  file: File,
  onProgress: (percent: number) => void,
  tokenOverride?: string | null,
): UploadTask {
  let aborted = false;
  let currentXhr: XMLHttpRequest | null = null;

  const promise = new Promise<MediaAttachment>(async (resolve, reject) => {
    const maxRetries = 2;
    let attempt = 0;

    while (attempt <= maxRetries && !aborted) {
      try {
        const attachment = await new Promise<MediaAttachment>((resInner, rejInner) => {
          if (aborted) {
            rejInner(new Error('ABORTED'));
            return;
          }
          const xhr = new XMLHttpRequest();
          currentXhr = xhr;
          const formData = new FormData();
          formData.append('files', file);

          xhr.open('POST', '/api/upload', true);
          xhr.withCredentials = true;
          xhr.setRequestHeader('X-Requested-With', 'XMLHttpRequest');
          const activeToken = tokenOverride ?? inMemoryAuthToken;
          if (activeToken) {
            xhr.setRequestHeader('Authorization', `Bearer ${activeToken}`);
          }
          xhr.timeout = 90000; // 90s timeout for large media

          xhr.upload.onprogress = (event) => {
            if (event.lengthComputable && event.total > 0) {
              const pct = Math.min(99, Math.round((event.loaded / event.total) * 100));
              onProgress(pct);
            }
          };

          xhr.onload = () => {
            if (aborted) {
              rejInner(new Error('ABORTED'));
              return;
            }
            if (xhr.status === 413) {
              rejInner(
                new Error(
                  tr(
                    'Upload geweigerd door de server (inhoud te groot).',
                    'Upload rejected by the server (file too large).',
                  ),
                ),
              );
              return;
            }
            if (xhr.status === 502 || xhr.status === 503 || xhr.status === 504) {
              rejInner(
                new Error(
                  tr(
                    'Verbindingsfout met de server. Probeer het opnieuw.',
                    'Server connection error. Please try again.',
                  ),
                ),
              );
              return;
            }
            try {
              const data = JSON.parse(xhr.responseText || '{}') as {
                attachments?: MediaAttachment[];
                error?: string;
              };
              if (
                xhr.status >= 200 &&
                xhr.status < 300 &&
                Array.isArray(data.attachments) &&
                data.attachments[0]
              ) {
                onProgress(100);
                resInner(data.attachments[0]);
                return;
              }
              rejInner(
                new Error(
                  data.error
                    ? translateServerMessage(data.error)
                    : tr('Uploaden van media mislukt.', 'Failed to upload media.'),
                ),
              );
            } catch {
              rejInner(
                new Error(
                  tr(
                    'Uploaden mislukt door verbindingsfout of ongeldig antwoord.',
                    'Upload failed due to a connection error or invalid response.',
                  ),
                ),
              );
            }
          };

          xhr.onerror = () => {
            if (!aborted) {
              rejInner(
                new Error(
                  tr(
                    'Uploaden mislukt door verbindingsfout.',
                    'Upload failed due to a connection error.',
                  ),
                ),
              );
            } else {
              rejInner(new Error('ABORTED'));
            }
          };

          xhr.ontimeout = () => {
            if (!aborted) {
              rejInner(
                new Error(
                  tr('Uploaden duurde te lang (timeout).', 'Upload timed out.'),
                ),
              );
            } else {
              rejInner(new Error('ABORTED'));
            }
          };

          xhr.onabort = () => {
            rejInner(new Error('ABORTED'));
          };

          xhr.send(formData);
        });

        resolve(attachment);
        return;
      } catch (err) {
        if (aborted || (err instanceof Error && err.message === 'ABORTED')) {
          reject(new Error('ABORTED'));
          return;
        }
        attempt += 1;
        if (attempt > maxRetries) {
          reject(err);
          return;
        }
        await new Promise((r) => setTimeout(r, 1200));
      }
    }
    reject(
      new Error(
        tr('Uploaden mislukt door verbindingsfout.', 'Upload failed due to a connection error.'),
      ),
    );
  });

  return {
    promise,
    abort: () => {
      aborted = true;
      currentXhr?.abort();
    },
  };
}

const STICKER_CLIENT_ID_KEY = 'greetup_sticker_client_id_v1';
const LOCAL_STICKERS_STORAGE_KEY = 'greetup_local_stickers_v1';
const STICKER_CLIENT_ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;
const SAFE_STICKER_URL_RE = /^\/uploads\/[a-zA-Z0-9._-]+$/;
const MAX_LOCAL_STICKERS = 200;

let fallbackStickerClientId: string | null = null;

function getOrCreateStickerClientId(): string {
  if (typeof window === 'undefined') {
    return '';
  }
  try {
    const stored = window.localStorage.getItem(STICKER_CLIENT_ID_KEY);
    if (stored && STICKER_CLIENT_ID_RE.test(stored)) {
      return stored;
    }
    const generated = generateId().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
    const nextId = STICKER_CLIENT_ID_RE.test(generated)
      ? generated
      : `stk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    window.localStorage.setItem(STICKER_CLIENT_ID_KEY, nextId);
    return nextId;
  } catch {
    if (!fallbackStickerClientId) {
      fallbackStickerClientId = `stk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    }
    return fallbackStickerClientId;
  }
}

function normalizeStickerRecord(item: unknown): UserSticker | null {
  if (!item || typeof item !== 'object') {
    return null;
  }
  const raw = item as Partial<UserSticker>;
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  const url = typeof raw.url === 'string' ? raw.url.trim() : '';
  if (!id || !SAFE_STICKER_URL_RE.test(url)) {
    return null;
  }
  const name =
    typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 40) : 'Sticker';
  const size =
    typeof raw.size === 'number' && Number.isFinite(raw.size) && raw.size >= 0 ? raw.size : 0;
  const createdAt =
    typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt) ? raw.createdAt : Date.now();
  return {id, url, name, size, createdAt};
}

function loadLocalStickers(): UserSticker[] {
  if (typeof window === 'undefined') {
    return [];
  }
  try {
    const raw = window.localStorage.getItem(LOCAL_STICKERS_STORAGE_KEY);
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      return [];
    }
    const out: UserSticker[] = [];
    const seenIds = new Set<string>();
    const seenUrls = new Set<string>();
    for (const entry of parsed) {
      const normalized = normalizeStickerRecord(entry);
      if (!normalized || seenIds.has(normalized.id) || seenUrls.has(normalized.url)) {
        continue;
      }
      seenIds.add(normalized.id);
      seenUrls.add(normalized.url);
      out.push(normalized);
      if (out.length >= MAX_LOCAL_STICKERS) {
        break;
      }
    }
    return out;
  } catch {
    return [];
  }
}

function saveLocalStickers(list: UserSticker[]): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    const deduped: UserSticker[] = [];
    const seenIds = new Set<string>();
    const seenUrls = new Set<string>();
    for (const entry of list) {
      const normalized = normalizeStickerRecord(entry);
      if (!normalized || seenIds.has(normalized.id) || seenUrls.has(normalized.url)) {
        continue;
      }
      seenIds.add(normalized.id);
      seenUrls.add(normalized.url);
      deduped.push(normalized);
      if (deduped.length >= MAX_LOCAL_STICKERS) {
        break;
      }
    }
    window.localStorage.setItem(LOCAL_STICKERS_STORAGE_KEY, JSON.stringify(deduped));
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

function mergeStickerLists(primary: UserSticker[], secondary: UserSticker[]): UserSticker[] {
  const merged: UserSticker[] = [];
  const seenIds = new Set<string>();
  const seenUrls = new Set<string>();
  for (const item of [...primary, ...secondary]) {
    const normalized = normalizeStickerRecord(item);
    if (!normalized || seenIds.has(normalized.id) || seenUrls.has(normalized.url)) {
      continue;
    }
    seenIds.add(normalized.id);
    seenUrls.add(normalized.url);
    merged.push(normalized);
  }
  return merged.slice(0, MAX_LOCAL_STICKERS);
}

function buildAuthHeaders(
  token: string | null | undefined,
  extra?: Record<string, string>,
): Record<string, string> {
  const stickerClientId = getOrCreateStickerClientId();
  return {
    'X-Requested-With': 'XMLHttpRequest',
    ...(stickerClientId ? {'X-Sticker-Client-Id': stickerClientId} : {}),
    ...(token ? {Authorization: `Bearer ${token}`} : {}),
    ...(extra ?? {}),
  };
}

export function useTalkChat() {
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(false);
  const [isCheckingSession, setIsCheckingSession] = useState<boolean>(true);
  const [senderId, setSenderId] = useState<string>('');
  const [senderName, setSenderNameState] = useState<string>('');
  const [isGuest, setIsGuest] = useState<boolean>(false);
  const [isTester, setIsTester] = useState<boolean>(false);
  const [guestLimits, setGuestLimits] = useState<GuestLimitsStatus | null>(null);
  const [hasPassword, setHasPassword] = useState<boolean>(true);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [googleEmail, setGoogleEmail] = useState<string | null>(null);
  const [pendingGoogleSetup, setPendingGoogleSetup] = useState<PendingGoogleSetup | null>(null);
  const [pendingEmailChallenge, setPendingEmailChallenge] = useState<PendingEmailChallenge | null>(
    null,
  );
  const [isSubmittingAuth, setIsSubmittingAuth] = useState<boolean>(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [chats, setChats] = useState<ChatConversation[]>([DEFAULT_PUBLIC_CHAT]);
  const [draftChat, setDraftChat] = useState<ChatConversation | null>(null);
  const [activeChatId, setActiveChatId] = useState<string>('public');
  const [unreadByChatId, setUnreadByChatId] = useState<Record<string, number>>({});
  const [profiles, setProfiles] = useState<Record<string, string>>({});
  const [bios, setBios] = useState<Record<string, string>>({});
  const [guestUsers, setGuestUsers] = useState<Record<string, boolean>>({});
  const [verifiedBadges, setVerifiedBadges] = useState<Record<string, BadgeColor>>({
    admin: 'red',
    mats: 'blue',
    loek: 'blue',
  });
  const [blockedUsers, setBlockedUsers] = useState<string[]>([]);
  const [blockedByUsers, setBlockedByUsers] = useState<string[]>([]);
  const [blockedAccount, setBlockedAccount] = useState<BlockedAccountInfo | null>(null);
  const [reports, setReports] = useState<StoredReport[]>([]);
  const [adminUsers, setAdminUsers] = useState<AdminUserRecord[]>([]);
  const [knownUsers, setKnownUsers] = useState<UserSummary[]>([]);
  const [stickers, setStickers] = useState<UserSticker[]>(() => loadLocalStickers());
  const [rawMessages, setRawMessages] = useState<ChatMessage[]>([]);
  const [rawPendingMessages, setRawPendingMessages] = useState<ChatMessage[]>([]);
  const [pendingProgress, setPendingProgress] = useState<Record<string, number>>({});
  const [onlineCount, setOnlineCount] = useState<number>(0);
  const [isWsConnected, setIsWsConnected] = useState<boolean>(false);
  const [isHttpConnected, setIsHttpConnected] = useState<boolean>(false);
  const isConnected = isWsConnected || isHttpConnected;
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [notificationState, setNotificationState] = useState<NotificationState>(() =>
    getNotificationState(),
  );
  const [inAppNotification, setInAppNotification] = useState<InAppNotification | null>(null);
  const [myConnectionId, setMyConnectionId] = useState<string>('');
  const [callsByChatId, setCallsByChatId] = useState<Record<string, ActiveCallRoom>>({});
  const [typingByChatId, setTypingByChatId] = useState<Record<string, string[]>>({});
  const [firebaseBackupUid, setFirebaseBackupUid] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const backupCacheRef = useRef<BackupSyncCache | null>(null);
  const backupRestoredForUidRef = useRef<string | null>(null);
  const backupSyncTimerRef = useRef<number | null>(null);
  const backupReadyRef = useRef<boolean>(false);
  const typingExpiryTimersRef = useRef<Map<string, number>>(new Map());
  const callEventHandlersRef = useRef<CallEventHandlers>({});
  const reconnectTimerRef = useRef<number | null>(null);
  const wsConnectTimerRef = useRef<number | null>(null);
  const wsConnectStartedAtRef = useRef<number>(0);
  const httpFallbackTimerRef = useRef<number | null>(null);
  const isWsConnectedRef = useRef<boolean>(false);
  const pingTimerRef = useRef<number | null>(null);
  const pongTimeoutRef = useRef<number | null>(null);
  const lastServerMessageAtRef = useRef<number>(0);
  const lastSyncSeqRef = useRef<number>(0);
  const syncEpochRef = useRef<number>(0);
  const syncInFlightRef = useRef<Promise<void> | null>(null);
  const reconnectAttemptsRef = useRef<number>(0);
  const pendingRef = useRef<ChatMessage[]>([]);
  const rawMessagesRef = useRef<ChatMessage[]>([]);
  const authTokenRef = useRef<string | null>(authToken);
  const isAuthenticatedRef = useRef<boolean>(isAuthenticated);
  const senderIdRef = useRef<string>(senderId);
  const senderNameRef = useRef<string>(senderName);
  const isGuestRef = useRef<boolean>(isGuest);
  const guestLimitsRef = useRef<GuestLimitsStatus | null>(guestLimits);
  const blockedUsersRef = useRef<string[]>(blockedUsers);
  const frozenChatIdsRef = useRef<Set<string>>(new Set());
  const activeChatIdRef = useRef<string>(activeChatId);
  const chatsRef = useRef<ChatConversation[]>(chats);
  const draftChatRef = useRef<ChatConversation | null>(draftChat);
  const seenMessageIdsRef = useRef<Set<string>>(new Set());
  const sentFromThisTabRef = useRef<Set<string>>(new Set());
  const hardDeletedIdsRef = useRef<Set<string>>(new Set());
  const deletedChatIdsRef = useRef<Set<string>>(new Set());
  const pendingSendsRef = useRef<
    Map<
      string,
      {
        id: string;
        chatId: string;
        text: string;
        attachments: MediaAttachment[];
      }
    >
  >(new Map());
  const pendingSendTimersRef = useRef<Map<string, number>>(new Map());
  const pendingDeletesRef = useRef<
    Map<
      string,
      {
        messageId: string;
        previousMessage: ChatMessage | null;
        isHard: boolean;
        requestedAt: number;
      }
    >
  >(new Map());
  const pendingDeleteTimersRef = useRef<Map<string, number>>(new Map());
  const pendingEditsRef = useRef<
    Map<
      string,
      {
        messageId: string;
        text: string;
        attachments?: MediaAttachment[];
        previousMessage: ChatMessage | null;
        requestedAt: number;
      }
    >
  >(new Map());
  const pendingEditTimersRef = useRef<Map<string, number>>(new Map());
  const askedNotificationsThisSessionRef = useRef<boolean>(false);
  const inAppNotifTimerRef = useRef<number | null>(null);
  const unreadTabCountRef = useRef<number>(0);
  const lastSentReadAtByChatRef = useRef<Record<string, number>>({});
  const unmountedRef = useRef<boolean>(false);
  const hasHiddenRef = useRef<boolean>(false);
  const pendingPostAuthStickersRef = useRef<UserSticker[]>([]);
  const autoGuestPromiseRef = useRef<Promise<boolean> | null>(null);
  const ensureGuestSessionRef = useRef<(preferredName?: string) => Promise<boolean>>(
    async () => false,
  );
  const syncWithServerRef = useRef<() => Promise<void>>(async () => {});
  const flushPendingOpsRef = useRef<() => void>(() => {});

  const needsNamePrompt = !isCheckingSession && (!isAuthenticated || !senderName);

  const sendWsEvent = useCallback((payload: ClientWsEvent): boolean => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify(payload));
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }, []);

  const subscribeCallEvents = useCallback((handlers: CallEventHandlers) => {
    callEventHandlersRef.current = handlers;
    return () => {
      if (callEventHandlersRef.current === handlers) {
        callEventHandlersRef.current = {};
      }
    };
  }, []);

  pendingRef.current = rawPendingMessages;
  rawMessagesRef.current = rawMessages;
  authTokenRef.current = authToken;
  isAuthenticatedRef.current = isAuthenticated;
  senderIdRef.current = senderId;
  senderNameRef.current = senderName;
  isGuestRef.current = isGuest;
  guestLimitsRef.current = guestLimits;
  blockedUsersRef.current = blockedUsers;
  activeChatIdRef.current = activeChatId;
  chatsRef.current = chats;
  draftChatRef.current = draftChat;

  const clearAllTypingState = useCallback(() => {
    for (const timerId of typingExpiryTimersRef.current.values()) {
      window.clearTimeout(timerId);
    }
    typingExpiryTimersRef.current.clear();
    setTypingByChatId({});
  }, []);

  const updateTypingState = useCallback(
    (chatId: string, senderNameValue: string, isTyping: boolean) => {
      const cleanName = senderNameValue.trim();
      const lower = cleanName.toLowerCase();
      if (!chatId || !lower) {
        return;
      }
      const timerKey = `${chatId}\0${lower}`;
      const existingTimer = typingExpiryTimersRef.current.get(timerKey);
      if (existingTimer !== undefined) {
        window.clearTimeout(existingTimer);
        typingExpiryTimersRef.current.delete(timerKey);
      }

      if (isTyping) {
        const timeoutId = window.setTimeout(() => {
          typingExpiryTimersRef.current.delete(timerKey);
          setTypingByChatId((prev) => {
            const list = prev[chatId];
            if (!list || list.length === 0) {
              return prev;
            }
            const nextList = list.filter((n) => n.trim().toLowerCase() !== lower);
            if (nextList.length === list.length) {
              return prev;
            }
            const next = {...prev};
            if (nextList.length === 0) {
              delete next[chatId];
            } else {
              next[chatId] = nextList;
            }
            return next;
          });
        }, 6000);
        typingExpiryTimersRef.current.set(timerKey, timeoutId);

        setTypingByChatId((prev) => {
          const current = prev[chatId] ?? [];
          if (current.some((n) => n.trim().toLowerCase() === lower)) {
            return prev;
          }
          return {
            ...prev,
            [chatId]: [...current, cleanName],
          };
        });
      } else {
        setTypingByChatId((prev) => {
          const list = prev[chatId];
          if (!list || list.length === 0) {
            return prev;
          }
          const nextList = list.filter((n) => n.trim().toLowerCase() !== lower);
          if (nextList.length === list.length) {
            return prev;
          }
          const next = {...prev};
          if (nextList.length === 0) {
            delete next[chatId];
          } else {
            next[chatId] = nextList;
          }
          return next;
        });
      }
    },
    [],
  );

  const dismissInAppNotification = useCallback(() => {
    if (inAppNotifTimerRef.current !== null) {
      window.clearTimeout(inAppNotifTimerRef.current);
      inAppNotifTimerRef.current = null;
    }
    setInAppNotification(null);
  }, []);

  const selectChat = useCallback((chatId: string) => {
    if (draftChatRef.current && chatId !== draftChatRef.current.id) {
      draftChatRef.current = null;
      setDraftChat(null);
    }
    setActiveChatId(chatId);
    setUnreadByChatId((prev) => {
      if (!(chatId in prev)) {
        return prev;
      }
      const next = {...prev};
      delete next[chatId];
      return next;
    });
  }, []);

  const markChatAsRead = useCallback(
    (chatId: string, readAt?: number) => {
      if (!chatId || !isAuthenticatedRef.current || !senderNameRef.current) {
        return;
      }
      const myLower = senderNameRef.current.trim().toLowerCase();
      const targetAt = readAt ?? Date.now();
      const prevSent = lastSentReadAtByChatRef.current[chatId] ?? 0;
      if (targetAt <= prevSent) {
        return;
      }
      lastSentReadAtByChatRef.current[chatId] = targetAt;

      setChats((prev) =>
        prev.map((c) => {
          if (c.id !== chatId) {
            return c;
          }
          const current = c.readBy?.[myLower] ?? 0;
          if (targetAt <= current) {
            return c;
          }
          return {
            ...c,
            readBy: {
              ...(c.readBy ?? {}),
              [myLower]: targetAt,
            },
          };
        }),
      );

      sendWsEvent({
        type: 'chat:read',
        chatId,
        readAt: targetAt,
      });
    },
    [sendWsEvent],
  );

  const showInAppToast = useCallback(
    (msg: ChatMessage, chatTitle: string) => {
      if (inAppNotifTimerRef.current !== null) {
        window.clearTimeout(inAppNotifTimerRef.current);
      }
      setInAppNotification({
        id: `${msg.id}-${Date.now()}`,
        chatId: msg.chatId || 'public',
        chatTitle,
        senderName: msg.senderName,
        senderGuest: msg.senderGuest,
        body: formatMessageNotificationBody(msg),
      });
      inAppNotifTimerRef.current = window.setTimeout(() => {
        inAppNotifTimerRef.current = null;
        setInAppNotification(null);
      }, 4500);
    },
    [],
  );

  const clearPendingSendTimer = useCallback((id: string) => {
    const timer = pendingSendTimersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      pendingSendTimersRef.current.delete(id);
    }
  }, []);

  const clearPendingDeleteTimer = useCallback((id: string) => {
    const timer = pendingDeleteTimersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      pendingDeleteTimersRef.current.delete(id);
    }
  }, []);

  const clearPendingEditTimer = useCallback((id: string) => {
    const timer = pendingEditTimersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      pendingEditTimersRef.current.delete(id);
    }
  }, []);

  const clearAllPendingOpTimers = useCallback(() => {
    for (const timer of pendingSendTimersRef.current.values()) {
      window.clearTimeout(timer);
    }
    pendingSendTimersRef.current.clear();
    for (const timer of pendingDeleteTimersRef.current.values()) {
      window.clearTimeout(timer);
    }
    pendingDeleteTimersRef.current.clear();
    for (const timer of pendingEditTimersRef.current.values()) {
      window.clearTimeout(timer);
    }
    pendingEditTimersRef.current.clear();
  }, []);

  const confirmServerMessage = useCallback(
    (incoming: ChatMessage, syncSeq?: number) => {
      if (typeof syncSeq === 'number' && syncSeq > lastSyncSeqRef.current) {
        lastSyncSeqRef.current = syncSeq;
      }
      if (hardDeletedIdsRef.current.has(incoming.id)) {
        return;
      }
      const targetChatId = incoming.chatId || 'public';
      if (deletedChatIdsRef.current.has(targetChatId)) {
        return;
      }
      clearPendingSendTimer(incoming.id);
      pendingSendsRef.current.delete(incoming.id);
      if (incoming.clientId) {
        clearPendingSendTimer(incoming.clientId);
        pendingSendsRef.current.delete(incoming.clientId);
      }

      const pendingDelete = pendingDeletesRef.current.get(incoming.id);
      const pendingEdit = pendingEditsRef.current.get(incoming.id);

      setRawPendingMessages((prev) =>
        prev.filter(
          (m) =>
            m.id !== incoming.id &&
            (!incoming.clientId || (m.id !== incoming.clientId && m.clientId !== incoming.clientId)),
        ),
      );
      setPendingProgress((prev) => {
        if (!(incoming.id in prev) && !(incoming.clientId && incoming.clientId in prev)) {
          return prev;
        }
        const next = {...prev};
        delete next[incoming.id];
        if (incoming.clientId) {
          delete next[incoming.clientId];
        }
        return next;
      });

      if (pendingDelete?.isHard) {
        return;
      }

      let resolved = incoming;
      if (pendingDelete && !pendingDelete.isHard) {
        resolved = applyDeletedStateToMessage(
          incoming,
          incoming.deletedKind ?? 'text',
          incoming.deletedBy ?? senderNameRef.current,
        );
      } else if (pendingEdit && !incoming.deletedKind && !incoming.deletedBy) {
        resolved = {
          ...incoming,
          text: pendingEdit.text,
          attachments: pendingEdit.attachments ?? incoming.attachments,
        };
      }

      setRawMessages((prev) => normalizeAndCapMessages([...prev, resolved]));
      setChats((prev) =>
        prev.map((c) =>
          c.id === targetChatId
            ? {...c, lastMessageAt: Math.max(c.lastMessageAt ?? 0, resolved.createdAt)}
            : c,
        ),
      );
    },
    [clearPendingSendTimer],
  );

  const applyServerSnapshot = useCallback(
    (
      snapshot: {
        connectionId?: string;
        messages?: ChatMessage[];
        chats?: ChatConversation[];
        profiles?: Record<string, string>;
        bios?: Record<string, string>;
        verifiedBadges?: Record<string, BadgeColor>;
        guestUsers?: string[];
        blockedUsers?: string[];
        blockedByUsers?: string[];
        calls?: ActiveCallRoom[];
        onlineCount?: number;
        syncSeq?: number;
        deletedMessageIds?: string[];
        deletedChatIds?: string[];
        guestLimits?: GuestLimitsStatus;
      },
      options?: {isInit?: boolean},
    ) => {
      if (snapshot.connectionId) {
        setMyConnectionId(snapshot.connectionId);
      }
      if (typeof snapshot.onlineCount === 'number') {
        setOnlineCount(isAuthenticatedRef.current ? Math.max(1, snapshot.onlineCount) : snapshot.onlineCount);
      }
      if (snapshot.guestLimits) {
        guestLimitsRef.current = snapshot.guestLimits;
        setGuestLimits(snapshot.guestLimits);
      }
      if (snapshot.profiles) {
        setProfiles(snapshot.profiles);
      }
      if (snapshot.bios) {
        setBios(snapshot.bios);
      }
      if (snapshot.verifiedBadges) {
        setVerifiedBadges(snapshot.verifiedBadges);
      }
      if (Array.isArray(snapshot.blockedUsers)) {
        setBlockedUsers(snapshot.blockedUsers);
      }
      if (Array.isArray(snapshot.blockedByUsers)) {
        setBlockedByUsers(snapshot.blockedByUsers);
      }
      if (typeof snapshot.syncSeq === 'number') {
        lastSyncSeqRef.current = snapshot.syncSeq;
      }

      if (Array.isArray(snapshot.deletedMessageIds)) {
        for (const id of snapshot.deletedMessageIds) {
          if (id) {
            hardDeletedIdsRef.current.add(id);
            clearPendingSendTimer(id);
            pendingSendsRef.current.delete(id);
            clearPendingDeleteTimer(id);
            pendingDeletesRef.current.delete(id);
            clearPendingEditTimer(id);
            pendingEditsRef.current.delete(id);
          }
        }
      }
      if (Array.isArray(snapshot.deletedChatIds)) {
        for (const cid of snapshot.deletedChatIds) {
          if (cid && cid !== 'public') {
            deletedChatIdsRef.current.add(cid);
          }
        }
      }

      const rawSnapshotChats =
        Array.isArray(snapshot.chats) && snapshot.chats.length > 0
          ? snapshot.chats
          : [DEFAULT_PUBLIC_CHAT];
      const nextChatsMap = new Map<string, ChatConversation>();
      for (const c of rawSnapshotChats) {
        if (!c || !c.id) continue;
        if (c.id !== 'public' && deletedChatIdsRef.current.has(c.id)) continue;
        nextChatsMap.set(c.id, c);
      }
      if (!nextChatsMap.has('public')) {
        nextChatsMap.set('public', DEFAULT_PUBLIC_CHAT);
      }
      const nextChats = Array.from(nextChatsMap.values());
      setChats(nextChats);

      if (draftChatRef.current && nextChatsMap.has(draftChatRef.current.id)) {
        draftChatRef.current = null;
        setDraftChat(null);
      }
      if (
        activeChatIdRef.current !== 'public' &&
        deletedChatIdsRef.current.has(activeChatIdRef.current)
      ) {
        setActiveChatId('public');
      }

      if (Array.isArray(snapshot.calls)) {
        const nextCalls: Record<string, ActiveCallRoom> = {};
        for (const c of snapshot.calls) {
          if (!deletedChatIdsRef.current.has(c.chatId)) {
            nextCalls[c.chatId] = c;
          }
        }
        setCallsByChatId(nextCalls);
      }

      const rawIncomingMessages = Array.isArray(snapshot.messages) ? snapshot.messages : [];
      const nextGuests: Record<string, boolean> = {};
      for (const g of snapshot.guestUsers || []) {
        const lower = g.trim().toLowerCase();
        if (lower) nextGuests[lower] = true;
      }
      for (const c of nextChats) {
        for (const gp of c.guestParticipants || []) {
          const lower = gp.trim().toLowerCase();
          if (lower) nextGuests[lower] = true;
        }
      }

      const confirmedIdSet = new Set<string>();
      const confirmedClientIdSet = new Set<string>();
      const reconciledMessages: ChatMessage[] = [];
      for (const m of rawIncomingMessages) {
        if (!m || !m.id) continue;
        const cId = m.chatId || 'public';
        if (hardDeletedIdsRef.current.has(m.id) || deletedChatIdsRef.current.has(cId)) {
          continue;
        }
        confirmedIdSet.add(m.id);
        if (m.clientId) {
          confirmedClientIdSet.add(m.clientId);
        }
        seenMessageIdsRef.current.add(m.id);
        if (m.senderGuest && m.senderName) {
          nextGuests[m.senderName.trim().toLowerCase()] = true;
        }

        // If server already reflects deletion, drop any stale local pending delete/edit
        const pendingDel = pendingDeletesRef.current.get(m.id);
        const pendingEdit = pendingEditsRef.current.get(m.id);
        if (m.deletedBy || m.deletedKind) {
          if (pendingEdit) {
            clearPendingEditTimer(m.id);
            pendingEditsRef.current.delete(m.id);
          }
          if (pendingDel && !pendingDel.isHard) {
            clearPendingDeleteTimer(m.id);
            pendingDeletesRef.current.delete(m.id);
          }
          if (pendingDel?.isHard) {
            continue;
          }
          reconciledMessages.push(applyDeletedStateToMessage(m));
          continue;
        }

        if (pendingDel && !pendingDel.isHard) {
          reconciledMessages.push(
            applyDeletedStateToMessage(m, m.deletedKind ?? 'text', senderNameRef.current),
          );
          continue;
        }
        if (pendingDel?.isHard) {
          continue;
        }
        if (pendingEdit) {
          reconciledMessages.push({
            ...m,
            text: pendingEdit.text,
            attachments: pendingEdit.attachments ?? m.attachments,
          });
          continue;
        }
        reconciledMessages.push(m);
      }

      if (isGuestRef.current && senderNameRef.current) {
        nextGuests[senderNameRef.current.trim().toLowerCase()] = true;
      }
      setGuestUsers(nextGuests);

      const finalMessages = normalizeAndCapMessages(reconciledMessages);
      preloadMessagesImages(finalMessages);
      setRawMessages(finalMessages);

      // Reconcile pending sends: drop only those confirmed on server or hard-deleted/in deleted chat
      setRawPendingMessages((prev) =>
        prev.filter((p) => {
          const pChatId = p.chatId || 'public';
          const isConfirmed =
            confirmedIdSet.has(p.id) || (Boolean(p.clientId) && confirmedClientIdSet.has(p.clientId));
          const isGone =
            hardDeletedIdsRef.current.has(p.id) || deletedChatIdsRef.current.has(pChatId);
          if (isConfirmed || isGone) {
            clearPendingSendTimer(p.id);
            pendingSendsRef.current.delete(p.id);
            return false;
          }
          return true;
        }),
      );
      setPendingProgress((prev) => {
        let changed = false;
        const next = {...prev};
        for (const id of Object.keys(next)) {
          if (confirmedIdSet.has(id) || hardDeletedIdsRef.current.has(id)) {
            delete next[id];
            changed = true;
          }
        }
        return changed ? next : prev;
      });

      const myLowerInit = senderNameRef.current.trim().toLowerCase();
      const initialUnread: Record<string, number> = {};
      if (myLowerInit) {
        const chatById = new Map(nextChats.map((c) => [c.id, c]));
        for (const m of finalMessages) {
          const cId = m.chatId || 'public';
          if (cId === activeChatIdRef.current || m.callEvent || m.deletedKind || m.deletedBy) {
            continue;
          }
          if (m.senderName.trim().toLowerCase() === myLowerInit) {
            continue;
          }
          const chatObj = chatById.get(cId);
          if (!chatObj) {
            continue;
          }
          const myReadAt = chatObj.readBy?.[myLowerInit];
          if (chatObj.type === 'public' && (!isPublicChatNotificationsEnabled() || typeof myReadAt !== 'number')) {
            continue;
          }
          if (m.createdAt > (myReadAt ?? 0)) {
            initialUnread[cId] = (initialUnread[cId] ?? 0) + 1;
          }
        }
      }
      setUnreadByChatId(initialUnread);
      if (options?.isInit) {
        clearAllTypingState();
        setIsLoading(false);
      }
    },
    [clearAllTypingState, clearPendingDeleteTimer, clearPendingEditTimer, clearPendingSendTimer],
  );

  const syncWithServer = useCallback(async () => {
    if (!isAuthenticatedRef.current) {
      return;
    }
    if (syncInFlightRef.current) {
      return syncInFlightRef.current;
    }
    const epochAtStart = syncEpochRef.current;
    const run = (async () => {
      try {
        const res = await fetch('/api/sync', {
          credentials: 'include',
          cache: 'no-store',
          headers: buildAuthHeaders(authTokenRef.current ?? inMemoryAuthToken),
        });
        if (!res.ok || unmountedRef.current || !isAuthenticatedRef.current) {
          return;
        }
        const data = (await res.json()) as {
          chats?: ChatConversation[];
          messages?: ChatMessage[];
          profiles?: Record<string, string>;
          verifiedBadges?: Record<string, BadgeColor>;
          guestUsers?: string[];
          blockedUsers?: string[];
          blockedByUsers?: string[];
          calls?: ActiveCallRoom[];
          onlineCount?: number;
          syncSeq?: number;
          deletedMessageIds?: string[];
          deletedChatIds?: string[];
          guestLimits?: GuestLimitsStatus;
        };
        // Ignore stale HTTP response if a newer WS init/sync already completed after this started
        if (epochAtStart < syncEpochRef.current) {
          setIsHttpConnected(true);
          return;
        }
        setIsHttpConnected(true);
        setIsLoading(false);
        applyServerSnapshot(data);
      } catch {
        if (!isWsConnectedRef.current) {
          setIsHttpConnected(false);
        }
        // Silent retry on next reconnect / focus / ping drift
      } finally {
        syncInFlightRef.current = null;
      }
    })();
    syncInFlightRef.current = run;
    return run;
  }, [applyServerSnapshot]);
  syncWithServerRef.current = syncWithServer;

  const sendMessageViaHttp = useCallback(
    async (payload: {id: string; chatId: string; text: string; attachments: MediaAttachment[]}) => {
      if (!isAuthenticatedRef.current || !pendingSendsRef.current.has(payload.id)) {
        return;
      }
      try {
        const res = await fetch('/api/messages', {
          method: 'POST',
          credentials: 'include',
          headers: buildAuthHeaders(authTokenRef.current ?? inMemoryAuthToken, {
            'Content-Type': 'application/json',
          }),
          body: JSON.stringify(payload),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          message?: ChatMessage;
          syncSeq?: number;
          error?: string;
          rejected?: boolean;
          alreadyDeleted?: boolean;
          guestLimits?: GuestLimitsStatus;
        };
        if (res.ok && data.message) {
          confirmServerMessage(data.message, data.syncSeq);
          return;
        }
        if (data.alreadyDeleted) {
          hardDeletedIdsRef.current.add(payload.id);
          pendingSendsRef.current.delete(payload.id);
          clearPendingSendTimer(payload.id);
          setRawPendingMessages((prev) => prev.filter((m) => m.id !== payload.id));
          setRawMessages((prev) => prev.filter((m) => m.id !== payload.id));
          return;
        }
        if (data.rejected || (res.status >= 400 && res.status < 500 && res.status !== 401 && res.status !== 408)) {
          pendingSendsRef.current.delete(payload.id);
          clearPendingSendTimer(payload.id);
          setRawPendingMessages((prev) => prev.filter((m) => m.id !== payload.id));
          if (data.guestLimits) {
            guestLimitsRef.current = data.guestLimits;
            setGuestLimits(data.guestLimits);
          }
          if (data.error) {
            setErrorMessage(translateServerMessage(data.error));
          }
        }
      } catch {
        // Leave in pendingSendsRef so next reconnect/flush retries cleanly
      }
    },
    [clearPendingSendTimer, confirmServerMessage],
  );

  const dispatchSendWithFallback = useCallback(
    (payload: {id: string; chatId: string; text: string; attachments: MediaAttachment[]}) => {
      pendingSendsRef.current.set(payload.id, payload);
      clearPendingSendTimer(payload.id);
      const sent = sendWsEvent({
        type: 'message:send',
        id: payload.id,
        chatId: payload.chatId,
        senderId: senderIdRef.current,
        senderName: senderNameRef.current,
        text: payload.text,
        attachments: payload.attachments,
      });
      if (!sent) {
        void sendMessageViaHttp(payload);
        return;
      }
      const timer = window.setTimeout(() => {
        pendingSendTimersRef.current.delete(payload.id);
        if (pendingSendsRef.current.has(payload.id)) {
          void sendMessageViaHttp(payload);
        }
      }, 2500);
      pendingSendTimersRef.current.set(payload.id, timer);
    },
    [clearPendingSendTimer, sendMessageViaHttp, sendWsEvent],
  );

  const deleteMessageViaHttp = useCallback(
    async (messageId: string) => {
      if (!isAuthenticatedRef.current) {
        return;
      }
      try {
        const res = await fetch(`/api/messages/${encodeURIComponent(messageId)}`, {
          method: 'DELETE',
          credentials: 'include',
          headers: buildAuthHeaders(authTokenRef.current ?? inMemoryAuthToken),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          hard?: boolean;
          deletedKind?: ChatMessage['deletedKind'];
          deletedBy?: string;
          syncSeq?: number;
          error?: string;
        };
        clearPendingDeleteTimer(messageId);
        if (res.ok) {
          const pendingDel = pendingDeletesRef.current.get(messageId);
          pendingDeletesRef.current.delete(messageId);
          if (typeof data.syncSeq === 'number' && data.syncSeq > lastSyncSeqRef.current) {
            lastSyncSeqRef.current = data.syncSeq;
          }
          if (data.hard) {
            hardDeletedIdsRef.current.add(messageId);
            setRawMessages((prev) => prev.filter((m) => m.id !== messageId));
            setRawPendingMessages((prev) => prev.filter((m) => m.id !== messageId));
          } else {
            setRawMessages((prev) => {
              const exists = prev.some((m) => m.id === messageId);
              if (exists) {
                return prev.map((m) =>
                  m.id === messageId
                    ? applyDeletedStateToMessage(m, data.deletedKind, data.deletedBy)
                    : m,
                );
              }
              if (pendingDel?.previousMessage) {
                return normalizeAndCapMessages([
                  ...prev,
                  applyDeletedStateToMessage(
                    pendingDel.previousMessage,
                    data.deletedKind,
                    data.deletedBy,
                  ),
                ]);
              }
              return prev;
            });
          }
          return;
        }
        if (res.status >= 400 && res.status < 500 && res.status !== 401 && res.status !== 408) {
          const pending = pendingDeletesRef.current.get(messageId);
          pendingDeletesRef.current.delete(messageId);
          if (pending?.previousMessage) {
            setRawMessages((prev) =>
              normalizeAndCapMessages([
                ...prev.filter((m) => m.id !== messageId),
                pending.previousMessage!,
              ]),
            );
          }
          if (data.error) {
            setErrorMessage(translateServerMessage(data.error));
          }
        }
      } catch {
        // Keep in pendingDeletesRef for reconnect retry
      }
    },
    [clearPendingDeleteTimer],
  );

  const editMessageViaHttp = useCallback(
    async (messageId: string, text: string, attachments?: MediaAttachment[]): Promise<boolean> => {
      if (!isAuthenticatedRef.current) {
        return false;
      }
      try {
        const res = await fetch(`/api/messages/${encodeURIComponent(messageId)}`, {
          method: 'PATCH',
          credentials: 'include',
          headers: buildAuthHeaders(authTokenRef.current ?? inMemoryAuthToken, {
            'Content-Type': 'application/json',
          }),
          body: JSON.stringify({
            text,
            ...(attachments !== undefined ? {attachments} : {}),
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          message?: ChatMessage;
          syncSeq?: number;
          error?: string;
        };
        clearPendingEditTimer(messageId);
        if (res.ok && data.message) {
          pendingEditsRef.current.delete(messageId);
          if (typeof data.syncSeq === 'number' && data.syncSeq > lastSyncSeqRef.current) {
            lastSyncSeqRef.current = data.syncSeq;
          }
          setRawMessages((prev) =>
            normalizeAndCapMessages(prev.map((m) => (m.id === messageId ? data.message! : m))),
          );
          return true;
        }
        if (res.status >= 400 && res.status < 500 && res.status !== 401 && res.status !== 408) {
          const pending = pendingEditsRef.current.get(messageId);
          pendingEditsRef.current.delete(messageId);
          if (pending?.previousMessage) {
            setRawMessages((prev) =>
              normalizeAndCapMessages(
                prev.map((m) => (m.id === messageId ? pending.previousMessage! : m)),
              ),
            );
          }
          if (data.error) {
            setErrorMessage(translateServerMessage(data.error));
          }
          return false;
        }
        return true;
      } catch {
        return true;
      }
    },
    [clearPendingEditTimer],
  );

  const flushPendingOps = useCallback(() => {
    if (!isAuthenticatedRef.current) {
      return;
    }
    for (const payload of pendingSendsRef.current.values()) {
      dispatchSendWithFallback(payload);
    }
    for (const del of pendingDeletesRef.current.values()) {
      const sent = sendWsEvent({
        type: 'message:delete',
        messageId: del.messageId,
        senderId: senderIdRef.current,
      });
      if (!sent) {
        void deleteMessageViaHttp(del.messageId);
      }
    }
    for (const ed of pendingEditsRef.current.values()) {
      const sent = sendWsEvent({
        type: 'message:edit',
        messageId: ed.messageId,
        senderId: senderIdRef.current,
        text: ed.text,
        ...(ed.attachments !== undefined ? {attachments: ed.attachments} : {}),
      });
      if (!sent) {
        void editMessageViaHttp(ed.messageId, ed.text, ed.attachments);
      }
    }
  }, [deleteMessageViaHttp, dispatchSendWithFallback, editMessageViaHttp, sendWsEvent]);
  flushPendingOpsRef.current = flushPendingOps;

  const resetSessionClientState = useCallback(() => {
    clearAllPendingOpTimers();
    if (backupSyncTimerRef.current !== null) {
      window.clearTimeout(backupSyncTimerRef.current);
      backupSyncTimerRef.current = null;
    }
    backupCacheRef.current = null;
    backupRestoredForUidRef.current = null;
    backupReadyRef.current = false;
    pendingSendsRef.current.clear();
    pendingDeletesRef.current.clear();
    pendingEditsRef.current.clear();
    hardDeletedIdsRef.current.clear();
    deletedChatIdsRef.current.clear();
    lastSyncSeqRef.current = 0;
    syncEpochRef.current += 1;
    setInMemoryAuthToken(null);
    authTokenRef.current = null;
    setAuthToken(null);
    if (httpFallbackTimerRef.current !== null) {
      window.clearInterval(httpFallbackTimerRef.current);
      httpFallbackTimerRef.current = null;
    }
    setIsHttpConnected(false);
    isAuthenticatedRef.current = false;
    setIsAuthenticated(false);
    senderIdRef.current = '';
    setSenderId('');
    senderNameRef.current = '';
    setSenderNameState('');
    isGuestRef.current = false;
    setIsGuest(false);
    setIsTester(false);
    guestLimitsRef.current = null;
    setGuestLimits(null);
    setGuestUsers({});
    setHasPassword(true);
    setUserEmail(null);
    setGoogleEmail(null);
    setPendingGoogleSetup(null);
    setPendingEmailChallenge(null);
    setDraftChat(null);
    setChats([DEFAULT_PUBLIC_CHAT]);
    setActiveChatId('public');
    setUnreadByChatId({});
    setBlockedUsers([]);
    setBlockedByUsers([]);
    setReports([]);
    setAdminUsers([]);
    setKnownUsers([]);
    setStickers(loadLocalStickers());
    setRawMessages([]);
    setRawPendingMessages([]);
    setCallsByChatId({});
    clearAllTypingState();
    seenMessageIdsRef.current.clear();
  }, [clearAllPendingOpTimers, clearAllTypingState]);

  const refreshStickers = useCallback(
    async (tokenOverride?: string | null, persistLocalOverride?: boolean) => {
      const token = tokenOverride ?? authTokenRef.current ?? inMemoryAuthToken;
      const persistLocally =
        persistLocalOverride ?? (!isAuthenticatedRef.current || isGuestRef.current);
      try {
        const res = await fetch('/api/stickers', {
          credentials: 'include',
          headers: buildAuthHeaders(token),
        });
        if (!res.ok) {
          if (persistLocally) {
            setStickers(loadLocalStickers());
          }
          return;
        }
        const data = (await res.json()) as {stickers?: UserSticker[]};
        if (Array.isArray(data.stickers)) {
          if (persistLocally) {
            const merged = mergeStickerLists(data.stickers, loadLocalStickers());
            saveLocalStickers(merged);
            setStickers(merged);
          } else {
            setStickers(data.stickers);
          }
        } else if (persistLocally) {
          setStickers(loadLocalStickers());
        }
      } catch {
        if (persistLocally) {
          setStickers(loadLocalStickers());
        }
      }
    },
    [],
  );

  const refreshKnownUsers = useCallback(async (tokenOverride?: string | null) => {
    const token = tokenOverride ?? authTokenRef.current ?? inMemoryAuthToken;
    try {
      const res = await fetch('/api/users', {
        credentials: 'include',
        headers: buildAuthHeaders(token),
      });
      if (!res.ok) {
        return;
      }
      const data = (await res.json()) as {users?: UserSummary[]};
      if (Array.isArray(data.users)) {
        setKnownUsers(data.users);
      }
    } catch {
      // Ignore transient user fetch errors
    }
  }, []);

  const completeClientLogin = useCallback(
    (payload: AuthApiSuccess) => {
      const guestFlag = Boolean(payload.isGuest);
      setInMemoryAuthToken(payload.token || null);
      authTokenRef.current = payload.token || null;
      setAuthToken(payload.token || null);
      isAuthenticatedRef.current = true;
      setIsAuthenticated(true);
      setIsCheckingSession(false);
      senderIdRef.current = payload.senderId;
      setSenderId(payload.senderId);
      senderNameRef.current = payload.username;
      setSenderNameState(payload.username);
      const previousSenderId = senderIdRef.current;
      isGuestRef.current = guestFlag;
      setIsGuest(guestFlag);
      setIsTester(!guestFlag && Boolean(payload.isTester));
      if (previousSenderId && previousSenderId !== payload.senderId) {
        setReports([]);
        setAdminUsers([]);
        setUnblockRequests([]);
      }
      const nextLimits = guestFlag ? (payload.guestLimits ?? null) : null;
      guestLimitsRef.current = nextLimits;
      setGuestLimits(nextLimits);
      setHasPassword(guestFlag ? false : payload.hasPassword !== false);
      setUserEmail(guestFlag ? null : (payload.email ?? payload.googleEmail ?? null));
      setGoogleEmail(guestFlag ? null : payload.googleEmail ?? null);
      setPendingGoogleSetup(null);
      setPendingEmailChallenge(null);
      setBlockedAccount(null);
      setBlockedUsers(Array.isArray(payload.blockedUsers) ? payload.blockedUsers : []);
      setBlockedByUsers(Array.isArray(payload.blockedByUsers) ? payload.blockedByUsers : []);
      if (guestFlag && payload.username) {
        setGuestUsers((prev) => ({
          ...prev,
          [payload.username.trim().toLowerCase()]: true,
        }));
      }
      if (payload.avatarUrl) {
        setProfiles((prev) => ({
          ...prev,
          [payload.username.trim().toLowerCase()]: payload.avatarUrl!,
        }));
      }
      if (!guestFlag && payload.bio !== undefined) {
        const lower = payload.username.trim().toLowerCase();
        setBios((prev) => {
          const next = {...prev};
          if (payload.bio && payload.bio.trim()) {
            next[lower] = payload.bio.trim();
          } else {
            delete next[lower];
          }
          return next;
        });
      }
      if (!guestFlag && payload.verifiedColor) {
        setVerifiedBadges((prev) => ({
          ...prev,
          [payload.username.trim().toLowerCase()]: payload.verifiedColor!,
        }));
      }
      setIsHttpConnected(true);
      if (payload.token) {
        sendWsEvent({type: 'auth:session', token: payload.token});
      }
      void syncWithServerRef.current();
      void refreshStickers(payload.token, guestFlag);
      void refreshKnownUsers(payload.token);
    },
    [refreshKnownUsers, refreshStickers, sendWsEvent],
  );

  // Track verified Firebase Auth session so Google-linked users keep chat backups across updates
  useEffect(() => {
    return subscribeFirebaseAuth((user) => {
      if (user && user.emailVerified) {
        setFirebaseBackupUid(user.uid);
      } else {
        setFirebaseBackupUid(null);
        backupCacheRef.current = null;
        backupRestoredForUidRef.current = null;
        backupReadyRef.current = false;
      }
    });
  }, []);

  // Restore backed-up chats from Firestore once per session after server connection
  useEffect(() => {
    if (!isAuthenticated || isGuest || !isConnected || !firebaseBackupUid) {
      return;
    }
    if (backupRestoredForUidRef.current === firebaseBackupUid) {
      return;
    }
    backupRestoredForUidRef.current = firebaseBackupUid;
    backupReadyRef.current = false;
    const cache = createBackupSyncCache(firebaseBackupUid);
    backupCacheRef.current = cache;

    let cancelled = false;
    const restore = async () => {
      try {
        const restored = await loadChatsBackupFromFirestore();
        if (cancelled || !restored) {
          return;
        }
        if (restored.chats.length > 0 || restored.messages.length > 0) {
          seedBackupCacheFromRestored(cache, restored);
          const RESTORE_CHUNK_SIZE = 1500;
          if (restored.messages.length <= RESTORE_CHUNK_SIZE) {
            await fetch('/api/chats/restore-from-backup', {
              method: 'POST',
              credentials: 'include',
              headers: buildAuthHeaders(authTokenRef.current ?? inMemoryAuthToken, {
                'Content-Type': 'application/json',
              }),
              body: JSON.stringify({
                chats: restored.chats,
                messages: restored.messages,
              }),
            }).catch(() => {});
          } else {
            for (let offset = 0; offset < restored.messages.length; offset += RESTORE_CHUNK_SIZE) {
              if (cancelled) {
                break;
              }
              const chunkPayload = {
                chats: offset === 0 ? restored.chats : [],
                messages: restored.messages.slice(offset, offset + RESTORE_CHUNK_SIZE),
              };
              await fetch('/api/chats/restore-from-backup', {
                method: 'POST',
                credentials: 'include',
                headers: buildAuthHeaders(authTokenRef.current ?? inMemoryAuthToken, {
                  'Content-Type': 'application/json',
                }),
                body: JSON.stringify(chunkPayload),
              }).catch(() => {});
            }
          }
        }
      } catch {
        // Backup restore failure must never interrupt live chat usage.
      } finally {
        if (!cancelled) {
          backupReadyRef.current = true;
          if (backupSyncTimerRef.current !== null) {
            window.clearTimeout(backupSyncTimerRef.current);
          }
          backupSyncTimerRef.current = window.setTimeout(() => {
            backupSyncTimerRef.current = null;
            if (backupCacheRef.current && backupReadyRef.current) {
              void syncChatsBackupToFirestore(
                backupCacheRef.current,
                chatsRef.current,
                rawMessagesRef.current,
              ).catch(() => {});
            }
          }, 1800);
        }
      }
    };
    void restore();

    return () => {
      cancelled = true;
    };
  }, [firebaseBackupUid, isAuthenticated, isConnected, isGuest]);

  // Debounced incremental backup to Firestore for confirmed persistent chats and messages
  useEffect(() => {
    if (!isAuthenticated || isGuest || !firebaseBackupUid || !backupReadyRef.current) {
      return;
    }
    if (backupSyncTimerRef.current !== null) {
      window.clearTimeout(backupSyncTimerRef.current);
    }
    backupSyncTimerRef.current = window.setTimeout(() => {
      backupSyncTimerRef.current = null;
      const runSync = async () => {
        if (!backupCacheRef.current || backupCacheRef.current.uid !== firebaseBackupUid) {
          return;
        }
        await syncChatsBackupToFirestore(
          backupCacheRef.current,
          chats,
          rawMessages,
        );
      };
      void runSync().catch(() => {});
    }, 1800);

    return () => {
      if (backupSyncTimerRef.current !== null) {
        window.clearTimeout(backupSyncTimerRef.current);
        backupSyncTimerRef.current = null;
      }
    };
  }, [chats, firebaseBackupUid, isAuthenticated, isGuest, rawMessages]);

  // Restore existing HTTP-only session on mount
  useEffect(() => {
    let active = true;
    const checkSession = async () => {
      try {
        const res = await fetch('/api/auth/me', {
          credentials: 'include',
          headers: buildAuthHeaders(null),
        });
        if (!active) {
          return;
        }
        if (res.ok) {
          const data = (await res.json()) as AuthApiSuccess & {authenticated?: boolean};
          if (data.authenticated === false || !data.username) {
            isAuthenticatedRef.current = false;
            isGuestRef.current = false;
            setIsAuthenticated(false);
            if (data.isBlocked) {
              setBlockedAccount({
                username: data.username || '',
                suspendedUntil: data.suspendedUntil ?? null,
              });
            }
            void refreshStickers(null, true);
            return;
          }
          setBlockedAccount(null);
          const guestFlag = Boolean(data.isGuest);
          const restoredToken = data.token || null;
          if (restoredToken) {
            setInMemoryAuthToken(restoredToken);
            authTokenRef.current = restoredToken;
            setAuthToken(restoredToken);
          }
          isAuthenticatedRef.current = true;
          setIsAuthenticated(true);
          senderIdRef.current = data.senderId;
          setSenderId(data.senderId);
          senderNameRef.current = data.username;
          setSenderNameState(data.username);
          isGuestRef.current = guestFlag;
          setIsGuest(guestFlag);
          setIsTester(!guestFlag && Boolean(data.isTester));
          const nextLimits = guestFlag ? (data.guestLimits ?? null) : null;
          guestLimitsRef.current = nextLimits;
          setGuestLimits(nextLimits);
          setHasPassword(guestFlag ? false : data.hasPassword !== false);
          setUserEmail(guestFlag ? null : (data.email ?? data.googleEmail ?? null));
          setGoogleEmail(guestFlag ? null : data.googleEmail ?? null);
          setBlockedUsers(Array.isArray(data.blockedUsers) ? data.blockedUsers : []);
          setBlockedByUsers(Array.isArray(data.blockedByUsers) ? data.blockedByUsers : []);
          if (data.avatarUrl) {
            setProfiles((prev) => ({
              ...prev,
              [data.username.trim().toLowerCase()]: data.avatarUrl!,
            }));
          }
          if (!guestFlag && data.bio !== undefined) {
            const lower = data.username.trim().toLowerCase();
            setBios((prev) => {
              const next = {...prev};
              if (data.bio && data.bio.trim()) {
                next[lower] = data.bio.trim();
              } else {
                delete next[lower];
              }
              return next;
            });
          }
          if (!guestFlag && data.verifiedColor) {
            setVerifiedBadges((prev) => ({
              ...prev,
              [data.username.trim().toLowerCase()]: data.verifiedColor!,
            }));
          }
          if (typeof data.onlineCount === 'number') {
            setOnlineCount(Math.max(1, data.onlineCount));
          }
          setIsHttpConnected(true);
          void syncWithServerRef.current();
          void refreshStickers(restoredToken, guestFlag);
          void refreshKnownUsers(restoredToken);
        } else {
          isAuthenticatedRef.current = false;
          isGuestRef.current = false;
          setIsAuthenticated(false);
          void refreshStickers(null, true);
        }
      } catch {
        if (active) {
          isAuthenticatedRef.current = false;
          isGuestRef.current = false;
          setIsAuthenticated(false);
          void refreshStickers(null, true);
        }
      } finally {
        if (active) {
          setIsCheckingSession(false);
        }
      }
    };
    void checkSession();
    return () => {
      active = false;
    };
  }, [refreshKnownUsers, refreshStickers]);

  // Tab visibility / unread badge reset
  useEffect(() => {
    const resetTitle = () => {
      unreadTabCountRef.current = 0;
      document.title = 'Opentalk';
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        resetTitle();
      }
    };
    window.addEventListener('focus', resetTitle);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('focus', resetTitle);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  // Refresh notification permission state on focus
  useEffect(() => {
    const syncNotif = () => {
      setNotificationState(getNotificationState());
    };
    window.addEventListener('focus', syncNotif);
    return () => window.removeEventListener('focus', syncNotif);
  }, []);

  // Immediately clear any unread badge or toast for the public chat when muted
  useEffect(() => {
    const clearPublicIfMuted = () => {
      if (isPublicChatNotificationsEnabled()) {
        return;
      }
      setUnreadByChatId((prev) => {
        if (!('public' in prev)) {
          return prev;
        }
        const next = {...prev};
        delete next.public;
        return next;
      });
      setInAppNotification((prev) => (prev && prev.chatId === 'public' ? null : prev));
    };
    const handleStorage = (e: StorageEvent) => {
      if (e.key === PUBLIC_CHAT_NOTIF_KEY) {
        clearPublicIfMuted();
      }
    };
    window.addEventListener(PUBLIC_CHAT_NOTIF_EVENT, clearPublicIfMuted);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(PUBLIC_CHAT_NOTIF_EVENT, clearPublicIfMuted);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  const ensureNotificationsRequested = useCallback(() => {
    if (askedNotificationsThisSessionRef.current || !isNotificationSupported()) {
      return;
    }
    if (Notification.permission === 'default') {
      askedNotificationsThisSessionRef.current = true;
      void requestNotificationPermission().then((perm) => {
        setNotificationState(getNotificationState());
        if (perm === 'granted') {
          showNotificationsEnabledConfirmation();
        }
      });
    }
  }, []);

  const toggleNotifications = useCallback(async () => {
    if (!isNotificationSupported()) {
      return;
    }
    const current = getNotificationState();
    if (current.permission === 'granted') {
      const nextEnabled = !current.enabled;
      setStoredEnabledPreference(nextEnabled);
      setNotificationState(getNotificationState());
      if (nextEnabled) {
        showNotificationsEnabledConfirmation();
      }
      return;
    }
    if (current.permission === 'default') {
      const perm = await requestNotificationPermission();
      setNotificationState(getNotificationState());
      if (perm === 'granted') {
        showNotificationsEnabledConfirmation();
      }
    }
  }, []);

  // WebSocket lifecycle + stale-socket watchdog + online/visibility resync
  useEffect(() => {
    unmountedRef.current = false;

    const clearHeartbeatTimers = () => {
      if (pingTimerRef.current !== null) {
        window.clearInterval(pingTimerRef.current);
        pingTimerRef.current = null;
      }
      if (pongTimeoutRef.current !== null) {
        window.clearTimeout(pongTimeoutRef.current);
        pongTimeoutRef.current = null;
      }
    };

    const clearConnectTimer = () => {
      if (wsConnectTimerRef.current !== null) {
        window.clearTimeout(wsConnectTimerRef.current);
        wsConnectTimerRef.current = null;
      }
    };

    const stopHttpFallbackPoll = () => {
      if (httpFallbackTimerRef.current !== null) {
        window.clearInterval(httpFallbackTimerRef.current);
        httpFallbackTimerRef.current = null;
      }
    };

    const startHttpFallbackPoll = () => {
      if (httpFallbackTimerRef.current !== null || unmountedRef.current) {
        return;
      }
      httpFallbackTimerRef.current = window.setInterval(() => {
        if (
          unmountedRef.current ||
          isWsConnectedRef.current ||
          !isAuthenticatedRef.current ||
          document.visibilityState === 'hidden'
        ) {
          return;
        }
        void syncWithServerRef.current();
      }, 3000);
    };

    const connect = () => {
      if (unmountedRef.current) {
        return;
      }
      if (
        wsRef.current &&
        (wsRef.current.readyState === WebSocket.OPEN ||
          wsRef.current.readyState === WebSocket.CONNECTING)
      ) {
        return;
      }
      clearConnectTimer();
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/ws`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;
      wsConnectStartedAtRef.current = Date.now();

      // Abort stalled upgrade handshakes quickly so the UI never hangs on "Connecting..."
      wsConnectTimerRef.current = window.setTimeout(() => {
        wsConnectTimerRef.current = null;
        if (wsRef.current === ws && ws.readyState === WebSocket.CONNECTING) {
          try {
            ws.close();
          } catch {
            // ignore
          }
        }
      }, 4000);

      ws.onopen = () => {
        clearConnectTimer();
        if (unmountedRef.current || wsRef.current !== ws) {
          ws.close();
          return;
        }
        reconnectAttemptsRef.current = 0;
        lastServerMessageAtRef.current = Date.now();
        isWsConnectedRef.current = true;
        setIsWsConnected(true);
        setIsHttpConnected(true);
        setErrorMessage(null);
        stopHttpFallbackPoll();
        const token = authTokenRef.current ?? inMemoryAuthToken;
        if (token) {
          ws.send(JSON.stringify({type: 'auth:session', token}));
        }
        clearHeartbeatTimers();
        pingTimerRef.current = window.setInterval(() => {
          if (ws.readyState !== WebSocket.OPEN || wsRef.current !== ws) {
            return;
          }
          try {
            ws.send(JSON.stringify({type: 'ping'}));
          } catch {
            ws.close();
            return;
          }
          if (pongTimeoutRef.current !== null) {
            window.clearTimeout(pongTimeoutRef.current);
          }
          pongTimeoutRef.current = window.setTimeout(() => {
            pongTimeoutRef.current = null;
            if (wsRef.current === ws && Date.now() - lastServerMessageAtRef.current >= 10000) {
              try {
                ws.close();
              } catch {
                // ignore
              }
            }
          }, 10000);
        }, 15000);
      };

      ws.onerror = () => {
        clearConnectTimer();
        if (wsRef.current === ws && ws.readyState === WebSocket.CONNECTING) {
          try {
            ws.close();
          } catch {
            // ignore
          }
        }
      };

      ws.onmessage = (event) => {
        lastServerMessageAtRef.current = Date.now();
        if (pongTimeoutRef.current !== null) {
          window.clearTimeout(pongTimeoutRef.current);
          pongTimeoutRef.current = null;
        }
        let parsed: ServerWsEvent | null = null;
        try {
          parsed = JSON.parse(String(event.data)) as ServerWsEvent;
        } catch {
          return;
        }
        if (!parsed || typeof parsed !== 'object') {
          return;
        }

        switch (parsed.type) {
          case 'pong': {
            if (typeof parsed.onlineCount === 'number') {
              setOnlineCount(parsed.onlineCount);
            }
            if (
              isAuthenticatedRef.current &&
              typeof parsed.syncSeq === 'number' &&
              parsed.syncSeq !== lastSyncSeqRef.current
            ) {
              void syncWithServerRef.current();
            }
            break;
          }
          case 'auth:ok': {
            const guestFlag = Boolean(parsed.isGuest);
            isAuthenticatedRef.current = true;
            setIsAuthenticated(true);
            setIsCheckingSession(false);
            senderIdRef.current = parsed.senderId;
            setSenderId(parsed.senderId);
            senderNameRef.current = parsed.senderName;
            setSenderNameState(parsed.senderName);
            isGuestRef.current = guestFlag;
            setIsGuest(guestFlag);
            if (typeof parsed.isTester === 'boolean' || guestFlag) {
              setIsTester(!guestFlag && Boolean(parsed.isTester));
            }
            if (guestFlag && parsed.guestLimits) {
              guestLimitsRef.current = parsed.guestLimits;
              setGuestLimits(parsed.guestLimits);
            } else if (!guestFlag) {
              guestLimitsRef.current = null;
              setGuestLimits(null);
            }
            if (guestFlag && parsed.senderName) {
              setGuestUsers((prev) => ({
                ...prev,
                [parsed.senderName.trim().toLowerCase()]: true,
              }));
            }
            if (typeof parsed.hasPassword === 'boolean') {
              setHasPassword(guestFlag ? false : parsed.hasPassword);
            }
            if (parsed.email !== undefined) {
              setUserEmail(guestFlag ? null : parsed.email);
            }
            if (parsed.googleEmail !== undefined) {
              setGoogleEmail(guestFlag ? null : parsed.googleEmail);
            }
            setBlockedAccount(null);
            setBlockedUsers(Array.isArray(parsed.blockedUsers) ? parsed.blockedUsers : []);
            setBlockedByUsers(Array.isArray(parsed.blockedByUsers) ? parsed.blockedByUsers : []);
            if (parsed.avatarUrl) {
              setProfiles((prev) => ({
                ...prev,
                [parsed.senderName.trim().toLowerCase()]: parsed.avatarUrl!,
              }));
            }
            if (!guestFlag && parsed.bio !== undefined) {
              const lower = parsed.senderName.trim().toLowerCase();
              setBios((prev) => {
                const next = {...prev};
                if (parsed.bio && parsed.bio.trim()) {
                  next[lower] = parsed.bio.trim();
                } else {
                  delete next[lower];
                }
                return next;
              });
            }
            if (!guestFlag && parsed.verifiedColor) {
              setVerifiedBadges((prev) => ({
                ...prev,
                [parsed.senderName.trim().toLowerCase()]: parsed.verifiedColor!,
              }));
            }
            if (pendingPostAuthStickersRef.current.length > 0 && ws.readyState === WebSocket.OPEN) {
              const queuedStickers = pendingPostAuthStickersRef.current.splice(0);
              const targetChatId = activeChatIdRef.current || 'public';
              for (const sticker of queuedStickers) {
                const msgId = generateId();
                sentFromThisTabRef.current.add(msgId);
                const attachment: MediaAttachment = {
                  id: sticker.id,
                  url: sticker.url,
                  kind: 'image',
                  mimeType: sticker.url.toLowerCase().endsWith('.webp')
                    ? 'image/webp'
                    : 'image/png',
                  fileName: sticker.name || 'Sticker',
                  size: sticker.size,
                  isSticker: true,
                };
                const optimistic: ChatMessage = {
                  id: msgId,
                  clientId: msgId,
                  chatId: targetChatId,
                  senderId: parsed.senderId,
                  senderName: parsed.senderName,
                  ...(guestFlag ? {senderGuest: true, isGuest: true} : {}),
                  text: '',
                  attachments: [attachment],
                  createdAt: Date.now(),
                };
                setRawPendingMessages((prev) => [...prev, optimistic]);
                dispatchSendWithFallback({
                  id: msgId,
                  chatId: targetChatId,
                  text: '',
                  attachments: [attachment],
                });
              }
            }
            flushPendingOpsRef.current();
            void refreshStickers(undefined, guestFlag);
            void refreshKnownUsers();
            break;
          }

          case 'auth:required': {
            setIsLoading(false);
            if (isGuestRef.current) {
              void ensureGuestSessionRef.current(senderNameRef.current || undefined);
            }
            break;
          }

          case 'init': {
            syncEpochRef.current += 1;
            applyServerSnapshot(parsed, {isInit: true});
            break;
          }

          case 'chats:sync': {
            syncEpochRef.current += 1;
            applyServerSnapshot(parsed);
            break;
          }

          case 'presence': {
            setOnlineCount(parsed.onlineCount);
            break;
          }

          case 'chat:new': {
            const incoming = parsed.chat;
            if (Array.isArray(incoming.guestParticipants) && incoming.guestParticipants.length > 0) {
              setGuestUsers((prev) => {
                const next = {...prev};
                for (const gp of incoming.guestParticipants || []) {
                  const lower = gp.trim().toLowerCase();
                  if (lower) next[lower] = true;
                }
                return next;
              });
            }
            if (draftChatRef.current && draftChatRef.current.id === incoming.id) {
              draftChatRef.current = null;
              setDraftChat(null);
            }
            setChats((prev) => {
              if (prev.some((c) => c.id === incoming.id)) {
                return prev.map((c) => (c.id === incoming.id ? incoming : c));
              }
              return [...prev, incoming];
            });
            break;
          }

          case 'chat:updated': {
            const updated = parsed.chat;
            if (Array.isArray(updated.guestParticipants) && updated.guestParticipants.length > 0) {
              setGuestUsers((prev) => {
                const next = {...prev};
                for (const gp of updated.guestParticipants || []) {
                  const lower = gp.trim().toLowerCase();
                  if (lower) next[lower] = true;
                }
                return next;
              });
            }
            setChats((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
            break;
          }

          case 'chat:deleted': {
            const deletedId = parsed.chatId;
            if (typeof parsed.syncSeq === 'number' && parsed.syncSeq > lastSyncSeqRef.current) {
              lastSyncSeqRef.current = parsed.syncSeq;
            }
            if (deletedId && deletedId !== 'public') {
              deletedChatIdsRef.current.add(deletedId);
            }
            setChats((prev) => prev.filter((c) => c.id !== deletedId));
            setRawMessages((prev) => prev.filter((m) => (m.chatId || 'public') !== deletedId));
            setRawPendingMessages((prev) => {
              const removed = prev.filter((m) => (m.chatId || 'public') === deletedId);
              for (const r of removed) {
                clearPendingSendTimer(r.id);
                pendingSendsRef.current.delete(r.id);
              }
              return prev.filter((m) => (m.chatId || 'public') !== deletedId);
            });
            setUnreadByChatId((prev) => {
              if (!(deletedId in prev)) return prev;
              const next = {...prev};
              delete next[deletedId];
              return next;
            });
            if (draftChatRef.current?.id === deletedId) {
              draftChatRef.current = null;
              setDraftChat(null);
            }
            if (activeChatIdRef.current === deletedId) {
              setActiveChatId('public');
            }
            break;
          }

          case 'chat:read': {
            const {chatId, readerName, readAt} = parsed;
            const readerLower = readerName.trim().toLowerCase();
            if (readerLower && readerLower === senderNameRef.current.trim().toLowerCase()) {
              setUnreadByChatId((prev) => {
                if (!(chatId in prev)) {
                  return prev;
                }
                const next = {...prev};
                delete next[chatId];
                return next;
              });
            }
            setChats((prev) =>
              prev.map((c) => {
                if (c.id !== chatId) {
                  return c;
                }
                const prevTs = c.readBy?.[readerLower] ?? 0;
                if (readAt <= prevTs) {
                  return c;
                }
                return {
                  ...c,
                  readBy: {
                    ...(c.readBy ?? {}),
                    [readerLower]: readAt,
                  },
                };
              }),
            );
            break;
          }

          case 'profile:updated': {
            const lower = parsed.name.trim().toLowerCase();
            setProfiles((prev) => {
              const next = {...prev};
              if (parsed.avatarUrl) {
                next[lower] = parsed.avatarUrl;
              } else {
                delete next[lower];
              }
              return next;
            });
            if (parsed.bio !== undefined) {
              setBios((prev) => {
                const next = {...prev};
                if (parsed.bio && parsed.bio.trim()) {
                  next[lower] = parsed.bio.trim();
                } else {
                  delete next[lower];
                }
                return next;
              });
            }
            break;
          }

          case 'profile:renamed': {
            const oldLower = parsed.oldName.trim().toLowerCase();
            const newLower = parsed.newName.trim().toLowerCase();
            if (
              senderNameRef.current.trim().toLowerCase() === oldLower ||
              senderNameRef.current.trim().toLowerCase() === newLower
            ) {
              senderNameRef.current = parsed.newName;
              setSenderNameState(parsed.newName);
            }
            setGuestUsers((prev) => {
              const wasGuest = parsed.isGuest ?? Boolean(prev[oldLower]);
              if (!wasGuest && !(oldLower in prev)) {
                return prev;
              }
              const next = {...prev};
              delete next[oldLower];
              if (wasGuest) {
                next[newLower] = true;
              }
              return next;
            });
            setProfiles((prev) => {
              const next = {...prev};
              delete next[oldLower];
              if (parsed.avatarUrl) {
                next[newLower] = parsed.avatarUrl;
              }
              return next;
            });
            setBios((prev) => {
              const next = {...prev};
              const fallbackBio = next[oldLower];
              delete next[oldLower];
              const resolvedBio =
                parsed.bio !== undefined ? (parsed.bio?.trim() ?? '') : (fallbackBio ?? '');
              if (resolvedBio) {
                next[newLower] = resolvedBio;
              }
              return next;
            });
            setVerifiedBadges((prev) => {
              const next = {...prev};
              delete next[oldLower];
              if (parsed.verifiedColor) {
                next[newLower] = parsed.verifiedColor;
              }
              return next;
            });
            setKnownUsers((prev) =>
              prev.map((u) =>
                u.name.trim().toLowerCase() === oldLower
                  ? {
                      ...u,
                      name: parsed.newName,
                      ...(parsed.avatarUrl !== undefined
                        ? {avatarUrl: parsed.avatarUrl || undefined}
                        : {}),
                      ...(parsed.verifiedColor !== undefined
                        ? {verifiedColor: parsed.verifiedColor}
                        : {}),
                    }
                  : u,
              ),
            );
            setChats((prev) =>
              prev.map((c) => {
                if (
                  !c.participants?.includes(oldLower) &&
                  !c.participantNames?.some((n) => n.trim().toLowerCase() === oldLower)
                ) {
                  return c;
                }
                const nextParticipants = c.participants
                  ? Array.from(
                      new Set(c.participants.map((p) => (p === oldLower ? newLower : p))),
                    )
                  : c.participants;
                const nextNames = c.participantNames
                  ? c.participantNames.map((n) =>
                      n.trim().toLowerCase() === oldLower ? parsed.newName : n,
                    )
                  : c.participantNames;
                let nextReadBy = c.readBy;
                if (c.readBy && typeof c.readBy[oldLower] === 'number') {
                  nextReadBy = {...c.readBy};
                  const ts = nextReadBy[oldLower];
                  delete nextReadBy[oldLower];
                  nextReadBy[newLower] = Math.max(nextReadBy[newLower] ?? 0, ts);
                }
                return {
                  ...c,
                  participants: nextParticipants,
                  participantNames: nextNames,
                  readBy: nextReadBy,
                };
              }),
            );
            setRawMessages((prev) =>
              prev.map((m) => {
                let changed = false;
                let nextMsg = m;
                if (m.senderName.trim().toLowerCase() === oldLower) {
                  nextMsg = {
                    ...nextMsg,
                    senderName: parsed.newName,
                    ...(parsed.isGuest !== undefined ? {senderGuest: parsed.isGuest} : {}),
                  };
                  changed = true;
                }
                if (nextMsg.deletedBy && nextMsg.deletedBy.trim().toLowerCase() === oldLower) {
                  nextMsg = {...nextMsg, deletedBy: parsed.newName};
                  changed = true;
                }
                if (oldLower !== newLower && nextMsg.reactions) {
                  let reactionsChanged = false;
                  const nextReactions: Record<string, string[]> = {};
                  for (const [emoji, users] of Object.entries(nextMsg.reactions)) {
                    if (Array.isArray(users) && users.includes(oldLower)) {
                      reactionsChanged = true;
                      nextReactions[emoji] = Array.from(
                        new Set(users.map((u) => (u === oldLower ? newLower : u))),
                      );
                    } else {
                      nextReactions[emoji] = users;
                    }
                  }
                  if (reactionsChanged) {
                    nextMsg = {...nextMsg, reactions: nextReactions};
                    changed = true;
                  }
                }
                return changed ? nextMsg : m;
              }),
            );
            break;
          }

          case 'guest:status': {
            const lower = parsed.name.trim().toLowerCase();
            if (lower) {
              setGuestUsers((prev) => {
                if (parsed.isGuest) {
                  return prev[lower] ? prev : {...prev, [lower]: true};
                }
                if (!(lower in prev)) {
                  return prev;
                }
                const next = {...prev};
                delete next[lower];
                return next;
              });
            }
            break;
          }

          case 'profile:verified': {
            const lower = parsed.name.trim().toLowerCase();
            setVerifiedBadges((prev) => {
              const next = {...prev};
              if (parsed.badgeColor) {
                next[lower] = parsed.badgeColor;
              } else {
                delete next[lower];
              }
              return next;
            });
            break;
          }

          case 'user:blocked': {
            const targetLower = parsed.username.trim().toLowerCase();
            if (
              parsed.isBlocked &&
              (!senderNameRef.current || targetLower === senderNameRef.current.trim().toLowerCase())
            ) {
              resetSessionClientState();
              setBlockedAccount({
                username: parsed.username,
                suspendedUntil: parsed.suspendedUntil ?? null,
              });
              setNameError(null);
            } else if (parsed.isBlocked) {
              setRawMessages((prev) =>
                prev.filter((m) => {
                  const chat = chatsRef.current.find((c) => c.id === (m.chatId || 'public'));
                  const isDm = Boolean(
                    chat &&
                      chat.type === 'private' &&
                      !chat.hasCustomName &&
                      (chat.participants?.length ?? 0) === 2,
                  );
                  return isDm || m.senderName.trim().toLowerCase() !== targetLower;
                }),
              );
            }
            break;
          }

          case 'user:deleted': {
            const deletedLower = parsed.username.trim().toLowerCase();
            if (deletedLower === senderNameRef.current.trim().toLowerCase()) {
              resetSessionClientState();
              setNameError(
                tr(
                  'Dit account is verwijderd door een beheerder.',
                  'This account has been deleted by an administrator.',
                ),
              );
            } else {
              setGuestUsers((prev) => {
                if (!(deletedLower in prev)) return prev;
                const next = {...prev};
                delete next[deletedLower];
                return next;
              });
              setKnownUsers((prev) =>
                prev.filter((u) => u.name.trim().toLowerCase() !== deletedLower),
              );
            }
            break;
          }

          case 'user:personal-block': {
            const targetLower = parsed.targetName.trim().toLowerCase();
            setBlockedUsers((prev) =>
              parsed.blocked
                ? Array.from(new Set([...prev, targetLower]))
                : prev.filter((u) => u !== targetLower),
            );
            if (parsed.blocked) {
              setRawMessages((prev) =>
                prev.filter((m) => {
                  const chat = chatsRef.current.find((c) => c.id === (m.chatId || 'public'));
                  const isDm = Boolean(
                    chat &&
                      chat.type === 'private' &&
                      !chat.hasCustomName &&
                      (chat.participants?.length ?? 0) === 2,
                  );
                  return isDm || m.senderName.trim().toLowerCase() !== targetLower;
                }),
              );
            }
            break;
          }

          case 'user:blocked-by': {
            const byLower = parsed.byName.trim().toLowerCase();
            if (byLower) {
              setBlockedByUsers((prev) =>
                parsed.blocked
                  ? Array.from(new Set([...prev, byLower]))
                  : prev.filter((u) => u !== byLower),
              );
            }
            break;
          }

          case 'report:new': {
            setReports((prev) => [parsed.report, ...prev.filter((r) => r.id !== parsed.report.id)]);
            break;
          }

          case 'unblock-request:new': {
            setUnblockRequests((prev) => [
              parsed.request,
              ...prev.filter((r) => r.id !== parsed.request.id),
            ]);
            break;
          }

          case 'message:new': {
            const incoming = parsed.message;
            const targetChatId = incoming.chatId || 'public';
            if (
              hardDeletedIdsRef.current.has(incoming.id) ||
              deletedChatIdsRef.current.has(targetChatId)
            ) {
              break;
            }
            const isNewToTab = !seenMessageIdsRef.current.has(incoming.id);
            seenMessageIdsRef.current.add(incoming.id);

            if (incoming.senderGuest && incoming.senderName) {
              const lower = incoming.senderName.trim().toLowerCase();
              if (lower) {
                setGuestUsers((prev) => (prev[lower] ? prev : {...prev, [lower]: true}));
              }
            }

            if (incoming.attachments.length > 0) {
              preloadAttachments(incoming.attachments);
            }

            confirmServerMessage(incoming, parsed.syncSeq);
            if (incoming.senderName) {
              updateTypingState(targetChatId, incoming.senderName, false);
            }

            const myLower = senderNameRef.current.trim().toLowerCase();
            const isOwn =
              incoming.senderId === senderIdRef.current ||
              (Boolean(myLower) && incoming.senderName.trim().toLowerCase() === myLower) ||
              sentFromThisTabRef.current.has(incoming.id);

            if (isNewToTab && !isOwn && !incoming.callEvent && !incoming.deletedKind && !incoming.deletedBy) {
              const targetChat = chatsRef.current.find((c) => c.id === targetChatId);
              const isPublicChat = targetChatId === 'public' || targetChat?.type === 'public';
              const shouldNotify = !isPublicChat || isPublicChatNotificationsEnabled();
              if (shouldNotify) {
                const chatTitle = getChatDisplayLabel(targetChat, senderNameRef.current);
                const isCurrentChat = activeChatIdRef.current === targetChatId;
                const tabVisible = document.visibilityState === 'visible' && document.hasFocus();

                if (!isCurrentChat) {
                  setUnreadByChatId((prev) => ({
                    ...prev,
                    [targetChatId]: (prev[targetChatId] ?? 0) + 1,
                  }));
                  if (tabVisible) {
                    showInAppToast(incoming, chatTitle);
                  }
                }

                if (!tabVisible) {
                  unreadTabCountRef.current += 1;
                  document.title = `(${unreadTabCountRef.current}) Opentalk`;
                  showMessageBrowserNotification(incoming, {
                    chatTitle,
                    onClick: () => {
                      selectChat(targetChatId);
                    },
                  });
                }
              }
            }
            break;
          }

          case 'message:ack': {
            confirmServerMessage(parsed.message, parsed.syncSeq);
            break;
          }

          case 'message:call-updated': {
            const updated = parsed.message;
            if (typeof parsed.syncSeq === 'number' && parsed.syncSeq > lastSyncSeqRef.current) {
              lastSyncSeqRef.current = parsed.syncSeq;
            }
            if (hardDeletedIdsRef.current.has(updated.id)) {
              break;
            }
            setRawMessages((prev) =>
              normalizeAndCapMessages(prev.map((m) => (m.id === updated.id ? updated : m))),
            );
            break;
          }

          case 'message:edited': {
            const {messageId, text, attachments, editedAt, syncSeq} = parsed;
            if (typeof syncSeq === 'number' && syncSeq > lastSyncSeqRef.current) {
              lastSyncSeqRef.current = syncSeq;
            }
            clearPendingEditTimer(messageId);
            pendingEditsRef.current.delete(messageId);
            if (hardDeletedIdsRef.current.has(messageId)) {
              break;
            }
            setRawMessages((prev) =>
              prev.map((m) =>
                m.id === messageId && !m.deletedBy && !m.deletedKind
                  ? {...m, text, attachments, editedAt}
                  : m,
              ),
            );
            break;
          }

          case 'message:reaction-updated': {
            const {messageId, reactions, syncSeq} = parsed;
            if (typeof syncSeq === 'number' && syncSeq > lastSyncSeqRef.current) {
              lastSyncSeqRef.current = syncSeq;
            }
            if (hardDeletedIdsRef.current.has(messageId)) {
              break;
            }
            const hasReactions = reactions && Object.keys(reactions).length > 0;
            setRawMessages((prev) =>
              prev.map((m) => {
                if (m.id !== messageId || m.deletedBy || m.deletedKind) {
                  return m;
                }
                if (!hasReactions) {
                  const next = {...m};
                  delete next.reactions;
                  return next;
                }
                return {...m, reactions};
              }),
            );
            break;
          }

          case 'message:deleted': {
            const {messageId, deletedKind, deletedBy, hard, syncSeq} = parsed;
            if (typeof syncSeq === 'number' && syncSeq > lastSyncSeqRef.current) {
              lastSyncSeqRef.current = syncSeq;
            }
            clearPendingDeleteTimer(messageId);
            const pendingDel = pendingDeletesRef.current.get(messageId);
            pendingDeletesRef.current.delete(messageId);
            clearPendingEditTimer(messageId);
            pendingEditsRef.current.delete(messageId);
            clearPendingSendTimer(messageId);
            pendingSendsRef.current.delete(messageId);

            if (hard) {
              hardDeletedIdsRef.current.add(messageId);
              setRawPendingMessages((prev) => prev.filter((m) => m.id !== messageId));
              setRawMessages((prev) => prev.filter((m) => m.id !== messageId));
            } else {
              setRawPendingMessages((prev) => prev.filter((m) => m.id !== messageId));
              setRawMessages((prev) => {
                if (prev.some((m) => m.id === messageId)) {
                  return prev.map((m) =>
                    m.id === messageId ? applyDeletedStateToMessage(m, deletedKind, deletedBy) : m,
                  );
                }
                if (pendingDel?.previousMessage) {
                  return normalizeAndCapMessages([
                    ...prev,
                    applyDeletedStateToMessage(pendingDel.previousMessage, deletedKind, deletedBy),
                  ]);
                }
                return prev;
              });
            }
            break;
          }

          case 'message:op-rejected': {
            if (typeof parsed.syncSeq === 'number' && parsed.syncSeq > lastSyncSeqRef.current) {
              lastSyncSeqRef.current = parsed.syncSeq;
            }
            if (parsed.op === 'delete') {
              clearPendingDeleteTimer(parsed.messageId);
              const pending = pendingDeletesRef.current.get(parsed.messageId);
              pendingDeletesRef.current.delete(parsed.messageId);
              if (pending?.previousMessage) {
                setRawMessages((prev) =>
                  normalizeAndCapMessages([
                    ...prev.filter((m) => m.id !== parsed.messageId),
                    pending.previousMessage!,
                  ]),
                );
              }
            } else if (parsed.op === 'edit') {
              clearPendingEditTimer(parsed.messageId);
              const pending = pendingEditsRef.current.get(parsed.messageId);
              pendingEditsRef.current.delete(parsed.messageId);
              if (pending?.previousMessage) {
                setRawMessages((prev) =>
                  normalizeAndCapMessages(
                    prev.map((m) => (m.id === parsed.messageId ? pending.previousMessage! : m)),
                  ),
                );
              }
            }
            setErrorMessage(parsed.error);
            break;
          }

          case 'call:state': {
            setCallsByChatId((prev) => {
              const next = {...prev};
              if (parsed.call) {
                next[parsed.chatId] = parsed.call;
              } else {
                delete next[parsed.chatId];
              }
              return next;
            });
            break;
          }

          case 'call:incoming': {
            const targetChat = chatsRef.current.find((c) => c.id === parsed.chatId);
            const isPublicChat = parsed.chatId === 'public' || targetChat?.type === 'public';
            if (isPublicChat && !isPublicChatNotificationsEnabled()) {
              break;
            }
            callEventHandlersRef.current.onIncomingCall?.(parsed);
            break;
          }

          case 'call:declined': {
            callEventHandlersRef.current.onCallDeclined?.({
              chatId: parsed.chatId,
              declinedBy: parsed.declinedBy,
            });
            break;
          }

          case 'call:join-rejected': {
            setErrorMessage(parsed.message);
            callEventHandlersRef.current.onCallJoinRejected?.({
              chatId: parsed.chatId,
              reason: parsed.reason,
              maxParticipants: parsed.maxParticipants,
              message: parsed.message,
            });
            break;
          }

          case 'guest:limits': {
            guestLimitsRef.current = parsed.guestLimits;
            setGuestLimits(parsed.guestLimits);
            break;
          }

          case 'message:rejected': {
            if (parsed.messageId) {
              clearPendingSendTimer(parsed.messageId);
              pendingSendsRef.current.delete(parsed.messageId);
              setRawPendingMessages((prev) => prev.filter((m) => m.id !== parsed.messageId));
              setPendingProgress((prev) => {
                if (!(parsed.messageId in prev)) {
                  return prev;
                }
                const next = {...prev};
                delete next[parsed.messageId];
                return next;
              });
            }
            if (parsed.guestLimits) {
              guestLimitsRef.current = parsed.guestLimits;
              setGuestLimits(parsed.guestLimits);
            }
            setErrorMessage(parsed.error);
            break;
          }

          case 'call:limit-reached': {
            guestLimitsRef.current = parsed.guestLimits;
            setGuestLimits(parsed.guestLimits);
            setErrorMessage(parsed.message);
            callEventHandlersRef.current.onCallLimitReached?.({
              chatId: parsed.chatId,
              message: parsed.message,
              guestLimits: parsed.guestLimits,
            });
            break;
          }

          case 'call:signal': {
            callEventHandlersRef.current.onCallSignal?.({
              chatId: parsed.chatId,
              fromConnectionId: parsed.fromConnectionId,
              signal: parsed.signal,
            });
            break;
          }

          case 'call:sticker': {
            callEventHandlersRef.current.onCallSticker?.({
              chatId: parsed.chatId,
              reaction: parsed.reaction,
            });
            break;
          }

          case 'typing:update': {
            const myLower = senderNameRef.current.trim().toLowerCase();
            const senderLower = parsed.senderName.trim().toLowerCase();
            if (!senderLower || senderLower === myLower || blockedUsersRef.current.includes(senderLower)) {
              break;
            }
            updateTypingState(parsed.chatId, parsed.senderName, parsed.isTyping);
            break;
          }

          case 'sticker:added': {
            const persistLocally = !isAuthenticatedRef.current || isGuestRef.current;
            setStickers((prev) => {
              const next = prev.some(
                (s) => s.id === parsed.sticker.id || s.url === parsed.sticker.url,
              )
                ? prev
                : [parsed.sticker, ...prev];
              if (persistLocally) {
                saveLocalStickers(next);
              }
              return next;
            });
            break;
          }

          case 'sticker:deleted': {
            const persistLocally = !isAuthenticatedRef.current || isGuestRef.current;
            setStickers((prev) => {
              const next = prev.filter((s) => s.id !== parsed.stickerId);
              if (persistLocally) {
                saveLocalStickers(next);
              }
              return next;
            });
            break;
          }

          case 'error': {
            setErrorMessage(parsed.message);
            break;
          }
        }
      };

      ws.onclose = () => {
        clearConnectTimer();
        if (wsRef.current === ws) {
          wsRef.current = null;
        }
        clearHeartbeatTimers();
        isWsConnectedRef.current = false;
        setIsWsConnected(false);
        clearAllTypingState();
        if (unmountedRef.current) {
          stopHttpFallbackPoll();
          return;
        }
        if (isAuthenticatedRef.current) {
          startHttpFallbackPoll();
        }
        const attempt = reconnectAttemptsRef.current;
        reconnectAttemptsRef.current = attempt + 1;
        const baseDelay = Math.min(2500, 150 * Math.pow(1.4, attempt));
        const jitter = Math.floor(Math.random() * 120);
        if (reconnectTimerRef.current !== null) {
          window.clearTimeout(reconnectTimerRef.current);
        }
        reconnectTimerRef.current = window.setTimeout(connect, baseDelay + jitter);
      };
    };

    const forceRecoverSocket = () => {
      if (unmountedRef.current) {
        return;
      }
      reconnectAttemptsRef.current = 0;
      const ws = wsRef.current;
      const isStalledConnecting =
        ws &&
        ws.readyState === WebSocket.CONNECTING &&
        Date.now() - wsConnectStartedAtRef.current >= 2000;
      if (isStalledConnecting && ws) {
        try {
          ws.close();
        } catch {
          // ignore
        }
        wsRef.current = null;
      }
      if (!wsRef.current || wsRef.current.readyState === WebSocket.CLOSED) {
        if (reconnectTimerRef.current !== null) {
          window.clearTimeout(reconnectTimerRef.current);
          reconnectTimerRef.current = null;
        }
        connect();
      }
      if (isAuthenticatedRef.current) {
        void syncWithServerRef.current();
        flushPendingOpsRef.current();
      }
    };

    const handleOnline = () => {
      forceRecoverSocket();
    };

    const handlePageShow = () => {
      forceRecoverSocket();
    };

    const handleFocus = () => {
      if (!isWsConnectedRef.current) {
        forceRecoverSocket();
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        hasHiddenRef.current = true;
        return;
      }
      if (document.visibilityState === 'visible' && hasHiddenRef.current) {
        hasHiddenRef.current = false;
        forceRecoverSocket();
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('pageshow', handlePageShow);
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    connect();
    startHttpFallbackPoll();
    return () => {
      unmountedRef.current = true;
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('pageshow', handlePageShow);
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      clearAllTypingState();
      clearAllPendingOpTimers();
      clearHeartbeatTimers();
      clearConnectTimer();
      stopHttpFallbackPoll();
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      wsRef.current?.close();
    };
  }, [
    applyServerSnapshot,
    clearAllPendingOpTimers,
    clearAllTypingState,
    clearPendingDeleteTimer,
    clearPendingEditTimer,
    clearPendingSendTimer,
    confirmServerMessage,
    dispatchSendWithFallback,
    refreshKnownUsers,
    refreshStickers,
    resetSessionClientState,
    selectChat,
    showInAppToast,
    updateTypingState,
  ]);

  const requestAuthCode = useCallback(
    async (
      purpose: 'login' | 'register',
      username: string,
      email: string,
      password: string,
    ): Promise<{ok: boolean; error?: string}> => {
      setIsSubmittingAuth(true);
      setNameError(null);
      try {
        const endpoint =
          purpose === 'register'
            ? '/api/auth/register/request-code'
            : '/api/auth/login/request-code';
        const res = await fetch(endpoint, {
          method: 'POST',
          credentials: 'include',
          headers: buildAuthHeaders(null, {'Content-Type': 'application/json'}),
          body: JSON.stringify({username, email, password}),
        });
        const data = (await res.json().catch(() => ({}))) as {
          challengeId?: string;
          maskedEmail?: string;
          expiresInSeconds?: number;
          resendCooldownSeconds?: number;
          isBlocked?: boolean;
          username?: string;
          suspendedUntil?: number | null;
          error?: string;
        };
        if (!res.ok || !data.challengeId) {
          if (data.isBlocked) {
            setBlockedAccount({
              username: data.username || username,
              suspendedUntil: data.suspendedUntil ?? null,
            });
            setNameError(null);
            return {ok: false, error: data.error ? translateServerMessage(data.error) : undefined};
          }
          const msg = data.error
            ? translateServerMessage(data.error)
            : tr('Kon geen verificatiecode verzenden.', 'Could not send verification code.');
          setNameError(msg);
          return {ok: false, error: msg};
        }
        const now = Date.now();
        setPendingEmailChallenge({
          purpose,
          username,
          email,
          password,
          challengeId: data.challengeId,
          maskedEmail: data.maskedEmail || email,
          resendAvailableAt: now + (data.resendCooldownSeconds ?? 30) * 1000,
          expiresAt: now + (data.expiresInSeconds ?? 600) * 1000,
        });
        return {ok: true};
      } catch {
        const msg = tr(
          'Verbindingsfout bij verzenden van verificatiecode.',
          'Connection error while sending verification code.',
        );
        setNameError(msg);
        return {ok: false, error: msg};
      } finally {
        setIsSubmittingAuth(false);
      }
    },
    [],
  );

  const verifyAuthCode = useCallback(
    async (code: string): Promise<{ok: boolean; error?: string}> => {
      if (!pendingEmailChallenge) {
        return {
          ok: false,
          error: tr(
            'Verificatiesessie is verlopen. Probeer het opnieuw.',
            'Verification session expired. Please try again.',
          ),
        };
      }
      setIsSubmittingAuth(true);
      setNameError(null);
      try {
        const endpoint =
          pendingEmailChallenge.purpose === 'register' ? '/api/auth/register' : '/api/auth/login';
        const res = await fetch(endpoint, {
          method: 'POST',
          credentials: 'include',
          headers: buildAuthHeaders(null, {'Content-Type': 'application/json'}),
          body: JSON.stringify({
            username: pendingEmailChallenge.username,
            email: pendingEmailChallenge.email,
            password: pendingEmailChallenge.password,
            challengeId: pendingEmailChallenge.challengeId,
            code,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as Partial<AuthApiSuccess> & {
          error?: string;
        };
        if (!res.ok || !data.senderId || !data.username) {
          if (data.isBlocked) {
            setBlockedAccount({
              username: data.username || pendingEmailChallenge.username,
              suspendedUntil: data.suspendedUntil ?? null,
            });
            setPendingEmailChallenge(null);
            setNameError(null);
            return {ok: false, error: data.error ? translateServerMessage(data.error) : undefined};
          }
          const msg = data.error
            ? translateServerMessage(data.error)
            : pendingEmailChallenge.purpose === 'register'
              ? tr('Account aanmaken mislukt.', 'Could not create account.')
              : tr('Inloggen mislukt.', 'Sign-in failed.');
          setNameError(msg);
          return {ok: false, error: msg};
        }
        completeClientLogin(data as AuthApiSuccess);
        return {ok: true};
      } catch {
        const msg = tr(
          'Verbindingsfout bij verifiëren van code.',
          'Connection error while verifying code.',
        );
        setNameError(msg);
        return {ok: false, error: msg};
      } finally {
        setIsSubmittingAuth(false);
      }
    },
    [completeClientLogin, pendingEmailChallenge],
  );

  const resendAuthCode = useCallback(async (): Promise<{ok: boolean; error?: string}> => {
    if (!pendingEmailChallenge) {
      return {
        ok: false,
        error: tr(
          'Geen actieve verificatie om opnieuw te verzenden.',
          'No active verification to resend.',
        ),
      };
    }
    return requestAuthCode(
      pendingEmailChallenge.purpose,
      pendingEmailChallenge.username,
      pendingEmailChallenge.email,
      pendingEmailChallenge.password,
    );
  }, [pendingEmailChallenge, requestAuthCode]);

  const cancelEmailChallenge = useCallback(() => {
    setPendingEmailChallenge(null);
    setNameError(null);
  }, []);

  const loginWithAccount = useCallback(
    async (
      username: string,
      email: string,
      password: string,
      challengeId: string,
      code: string,
    ): Promise<{ok: boolean; error?: string}> => {
      setIsSubmittingAuth(true);
      setNameError(null);
      try {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          credentials: 'include',
          headers: buildAuthHeaders(null, {'Content-Type': 'application/json'}),
          body: JSON.stringify({username, email, password, challengeId, code}),
        });
        const data = (await res.json().catch(() => ({}))) as Partial<AuthApiSuccess> & {
          error?: string;
        };
        if (!res.ok || !data.senderId || !data.username) {
          if (data.isBlocked) {
            setBlockedAccount({
              username: data.username || username,
              suspendedUntil: data.suspendedUntil ?? null,
            });
            setNameError(null);
            return {ok: false, error: data.error ? translateServerMessage(data.error) : undefined};
          }
          const msg = data.error
            ? translateServerMessage(data.error)
            : tr('Inloggen mislukt.', 'Sign-in failed.');
          setNameError(msg);
          return {ok: false, error: msg};
        }
        completeClientLogin(data as AuthApiSuccess);
        return {ok: true};
      } catch {
        const msg = tr('Verbindingsfout bij inloggen.', 'Connection error while signing in.');
        setNameError(msg);
        return {ok: false, error: msg};
      } finally {
        setIsSubmittingAuth(false);
      }
    },
    [completeClientLogin],
  );

  const registerAccount = useCallback(
    async (
      username: string,
      email: string,
      password: string,
      challengeId: string,
      code: string,
    ): Promise<{ok: boolean; error?: string}> => {
      setIsSubmittingAuth(true);
      setNameError(null);
      try {
        const res = await fetch('/api/auth/register', {
          method: 'POST',
          credentials: 'include',
          headers: buildAuthHeaders(null, {'Content-Type': 'application/json'}),
          body: JSON.stringify({username, email, password, challengeId, code}),
        });
        const data = (await res.json().catch(() => ({}))) as Partial<AuthApiSuccess> & {
          error?: string;
        };
        if (!res.ok || !data.senderId || !data.username) {
          if (data.isBlocked) {
            setBlockedAccount({
              username: data.username || username,
              suspendedUntil: data.suspendedUntil ?? null,
            });
            setNameError(null);
            return {ok: false, error: data.error ? translateServerMessage(data.error) : undefined};
          }
          const msg = data.error
            ? translateServerMessage(data.error)
            : tr('Account aanmaken mislukt.', 'Could not create account.');
          setNameError(msg);
          return {ok: false, error: msg};
        }
        completeClientLogin(data as AuthApiSuccess);
        return {ok: true};
      } catch {
        const msg = tr(
          'Verbindingsfout bij aanmaken van account.',
          'Connection error while creating account.',
        );
        setNameError(msg);
        return {ok: false, error: msg};
      } finally {
        setIsSubmittingAuth(false);
      }
    },
    [completeClientLogin],
  );

  const continueAsGuest = useCallback(
    async (username?: string): Promise<{ok: boolean; error?: string}> => {
      setIsSubmittingAuth(true);
      setNameError(null);
      try {
        const cleaned = username?.replace(/\s+/g, ' ').trim();
        const res = await fetch('/api/auth/guest', {
          method: 'POST',
          credentials: 'include',
          headers: buildAuthHeaders(null, {'Content-Type': 'application/json'}),
          body: JSON.stringify(cleaned ? {username: cleaned} : {}),
        });
        const data = (await res.json().catch(() => ({}))) as Partial<AuthApiSuccess> & {
          error?: string;
        };
        if (!res.ok || !data.senderId || !data.username) {
          const msg = data.error
            ? translateServerMessage(data.error)
            : tr('Doorgaan zonder account mislukt.', 'Could not continue as guest.');
          setNameError(msg);
          return {ok: false, error: msg};
        }
        completeClientLogin(data as AuthApiSuccess);
        return {ok: true};
      } catch {
        const msg = tr(
          'Verbindingsfout bij doorgaan zonder account.',
          'Connection error while continuing as guest.',
        );
        setNameError(msg);
        return {ok: false, error: msg};
      } finally {
        setIsSubmittingAuth(false);
      }
    },
    [completeClientLogin],
  );

  const verifyTesterCode = useCallback(
    async (
      code: string,
    ): Promise<{
      ok: boolean;
      error?: string;
      grantToken?: string;
      accounts?: TesterAccountChoice[];
    }> => {
      const trimmed = code.trim();
      if (!trimmed) {
        return {ok: false, error: tr('Vul een code in.', 'Please enter a code.')};
      }
      setIsSubmittingAuth(true);
      setNameError(null);
      try {
        const res = await fetch('/api/auth/tester/verify', {
          method: 'POST',
          credentials: 'include',
          headers: buildAuthHeaders(null, {'Content-Type': 'application/json'}),
          body: JSON.stringify({code: trimmed}),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          grantToken?: string;
          accounts?: TesterAccountChoice[];
          error?: string;
        };
        if (!res.ok || !data.grantToken || !Array.isArray(data.accounts)) {
          const msg = data.error
            ? translateServerMessage(data.error)
            : tr('Onjuiste code. Probeer het opnieuw.', 'Incorrect code. Please try again.');
          return {ok: false, error: msg};
        }
        return {
          ok: true,
          grantToken: data.grantToken,
          accounts: data.accounts,
        };
      } catch {
        return {
          ok: false,
          error: tr('Verbindingsfout. Probeer het opnieuw.', 'Connection error. Please try again.'),
        };
      } finally {
        setIsSubmittingAuth(false);
      }
    },
    [],
  );

  const unlockTesterAccount = useCallback(
    async (
      grantToken: string,
      account: TesterAccountChoiceId,
    ): Promise<{ok: boolean; error?: string; expired?: boolean}> => {
      const trimmed = grantToken.trim();
      if (!trimmed) {
        return {
          ok: false,
          expired: true,
          error: tr(
            'Toegangssessie verlopen. Voer de code opnieuw in.',
            'Access session expired. Please enter the code again.',
          ),
        };
      }
      setIsSubmittingAuth(true);
      setNameError(null);
      try {
        const res = await fetch('/api/auth/tester', {
          method: 'POST',
          credentials: 'include',
          headers: buildAuthHeaders(null, {'Content-Type': 'application/json'}),
          body: JSON.stringify({grantToken: trimmed, account}),
        });
        const data = (await res.json().catch(() => ({}))) as Partial<AuthApiSuccess> & {
          error?: string;
        };
        if (!res.ok || !data.senderId || !data.username) {
          const msg = data.error
            ? translateServerMessage(data.error)
            : tr('Aanmelden mislukt. Probeer het opnieuw.', 'Sign-in failed. Please try again.');
          return {ok: false, error: msg, expired: res.status === 401};
        }
        completeClientLogin(data as AuthApiSuccess);
        return {ok: true};
      } catch {
        return {
          ok: false,
          error: tr('Verbindingsfout. Probeer het opnieuw.', 'Connection error. Please try again.'),
        };
      } finally {
        setIsSubmittingAuth(false);
      }
    },
    [completeClientLogin],
  );

  const ensureGuestSession = useCallback(
    async (preferredName?: string): Promise<boolean> => {
      if (autoGuestPromiseRef.current) {
        return autoGuestPromiseRef.current;
      }
      const run = (async () => {
        try {
          const cleaned = preferredName?.replace(/\s+/g, ' ').trim();
          let res = await fetch('/api/auth/guest', {
            method: 'POST',
            credentials: 'include',
            headers: buildAuthHeaders(null, {'Content-Type': 'application/json'}),
            body: JSON.stringify(cleaned ? {username: cleaned} : {}),
          });
          let data = (await res.json().catch(() => ({}))) as Partial<AuthApiSuccess>;
          if ((!res.ok || !data.senderId || !data.username) && cleaned) {
            res = await fetch('/api/auth/guest', {
              method: 'POST',
              credentials: 'include',
              headers: buildAuthHeaders(null, {'Content-Type': 'application/json'}),
              body: JSON.stringify({}),
            });
            data = (await res.json().catch(() => ({}))) as Partial<AuthApiSuccess>;
          }
          if (!res.ok || !data.senderId || !data.username) {
            return false;
          }
          completeClientLogin(data as AuthApiSuccess);
          return true;
        } catch {
          return false;
        } finally {
          autoGuestPromiseRef.current = null;
        }
      })();
      autoGuestPromiseRef.current = run;
      return run;
    },
    [completeClientLogin],
  );
  ensureGuestSessionRef.current = ensureGuestSession;

  const signInWithGoogle = useCallback(async (): Promise<{ok: boolean; error?: string}> => {
    setIsSubmittingAuth(true);
    setNameError(null);
    try {
      const idToken = await signInWithGoogleForIdToken();
      const res = await fetch('/api/auth/google', {
        method: 'POST',
        credentials: 'include',
        headers: buildAuthHeaders(null, {'Content-Type': 'application/json'}),
        body: JSON.stringify({idToken}),
      });
      const data = (await res.json().catch(() => ({}))) as {
        status?: 'ok' | 'needs_username';
        email?: string;
        suggestedName?: string;
        avatarUrl?: string | null;
        error?: string;
      } & Omit<Partial<AuthApiSuccess>, 'status'>;

      if (!res.ok) {
        if (data.isBlocked) {
          setBlockedAccount({
            username: data.username || '',
            suspendedUntil: data.suspendedUntil ?? null,
          });
          setPendingGoogleSetup(null);
          setNameError(null);
          return {ok: false, error: data.error ? translateServerMessage(data.error) : undefined};
        }
        const msg = data.error
          ? translateServerMessage(data.error)
          : tr('Inloggen met Google mislukt.', 'Google sign-in failed.');
        setNameError(msg);
        return {ok: false, error: msg};
      }

      if (data.status === 'needs_username') {
        setPendingGoogleSetup({
          idToken,
          email: data.email || '',
          suggestedName: data.suggestedName || '',
          avatarUrl: data.avatarUrl ?? null,
        });
        return {ok: true};
      }

      if (data.senderId && data.username) {
        completeClientLogin(data as AuthApiSuccess);
        return {ok: true};
      }

      const msg = tr(
        'Onverwacht antwoord bij Google-inloggen.',
        'Unexpected response during Google sign-in.',
      );
      setNameError(msg);
      return {ok: false, error: msg};
    } catch (err) {
      const errCode =
        err && typeof err === 'object' && 'code' in err ? String((err as {code: unknown}).code) : '';
      let msg = tr('Inloggen met Google is mislukt.', 'Google sign-in failed.');
      if (errCode === 'auth/popup-closed-by-user' || errCode === 'auth/cancelled-popup-request') {
        msg = tr('Google-inloggen geannuleerd.', 'Google sign-in canceled.');
      } else if (errCode === 'auth/popup-blocked') {
        msg = tr(
          'Pop-up werd geblokkeerd door je browser. Sta pop-ups toe en probeer opnieuw.',
          'Pop-up was blocked by your browser. Allow pop-ups and try again.',
        );
      }
      setNameError(msg);
      return {ok: false, error: msg};
    } finally {
      setIsSubmittingAuth(false);
    }
  }, [completeClientLogin]);

  const completeGoogleSignup = useCallback(
    async (username: string): Promise<{ok: boolean; error?: string}> => {
      if (!pendingGoogleSetup) {
        return {
          ok: false,
          error: tr('Google-sessie is verlopen. Probeer opnieuw.', 'Google session expired. Please try again.'),
        };
      }
      setIsSubmittingAuth(true);
      setNameError(null);
      try {
        const res = await fetch('/api/auth/google', {
          method: 'POST',
          credentials: 'include',
          headers: buildAuthHeaders(null, {'Content-Type': 'application/json'}),
          body: JSON.stringify({idToken: pendingGoogleSetup.idToken, username}),
        });
        const data = (await res.json().catch(() => ({}))) as Partial<AuthApiSuccess> & {
          error?: string;
        };
        if (!res.ok || !data.senderId || !data.username) {
          if (data.isBlocked) {
            setBlockedAccount({
              username: data.username || username,
              suspendedUntil: data.suspendedUntil ?? null,
            });
            setPendingGoogleSetup(null);
            setNameError(null);
            return {ok: false, error: data.error ? translateServerMessage(data.error) : undefined};
          }
          const msg = data.error
            ? translateServerMessage(data.error)
            : tr('Kon account niet voltooien.', 'Could not finish setting up account.');
          setNameError(msg);
          return {ok: false, error: msg};
        }
        completeClientLogin(data as AuthApiSuccess);
        return {ok: true};
      } catch {
        const msg = tr(
          'Verbindingsfout bij voltooien van account.',
          'Connection error while finishing account setup.',
        );
        setNameError(msg);
        return {ok: false, error: msg};
      } finally {
        setIsSubmittingAuth(false);
      }
    },
    [completeClientLogin, pendingGoogleSetup],
  );

  const cancelGoogleSignup = useCallback(() => {
    setPendingGoogleSetup(null);
    setNameError(null);
  }, []);

  const linkGoogleAccount = useCallback(async (): Promise<{ok: boolean; error?: string}> => {
    try {
      const idToken = await signInWithGoogleForIdToken();
      const res = await fetch('/api/profile/google/link', {
        method: 'POST',
        credentials: 'include',
        headers: buildAuthHeaders(authTokenRef.current ?? inMemoryAuthToken, {
          'Content-Type': 'application/json',
        }),
        body: JSON.stringify({idToken}),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        googleEmail?: string | null;
        avatarUrl?: string | null;
        error?: string;
      };
      if (!res.ok) {
        return {
          ok: false,
          error: data.error
            ? translateServerMessage(data.error)
            : tr('Kon Google-account niet koppelen.', 'Could not link Google account.'),
        };
      }
      setGoogleEmail(data.googleEmail ?? null);
      if (data.avatarUrl && senderNameRef.current) {
        setProfiles((prev) => ({
          ...prev,
          [senderNameRef.current.trim().toLowerCase()]: data.avatarUrl!,
        }));
      }
      return {ok: true};
    } catch (err) {
      const errCode =
        err && typeof err === 'object' && 'code' in err ? String((err as {code: unknown}).code) : '';
      if (errCode === 'auth/popup-closed-by-user' || errCode === 'auth/cancelled-popup-request') {
        return {ok: false, error: tr('Google-koppeling geannuleerd.', 'Google linking canceled.')};
      }
      if (errCode === 'auth/popup-blocked') {
        return {
          ok: false,
          error: tr(
            'Pop-up geblokkeerd. Sta pop-ups toe en probeer opnieuw.',
            'Pop-up blocked. Allow pop-ups and try again.',
          ),
        };
      }
      return {ok: false, error: tr('Kon Google-account niet koppelen.', 'Could not link Google account.')};
    }
  }, []);

  const unlinkGoogleAccount = useCallback(async (): Promise<{ok: boolean; error?: string}> => {
    try {
      const res = await fetch('/api/profile/google/unlink', {
        method: 'POST',
        credentials: 'include',
        headers: buildAuthHeaders(authTokenRef.current ?? inMemoryAuthToken),
      });
      const data = (await res.json().catch(() => ({}))) as {error?: string};
      if (!res.ok) {
        return {
          ok: false,
          error: data.error
            ? translateServerMessage(data.error)
            : tr('Kon Google niet ontkoppelen.', 'Could not unlink Google account.'),
        };
      }
      setGoogleEmail(null);
      return {ok: true};
    } catch {
      return {ok: false, error: tr('Verbindingsfout bij ontkoppelen.', 'Connection error while unlinking.')};
    }
  }, []);

  const logout = useCallback(async () => {
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include',
        headers: buildAuthHeaders(authTokenRef.current ?? inMemoryAuthToken),
      });
    } catch {
      // Ignore logout network error
    }
    await signOutFirebaseAuth();
    sendWsEvent({type: 'auth:logout'});
    setBlockedAccount(null);
    resetSessionClientState();
  }, [resetSessionClientState, sendWsEvent]);

  const updateProfileName = useCallback(
    async (name: string): Promise<{ok: boolean; error?: string}> => {
      const cleaned = name.replace(/\s+/g, ' ').trim();
      try {
        const res = await fetch('/api/profile/name', {
          method: 'POST',
          credentials: 'include',
          headers: buildAuthHeaders(authTokenRef.current ?? inMemoryAuthToken, {
            'Content-Type': 'application/json',
          }),
          body: JSON.stringify({name: cleaned}),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          name?: string;
          verifiedColor?: BadgeColor | null;
          error?: string;
        };
        if (!res.ok) {
          return {
            ok: false,
            error: data.error
              ? translateServerMessage(data.error)
              : tr('Naam wijzigen mislukt.', 'Could not change name.'),
          };
        }
        if (data.name) {
          senderNameRef.current = data.name;
          setSenderNameState(data.name);
        }
        return {ok: true};
      } catch {
        return {
          ok: false,
          error: tr('Verbindingsfout bij wijzigen van naam.', 'Connection error while changing name.'),
        };
      }
    },
    [],
  );

  const changePassword = useCallback(
    async (newPassword: string): Promise<{ok: boolean; error?: string}> => {
      try {
        const res = await fetch('/api/profile/password', {
          method: 'POST',
          credentials: 'include',
          headers: buildAuthHeaders(authTokenRef.current ?? inMemoryAuthToken, {
            'Content-Type': 'application/json',
          }),
          body: JSON.stringify({password: newPassword}),
        });
        const data = (await res.json().catch(() => ({}))) as {error?: string};
        if (!res.ok) {
          return {
            ok: false,
            error: data.error
              ? translateServerMessage(data.error)
              : tr('Wachtwoord wijzigen mislukt.', 'Could not change password.'),
          };
        }
        setHasPassword(true);
        return {ok: true};
      } catch {
        return {
          ok: false,
          error: tr(
            'Verbindingsfout bij wijzigen van wachtwoord.',
            'Connection error while changing password.',
          ),
        };
      }
    },
    [],
  );

  const uploadAvatar = useCallback(
    async (file: File): Promise<{ok: boolean; error?: string}> => {
      const formData = new FormData();
      formData.append('avatar', file);
      try {
        const res = await fetch('/api/profile/avatar', {
          method: 'PUT',
          credentials: 'include',
          headers: buildAuthHeaders(authTokenRef.current ?? inMemoryAuthToken),
          body: formData,
        });
        const data = (await res.json().catch(() => ({}))) as {
          avatarUrl?: string;
          error?: string;
        };
        if (!res.ok || !data.avatarUrl) {
          return {
            ok: false,
            error: data.error
              ? translateServerMessage(data.error)
              : tr('Uploaden van profielfoto mislukt.', 'Could not upload profile picture.'),
          };
        }
        if (senderNameRef.current) {
          setProfiles((prev) => ({
            ...prev,
            [senderNameRef.current.trim().toLowerCase()]: data.avatarUrl!,
          }));
        }
        return {ok: true};
      } catch {
        return {
          ok: false,
          error: tr(
            'Verbindingsfout bij uploaden van profielfoto.',
            'Connection error while uploading profile picture.',
          ),
        };
      }
    },
    [],
  );

  const removeAvatar = useCallback(async (): Promise<{ok: boolean; error?: string}> => {
    try {
      const res = await fetch('/api/profile/avatar', {
        method: 'DELETE',
        credentials: 'include',
        headers: buildAuthHeaders(authTokenRef.current ?? inMemoryAuthToken),
      });
      const data = (await res.json().catch(() => ({}))) as {error?: string};
      if (!res.ok) {
        return {
          ok: false,
          error: data.error
            ? translateServerMessage(data.error)
            : tr('Verwijderen mislukt.', 'Could not remove.'),
        };
      }
      if (senderNameRef.current) {
        setProfiles((prev) => {
          const next = {...prev};
          delete next[senderNameRef.current.trim().toLowerCase()];
          return next;
        });
      }
      return {ok: true};
    } catch {
      return {
        ok: false,
        error: tr(
          'Verbindingsfout bij verwijderen van profielfoto.',
          'Connection error while removing profile picture.',
        ),
      };
    }
  }, []);

  const updateBio = useCallback(async (rawBio: string): Promise<{ok: boolean; error?: string}> => {
    try {
      const res = await fetch('/api/profile/bio', {
        method: 'POST',
        credentials: 'include',
        headers: buildAuthHeaders(authTokenRef.current ?? inMemoryAuthToken, {
          'Content-Type': 'application/json',
        }),
        body: JSON.stringify({bio: rawBio}),
      });
      const data = (await res.json().catch(() => ({}))) as {bio?: string; error?: string};
      if (!res.ok) {
        return {
          ok: false,
          error: data.error
            ? translateServerMessage(data.error)
            : tr('Bio opslaan mislukt.', 'Could not save bio.'),
        };
      }
      if (senderNameRef.current) {
        const lower = senderNameRef.current.trim().toLowerCase();
        const savedBio = typeof data.bio === 'string' ? data.bio.trim() : '';
        setBios((prev) => {
          const next = {...prev};
          if (savedBio) {
            next[lower] = savedBio;
          } else {
            delete next[lower];
          }
          return next;
        });
      }
      return {ok: true};
    } catch {
      return {
        ok: false,
        error: tr('Verbindingsfout bij opslaan van bio.', 'Connection error while saving bio.'),
      };
    }
  }, []);

  const createChat = useCallback(
    async (targetNames: string[], chatName?: string): Promise<{ok: boolean; error?: string}> => {
      try {
        const res = await fetch('/api/chats', {
          method: 'POST',
          credentials: 'include',
          headers: buildAuthHeaders(authTokenRef.current ?? inMemoryAuthToken, {
            'Content-Type': 'application/json',
          }),
          body: JSON.stringify({targetNames, chatName}),
        });
        const data = (await res.json().catch(() => ({}))) as {
          chat?: ChatConversation;
          error?: string;
        };
        if (!res.ok || !data.chat) {
          return {
            ok: false,
            error: data.error
              ? translateServerMessage(data.error)
              : tr('Kon chat niet starten.', 'Could not start chat.'),
          };
        }
        const targetChat = data.chat;
        if (!chatsRef.current.some((c) => c.id === targetChat.id)) {
          setDraftChat(targetChat);
        }
        setActiveChatId(targetChat.id);
        return {ok: true};
      } catch {
        return {
          ok: false,
          error: tr('Verbindingsfout bij aanmaken van chat.', 'Connection error while creating chat.'),
        };
      }
    },
    [],
  );

  const openDirectChatWithUser = useCallback(
    async (targetUsername: string): Promise<{ok: boolean; error?: string}> => {
      const cleaned = targetUsername.replace(/\s+/g, ' ').trim();
      const targetLower = cleaned.toLowerCase();
      const myLower = senderNameRef.current.trim().toLowerCase();
      if (!cleaned || !myLower || targetLower === myLower) {
        return {ok: false, error: tr('Ongeldige gebruiker.', 'Invalid user.')};
      }
      const existing = chatsRef.current.find(
        (c) =>
          c.type === 'private' &&
          !c.hasCustomName &&
          Array.isArray(c.participants) &&
          c.participants.length === 2 &&
          c.participants.includes(myLower) &&
          c.participants.includes(targetLower),
      );
      if (existing) {
        selectChat(existing.id);
        return {ok: true};
      }
      return createChat([cleaned]);
    },
    [createChat, selectChat],
  );

  const deleteChat = useCallback(async (chatId: string): Promise<boolean> => {
    try {
      const res = await fetch(`/api/chats/${encodeURIComponent(chatId)}`, {
        method: 'DELETE',
        credentials: 'include',
        headers: buildAuthHeaders(authTokenRef.current ?? inMemoryAuthToken),
      });
      if (!res.ok) {
        return false;
      }
      if (chatId && chatId !== 'public') {
        deletedChatIdsRef.current.add(chatId);
      }
      if (draftChatRef.current?.id === chatId) {
        draftChatRef.current = null;
        setDraftChat(null);
      }
      setChats((prev) => prev.filter((c) => c.id !== chatId));
      setRawMessages((prev) => prev.filter((m) => (m.chatId || 'public') !== chatId));
      setRawPendingMessages((prev) => {
        const removed = prev.filter((m) => (m.chatId || 'public') === chatId);
        for (const r of removed) {
          clearPendingSendTimer(r.id);
          pendingSendsRef.current.delete(r.id);
        }
        return prev.filter((m) => (m.chatId || 'public') !== chatId);
      });
      setUnreadByChatId((prev) => {
        if (!(chatId in prev)) return prev;
        const next = {...prev};
        delete next[chatId];
        return next;
      });
      if (activeChatIdRef.current === chatId) {
        setActiveChatId('public');
      }
      if (!isGuestRef.current) {
        void deleteChatBackupFromFirestore(backupCacheRef.current, chatId).catch(() => {});
      }
      return true;
    } catch {
      return false;
    }
  }, [clearPendingSendTimer]);

  const updateChatName = useCallback(
    async (chatId: string, name: string): Promise<{ok: boolean; error?: string}> => {
      try {
        const res = await fetch(`/api/chats/${encodeURIComponent(chatId)}/name`, {
          method: 'PATCH',
          credentials: 'include',
          headers: buildAuthHeaders(authTokenRef.current ?? inMemoryAuthToken, {
            'Content-Type': 'application/json',
          }),
          body: JSON.stringify({name}),
        });
        const data = (await res.json().catch(() => ({}))) as {
          chat?: ChatConversation;
          error?: string;
        };
        if (!res.ok || !data.chat) {
          return {
            ok: false,
            error: data.error
              ? translateServerMessage(data.error)
              : tr('Groepsnaam opslaan mislukt.', 'Could not save group name.'),
          };
        }
        setChats((prev) => prev.map((c) => (c.id === chatId ? data.chat! : c)));
        return {ok: true};
      } catch {
        return {
          ok: false,
          error: tr(
            'Verbindingsfout bij wijzigen van groepsnaam.',
            'Connection error while updating group name.',
          ),
        };
      }
    },
    [],
  );

  const uploadChatAvatar = useCallback(
    async (chatId: string, file: File): Promise<{ok: boolean; error?: string}> => {
      const formData = new FormData();
      formData.append('avatar', file);
      try {
        const res = await fetch(`/api/chats/${encodeURIComponent(chatId)}/avatar`, {
          method: 'PUT',
          credentials: 'include',
          headers: buildAuthHeaders(authTokenRef.current ?? inMemoryAuthToken),
          body: formData,
        });
        const data = (await res.json().catch(() => ({}))) as {
          chat?: ChatConversation;
          error?: string;
        };
        if (!res.ok || !data.chat) {
          return {
            ok: false,
            error: data.error
              ? translateServerMessage(data.error)
              : tr('Groepsfoto opslaan mislukt.', 'Could not save group photo.'),
          };
        }
        setChats((prev) => prev.map((c) => (c.id === chatId ? data.chat! : c)));
        return {ok: true};
      } catch {
        return {
          ok: false,
          error: tr(
            'Verbindingsfout bij uploaden van groepsfoto.',
            'Connection error while uploading group photo.',
          ),
        };
      }
    },
    [],
  );

  const removeChatAvatar = useCallback(
    async (chatId: string): Promise<{ok: boolean; error?: string}> => {
      try {
        const res = await fetch(`/api/chats/${encodeURIComponent(chatId)}/avatar`, {
          method: 'DELETE',
          credentials: 'include',
          headers: buildAuthHeaders(authTokenRef.current ?? inMemoryAuthToken),
        });
        const data = (await res.json().catch(() => ({}))) as {
          chat?: ChatConversation;
          error?: string;
        };
        if (!res.ok || !data.chat) {
          return {
            ok: false,
            error: data.error
              ? translateServerMessage(data.error)
              : tr('Groepsfoto verwijderen mislukt.', 'Could not remove group photo.'),
          };
        }
        setChats((prev) => prev.map((c) => (c.id === chatId ? data.chat! : c)));
        return {ok: true};
      } catch {
        return {
          ok: false,
          error: tr(
            'Verbindingsfout bij verwijderen van groepsfoto.',
            'Connection error while removing group photo.',
          ),
        };
      }
    },
    [],
  );

  const sendMessage = useCallback(
    (
      text: string,
      items: QueuedMedia[],
      uploadTasks?: Map<string, UploadTask>,
    ): string | null => {
      const trimmed = text.trim();
      if (!trimmed && items.length === 0) {
        return null;
      }
      if (!isAuthenticatedRef.current || !senderNameRef.current || !senderIdRef.current) {
        return null;
      }
      if (isGuestRef.current) {
        if (items.length > 0) {
          setErrorMessage(
            tr(
              'Zonder account kun je geen foto’s, video’s, audioberichten of bestanden versturen. Log in om media te delen.',
              'You cannot send photos, videos, voice messages, or files without an account. Sign in to share media.',
            ),
          );
          return null;
        }
        const currentLimits = guestLimitsRef.current;
        if (currentLimits && currentLimits.messagesUsed >= currentLimits.maxMessages) {
          setErrorMessage(
            tr(
              'Dagelijkse limiet bereikt: zonder account kun je maximaal 3 berichten per dag sturen. Log in voor onbeperkt chatten.',
              'Daily limit reached: without an account you can send up to 3 messages per day. Sign in for unlimited chat.',
            ),
          );
          return null;
        }
      }

      const id = generateId();
      const targetChatId = activeChatIdRef.current || 'public';
      if (frozenChatIdsRef.current.has(targetChatId)) {
        setErrorMessage(
          tr(
            'Deze chat is bevroren omdat een van jullie de ander heeft geblokkeerd.',
            'This chat is frozen because one of you blocked the other.',
          ),
        );
        return null;
      }
      const now = Date.now();
      sentFromThisTabRef.current.add(id);

      const readyAttachments = items
        .filter((q) => q.status === 'ready' && q.attachment)
        .map((q) => q.attachment!);
      const uploadingItems = items.filter((q) => q.status === 'uploading');

      if (uploadingItems.length === 0) {
        const optimistic: ChatMessage = {
          id,
          clientId: id,
          chatId: targetChatId,
          senderId: senderIdRef.current,
          senderName: senderNameRef.current,
          ...(isGuestRef.current ? {senderGuest: true, isGuest: true} : {}),
          text: trimmed,
          attachments: readyAttachments,
          createdAt: now,
        };
        setRawPendingMessages((prev) => [...prev, optimistic]);
        dispatchSendWithFallback({
          id,
          chatId: targetChatId,
          text: trimmed,
          attachments: readyAttachments,
        });
        return id;
      }

      const pendingMsg: ChatMessage = {
        id,
        clientId: id,
        chatId: targetChatId,
        senderId: senderIdRef.current,
        senderName: senderNameRef.current,
        ...(isGuestRef.current ? {senderGuest: true, isGuest: true} : {}),
        text: trimmed,
        attachments: [
          ...readyAttachments,
          ...uploadingItems.map((u) => ({
            id: u.localId,
            url: u.previewUrl,
            kind: u.kind,
            mimeType: u.file.type || 'application/octet-stream',
            fileName: u.file.name,
            size: u.file.size,
          })),
        ],
        createdAt: now,
      };
      setRawPendingMessages((prev) => [...prev, pendingMsg]);
      setPendingProgress((prev) => ({...prev, [id]: 5}));

      const uploadPromises = items.map(async (item) => {
        if (item.status === 'ready' && item.attachment) {
          return item.attachment;
        }
        const existingTask = uploadTasks?.get(item.localId);
        if (existingTask) {
          return existingTask.promise;
        }
        const task = startFileUploadTask(item.file, (pct) => {
          setPendingProgress((prev) => ({...prev, [id]: pct}));
        });
        return task.promise;
      });

      void Promise.all(uploadPromises)
        .then((finalAttachments) => {
          setPendingProgress((prev) => {
            const next = {...prev};
            delete next[id];
            return next;
          });
          if (pendingDeletesRef.current.has(id) || hardDeletedIdsRef.current.has(id)) {
            return;
          }
          dispatchSendWithFallback({
            id,
            chatId: targetChatId,
            text: trimmed,
            attachments: finalAttachments,
          });
        })
        .catch(() => {
          setRawPendingMessages((prev) => prev.filter((m) => m.id !== id));
          setPendingProgress((prev) => {
            const next = {...prev};
            delete next[id];
            return next;
          });
          setErrorMessage(
            tr(
              'Een of meer bestanden konden niet worden verzonden.',
              'One or more files could not be sent.',
            ),
          );
        });

      return id;
    },
    [dispatchSendWithFallback],
  );

  const sendSticker = useCallback(
    (sticker: UserSticker): string | null => {
      if (isGuestRef.current) {
        setErrorMessage(
          tr(
            'Zonder account kun je geen stickers of afbeeldingen versturen. Log in om stickers te delen.',
            'You cannot send stickers or images without an account. Sign in to share stickers.',
          ),
        );
        return null;
      }
      if (!isAuthenticatedRef.current || !senderNameRef.current || !senderIdRef.current) {
        pendingPostAuthStickersRef.current.push(sticker);
        void ensureGuestSession();
        return null;
      }
      const id = generateId();
      const targetChatId = activeChatIdRef.current || 'public';
      if (frozenChatIdsRef.current.has(targetChatId)) {
        setErrorMessage(
          tr(
            'Deze chat is bevroren omdat een van jullie de ander heeft geblokkeerd.',
            'This chat is frozen because one of you blocked the other.',
          ),
        );
        return null;
      }
      sentFromThisTabRef.current.add(id);
      const attachment: MediaAttachment = {
        id: sticker.id,
        url: sticker.url,
        kind: 'image',
        mimeType: sticker.url.toLowerCase().endsWith('.webp') ? 'image/webp' : 'image/png',
        fileName: sticker.name || 'Sticker',
        size: sticker.size,
        isSticker: true,
      };
      const optimistic: ChatMessage = {
        id,
        clientId: id,
        chatId: targetChatId,
        senderId: senderIdRef.current,
        senderName: senderNameRef.current,
        ...(isGuestRef.current ? {senderGuest: true, isGuest: true} : {}),
        text: '',
        attachments: [attachment],
        createdAt: Date.now(),
      };
      setRawPendingMessages((prev) => [...prev, optimistic]);
      dispatchSendWithFallback({
        id,
        chatId: targetChatId,
        text: '',
        attachments: [attachment],
      });
      return id;
    },
    [dispatchSendWithFallback, ensureGuestSession],
  );

  const createSticker = useCallback(
    async (
      file: File,
      name?: string,
    ): Promise<{ok: boolean; sticker?: UserSticker; error?: string}> => {
      const readBlobAsDataUrl = (input: Blob): Promise<string> =>
        new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            if (typeof reader.result === 'string' && reader.result.startsWith('data:image/')) {
              resolve(reader.result);
            } else {
              reject(new Error('INVALID_DATA_URL'));
            }
          };
          reader.onerror = () => reject(new Error('READ_FAILED'));
          reader.readAsDataURL(input);
        });

      try {
        const activeToken = authTokenRef.current ?? inMemoryAuthToken;
        let res: Response;
        try {
          const imageDataUrl = await readBlobAsDataUrl(file);
          res = await fetch('/api/stickers', {
            method: 'POST',
            credentials: 'include',
            headers: buildAuthHeaders(activeToken, {
              'Content-Type': 'application/json',
            }),
            body: JSON.stringify({
              imageDataUrl,
              fileName: file.name,
              name: name || 'Sticker',
            }),
          });
        } catch {
          const formData = new FormData();
          formData.append('sticker', file);
          if (name) {
            formData.append('name', name);
          }
          res = await fetch('/api/stickers', {
            method: 'POST',
            credentials: 'include',
            headers: buildAuthHeaders(activeToken),
            body: formData,
          });
        }

        if (res.status === 413) {
          return {
            ok: false,
            error: tr('Stickerbestand is te groot voor de server.', 'Sticker file is too large for the server.'),
          };
        }

        const rawText = await res.text().catch(() => '');
        let data: {sticker?: UserSticker; error?: string} = {};
        if (rawText) {
          try {
            data = JSON.parse(rawText) as {sticker?: UserSticker; error?: string};
          } catch {
            data = {};
          }
        }

        if (!res.ok || !data.sticker) {
          return {
            ok: false,
            error: data.error
              ? translateServerMessage(data.error)
              : tr(
                  `Sticker opslaan mislukt (status ${res.status}).`,
                  `Could not save sticker (status ${res.status}).`,
                ),
          };
        }
        const savedSticker = data.sticker;
        const persistLocally = !isAuthenticatedRef.current || isGuestRef.current;
        setStickers((prev) => {
          const next = prev.some((s) => s.id === savedSticker.id || s.url === savedSticker.url)
            ? prev
            : [savedSticker, ...prev];
          if (persistLocally) {
            saveLocalStickers(next);
          }
          return next;
        });
        return {ok: true, sticker: savedSticker};
      } catch {
        return {
          ok: false,
          error: tr('Verbindingsfout bij opslaan van sticker.', 'Connection error while saving sticker.'),
        };
      }
    },
    [],
  );

  const saveStickerFromAttachment = useCallback(
    async (
      attachment: MediaAttachment,
    ): Promise<{ok: boolean; alreadySaved?: boolean; error?: string}> => {
      if (!attachment.url || !attachment.url.startsWith('/uploads/')) {
        return {
          ok: false,
          error: tr(
            'Even wachten tot de sticker klaar is met uploaden.',
            'Please wait until the sticker finishes uploading.',
          ),
        };
      }
      try {
        const res = await fetch('/api/stickers/from-attachment', {
          method: 'POST',
          credentials: 'include',
          headers: buildAuthHeaders(authTokenRef.current ?? inMemoryAuthToken, {
            'Content-Type': 'application/json',
          }),
          body: JSON.stringify({
            url: attachment.url,
            name: attachment.fileName,
            size: attachment.size,
          }),
        });
        const rawText = await res.text().catch(() => '');
        let data: {sticker?: UserSticker; alreadySaved?: boolean; error?: string} = {};
        if (rawText) {
          try {
            data = JSON.parse(rawText) as {
              sticker?: UserSticker;
              alreadySaved?: boolean;
              error?: string;
            };
          } catch {
            data = {};
          }
        }
        if (!res.ok || !data.sticker) {
          return {
            ok: false,
            error: data.error
              ? translateServerMessage(data.error)
              : tr(
                  `Kon sticker niet opslaan (status ${res.status}).`,
                  `Could not save sticker (status ${res.status}).`,
                ),
          };
        }
        const savedSticker = data.sticker;
        const persistLocally = !isAuthenticatedRef.current || isGuestRef.current;
        setStickers((prev) => {
          const next = prev.some((s) => s.id === savedSticker.id || s.url === savedSticker.url)
            ? prev
            : [savedSticker, ...prev];
          if (persistLocally) {
            saveLocalStickers(next);
          }
          return next;
        });
        return {ok: true, alreadySaved: Boolean(data.alreadySaved)};
      } catch {
        return {
          ok: false,
          error: tr('Verbindingsfout bij opslaan van sticker.', 'Connection error while saving sticker.'),
        };
      }
    },
    [],
  );

  const deleteSticker = useCallback(async (stickerId: string): Promise<boolean> => {
    const persistLocally = !isAuthenticatedRef.current || isGuestRef.current;
    try {
      const res = await fetch(`/api/stickers/${encodeURIComponent(stickerId)}`, {
        method: 'DELETE',
        credentials: 'include',
        headers: buildAuthHeaders(authTokenRef.current ?? inMemoryAuthToken),
      });
      if (!res.ok && !persistLocally) {
        return false;
      }
      setStickers((prev) => {
        const next = prev.filter((s) => s.id !== stickerId);
        if (persistLocally) {
          saveLocalStickers(next);
        }
        return next;
      });
      return true;
    } catch {
      if (persistLocally) {
        setStickers((prev) => {
          const next = prev.filter((s) => s.id !== stickerId);
          saveLocalStickers(next);
          return next;
        });
        return true;
      }
      return false;
    }
  }, []);

  const editMessage = useCallback(
    async (
      messageId: string,
      text: string,
      attachments?: MediaAttachment[],
    ): Promise<boolean> => {
      if (!senderIdRef.current || !isAuthenticatedRef.current) {
        return false;
      }
      const existing = rawMessagesRef.current.find((m) => m.id === messageId) ?? null;
      if (!existing || existing.deletedBy || existing.deletedKind) {
        return false;
      }
      pendingEditsRef.current.set(messageId, {
        messageId,
        text,
        attachments,
        previousMessage: existing,
        requestedAt: Date.now(),
      });
      setRawMessages((prev) =>
        prev.map((m) =>
          m.id === messageId
            ? {
                ...m,
                text,
                attachments: attachments ?? m.attachments,
                editedAt: Date.now(),
              }
            : m,
        ),
      );
      clearPendingEditTimer(messageId);
      const sent = sendWsEvent({
        type: 'message:edit',
        messageId,
        senderId: senderIdRef.current,
        text,
        ...(attachments !== undefined ? {attachments} : {}),
      });
      if (!sent) {
        return editMessageViaHttp(messageId, text, attachments);
      }
      const timer = window.setTimeout(() => {
        pendingEditTimersRef.current.delete(messageId);
        if (pendingEditsRef.current.has(messageId)) {
          void editMessageViaHttp(messageId, text, attachments);
        }
      }, 2500);
      pendingEditTimersRef.current.set(messageId, timer);
      return true;
    },
    [clearPendingEditTimer, editMessageViaHttp, sendWsEvent],
  );

  const toggleMessageReaction = useCallback(
    (messageId: string, emoji: string) => {
      const cleanEmoji = emoji.trim();
      const myName = senderNameRef.current.trim();
      const myLower = myName.toLowerCase();
      if (!messageId || !cleanEmoji || !myName || !isAuthenticatedRef.current) {
        return;
      }
      setRawMessages((prev) =>
        prev.map((m) => {
          if (m.id !== messageId || m.deletedBy || m.deletedKind) {
            return m;
          }
          const nextReactions: Record<string, string[]> = {...(m.reactions ?? {})};
          const list = Array.isArray(nextReactions[cleanEmoji]) ? [...nextReactions[cleanEmoji]] : [];
          const existingIdx = list.findIndex((n) => n.trim().toLowerCase() === myLower);
          if (existingIdx !== -1) {
            list.splice(existingIdx, 1);
            if (list.length === 0) {
              delete nextReactions[cleanEmoji];
            } else {
              nextReactions[cleanEmoji] = list;
            }
          } else {
            list.push(myName);
            nextReactions[cleanEmoji] = list;
          }
          if (Object.keys(nextReactions).length === 0) {
            const copy = {...m};
            delete copy.reactions;
            return copy;
          }
          return {...m, reactions: nextReactions};
        }),
      );
      sendWsEvent({
        type: 'message:react',
        messageId,
        emoji: cleanEmoji,
      });
    },
    [sendWsEvent],
  );

  const deleteMessage = useCallback(
    async (messageId: string): Promise<void> => {
      if (!senderIdRef.current || !isAuthenticatedRef.current) {
        return;
      }
      const existingConfirmed = rawMessagesRef.current.find((m) => m.id === messageId) ?? null;
      const existingPending = pendingRef.current.find((m) => m.id === messageId) ?? null;

      // Cancel pending send if deleting an optimistic/unsent message
      clearPendingSendTimer(messageId);
      pendingSendsRef.current.delete(messageId);
      clearPendingEditTimer(messageId);
      pendingEditsRef.current.delete(messageId);
      if (existingPending) {
        setRawPendingMessages((prev) => prev.filter((m) => m.id !== messageId));
        setPendingProgress((prev) => {
          if (!(messageId in prev)) return prev;
          const next = {...prev};
          delete next[messageId];
          return next;
        });
      }

      const isAlreadySoftDeleted = Boolean(
        existingConfirmed && (existingConfirmed.deletedBy || existingConfirmed.deletedKind),
      );
      const isHard = !existingConfirmed || isAlreadySoftDeleted;

      pendingDeletesRef.current.set(messageId, {
        messageId,
        previousMessage: existingConfirmed,
        isHard,
        requestedAt: Date.now(),
      });

      if (isHard) {
        setRawMessages((prev) => prev.filter((m) => m.id !== messageId));
      } else if (existingConfirmed) {
        let deletedKind: ChatMessage['deletedKind'] = 'text';
        if (existingConfirmed.attachments.length > 0 && !existingConfirmed.text.trim()) {
          const firstKind = existingConfirmed.attachments[0].kind;
          deletedKind =
            firstKind === 'image' || firstKind === 'video' || firstKind === 'audio'
              ? firstKind
              : 'file';
        }
        setRawMessages((prev) =>
          prev.map((m) =>
            m.id === messageId
              ? applyDeletedStateToMessage(m, deletedKind, senderNameRef.current)
              : m,
          ),
        );
      }

      // If it was purely local and never confirmed on server, still tell server once in case it landed
      clearPendingDeleteTimer(messageId);
      const sent = sendWsEvent({
        type: 'message:delete',
        messageId,
        senderId: senderIdRef.current,
      });
      if (!sent) {
        void deleteMessageViaHttp(messageId);
        return;
      }
      const timer = window.setTimeout(() => {
        pendingDeleteTimersRef.current.delete(messageId);
        if (pendingDeletesRef.current.has(messageId)) {
          void deleteMessageViaHttp(messageId);
        }
      }, 2500);
      pendingDeleteTimersRef.current.set(messageId, timer);
    },
    [clearPendingDeleteTimer, clearPendingEditTimer, clearPendingSendTimer, deleteMessageViaHttp, sendWsEvent],
  );

  const reportUser = useCallback(
    async (targetName: string, reason: string): Promise<{ok: boolean; error?: string}> => {
      try {
        const res = await fetch('/api/reports', {
          method: 'POST',
          credentials: 'include',
          headers: buildAuthHeaders(authTokenRef.current ?? inMemoryAuthToken, {
            'Content-Type': 'application/json',
          }),
          body: JSON.stringify({targetName, reason}),
        });
        const data = (await res.json().catch(() => ({}))) as {error?: string};
        if (!res.ok) {
          return {
            ok: false,
            error: data.error
              ? translateServerMessage(data.error)
              : tr('Kon gebruiker niet melden.', 'Could not report user.'),
          };
        }
        return {ok: true};
      } catch {
        return {
          ok: false,
          error: tr('Verbindingsfout bij het melden.', 'Connection error while reporting.'),
        };
      }
    },
    [],
  );

  const blockPersonalUser = useCallback(
    async (targetName: string): Promise<{ok: boolean; error?: string}> => {
      try {
        const res = await fetch('/api/users/personal-block', {
          method: 'POST',
          credentials: 'include',
          headers: buildAuthHeaders(authTokenRef.current ?? inMemoryAuthToken, {
            'Content-Type': 'application/json',
          }),
          body: JSON.stringify({targetName, blocked: true}),
        });
        const data = (await res.json().catch(() => ({}))) as {
          blockedUsers?: string[];
          error?: string;
        };
        if (!res.ok) {
          return {
            ok: false,
            error: data.error
              ? translateServerMessage(data.error)
              : tr('Blokkeren mislukt.', 'Could not block user.'),
          };
        }
        if (Array.isArray(data.blockedUsers)) {
          setBlockedUsers(data.blockedUsers);
        }
        return {ok: true};
      } catch {
        return {
          ok: false,
          error: tr('Verbindingsfout bij blokkeren.', 'Connection error while blocking.'),
        };
      }
    },
    [],
  );

  const unblockPersonalUser = useCallback(
    async (targetName: string): Promise<{ok: boolean; error?: string}> => {
      try {
        const res = await fetch('/api/users/personal-block', {
          method: 'POST',
          credentials: 'include',
          headers: buildAuthHeaders(authTokenRef.current ?? inMemoryAuthToken, {
            'Content-Type': 'application/json',
          }),
          body: JSON.stringify({targetName, blocked: false}),
        });
        const data = (await res.json().catch(() => ({}))) as {
          blockedUsers?: string[];
          error?: string;
        };
        if (!res.ok) {
          return {
            ok: false,
            error: data.error
              ? translateServerMessage(data.error)
              : tr('Deblokkeren mislukt.', 'Could not unblock user.'),
          };
        }
        if (Array.isArray(data.blockedUsers)) {
          setBlockedUsers(data.blockedUsers);
        }
        return {ok: true};
      } catch {
        return {
          ok: false,
          error: tr('Verbindingsfout bij deblokkeren.', 'Connection error while unblocking.'),
        };
      }
    },
    [],
  );

  const fetchReports = useCallback(async () => {
    try {
      const res = await fetch('/api/reports', {
        credentials: 'include',
        headers: buildAuthHeaders(authTokenRef.current ?? inMemoryAuthToken),
      });
      if (!res.ok) {
        return;
      }
      const data = (await res.json()) as {reports?: StoredReport[]};
      if (Array.isArray(data.reports)) {
        setReports(data.reports);
      }
    } catch {
      // Ignore transient error
    }
  }, []);

  const deleteReport = useCallback(async (reportId: string): Promise<boolean> => {
    try {
      const res = await fetch(`/api/reports/${encodeURIComponent(reportId)}`, {
        method: 'DELETE',
        credentials: 'include',
        headers: buildAuthHeaders(authTokenRef.current ?? inMemoryAuthToken),
      });
      if (!res.ok) {
        return false;
      }
      setReports((prev) => prev.filter((r) => r.id !== reportId));
      return true;
    } catch {
      return false;
    }
  }, []);

  const [unblockRequests, setUnblockRequests] = useState<UnblockRequest[]>([]);

  const fetchUnblockRequests = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/unblock-requests', {
        credentials: 'include',
        headers: buildAuthHeaders(authTokenRef.current ?? inMemoryAuthToken),
      });
      if (!res.ok) {
        return;
      }
      const data = (await res.json()) as {unblockRequests?: UnblockRequest[]};
      if (Array.isArray(data.unblockRequests)) {
        setUnblockRequests(data.unblockRequests);
      }
    } catch {
      // ignore
    }
  }, []);

  const fetchAdminUsers = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/users', {
        credentials: 'include',
        headers: buildAuthHeaders(authTokenRef.current ?? inMemoryAuthToken),
      });
      if (!res.ok) {
        return;
      }
      const data = (await res.json()) as {users?: AdminUserRecord[]};
      if (Array.isArray(data.users)) {
        setAdminUsers(data.users);
      }
    } catch {
      // Ignore transient error
    }
  }, []);

  const adminUnblockUser = useCallback(async (username: string): Promise<{ok: boolean; error?: string}> => {
    try {
      const res = await fetch('/api/admin/users/unblock', {
        method: 'POST',
        credentials: 'include',
        headers: buildAuthHeaders(authTokenRef.current ?? inMemoryAuthToken, {
          'Content-Type': 'application/json',
        }),
        body: JSON.stringify({username}),
      });
      const data = (await res.json().catch(() => ({}))) as {error?: string};
      if (!res.ok) {
        return {
          ok: false,
          error: data.error
            ? translateServerMessage(data.error)
            : tr('Openzetten mislukt.', 'Could not unblock account.'),
        };
      }
      await fetchAdminUsers();
      await fetchUnblockRequests();
      return {ok: true};
    } catch {
      return {
        ok: false,
        error: tr('Verbindingsfout bij openzetten.', 'Connection error while unblocking account.'),
      };
    }
  }, [fetchAdminUsers, fetchUnblockRequests]);

  const rejectUnblockRequest = useCallback(async (requestId: string): Promise<{ok: boolean; error?: string}> => {
    try {
      const res = await fetch(`/api/admin/unblock-requests/${encodeURIComponent(requestId)}/reject`, {
        method: 'POST',
        credentials: 'include',
        headers: buildAuthHeaders(authTokenRef.current ?? inMemoryAuthToken),
      });
      const data = (await res.json().catch(() => ({}))) as {request?: UnblockRequest; error?: string};
      if (!res.ok) {
        return {
          ok: false,
          error: data.error
            ? translateServerMessage(data.error)
            : tr('Afwijzen mislukt.', 'Could not reject request.'),
        };
      }
      if (data.request) {
        setUnblockRequests((prev) =>
          prev.map((r) => (r.id === requestId ? data.request! : r)),
        );
      } else {
        await fetchUnblockRequests();
      }
      return {ok: true};
    } catch {
      return {
        ok: false,
        error: tr('Verbindingsfout bij afwijzen.', 'Connection error while rejecting request.'),
      };
    }
  }, [fetchUnblockRequests]);

  const deleteUnblockRequest = useCallback(async (requestId: string): Promise<boolean> => {
    try {
      const res = await fetch(`/api/admin/unblock-requests/${encodeURIComponent(requestId)}`, {
        method: 'DELETE',
        credentials: 'include',
        headers: buildAuthHeaders(authTokenRef.current ?? inMemoryAuthToken),
      });
      if (!res.ok) {
        return false;
      }
      setUnblockRequests((prev) => prev.filter((r) => r.id !== requestId));
      return true;
    } catch {
      return false;
    }
  }, []);

  const verifyUser = useCallback(
    async (
      username: string,
      verified: boolean,
      badgeColor?: BadgeColor,
    ): Promise<{ok: boolean; error?: string}> => {
      try {
        const res = await fetch('/api/admin/users/verify', {
          method: 'POST',
          credentials: 'include',
          headers: buildAuthHeaders(authTokenRef.current ?? inMemoryAuthToken, {
            'Content-Type': 'application/json',
          }),
          body: JSON.stringify({username, verified, badgeColor}),
        });
        const data = (await res.json().catch(() => ({}))) as {error?: string};
        if (!res.ok) {
          return {
            ok: false,
            error: data.error
              ? translateServerMessage(data.error)
              : tr('Verifiëren mislukt.', 'Could not update verification.'),
          };
        }
        await fetchAdminUsers();
        return {ok: true};
      } catch {
        return {
          ok: false,
          error: tr('Verbindingsfout bij verifiëren.', 'Connection error while updating verification.'),
        };
      }
    },
    [fetchAdminUsers],
  );

  const blockUser = useCallback(
    async (username: string, blocked: boolean): Promise<{ok: boolean; error?: string}> => {
      try {
        const res = await fetch('/api/admin/users/block', {
          method: 'POST',
          credentials: 'include',
          headers: buildAuthHeaders(authTokenRef.current ?? inMemoryAuthToken, {
            'Content-Type': 'application/json',
          }),
          body: JSON.stringify({username, blocked}),
        });
        const data = (await res.json().catch(() => ({}))) as {error?: string};
        if (!res.ok) {
          return {
            ok: false,
            error: data.error
              ? translateServerMessage(data.error)
              : tr('Blokkeren mislukt.', 'Could not update block status.'),
          };
        }
        await fetchAdminUsers();
        return {ok: true};
      } catch {
        return {
          ok: false,
          error: tr('Verbindingsfout bij blokkeren.', 'Connection error while updating block status.'),
        };
      }
    },
    [fetchAdminUsers],
  );

  const deleteUser = useCallback(
    async (username: string): Promise<{ok: boolean; error?: string}> => {
      try {
        const res = await fetch('/api/admin/users/delete', {
          method: 'POST',
          credentials: 'include',
          headers: buildAuthHeaders(authTokenRef.current ?? inMemoryAuthToken, {
            'Content-Type': 'application/json',
          }),
          body: JSON.stringify({username}),
        });
        const data = (await res.json().catch(() => ({}))) as {error?: string};
        if (!res.ok) {
          return {
            ok: false,
            error: data.error
              ? translateServerMessage(data.error)
              : tr('Verwijderen mislukt.', 'Could not delete user.'),
          };
        }
        await fetchAdminUsers();
        await fetchReports();
        return {ok: true};
      } catch {
        return {
          ok: false,
          error: tr('Verbindingsfout bij verwijderen.', 'Connection error while deleting user.'),
        };
      }
    },
    [fetchAdminUsers, fetchReports],
  );

  const visibleChats = useMemo(() => {
    if (!draftChat || chats.some((c) => c.id === draftChat.id)) {
      return chats;
    }
    return [...chats, draftChat];
  }, [chats, draftChat]);

  const blockedSet = useMemo(() => new Set(blockedUsers), [blockedUsers]);
  const blockedBySet = useMemo(() => new Set(blockedByUsers), [blockedByUsers]);
  const myLower = senderName.trim().toLowerCase();

  const frozenDmByChatId = useMemo(() => {
    const map: Record<string, DmFreezeInfo> = {};
    for (const chat of visibleChats) {
      if (
        chat.type === 'private' &&
        !chat.hasCustomName &&
        Array.isArray(chat.participants) &&
        chat.participants.length === 2
      ) {
        const partnerLower = chat.participants.find((p) => p !== myLower) ?? '';
        if (!partnerLower) {
          continue;
        }
        const iBlocked = blockedSet.has(partnerLower);
        const theyBlocked = blockedBySet.has(partnerLower);
        if (iBlocked || theyBlocked) {
          map[chat.id] = {
            isFrozen: true,
            partnerName: getChatDisplayLabel(chat, senderName),
            iBlocked,
            theyBlocked,
          };
        }
      }
    }
    return map;
  }, [blockedBySet, blockedSet, myLower, senderName, visibleChats]);

  frozenChatIdsRef.current = new Set(Object.keys(frozenDmByChatId));
  const activeDmFreezeInfo = frozenDmByChatId[activeChatId] ?? null;

  const activeChat = useMemo(
    () => visibleChats.find((c) => c.id === activeChatId),
    [activeChatId, visibleChats],
  );
  const isActiveDirectChat = Boolean(
    activeChat &&
      activeChat.type === 'private' &&
      !activeChat.hasCustomName &&
      (activeChat.participants?.length ?? 0) === 2,
  );

  const messages = useMemo(
    () =>
      rawMessages.filter(
        (m) =>
          (m.chatId || 'public') === activeChatId &&
          (isActiveDirectChat || !blockedSet.has(m.senderName.trim().toLowerCase())),
      ),
    [activeChatId, blockedSet, isActiveDirectChat, rawMessages],
  );

  const pendingMessages = useMemo(
    () => rawPendingMessages.filter((m) => (m.chatId || 'public') === activeChatId),
    [activeChatId, rawPendingMessages],
  );

  const setTyping = useCallback(
    (chatId: string, isTyping: boolean) => {
      if (!chatId || !isAuthenticatedRef.current || frozenChatIdsRef.current.has(chatId)) {
        return;
      }
      sendWsEvent({type: 'typing:set', chatId, isTyping});
    },
    [sendWsEvent],
  );

  const visibleTypingByChatId = useMemo(() => {
    const filtered: Record<string, string[]> = {};
    for (const [chatId, names] of Object.entries(typingByChatId)) {
      if (frozenDmByChatId[chatId]?.isFrozen) {
        continue;
      }
      const valid = names.filter((n) => {
        const lower = n.trim().toLowerCase();
        return lower && lower !== myLower && !blockedSet.has(lower);
      });
      if (valid.length > 0) {
        filtered[chatId] = valid;
      }
    }
    return filtered;
  }, [blockedSet, frozenDmByChatId, myLower, typingByChatId]);

  const typingUsersForActiveChat = useMemo(
    () => visibleTypingByChatId[activeChatId] ?? [],
    [activeChatId, visibleTypingByChatId],
  );

  const isMats = !isGuest && myLower === 'mats';
  const isModerator = !isGuest && (myLower === 'mats' || myLower === 'admin' || isTester);
  const canDeleteDeletedMessages =
    !isGuest && (myLower === 'mats' || myLower === 'loek' || myLower === 'admin' || isTester);
  const canVerifyUsers = !isGuest && (myLower === 'mats' || myLower === 'admin' || isTester);
  const myAvatarUrl = myLower ? profiles[myLower] : undefined;
  const myBio = !isGuest && myLower ? (bios[myLower] ?? '') : '';

  const clearBlockedAccount = useCallback(() => {
    setBlockedAccount(null);
    setNameError(null);
  }, []);

  return {
    authToken,
    isAuthenticated,
    isCheckingSession,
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
    clearNameError: useCallback(() => setNameError(null), []),
    requestAuthCode,
    verifyAuthCode,
    resendAuthCode,
    cancelEmailChallenge,
    loginWithAccount,
    registerAccount,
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
    chats: visibleChats,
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
    clearError: useCallback(() => setErrorMessage(null), []),
    notificationState,
    toggleNotifications,
    ensureNotificationsRequested,
    inAppNotification,
    dismissInAppNotification,
    myConnectionId,
    callsByChatId,
    typingByChatId: visibleTypingByChatId,
    typingUsersForActiveChat,
    setTyping,
    sendWsEvent,
    subscribeCallEvents,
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
  };
}
