import {
  collection,
  deleteDoc,
  doc,
  type DocumentData,
  getDocs,
  limit,
  query,
  type Query,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
  serverTimestamp,
  startAfter,
  where,
  writeBatch,
} from 'firebase/firestore';
import {auth, db, handleFirestoreError, OperationType} from '../firebase.ts';
import type {ChatConversation, ChatMessage, MediaAttachment} from '../types.ts';

const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const MAX_CHATS_PER_BACKUP = 500;
const RESTORE_MESSAGES_PAGE_SIZE = 1500;
const RESTORE_CONCURRENCY = 10;
const MAX_BATCH_OPS = 450;
const ALLOWED_DELETED_KINDS = new Set(['text', 'image', 'video', 'audio', 'file']);

function isValidFirestoreId(id: string | undefined | null): id is string {
  return typeof id === 'string' && VALID_ID_RE.test(id);
}

function getVerifiedFirebaseUid(): string | null {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || !isValidFirestoreId(user.uid)) {
    return null;
  }
  return user.uid;
}

function sanitizeAttachmentForBackup(raw: MediaAttachment): MediaAttachment | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const id = typeof raw.id === 'string' ? raw.id.trim().slice(0, 128) : '';
  const url = typeof raw.url === 'string' ? raw.url.trim() : '';
  if (!id || !url || url.length > 512) {
    return null;
  }
  // Never store inline base64 or ephemeral blob URLs in Firestore.
  if (url.startsWith('data:') || url.startsWith('blob:')) {
    return null;
  }
  const kind = typeof raw.kind === 'string' ? raw.kind.trim().slice(0, 32) : 'file';
  const mimeType = typeof raw.mimeType === 'string' ? raw.mimeType.trim().slice(0, 128) : '';
  const fileName = typeof raw.fileName === 'string' ? raw.fileName.trim().slice(0, 256) : 'file';
  const size =
    typeof raw.size === 'number' && Number.isFinite(raw.size) && raw.size >= 0
      ? Math.round(raw.size)
      : 0;
  const cleaned: MediaAttachment = {
    id,
    url,
    kind: (kind || 'file') as MediaAttachment['kind'],
    mimeType,
    fileName,
    size,
  };
  if (typeof raw.isSticker === 'boolean') {
    cleaned.isSticker = raw.isSticker;
  }
  return cleaned;
}

function sanitizeChatForBackup(
  chat: ChatConversation,
  ownerUid: string,
): Record<string, unknown> | null {
  if (!chat || chat.isGuest || !isValidFirestoreId(chat.id)) {
    return null;
  }
  const name = (typeof chat.name === 'string' ? chat.name.trim() : '').slice(0, 80) || 'Chat';
  const type = chat.type === 'public' ? 'public' : 'private';
  const createdAt =
    typeof chat.createdAt === 'number' && Number.isFinite(chat.createdAt) && chat.createdAt >= 0
      ? Math.round(chat.createdAt)
      : 0;
  const payload: Record<string, unknown> = {
    ownerUid,
    id: chat.id,
    name,
    type,
    createdAt,
    updatedAt: serverTimestamp(),
  };
  if (typeof chat.hasCustomName === 'boolean') {
    payload.hasCustomName = chat.hasCustomName;
  }
  if (
    typeof chat.avatarUrl === 'string' &&
    chat.avatarUrl.trim().length > 0 &&
    chat.avatarUrl.trim().length <= 512 &&
    !chat.avatarUrl.trim().startsWith('data:') &&
    !chat.avatarUrl.trim().startsWith('blob:')
  ) {
    payload.avatarUrl = chat.avatarUrl.trim();
  }
  if (Array.isArray(chat.participants)) {
    payload.participants = chat.participants
      .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
      .map((p) => p.trim().toLowerCase().slice(0, 64))
      .slice(0, 250);
  }
  if (Array.isArray(chat.participantNames)) {
    payload.participantNames = chat.participantNames
      .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
      .map((p) => p.trim().slice(0, 64))
      .slice(0, 250);
  }
  if (
    typeof chat.lastMessageAt === 'number' &&
    Number.isFinite(chat.lastMessageAt) &&
    chat.lastMessageAt >= 0
  ) {
    payload.lastMessageAt = Math.round(chat.lastMessageAt);
  }
  return payload;
}

function sanitizeMessageForBackup(
  msg: ChatMessage,
  ownerUid: string,
  chatId: string,
): Record<string, unknown> | null {
  if (!msg || msg.isGuest || msg.senderGuest || !isValidFirestoreId(msg.id)) {
    return null;
  }
  if (!isValidFirestoreId(chatId)) {
    return null;
  }
  const senderName =
    (typeof msg.senderName === 'string' ? msg.senderName.trim() : '').slice(0, 64) || 'User';
  const senderId =
    (typeof msg.senderId === 'string' ? msg.senderId.trim() : '').slice(0, 128) || '';
  const text = (typeof msg.text === 'string' ? msg.text : '').slice(0, 4000);
  const rawAttachments = Array.isArray(msg.attachments) ? msg.attachments : [];
  const attachments = rawAttachments
    .map(sanitizeAttachmentForBackup)
    .filter((a): a is MediaAttachment => a !== null)
    .slice(0, 10);
  const createdAt =
    typeof msg.createdAt === 'number' && Number.isFinite(msg.createdAt) && msg.createdAt >= 0
      ? Math.round(msg.createdAt)
      : Date.now();

  const payload: Record<string, unknown> = {
    ownerUid,
    id: msg.id,
    chatId,
    senderId,
    senderName,
    text,
    attachments,
    createdAt,
    updatedAt: serverTimestamp(),
  };
  if (typeof msg.clientId === 'string' && msg.clientId.trim().length > 0) {
    payload.clientId = msg.clientId.trim().slice(0, 128);
  }
  if (typeof msg.editedAt === 'number' && Number.isFinite(msg.editedAt) && msg.editedAt >= 0) {
    payload.editedAt = Math.round(msg.editedAt);
  }
  if (typeof msg.deletedKind === 'string' && ALLOWED_DELETED_KINDS.has(msg.deletedKind)) {
    payload.deletedKind = msg.deletedKind;
  }
  if (typeof msg.deletedBy === 'string' && msg.deletedBy.trim().length > 0) {
    payload.deletedBy = msg.deletedBy.trim().slice(0, 64);
  }
  return payload;
}

export interface BackupSyncCache {
  uid: string;
  chatHashes: Map<string, string>;
  messageHashes: Map<string, string>;
  knownChatIds: Set<string>;
}

export function createBackupSyncCache(uid: string): BackupSyncCache {
  return {
    uid,
    chatHashes: new Map(),
    messageHashes: new Map(),
    knownChatIds: new Set(),
  };
}

function hashChat(chat: ChatConversation): string {
  return JSON.stringify([
    chat.name,
    chat.hasCustomName ?? false,
    chat.avatarUrl ?? '',
    chat.participants ?? [],
    chat.participantNames ?? [],
    chat.lastMessageAt ?? 0,
  ]);
}

function hashMessage(msg: ChatMessage): string {
  return JSON.stringify([
    msg.text,
    msg.editedAt ?? 0,
    msg.deletedKind ?? '',
    msg.deletedBy ?? '',
    (msg.attachments ?? []).map((a) => `${a.id}:${a.url}`),
  ]);
}

export interface RestoredBackupPayload {
  chats: ChatConversation[];
  messages: ChatMessage[];
}

export async function loadChatsBackupFromFirestore(): Promise<RestoredBackupPayload | null> {
  const uid = getVerifiedFirebaseUid();
  if (!uid) {
    return null;
  }

  const chatsPath = `users/${uid}/chats`;
  let chatDocs;
  try {
    const q = query(
      collection(db, chatsPath),
      where('ownerUid', '==', uid),
      limit(MAX_CHATS_PER_BACKUP),
    );
    chatDocs = await getDocs(q);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, chatsPath);
  }

  const restoredChats: ChatConversation[] = [];
  const restoredMessages: ChatMessage[] = [];
  const chatIdsToFetch: string[] = [];

  for (const chatSnap of chatDocs.docs) {
    const data = chatSnap.data() as Record<string, unknown>;
    const chatId = typeof data.id === 'string' ? data.id : chatSnap.id;
    if (!isValidFirestoreId(chatId)) {
      continue;
    }
    const chat: ChatConversation = {
      id: chatId,
      name: typeof data.name === 'string' && data.name.trim() ? data.name.trim() : 'Chat',
      type: data.type === 'public' ? 'public' : 'private',
      createdAt: typeof data.createdAt === 'number' ? data.createdAt : 0,
      ...(typeof data.hasCustomName === 'boolean' ? {hasCustomName: data.hasCustomName} : {}),
      ...(typeof data.avatarUrl === 'string' && data.avatarUrl ? {avatarUrl: data.avatarUrl} : {}),
      ...(Array.isArray(data.participants)
        ? {participants: data.participants.filter((p): p is string => typeof p === 'string')}
        : {}),
      ...(Array.isArray(data.participantNames)
        ? {
            participantNames: data.participantNames.filter(
              (p): p is string => typeof p === 'string',
            ),
          }
        : {}),
      ...(typeof data.lastMessageAt === 'number' ? {lastMessageAt: data.lastMessageAt} : {}),
    };
    restoredChats.push(chat);
    chatIdsToFetch.push(chatId);
  }

  for (let i = 0; i < chatIdsToFetch.length; i += RESTORE_CONCURRENCY) {
    const chunkIds = chatIdsToFetch.slice(i, i + RESTORE_CONCURRENCY);
    await Promise.all(
      chunkIds.map(async (chatId) => {
        const messagesPath = `users/${uid}/chats/${chatId}/messages`;
        try {
          let cursor: QueryDocumentSnapshot<DocumentData> | null = null;
          while (true) {
            const mq: Query<DocumentData> = cursor
              ? query(
                  collection(db, messagesPath),
                  where('ownerUid', '==', uid),
                  startAfter(cursor),
                  limit(RESTORE_MESSAGES_PAGE_SIZE),
                )
              : query(
                  collection(db, messagesPath),
                  where('ownerUid', '==', uid),
                  limit(RESTORE_MESSAGES_PAGE_SIZE),
                );
            const msgDocs: QuerySnapshot<DocumentData> = await getDocs(mq);
            for (const msgSnap of msgDocs.docs) {
              const md = msgSnap.data() as Record<string, unknown>;
              const msgId = typeof md.id === 'string' ? md.id : msgSnap.id;
              if (!isValidFirestoreId(msgId)) {
                continue;
              }
              const rawText = typeof md.text === 'string' ? md.text : '';
              const text = rawText.startsWith('enc:v1:') ? '' : rawText;
              const attachments = Array.isArray(md.attachments)
                ? (md.attachments as MediaAttachment[]).filter(
                    (a) => a && typeof a === 'object' && typeof a.url === 'string',
                  )
                : [];
              if (!text && attachments.length === 0 && !md.deletedKind) {
                continue;
              }
              restoredMessages.push({
                id: msgId,
                clientId: typeof md.clientId === 'string' ? md.clientId : msgId,
                chatId,
                senderId: typeof md.senderId === 'string' ? md.senderId : '',
                senderName:
                  typeof md.senderName === 'string' && md.senderName.trim()
                    ? md.senderName.trim()
                    : 'User',
                text,
                attachments,
                createdAt: typeof md.createdAt === 'number' ? md.createdAt : 0,
                ...(typeof md.editedAt === 'number' ? {editedAt: md.editedAt} : {}),
                ...(typeof md.deletedKind === 'string'
                  ? {deletedKind: md.deletedKind as ChatMessage['deletedKind']}
                  : {}),
                ...(typeof md.deletedBy === 'string' ? {deletedBy: md.deletedBy} : {}),
              });
            }
            if (msgDocs.docs.length < RESTORE_MESSAGES_PAGE_SIZE) {
              break;
            }
            cursor = msgDocs.docs[msgDocs.docs.length - 1];
          }
        } catch (error) {
          handleFirestoreError(error, OperationType.LIST, messagesPath);
        }
      }),
    );
  }

  restoredMessages.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  return {
    chats: restoredChats,
    messages: restoredMessages,
  };
}

export function seedBackupCacheFromRestored(
  cache: BackupSyncCache,
  payload: RestoredBackupPayload,
): void {
  for (const chat of payload.chats) {
    if (!chat.isGuest && isValidFirestoreId(chat.id)) {
      cache.knownChatIds.add(chat.id);
      cache.chatHashes.set(chat.id, hashChat(chat));
    }
  }
  for (const msg of payload.messages) {
    if (!msg.isGuest && !msg.senderGuest && isValidFirestoreId(msg.id)) {
      const chatId = msg.chatId || 'public';
      cache.messageHashes.set(`${chatId}:${msg.id}`, hashMessage(msg));
    }
  }
}

export async function syncChatsBackupToFirestore(
  cache: BackupSyncCache,
  chats: ChatConversation[],
  messages: ChatMessage[],
): Promise<void> {
  const uid = getVerifiedFirebaseUid();
  if (!uid || uid !== cache.uid) {
    return;
  }

  const persistentChats = chats
    .filter((c) => !c.isGuest && isValidFirestoreId(c.id))
    .slice(0, MAX_CHATS_PER_BACKUP);

  const chatById = new Map<string, ChatConversation>();
  for (const chat of persistentChats) {
    chatById.set(chat.id, chat);
  }

  const messagesByChat = new Map<string, ChatMessage[]>();
  for (const msg of messages) {
    if (msg.isGuest || msg.senderGuest || !isValidFirestoreId(msg.id)) {
      continue;
    }
    const chatId = msg.chatId || 'public';
    if (!chatById.has(chatId)) {
      continue;
    }
    const list = messagesByChat.get(chatId) ?? [];
    list.push(msg);
    messagesByChat.set(chatId, list);
  }

  const pendingOps: Array<{
    type: 'set' | 'update';
    path: string;
    ref: ReturnType<typeof doc>;
    data: Record<string, unknown>;
    cacheKind: 'chat' | 'message';
    cacheKey: string;
    hash: string;
  }> = [];

  for (const chat of persistentChats) {
    const h = hashChat(chat);
    if (cache.chatHashes.get(chat.id) === h) {
      continue;
    }
    const payload = sanitizeChatForBackup(chat, uid);
    if (!payload) {
      continue;
    }
    const ref = doc(db, 'users', uid, 'chats', chat.id);
    pendingOps.push({
      type: 'set',
      path: `users/${uid}/chats/${chat.id}`,
      ref,
      data: payload,
      cacheKind: 'chat',
      cacheKey: chat.id,
      hash: h,
    });
  }

  for (const [chatId, list] of messagesByChat.entries()) {
    if (
      !cache.knownChatIds.has(chatId) &&
      !pendingOps.some((op) => op.cacheKind === 'chat' && op.cacheKey === chatId)
    ) {
      const chat = chatById.get(chatId);
      const chatPayload = chat ? sanitizeChatForBackup(chat, uid) : null;
      if (chat && chatPayload) {
        pendingOps.push({
          type: 'set',
          path: `users/${uid}/chats/${chatId}`,
          ref: doc(db, 'users', uid, 'chats', chatId),
          data: chatPayload,
          cacheKind: 'chat',
          cacheKey: chatId,
          hash: hashChat(chat),
        });
      }
    }

    for (const msg of list) {
      const cacheKey = `${chatId}:${msg.id}`;
      const h = hashMessage(msg);
      if (cache.messageHashes.get(cacheKey) === h) {
        continue;
      }
      const payload = sanitizeMessageForBackup(msg, uid, chatId);
      if (!payload) {
        continue;
      }
      pendingOps.push({
        type: 'set',
        path: `users/${uid}/chats/${chatId}/messages/${msg.id}`,
        ref: doc(db, 'users', uid, 'chats', chatId, 'messages', msg.id),
        data: payload,
        cacheKind: 'message',
        cacheKey,
        hash: h,
      });
    }
  }

  if (pendingOps.length === 0) {
    return;
  }

  for (let i = 0; i < pendingOps.length; i += MAX_BATCH_OPS) {
    const chunk = pendingOps.slice(i, i + MAX_BATCH_OPS);
    const batch = writeBatch(db);
    for (const op of chunk) {
      if (op.type === 'update') {
        batch.update(op.ref, op.data);
      } else {
        batch.set(op.ref, op.data);
      }
    }
    try {
      await batch.commit();
      for (const op of chunk) {
        if (op.cacheKind === 'chat') {
          cache.knownChatIds.add(op.cacheKey);
          cache.chatHashes.set(op.cacheKey, op.hash);
        } else {
          cache.messageHashes.set(op.cacheKey, op.hash);
        }
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `users/${uid}/chats`);
    }
  }
}

export async function deleteChatBackupFromFirestore(
  cache: BackupSyncCache | null,
  chatId: string,
): Promise<void> {
  const uid = getVerifiedFirebaseUid();
  if (!uid || !isValidFirestoreId(chatId) || chatId === 'public') {
    return;
  }
  const path = `users/${uid}/chats/${chatId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'chats', chatId));
    if (cache && cache.uid === uid) {
      cache.knownChatIds.delete(chatId);
      cache.chatHashes.delete(chatId);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
