import 'dotenv/config';
import {execFile} from 'node:child_process';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import {promisify} from 'node:util';
import zlib from 'node:zlib';
import {GoogleGenAI, ThinkingLevel, Type} from '@google/genai';
import express, {type NextFunction, type Request, type Response} from 'express';
import {getApp, getApps, initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import multer from 'multer';
import nodemailer from 'nodemailer';
import {WebSocket, WebSocketServer} from 'ws';
import {generateCloudflareFluxImages} from './cloudflareFluxGenerator.ts';
import type {
  ActiveCallRoom,
  AdminUserRecord,
  BadgeColor,
  CallParticipant,
  ChatConversation,
  ChatMessage,
  ClientWsEvent,
  DeletedMessageKind,
  GuestLimitsStatus,
  MediaAttachment,
  ServerWsEvent,
  StoredReport,
  UnblockRequest,
  UserSticker,
  UserSummary,
} from './src/types.ts';
import {classifyAttachmentKind} from './src/utils/fileTypes.ts';

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';
const SESSION_TTL_MS = 365 * 24 * 60 * 60 * 1000;
const SESSION_COOKIE_NAME = 'talk_session';
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 128;

const ROOT_DIR = process.cwd();
const DATA_DIR = path.resolve(ROOT_DIR, 'data');
const MESSAGES_FILE = path.resolve(DATA_DIR, 'messages.json');
const CHATS_FILE = path.resolve(DATA_DIR, 'chats.json');
const USERS_FILE = path.resolve(DATA_DIR, 'users.json');
const STICKERS_FILE = path.resolve(DATA_DIR, 'stickers.json');
const SESSIONS_FILE = path.resolve(DATA_DIR, 'sessions.json');
const REPORTS_FILE = path.resolve(DATA_DIR, 'reports.json');
const UNBLOCK_REQUESTS_FILE = path.resolve(DATA_DIR, 'unblock-requests.json');
const GUEST_LIMITS_FILE = path.resolve(DATA_DIR, 'guest-limits.json');
const SYNC_STATE_FILE = path.resolve(DATA_DIR, 'sync-state.json');
const TESTER_COUNTER_FILE = path.resolve(DATA_DIR, 'tester-counter.json');
const AUTH_SECRET_FILE = path.resolve(DATA_DIR, 'auth-secret.key');
const UPLOADS_DIR = path.resolve(ROOT_DIR, 'uploads');
const OPTIMIZED_DIR = path.resolve(DATA_DIR, 'uploads-optimized');

const GUEST_MAX_MESSAGES_PER_DAY = 3;
const GUEST_MAX_CALL_SECONDS_PER_DAY = 60;
const GUEST_MAX_CALL_MS_PER_DAY = GUEST_MAX_CALL_SECONDS_PER_DAY * 1000;
const GUEST_MAX_AI_IMAGES_PER_DAY = 4;
const EMAIL_CODE_TTL_MS = 10 * 60 * 1000;
const EMAIL_CODE_RESEND_COOLDOWN_MS = 30 * 1000;
const EMAIL_CODE_MAX_ATTEMPTS = 5;
const BLOCK_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const SUSPENSION_DURATION_MS = 7 * 24 * 60 * 60 * 1000;
const AUTO_SUSPEND_BLOCK_THRESHOLD = 3;

fs.mkdirSync(DATA_DIR, {recursive: true, mode: 0o700});
fs.mkdirSync(UPLOADS_DIR, {recursive: true});
fs.mkdirSync(OPTIMIZED_DIR, {recursive: true, mode: 0o700});

try {
  fs.chmodSync(DATA_DIR, 0o700);
} catch {
  // Ignore on filesystems that disallow chmod
}

function loadOrCreateEmailCodeSecret(): string {
  const fromEnv = process.env.EMAIL_CODE_SECRET?.trim();
  if (fromEnv && fromEnv.length >= 16) {
    return fromEnv;
  }
  try {
    if (fs.existsSync(AUTH_SECRET_FILE)) {
      const stored = fs.readFileSync(AUTH_SECRET_FILE, 'utf8').trim();
      if (stored.length >= 32) {
        return stored;
      }
    }
  } catch {
    // Fall through to generate a new secret
  }
  const generated = crypto.randomBytes(32).toString('hex');
  try {
    fs.writeFileSync(AUTH_SECRET_FILE, generated, {encoding: 'utf8', mode: 0o600});
  } catch (err) {
    console.error('Failed to persist auth secret file:', err);
  }
  return generated;
}

const EMAIL_CODE_SECRET = loadOrCreateEmailCodeSecret();

function stripLegacyCiphertext(value: unknown): string {
  if (typeof value !== 'string' || !value) {
    return '';
  }
  if (value.startsWith('enc:v1:')) {
    return '';
  }
  return value;
}

let firebaseProjectId = '';
try {
  const firebaseConfigPath = path.resolve(ROOT_DIR, 'firebase-applet-config.json');
  if (fs.existsSync(firebaseConfigPath)) {
    const parsedCfg = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf8')) as {
      projectId?: string;
    };
    if (typeof parsedCfg.projectId === 'string') {
      firebaseProjectId = parsedCfg.projectId.trim();
    }
  }
} catch (err) {
  console.error('Failed to read firebase-applet-config.json:', err);
}

const adminAuth = firebaseProjectId
  ? getAuth(
      getApps().length ? getApp() : initializeApp({projectId: firebaseProjectId}),
    )
  : null;

const VALID_BADGE_COLORS = new Set<BadgeColor>([
  'blue',
  'red',
  'emerald',
  'amber',
  'purple',
  'pink',
  'cyan',
  'white',
]);

const MAX_MESSAGES_PER_CHAT = 10000;
const MAX_TOTAL_MESSAGES = 200000;
const MAX_TOMBSTONES = 5000;
const MAX_TEXT_LENGTH = 4000;
const MAX_NAME_LENGTH = 28;

const ALLOWED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
]);

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
  'video/x-m4v': '.m4v',
  'video/ogg': '.ogv',
  'video/3gpp': '.3gp',
  'video/x-msvideo': '.avi',
  'video/x-matroska': '.mkv',
  'audio/webm': '.weba',
  'audio/ogg': '.ogg',
  'audio/opus': '.opus',
  'audio/mp4': '.m4a',
  'audio/aac': '.aac',
  'audio/mpeg': '.mp3',
  'audio/wav': '.wav',
  'audio/wave': '.wav',
  'audio/x-wav': '.wav',
  'audio/flac': '.flac',
};

const EXT_TO_MIME: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.jfif': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.m4v': 'video/x-m4v',
  '.ogv': 'video/ogg',
  '.3gp': 'video/3gpp',
  '.avi': 'video/x-msvideo',
  '.mkv': 'video/x-matroska',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/opus',
  '.flac': 'audio/flac',
  '.aac': 'audio/aac',
  '.m4a': 'audio/mp4',
  '.weba': 'audio/webm',
  '.mid': 'audio/midi',
  '.midi': 'audio/midi',
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.doc': 'application/msword',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.xls': 'application/vnd.ms-excel',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.odt': 'application/vnd.oasis.opendocument.text',
  '.ods': 'application/vnd.oasis.opendocument.spreadsheet',
  '.odp': 'application/vnd.oasis.opendocument.presentation',
  '.epub': 'application/epub+zip',
  '.zip': 'application/zip',
  '.gz': 'application/gzip',
  '.tar': 'application/x-tar',
  '.json': 'application/json',
  '.geojson': 'application/geo+json',
  '.xml': 'application/xml',
  '.csv': 'text/csv; charset=utf-8',
  '.tsv': 'text/tab-separated-values; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.log': 'text/plain; charset=utf-8',
  '.html': 'text/plain; charset=utf-8',
  '.htm': 'text/plain; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/plain; charset=utf-8',
  '.ts': 'text/plain; charset=utf-8',
  '.tsx': 'text/plain; charset=utf-8',
  '.jsx': 'text/plain; charset=utf-8',
  '.py': 'text/plain; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.obj': 'model/obj',
  '.stl': 'model/stl',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
};

const SAFE_UPLOAD_FILENAME_RE = /^[a-f0-9-]+(\.[a-z0-9]{1,16})?$/i;
const SAFE_UPLOAD_URL_RE = /^\/uploads\/[a-f0-9-]+(\.[a-z0-9]{1,16})?$/i;

const DEFAULT_PUBLIC_CHAT: ChatConversation = {
  id: 'public',
  name: 'De publieke groepschat',
  type: 'public',
  createdAt: 1700000000000,
};

function sanitizeText(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') {
    return '';
  }
  return value.replace(/\r\n/g, '\n').trim().slice(0, maxLength);
}

function sanitizeAvatarUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') {
    return undefined;
  }
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512) {
    return undefined;
  }
  if (SAFE_UPLOAD_URL_RE.test(trimmed)) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function isBuiltInModeratorLower(lower: string): boolean {
  return lower === 'mats' || lower === 'admin';
}

function isProfileModerator(profile?: StoredUserProfile): boolean {
  if (!profile || profile.isGuest) {
    return false;
  }
  const lower = profile.name.trim().toLowerCase();
  return isBuiltInModeratorLower(lower) || profile.isTester === true;
}

function canHardDeleteDeletedLower(lower: string): boolean {
  return lower === 'mats' || lower === 'loek' || lower === 'admin';
}

function canProfileHardDeleteDeleted(profile?: StoredUserProfile): boolean {
  if (!profile || profile.isGuest) {
    return false;
  }
  const lower = profile.name.trim().toLowerCase();
  return canHardDeleteDeletedLower(lower) || profile.isTester === true;
}

function isProtectedUserLower(lower: string): boolean {
  return lower === 'mats' || lower === 'admin';
}

function isReservedNameLower(lower: string): boolean {
  return (
    !lower ||
    lower === 'anoniem' ||
    lower === 'niet ingelogd' ||
    isProtectedUserLower(lower) ||
    lower === 'loek'
  );
}

const OWNER_MATS_EMAIL = 'mats2013matsmats@gmail.com';

function canProfileClaimName(lower: string, profile?: StoredUserProfile): boolean {
  if (!lower || lower === 'anoniem' || lower === 'niet ingelogd') {
    return false;
  }
  if (!isReservedNameLower(lower)) {
    return true;
  }
  if (
    lower === 'mats' &&
    profile &&
    !profile.isGuest &&
    (profile.googleEmail?.trim().toLowerCase() === OWNER_MATS_EMAIL ||
      profile.email?.trim().toLowerCase() === OWNER_MATS_EMAIL)
  ) {
    return true;
  }
  return false;
}

function getBuiltInBadgeColor(lower: string): BadgeColor | null {
  if (lower === 'admin') {
    return 'red';
  }
  if (lower === 'mats' || lower === 'loek') {
    return 'blue';
  }
  return null;
}

interface UserBlockHistoryEntry {
  by: string;
  at: number;
}

interface StoredUserProfile {
  senderId: string;
  name: string;
  email?: string;
  emailVerifiedAt?: number;
  avatarUrl?: string;
  bio?: string;
  passwordHash?: string;
  googleUid?: string;
  googleEmail?: string;
  verified?: boolean;
  badgeColor?: BadgeColor;
  isBlocked?: boolean;
  suspendedUntil?: number;
  blockHistory?: UserBlockHistoryEntry[];
  blockedUsers?: string[];
  lastSeenAt: number;
  isGuest?: boolean;
  isTester?: boolean;
}

interface StoredSticker extends UserSticker {
  ownerSenderId: string;
}

interface SessionRecord {
  tokenHash: string;
  senderId: string;
  username: string;
  createdAt: number;
  isGuest?: boolean;
}

interface GuestDailyLimitRecord {
  date: string;
  messagesUsed: number;
  callMsUsed: number;
  aiImagesUsed: number;
}

interface EmailVerificationChallenge {
  id: string;
  purpose: 'login' | 'register';
  username: string;
  usernameLower: string;
  email: string;
  passwordHash?: string;
  codeDigestHex: string;
  createdAt: number;
  expiresAt: number;
  resendAvailableAt: number;
  attempts: number;
}

let atomicWriteSeq = 0;

function atomicWriteJsonFile(filePath: string, data: unknown): boolean {
  atomicWriteSeq += 1;
  const tmpFile = `${filePath}.${process.pid}.${atomicWriteSeq}.tmp`;
  const bakFile = `${filePath}.bak`;
  const serialized = JSON.stringify(data);
  let fd: number | null = null;
  try {
    fd = fs.openSync(tmpFile, 'w', 0o600);
    fs.writeFileSync(fd, serialized, 'utf8');
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;

    if (fs.existsSync(filePath)) {
      try {
        const existingRaw = fs.readFileSync(filePath, 'utf8');
        if (existingRaw.trim().length > 0) {
          JSON.parse(existingRaw);
          const bakTmp = `${bakFile}.${process.pid}.${atomicWriteSeq}.tmp`;
          let bakFd: number | null = null;
          try {
            bakFd = fs.openSync(bakTmp, 'w', 0o600);
            fs.writeFileSync(bakFd, existingRaw, 'utf8');
            fs.fsyncSync(bakFd);
            fs.closeSync(bakFd);
            bakFd = null;
            fs.renameSync(bakTmp, bakFile);
          } catch {
            if (bakFd !== null) {
              try {
                fs.closeSync(bakFd);
              } catch {
                // ignore
              }
            }
            try {
              if (fs.existsSync(bakTmp)) {
                fs.unlinkSync(bakTmp);
              }
            } catch {
              // ignore
            }
          }
        }
      } catch {
        // Existing file is corrupt; do not overwrite the good .bak with corrupt bytes
      }
    }

    fs.renameSync(tmpFile, filePath);
    return true;
  } catch (err) {
    console.error(`Failed to atomically write ${filePath}:`, err);
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore
      }
    }
    try {
      if (fs.existsSync(tmpFile)) {
        fs.unlinkSync(tmpFile);
      }
    } catch {
      // ignore
    }
    return false;
  }
}

function quarantineCorruptFile(filePath: string): void {
  try {
    if (fs.existsSync(filePath)) {
      const quarantinePath = `${filePath}.corrupt-${Date.now()}`;
      fs.renameSync(filePath, quarantinePath);
      console.error(`Quarantined corrupt data file to ${quarantinePath}`);
    }
  } catch (err) {
    console.error(`Failed to quarantine corrupt file ${filePath}:`, err);
  }
}

function safeReadJsonFile<T>(
  filePath: string,
  validate: (value: unknown) => value is T,
): {ok: true; value: T} | {ok: false; missing: boolean} {
  const tryParse = (candidatePath: string): {ok: true; value: T} | {ok: false; missing: boolean} => {
    try {
      if (!fs.existsSync(candidatePath)) {
        return {ok: false, missing: true};
      }
      const raw = fs.readFileSync(candidatePath, 'utf8');
      if (!raw.trim()) {
        return {ok: false, missing: false};
      }
      const parsed: unknown = JSON.parse(raw);
      if (!validate(parsed)) {
        return {ok: false, missing: false};
      }
      return {ok: true, value: parsed};
    } catch (err) {
      console.error(`Failed to read/parse ${candidatePath}:`, err);
      return {ok: false, missing: false};
    }
  };

  const primary = tryParse(filePath);
  if (primary.ok) {
    return primary;
  }
  if (!primary.missing) {
    quarantineCorruptFile(filePath);
  }

  const bakPath = `${filePath}.bak`;
  const backup = tryParse(bakPath);
  if (backup.ok) {
    console.warn(`Recovered ${filePath} from backup ${bakPath}`);
    atomicWriteJsonFile(filePath, backup.value);
    return backup;
  }
  if (!backup.missing) {
    quarantineCorruptFile(bakPath);
  }

  return {ok: false, missing: primary.missing && backup.missing};
}

interface PersistedSyncState {
  syncSeq: number;
  deletedMessageIds: Record<string, number>;
  deletedChatIds: Record<string, number>;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function isArrayValue(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

function loadSyncState(): PersistedSyncState {
  const loaded = safeReadJsonFile<Record<string, unknown>>(SYNC_STATE_FILE, isPlainObject);
  if (!loaded.ok) {
    return {syncSeq: 1, deletedMessageIds: {}, deletedChatIds: {}};
  }
  const raw = loaded.value;
  const syncSeq =
    typeof raw.syncSeq === 'number' && Number.isFinite(raw.syncSeq) && raw.syncSeq >= 1
      ? Math.floor(raw.syncSeq)
      : 1;
  const sanitizeMap = (input: unknown): Record<string, number> => {
    const out: Record<string, number> = {};
    if (!isPlainObject(input)) {
      return out;
    }
    const entries: Array<[string, number]> = [];
    for (const [k, v] of Object.entries(input)) {
      if (k && typeof v === 'number' && Number.isFinite(v)) {
        entries.push([k, Math.floor(v)]);
      }
    }
    entries.sort((a, b) => a[1] - b[1]);
    for (const [k, v] of entries.slice(-MAX_TOMBSTONES)) {
      out[k] = v;
    }
    return out;
  };
  return {
    syncSeq,
    deletedMessageIds: sanitizeMap(raw.deletedMessageIds),
    deletedChatIds: sanitizeMap(raw.deletedChatIds),
  };
}

const syncState: PersistedSyncState = loadSyncState();
let syncStateSaveTimer: NodeJS.Timeout | null = null;

function trimTombstoneMap(map: Record<string, number>): void {
  const keys = Object.keys(map);
  if (keys.length <= MAX_TOMBSTONES) {
    return;
  }
  const sorted = keys.sort((a, b) => (map[a] ?? 0) - (map[b] ?? 0));
  const dropCount = sorted.length - MAX_TOMBSTONES;
  for (let i = 0; i < dropCount; i += 1) {
    delete map[sorted[i]];
  }
}

function persistSyncStateNow(): void {
  if (syncStateSaveTimer) {
    clearTimeout(syncStateSaveTimer);
    syncStateSaveTimer = null;
  }
  trimTombstoneMap(syncState.deletedMessageIds);
  trimTombstoneMap(syncState.deletedChatIds);
  atomicWriteJsonFile(SYNC_STATE_FILE, syncState);
}

function nextSyncSeq(): number {
  syncState.syncSeq += 1;
  return syncState.syncSeq;
}

function recordDeletedMessageId(messageId: string, persist = true): number {
  const seq = nextSyncSeq();
  syncState.deletedMessageIds[messageId] = seq;
  trimTombstoneMap(syncState.deletedMessageIds);
  if (persist) {
    persistSyncStateNow();
  }
  return seq;
}

function recordDeletedChatId(chatId: string, persist = true): number {
  const seq = nextSyncSeq();
  syncState.deletedChatIds[chatId] = seq;
  trimTombstoneMap(syncState.deletedChatIds);
  if (persist) {
    persistSyncStateNow();
  }
  return seq;
}

function getDeletedMessageIdsList(): string[] {
  return Object.keys(syncState.deletedMessageIds);
}

function getDeletedChatIdsList(): string[] {
  return Object.keys(syncState.deletedChatIds);
}

function loadChats(): ChatConversation[] {
  const loaded = safeReadJsonFile<unknown[]>(CHATS_FILE, isArrayValue);
  if (!loaded.ok) {
    return [DEFAULT_PUBLIC_CHAT];
  }
  const valid = (loaded.value as ChatConversation[]).filter(
    (c) =>
      c &&
      typeof c === 'object' &&
      typeof c.id === 'string' &&
      c.id.length > 0 &&
      !c.isGuest &&
      !(c.id in syncState.deletedChatIds),
  );
  const seen = new Set<string>();
  const deduped: ChatConversation[] = [];
  for (const c of valid) {
    if (seen.has(c.id)) {
      continue;
    }
    seen.add(c.id);
    deduped.push(c);
  }
  const hasPublic = deduped.some((c) => c.id === 'public');
  return hasPublic ? deduped : [DEFAULT_PUBLIC_CHAT, ...deduped];
}

let chats: ChatConversation[] = loadChats();
let chatsSaveTimer: NodeJS.Timeout | null = null;
const pendingDraftChats = new Map<string, ChatConversation>();

function persistChatsNow(): void {
  if (chatsSaveTimer) {
    clearTimeout(chatsSaveTimer);
    chatsSaveTimer = null;
  }
  const persistentChats = chats.filter((c) => !c.isGuest);
  atomicWriteJsonFile(CHATS_FILE, persistentChats);
}

function schedulePersistChats(): void {
  if (chatsSaveTimer) {
    return;
  }
  chatsSaveTimer = setTimeout(() => {
    chatsSaveTimer = null;
    persistChatsNow();
  }, 150);
}

function loadMessages(): {list: ChatMessage[]; needsEncryptionMigration: boolean} {
  const loaded = safeReadJsonFile<unknown[]>(MESSAGES_FILE, isArrayValue);
  if (!loaded.ok) {
    return {list: [], needsEncryptionMigration: false};
  }
  const seenIds = new Set<string>();
  const cleaned: ChatMessage[] = [];
  let needsEncryptionMigration = false;
  for (const raw of loaded.value) {
    if (!raw || typeof raw !== 'object') {
      continue;
    }
    const msg = raw as ChatMessage;
    if (!msg.id || typeof msg.id !== 'string' || msg.isGuest || msg.senderGuest) {
      continue;
    }
    if (msg.id in syncState.deletedMessageIds) {
      continue;
    }
    if ((msg.chatId || 'public') in syncState.deletedChatIds) {
      continue;
    }
    if (seenIds.has(msg.id)) {
      continue;
    }
    seenIds.add(msg.id);
    if (msg.deletedBy || msg.deletedKind) {
      msg.text = '';
      msg.attachments = [];
      delete msg.callEvent;
      delete msg.reactions;
      if (!msg.deletedKind) {
        msg.deletedKind = 'text';
      }
    } else {
      const rawText = typeof msg.text === 'string' ? msg.text : '';
      msg.text = stripLegacyCiphertext(rawText);
    }
    if (msg.callEvent && msg.callEvent.status === 'ongoing') {
      msg.callEvent.status = 'ended';
      msg.callEvent.endedAt = msg.callEvent.endedAt || msg.createdAt;
    }
    if (!Array.isArray(msg.attachments)) {
      msg.attachments = [];
    }
    cleaned.push(msg);
  }
  cleaned.sort((a, b) => (a.createdAt - b.createdAt) || a.id.localeCompare(b.id));
  return {list: cleaned, needsEncryptionMigration: false};
}

const initialMessagesLoad = loadMessages();
let messages: ChatMessage[] = initialMessagesLoad.list;
let saveTimer: NodeJS.Timeout | null = null;

function enforceMessageRetention(chatId: string): void {
  // Trim only the overflowing chat so busy chats never wipe quieter chats
  let chatCount = 0;
  for (const m of messages) {
    if ((m.chatId || 'public') === chatId) {
      chatCount += 1;
    }
  }
  if (chatCount > MAX_MESSAGES_PER_CHAT) {
    let toRemove = chatCount - MAX_MESSAGES_PER_CHAT;
    messages = messages.filter((m) => {
      if (toRemove > 0 && (m.chatId || 'public') === chatId) {
        toRemove -= 1;
        return false;
      }
      return true;
    });
  }
  if (messages.length > MAX_TOTAL_MESSAGES) {
    const counts = new Map<string, number>();
    for (const m of messages) {
      const cId = m.chatId || 'public';
      counts.set(cId, (counts.get(cId) ?? 0) + 1);
    }
    let excess = messages.length - MAX_TOTAL_MESSAGES;
    while (excess > 0) {
      let largestChatId = '';
      let largestCount = 0;
      for (const [cId, cnt] of counts.entries()) {
        if (cnt > largestCount) {
          largestCount = cnt;
          largestChatId = cId;
        }
      }
      if (!largestChatId || largestCount <= 0) {
        break;
      }
      const idx = messages.findIndex((m) => (m.chatId || 'public') === largestChatId);
      if (idx === -1) {
        break;
      }
      messages.splice(idx, 1);
      counts.set(largestChatId, largestCount - 1);
      excess -= 1;
    }
  }
}

function persistMessagesNow(): void {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  const persistentMessages = messages
    .filter((m) => !m.isGuest && !m.senderGuest)
    .map((m) => {
      if (m.deletedBy || m.deletedKind) {
        return {...m, text: ''};
      }
      return {...m, text: typeof m.text === 'string' ? m.text : ''};
    });
  atomicWriteJsonFile(MESSAGES_FILE, persistentMessages);
}

function schedulePersistMessages(): void {
  if (saveTimer) {
    return;
  }
  saveTimer = setTimeout(() => {
    saveTimer = null;
    persistMessagesNow();
  }, 150);
}

function loadStickers(): StoredSticker[] {
  const loaded = safeReadJsonFile<unknown[]>(STICKERS_FILE, isArrayValue);
  if (!loaded.ok) {
    return [];
  }
  return loaded.value.filter(
    (s): s is StoredSticker =>
      Boolean(
        s &&
          typeof s === 'object' &&
          typeof (s as StoredSticker).id === 'string' &&
          typeof (s as StoredSticker).url === 'string' &&
          SAFE_UPLOAD_URL_RE.test((s as StoredSticker).url) &&
          typeof (s as StoredSticker).ownerSenderId === 'string',
      ),
  );
}

let stickers: StoredSticker[] = loadStickers();
let guestStickers: StoredSticker[] = [];

function persistStickersNow(): void {
  atomicWriteJsonFile(STICKERS_FILE, stickers);
}

function toPublicSticker(s: StoredSticker): UserSticker {
  return {
    id: s.id,
    url: s.url,
    name: s.name,
    size: s.size,
    createdAt: s.createdAt,
  };
}

function getStickersForSender(senderId: string, isGuest = false): UserSticker[] {
  const pool = isGuest ? guestStickers : stickers;
  return pool
    .filter((s) => s.ownerSenderId === senderId)
    .sort((a, b) => b.createdAt - a.createdAt)
    .map(toPublicSticker);
}

function loadReports(): StoredReport[] {
  const loaded = safeReadJsonFile<unknown[]>(REPORTS_FILE, isArrayValue);
  if (!loaded.ok) {
    return [];
  }
  return loaded.value
    .filter(
      (r): r is StoredReport =>
        Boolean(
          r &&
            typeof r === 'object' &&
            !(r as StoredReport).isGuest &&
            typeof (r as StoredReport).id === 'string' &&
            typeof (r as StoredReport).reporterName === 'string' &&
            typeof (r as StoredReport).targetName === 'string' &&
            typeof (r as StoredReport).reason === 'string' &&
            typeof (r as StoredReport).createdAt === 'number',
        ),
    )
    .map((r) => ({
      ...r,
      reason: stripLegacyCiphertext(r.reason),
    }));
}

let reports: StoredReport[] = loadReports();

function persistReportsNow(): void {
  const persistentReports = reports
    .filter((r) => !r.isGuest)
    .map((r) => ({
      ...r,
      reason: typeof r.reason === 'string' ? r.reason : '',
    }));
  atomicWriteJsonFile(REPORTS_FILE, persistentReports);
}

function loadUnblockRequests(): UnblockRequest[] {
  const loaded = safeReadJsonFile<unknown[]>(UNBLOCK_REQUESTS_FILE, isArrayValue);
  if (!loaded.ok) {
    return [];
  }
  return loaded.value
    .filter(
      (r): r is UnblockRequest =>
        Boolean(
          r &&
            typeof r === 'object' &&
            typeof (r as UnblockRequest).id === 'string' &&
            typeof (r as UnblockRequest).username === 'string' &&
            typeof (r as UnblockRequest).explanation === 'string' &&
            typeof (r as UnblockRequest).createdAt === 'number',
        ),
    )
    .map((r) => ({
      ...r,
      explanation: stripLegacyCiphertext(r.explanation),
    }));
}

let unblockRequests: UnblockRequest[] = loadUnblockRequests();

function persistUnblockRequestsNow(): void {
  const plain = unblockRequests.map((r) => ({
    ...r,
    explanation: typeof r.explanation === 'string' ? r.explanation : '',
  }));
  atomicWriteJsonFile(UNBLOCK_REQUESTS_FILE, plain);
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }
  const [, salt, hashHex] = parts;
  if (!salt || !hashHex) {
    return false;
  }
  try {
    const expected = Buffer.from(hashHex, 'hex');
    const actual = crypto.scryptSync(password, salt, 64);
    if (expected.length !== actual.length) {
      return false;
    }
    return crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

function loadUserProfiles(): Record<string, StoredUserProfile> {
  const result: Record<string, StoredUserProfile> = {};
  const loaded = safeReadJsonFile<Record<string, unknown>>(USERS_FILE, isPlainObject);
  if (loaded.ok) {
    const parsed = loaded.value;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const [key, val] of Object.entries(parsed)) {
        if (!val || typeof val !== 'object') {
          continue;
        }
        const rec = val as Record<string, unknown>;
        if (typeof rec.name !== 'string' || !rec.name.trim()) {
          continue;
        }
        const rawBadge =
          typeof rec.badgeColor === 'string' && VALID_BADGE_COLORS.has(rec.badgeColor as BadgeColor)
            ? (rec.badgeColor as BadgeColor)
            : undefined;
        const blockedUsers = Array.isArray(rec.blockedUsers)
          ? rec.blockedUsers
              .filter((u): u is string => typeof u === 'string' && u.trim().length > 0)
              .map((u) => u.trim().toLowerCase())
          : undefined;
        const suspendedUntil =
          typeof rec.suspendedUntil === 'number' && Number.isFinite(rec.suspendedUntil)
            ? rec.suspendedUntil
            : undefined;
        const nowMs = Date.now();
        const blockHistory = Array.isArray(rec.blockHistory)
          ? rec.blockHistory
              .filter(
                (entry): entry is UserBlockHistoryEntry =>
                  Boolean(
                    entry &&
                      typeof entry === 'object' &&
                      typeof (entry as {by?: unknown}).by === 'string' &&
                      (entry as {by: string}).by.trim().length > 0 &&
                      typeof (entry as {at?: unknown}).at === 'number' &&
                      Number.isFinite((entry as {at: number}).at) &&
                      nowMs - (entry as {at: number}).at <= BLOCK_WINDOW_MS,
                  ),
              )
              .map((entry) => ({
                by: entry.by.trim().toLowerCase(),
                at: entry.at,
              }))
          : undefined;
        const isExpiredSuspension =
          rec.isBlocked === true && typeof suspendedUntil === 'number' && nowMs >= suspendedUntil;
        result[key.toLowerCase()] = {
          senderId: typeof rec.senderId === 'string' && rec.senderId ? rec.senderId : crypto.randomUUID(),
          name: rec.name.trim(),
          email:
            typeof rec.email === 'string' && rec.email.trim()
              ? rec.email.trim().toLowerCase()
              : undefined,
          emailVerifiedAt:
            typeof rec.emailVerifiedAt === 'number' && Number.isFinite(rec.emailVerifiedAt)
              ? rec.emailVerifiedAt
              : undefined,
          avatarUrl: sanitizeAvatarUrl(rec.avatarUrl),
          bio:
            typeof rec.bio === 'string' && rec.bio.trim()
              ? sanitizeText(rec.bio, 160)
              : undefined,
          passwordHash: typeof rec.passwordHash === 'string' ? rec.passwordHash : undefined,
          googleUid: typeof rec.googleUid === 'string' && rec.googleUid ? rec.googleUid : undefined,
          googleEmail:
            typeof rec.googleEmail === 'string' && rec.googleEmail
              ? rec.googleEmail.trim().toLowerCase()
              : undefined,
          verified: rec.verified === true,
          badgeColor: rawBadge,
          isBlocked: isExpiredSuspension ? false : rec.isBlocked === true,
          ...(suspendedUntil && !isExpiredSuspension ? {suspendedUntil} : {}),
          ...(blockHistory && blockHistory.length > 0 && !isExpiredSuspension ? {blockHistory} : {}),
          blockedUsers,
          lastSeenAt: typeof rec.lastSeenAt === 'number' ? rec.lastSeenAt : nowMs,
          ...(rec.isTester === true ? {isTester: true} : {}),
        };
      }
    }
  }
  return result;
}

let userProfiles: Record<string, StoredUserProfile> = loadUserProfiles();
let usersSaveTimer: NodeJS.Timeout | null = null;
const DEFAULT_TESTER_CODE_SHA256 =
  '397f8cc42055063b70eb55a7f3fa5d28475cd95caf3ca36d3ca0e91acf208857';

function verifyTesterAccessCode(rawInput: string): boolean {
  const candidate = rawInput.trim();
  if (!candidate || candidate.length > 128) {
    return false;
  }
  const configured = process.env.TESTER_ACCESS_CODE?.trim();
  const actualHash = crypto.createHash('sha256').update(candidate, 'utf8').digest();
  const expectedHash = configured
    ? crypto.createHash('sha256').update(configured, 'utf8').digest()
    : Buffer.from(DEFAULT_TESTER_CODE_SHA256, 'hex');
  if (actualHash.length !== expectedHash.length) {
    return false;
  }
  return crypto.timingSafeEqual(actualHash, expectedHash);
}

function loadTesterCounter(): number {
  let count = 0;
  const loaded = safeReadJsonFile<Record<string, unknown>>(TESTER_COUNTER_FILE, isPlainObject);
  if (loaded.ok && typeof loaded.value.count === 'number' && Number.isFinite(loaded.value.count)) {
    count = Math.max(0, Math.floor(loaded.value.count));
  }
  for (const key of Object.keys(userProfiles)) {
    const match = /^tester (\d+)$/.exec(key);
    if (match) {
      const parsed = Number.parseInt(match[1], 10);
      if (Number.isFinite(parsed) && parsed > count) {
        count = parsed;
      }
    }
  }
  return count;
}

let testerCounter = loadTesterCounter();

function peekNextTesterName(): string {
  let nextNum = testerCounter + 1;
  while (
    userProfiles[`tester ${nextNum}`] ||
    guestProfiles.has(`tester ${nextNum}`)
  ) {
    nextNum += 1;
  }
  return `tester ${nextNum}`;
}

function allocateNextTesterName(): string {
  const name = peekNextTesterName();
  const parsed = Number.parseInt(name.replace(/^tester /, ''), 10);
  testerCounter = Number.isFinite(parsed) ? parsed : testerCounter + 1;
  atomicWriteJsonFile(TESTER_COUNTER_FILE, {count: testerCounter});
  return name;
}

const TESTER_GRANT_TTL_MS = 5 * 60 * 1000;
const testerGrants = new Map<string, {clientIp: string; expiresAt: number}>();

function createTesterGrant(clientIp: string): string {
  const now = Date.now();
  for (const [hash, entry] of testerGrants.entries()) {
    if (entry.expiresAt <= now) {
      testerGrants.delete(hash);
    }
  }
  const token = crypto.randomBytes(32).toString('hex');
  const hash = hashSessionToken(token);
  testerGrants.set(hash, {clientIp, expiresAt: now + TESTER_GRANT_TTL_MS});
  return token;
}

function consumeTesterGrant(rawToken: string, clientIp: string): boolean {
  const trimmed = rawToken.trim();
  if (!trimmed || trimmed.length > 256) {
    return false;
  }
  const hash = hashSessionToken(trimmed);
  const entry = testerGrants.get(hash);
  if (!entry) {
    return false;
  }
  if (entry.expiresAt <= Date.now() || entry.clientIp !== clientIp) {
    testerGrants.delete(hash);
    return false;
  }
  testerGrants.delete(hash);
  return true;
}

function getOrCreateBuiltInAccount(accountKey: 'admin' | 'mats'): {
  profile: StoredUserProfile;
  created: boolean;
} {
  const existing = userProfiles[accountKey];
  if (existing) {
    return {profile: existing, created: false};
  }
  const displayName = accountKey === 'admin' ? 'Admin' : 'Mats';
  const badgeColor: BadgeColor = accountKey === 'admin' ? 'red' : 'blue';
  const profile: StoredUserProfile = {
    senderId: crypto.randomUUID(),
    name: displayName,
    verified: true,
    badgeColor,
    lastSeenAt: Date.now(),
  };
  userProfiles[accountKey] = profile;
  persistUsersNow();
  return {profile, created: true};
}

const guestProfiles = new Map<string, StoredUserProfile>();
const guestSessions = new Map<string, SessionRecord>();
const guestCleanupTimers = new Map<string, NodeJS.Timeout>();

const amsterdamDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Amsterdam',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function getAmsterdamDateKey(nowMs = Date.now()): string {
  return amsterdamDateFormatter.format(new Date(nowMs));
}

function extractRequestIp(req: http.IncomingMessage): string {
  const xff = req.headers['x-forwarded-for'];
  const rawXff = Array.isArray(xff) ? xff[0] : xff;
  let candidate = '';
  if (typeof rawXff === 'string' && rawXff.trim()) {
    const firstHop = rawXff.split(',')[0].trim();
    if (net.isIP(firstHop)) {
      candidate = firstHop;
    }
  }
  if (!candidate) {
    const remote = req.socket?.remoteAddress || '';
    candidate = remote.trim();
  }
  if (candidate.startsWith('::ffff:')) {
    candidate = candidate.slice(7);
  }
  return candidate || 'unknown';
}

function loadGuestLimits(): Map<string, GuestDailyLimitRecord> {
  const map = new Map<string, GuestDailyLimitRecord>();
  const loaded = safeReadJsonFile<Record<string, unknown>>(GUEST_LIMITS_FILE, isPlainObject);
  if (loaded.ok) {
    const parsed = loaded.value;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const today = getAmsterdamDateKey();
      for (const [ip, rec] of Object.entries(parsed)) {
        if (!rec || typeof rec !== 'object') {
          continue;
        }
        const entry = rec as Record<string, unknown>;
        if (entry.date !== today) {
          continue;
        }
        const messagesUsed =
          typeof entry.messagesUsed === 'number' && Number.isFinite(entry.messagesUsed)
            ? Math.max(0, Math.floor(entry.messagesUsed))
            : 0;
        const callMsUsed =
          typeof entry.callMsUsed === 'number' && Number.isFinite(entry.callMsUsed)
            ? Math.max(0, Math.floor(entry.callMsUsed))
            : 0;
        const aiImagesUsed =
          typeof entry.aiImagesUsed === 'number' && Number.isFinite(entry.aiImagesUsed)
            ? Math.max(0, Math.floor(entry.aiImagesUsed))
            : 0;
        map.set(ip, {date: today, messagesUsed, callMsUsed, aiImagesUsed});
      }
    }
  }
  return map;
}

const guestLimitsByIp = loadGuestLimits();
let guestLimitsSaveTimer: NodeJS.Timeout | null = null;
const guestCallLimitTimers = new Map<string, NodeJS.Timeout>();

function persistGuestLimitsNow(): void {
  if (guestLimitsSaveTimer) {
    clearTimeout(guestLimitsSaveTimer);
    guestLimitsSaveTimer = null;
  }
  const today = getAmsterdamDateKey();
  const obj: Record<string, GuestDailyLimitRecord> = {};
  for (const [ip, rec] of guestLimitsByIp.entries()) {
    if (rec.date === today) {
      obj[ip] = rec;
    } else {
      guestLimitsByIp.delete(ip);
    }
  }
  atomicWriteJsonFile(GUEST_LIMITS_FILE, obj);
}

function schedulePersistGuestLimits(): void {
  if (guestLimitsSaveTimer) {
    return;
  }
  guestLimitsSaveTimer = setTimeout(() => {
    guestLimitsSaveTimer = null;
    persistGuestLimitsNow();
  }, 200);
}

function getGuestLimitRecord(ipKey: string, nowMs = Date.now()): GuestDailyLimitRecord {
  const today = getAmsterdamDateKey(nowMs);
  const existing = guestLimitsByIp.get(ipKey);
  if (existing && existing.date === today) {
    return existing;
  }
  const fresh: GuestDailyLimitRecord = {date: today, messagesUsed: 0, callMsUsed: 0, aiImagesUsed: 0};
  guestLimitsByIp.set(ipKey, fresh);
  schedulePersistGuestLimits();
  return fresh;
}

const EMAIL_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;

function normalizeEmail(raw: unknown): string {
  if (typeof raw !== 'string') {
    return '';
  }
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || trimmed.length > 254 || /[\r\n]/.test(trimmed) || trimmed.includes('..')) {
    return '';
  }
  if (!EMAIL_RE.test(trimmed)) {
    return '';
  }
  return trimmed;
}

function maskEmailAddress(email: string): string {
  const atIdx = email.indexOf('@');
  if (atIdx <= 1) {
    return email;
  }
  const local = email.slice(0, atIdx);
  const domain = email.slice(atIdx);
  const visible = local.slice(0, Math.min(2, local.length - 1));
  return `${visible}***${domain}`;
}

function isEmailAlreadyUsedByOtherUser(emailLower: string, ignoreUsernameLower?: string): boolean {
  for (const [key, profile] of Object.entries(userProfiles)) {
    if (ignoreUsernameLower && key === ignoreUsernameLower) {
      continue;
    }
    const storedEmail = profile.email?.trim().toLowerCase();
    const storedGoogleEmail = profile.googleEmail?.trim().toLowerCase();
    if (storedEmail === emailLower || storedGoogleEmail === emailLower) {
      return true;
    }
  }
  return false;
}

class EmailServiceNotConfiguredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EmailServiceNotConfiguredError';
  }
}

function createEmailCodeDigestHex(challengeId: string, email: string, code: string): string {
  return crypto
    .createHmac('sha256', EMAIL_CODE_SECRET)
    .update(`${challengeId}:${email}:${code}`)
    .digest('hex');
}

function verifyEmailCodeDigest(challengeId: string, email: string, code: string, expectedHex: string): boolean {
  const actualBuf = Buffer.from(createEmailCodeDigestHex(challengeId, email, code), 'hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length === 0 || actualBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

const emailChallenges = new Map<string, EmailVerificationChallenge>();
const emailChallengeCooldowns = new Map<string, number>();
const emailRateLimitByIp = new Map<string, number[]>();
const emailRateLimitByAddress = new Map<string, number[]>();
const authRateLimitByIp = new Map<string, number[]>();
const authFailedLoginByKey = new Map<string, number[]>();
const uploadRateLimitByKey = new Map<string, number[]>();
const reportRateLimitByUser = new Map<string, number[]>();

function pruneEmailChallenges(nowMs = Date.now()): void {
  for (const [id, ch] of emailChallenges.entries()) {
    if (nowMs >= ch.expiresAt) {
      emailChallenges.delete(id);
    }
  }
  for (const [key, until] of emailChallengeCooldowns.entries()) {
    if (nowMs >= until) {
      emailChallengeCooldowns.delete(key);
    }
  }
}

function checkSlidingRateLimit(
  store: Map<string, number[]>,
  key: string,
  limit: number,
  windowMs: number,
  nowMs: number,
): boolean {
  if (store.size > 3000) {
    for (const [k, list] of store.entries()) {
      const fresh = list.filter((ts) => nowMs - ts < windowMs);
      if (fresh.length === 0) {
        store.delete(k);
      } else {
        store.set(k, fresh);
      }
    }
  }
  const existing = store.get(key) ?? [];
  const valid = existing.filter((ts) => nowMs - ts < windowMs);
  if (valid.length >= limit) {
    store.set(key, valid);
    return false;
  }
  valid.push(nowMs);
  store.set(key, valid);
  return true;
}

function recordSlidingFailure(
  store: Map<string, number[]>,
  key: string,
  windowMs: number,
  nowMs: number,
): void {
  if (store.size > 3000) {
    for (const [k, list] of store.entries()) {
      const fresh = list.filter((ts) => nowMs - ts < windowMs);
      if (fresh.length === 0) {
        store.delete(k);
      } else {
        store.set(k, fresh);
      }
    }
  }
  const valid = (store.get(key) ?? []).filter((ts) => nowMs - ts < windowMs);
  valid.push(nowMs);
  store.set(key, valid);
}

function isSlidingLimitExceeded(
  store: Map<string, number[]>,
  key: string,
  limit: number,
  windowMs: number,
  nowMs: number,
): boolean {
  const valid = (store.get(key) ?? []).filter((ts) => nowMs - ts < windowMs);
  store.set(key, valid);
  return valid.length >= limit;
}

function sanitizePrototypeKeys(value: unknown, depth = 0): void {
  if (depth > 16 || !value || typeof value !== 'object') {
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      sanitizePrototypeKeys(item, depth + 1);
    }
    return;
  }
  const obj = value as Record<string, unknown>;
  for (const dangerousKey of ['__proto__', 'constructor', 'prototype']) {
    if (Object.prototype.hasOwnProperty.call(obj, dangerousKey)) {
      delete obj[dangerousKey];
    }
  }
  for (const key of Object.keys(obj)) {
    sanitizePrototypeKeys(obj[key], depth + 1);
  }
}

async function sendVerificationCodeEmail(params: {
  toEmail: string;
  code: string;
  username: string;
  purpose: 'login' | 'register';
}): Promise<void> {
  const {toEmail, code, username, purpose} = params;
  const actionLabel = purpose === 'register' ? 'account aanmaken' : 'inloggen';
  const subject = `OpenTALK verificatiecode: ${code}`;
  const textBody = [
    `Hallo ${username},`,
    '',
    `Je verificatiecode voor ${actionLabel} bij OpenTALK is: ${code}`,
    '',
    'Deze code is 10 minuten geldig. Deel deze code nooit met anderen.',
  ].join('\n');
  const safeUsername = username.replace(/[<>&"']/g, '');
  const htmlBody = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 480px; margin: 0 auto; padding: 24px; background: #0f172a; color: #f8fafc; border-radius: 16px;">
      <h2 style="margin: 0 0 12px; font-size: 20px; color: #ffffff;">OpenTALK Verificatie</h2>
      <p style="margin: 0 0 16px; color: #cbd5e1; font-size: 14px; line-height: 1.5;">
        Hallo ${safeUsername}, gebruik onderstaande code om je e-mailadres te verifiëren voor ${actionLabel}:
      </p>
      <div style="margin: 20px 0; padding: 16px; text-align: center; background: #1e293b; border: 1px solid #334155; border-radius: 12px; font-size: 32px; font-weight: 700; letter-spacing: 0.28em; color: #38bdf8;">
        ${code}
      </div>
      <p style="margin: 0; color: #94a3b8; font-size: 12px; line-height: 1.5;">
        Deze code is 10 minuten geldig. Heb je dit niet aangevraagd? Dan kun je dit bericht negeren.
      </p>
    </div>
  `.trim();

  const smtpHost = process.env.SMTP_HOST?.trim();
  if (smtpHost) {
    const smtpPort = Number(process.env.SMTP_PORT) || 587;
    const smtpSecure = process.env.SMTP_SECURE === 'true' || smtpPort === 465;
    const smtpUser = process.env.SMTP_USER?.trim();
    const smtpPass = process.env.SMTP_PASS;
    const smtpFrom =
      process.env.SMTP_FROM?.trim() ||
      (smtpUser && smtpUser.includes('@') ? smtpUser : 'OpenTALK <no-reply@opentalk.local>');

    const transporter = nodemailer.createTransport({
      host: smtpHost,
      port: smtpPort,
      secure: smtpSecure,
      ...(smtpUser && smtpPass ? {auth: {user: smtpUser, pass: smtpPass}} : {}),
    });

    await transporter.sendMail({
      from: smtpFrom,
      to: toEmail,
      subject,
      text: textBody,
      html: htmlBody,
    });
    return;
  }

  const resendApiKey = process.env.RESEND_API_KEY?.trim();
  if (resendApiKey) {
    const fromAddr = process.env.SMTP_FROM?.trim() || 'OpenTALK <onboarding@resend.dev>';
    const resendRes = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromAddr,
        to: [toEmail],
        subject,
        text: textBody,
        html: htmlBody,
      }),
    });
    if (!resendRes.ok) {
      const errText = await resendRes.text().catch(() => '');
      throw new Error(`Resend API error (${resendRes.status}): ${errText}`);
    }
    return;
  }

  throw new EmailServiceNotConfiguredError(
    'E-mailverzending is nog niet geconfigureerd op deze server. Stel SMTP_HOST, SMTP_USER en SMTP_PASS (of RESEND_API_KEY) in.',
  );
}

function getAnyUserProfile(lower: string): StoredUserProfile | undefined {
  return userProfiles[lower] ?? guestProfiles.get(lower);
}

function getSessionUserProfile(session: SessionRecord): StoredUserProfile | undefined {
  const lower = session.username.trim().toLowerCase();
  if (session.isGuest) {
    const byName = guestProfiles.get(lower);
    if (byName) {
      return byName;
    }
    for (const candidate of guestProfiles.values()) {
      if (candidate.senderId === session.senderId) {
        session.username = candidate.name;
        return candidate;
      }
    }
    return undefined;
  }
  const byName = userProfiles[lower];
  if (byName) {
    return byName;
  }
  for (const candidate of Object.values(userProfiles)) {
    if (candidate.senderId === session.senderId) {
      session.username = candidate.name;
      schedulePersistSessions();
      return candidate;
    }
  }
  return undefined;
}

function getGuestUsersArray(): string[] {
  return Array.from(guestProfiles.values()).map((p) => p.name.trim().toLowerCase());
}

function persistUsersNow(): void {
  if (usersSaveTimer) {
    clearTimeout(usersSaveTimer);
    usersSaveTimer = null;
  }
  atomicWriteJsonFile(USERS_FILE, userProfiles);
}

function schedulePersistUsers(): void {
  if (usersSaveTimer) {
    return;
  }
  usersSaveTimer = setTimeout(() => {
    usersSaveTimer = null;
    persistUsersNow();
  }, 250);
}

function syncUserSuspension(profile?: StoredUserProfile): boolean {
  if (!profile || profile.isGuest) {
    return false;
  }
  if (
    profile.isBlocked &&
    typeof profile.suspendedUntil === 'number' &&
    Number.isFinite(profile.suspendedUntil) &&
    Date.now() >= profile.suspendedUntil
  ) {
    profile.isBlocked = false;
    delete profile.suspendedUntil;
    delete profile.blockHistory;
    schedulePersistUsers();
    return true;
  }
  return false;
}

function isProfileHardBlocked(profile?: StoredUserProfile): boolean {
  if (!profile) {
    return false;
  }
  syncUserSuspension(profile);
  return Boolean(profile.isBlocked);
}

function buildBlockedAccountPayload(profile: StoredUserProfile) {
  return {
    error: 'Je account is vastgezet.',
    isBlocked: true,
    username: profile.name,
    suspendedUntil: profile.suspendedUntil ?? null,
  };
}

function getBlockedByUsers(targetLower: string): string[] {
  if (!targetLower) {
    return [];
  }
  const blockers: string[] = [];
  for (const profile of Object.values(userProfiles)) {
    const pLower = profile.name.trim().toLowerCase();
    if (pLower !== targetLower && profile.blockedUsers?.includes(targetLower)) {
      blockers.push(pLower);
    }
  }
  for (const profile of guestProfiles.values()) {
    const pLower = profile.name.trim().toLowerCase();
    if (pLower !== targetLower && profile.blockedUsers?.includes(targetLower)) {
      blockers.push(pLower);
    }
  }
  return Array.from(new Set(blockers));
}

function isDirectChat(chat?: ChatConversation | null): boolean {
  return Boolean(
    chat &&
      chat.type === 'private' &&
      !chat.hasCustomName &&
      Array.isArray(chat.participants) &&
      chat.participants.length === 2,
  );
}

function hasPersonalBlockBetween(userALower: string, userBLower: string): boolean {
  const profA = getAnyUserProfile(userALower);
  const profB = getAnyUserProfile(userBLower);
  return Boolean(
    profA?.blockedUsers?.includes(userBLower) || profB?.blockedUsers?.includes(userALower),
  );
}

function getDirectChatFrozenInfo(chat?: ChatConversation | null): {
  isFrozen: boolean;
  blockers: string[];
} {
  if (!isDirectChat(chat) || !chat?.participants) {
    return {isFrozen: false, blockers: []};
  }
  const [p1, p2] = chat.participants.map((p) => p.trim().toLowerCase());
  const blockers: string[] = [];
  const prof1 = getAnyUserProfile(p1);
  const prof2 = getAnyUserProfile(p2);
  if (prof1?.blockedUsers?.includes(p2)) {
    blockers.push(p1);
  }
  if (prof2?.blockedUsers?.includes(p1)) {
    blockers.push(p2);
  }
  return {isFrozen: blockers.length > 0, blockers};
}

function revokeBlockedUserSessions(
  targetLower: string,
  username: string,
  suspendedUntil?: number | null,
): void {
  let deletedAnySession = false;
  for (const [hash, sess] of sessions.entries()) {
    if (sess.username.trim().toLowerCase() === targetLower) {
      sessions.delete(hash);
      deletedAnySession = true;
    }
  }
  if (deletedAnySession) {
    persistSessionsNow();
  }
  for (const client of wss.clients) {
    const aliveClient = client as AliveWebSocket;
    if (
      aliveClient.isAuthenticated &&
      aliveClient.senderName?.trim().toLowerCase() === targetLower
    ) {
      clearSocketTyping(aliveClient);
      sendToClient(aliveClient, {
        type: 'user:blocked',
        username,
        isBlocked: true,
        suspendedUntil: suspendedUntil ?? null,
      });
      removeConnectionFromCalls(aliveClient.connectionId);
      aliveClient.isAuthenticated = false;
      aliveClient.tokenHash = undefined;
      aliveClient.upgradeCookieToken = undefined;
      aliveClient.senderId = undefined;
      aliveClient.senderName = undefined;
    }
  }
  broadcastPresence();
}

function recordUserBlockAndCheckSuspension(targetLower: string, blockerLower: string): boolean {
  const targetProfile = userProfiles[targetLower];
  if (!targetProfile || isProtectedUserLower(targetLower) || targetLower === blockerLower) {
    return false;
  }
  syncUserSuspension(targetProfile);
  const now = Date.now();
  const recent = (targetProfile.blockHistory ?? []).filter(
    (entry) => now - entry.at <= BLOCK_WINDOW_MS && entry.by !== blockerLower,
  );
  recent.push({by: blockerLower, at: now});
  targetProfile.blockHistory = recent;

  if (recent.length >= AUTO_SUSPEND_BLOCK_THRESHOLD) {
    targetProfile.isBlocked = true;
    targetProfile.suspendedUntil = now + SUSPENSION_DURATION_MS;
    targetProfile.blockHistory = [];
    persistUsersNow();
    revokeBlockedUserSessions(targetLower, targetProfile.name, targetProfile.suspendedUntil);
    broadcastEvent({
      type: 'user:blocked',
      username: targetProfile.name,
      isBlocked: true,
      suspendedUntil: targetProfile.suspendedUntil,
    });
    return true;
  }

  persistUsersNow();
  return false;
}

function endActiveCallsBetweenUsers(userALower: string, userBLower: string): void {
  for (const [chatId, room] of activeCalls.entries()) {
    const chat = chats.find((c) => c.id === chatId);
    if (!isDirectChat(chat) || !chat?.participants) {
      continue;
    }
    const pSet = new Set(chat.participants.map((p) => p.trim().toLowerCase()));
    if (pSet.has(userALower) && pSet.has(userBLower)) {
      for (const connId of Array.from(room.participants.keys())) {
        removeConnectionFromCalls(connId, 'ended');
      }
    }
  }
}

function findUserByGoogleIdentity(
  googleUid: string,
  googleEmail?: string,
): {key: string; profile: StoredUserProfile} | null {
  for (const [key, profile] of Object.entries(userProfiles)) {
    if (profile.googleUid && profile.googleUid === googleUid) {
      return {key, profile};
    }
  }
  const emailLower = (googleEmail || '').trim().toLowerCase();
  if (emailLower) {
    for (const [key, profile] of Object.entries(userProfiles)) {
      if (profile.googleEmail && profile.googleEmail === emailLower && !profile.googleUid) {
        return {key, profile};
      }
    }
  }
  return null;
}

function getUserBadgeColor(
  username: string,
  profile?: StoredUserProfile,
): BadgeColor | null {
  if (profile?.isGuest) {
    return null;
  }
  const lower = username.trim().toLowerCase();
  if (guestProfiles.has(lower) && !userProfiles[lower]) {
    return null;
  }
  const builtIn = getBuiltInBadgeColor(lower);
  if (builtIn) {
    return builtIn;
  }
  if (profile?.verified) {
    return profile.badgeColor ?? 'blue';
  }
  return null;
}

function getVerifiedBadgesMap(): Record<string, BadgeColor> {
  const map: Record<string, BadgeColor> = {
    admin: 'red',
    mats: 'blue',
    loek: 'blue',
  };
  for (const [lower, profile] of Object.entries(userProfiles)) {
    const color = getUserBadgeColor(profile.name, profile);
    if (color) {
      map[lower] = color;
    }
  }
  return map;
}

function loadSessions(): Map<string, SessionRecord> {
  const map = new Map<string, SessionRecord>();
  const loaded = safeReadJsonFile<unknown[]>(SESSIONS_FILE, isArrayValue);
  if (loaded.ok) {
    const now = Date.now();
    for (const rec of loaded.value) {
      if (
        rec &&
        typeof rec === 'object' &&
        typeof (rec as SessionRecord).tokenHash === 'string' &&
        typeof (rec as SessionRecord).senderId === 'string' &&
        typeof (rec as SessionRecord).username === 'string' &&
        typeof (rec as SessionRecord).createdAt === 'number' &&
        now - (rec as SessionRecord).createdAt <= SESSION_TTL_MS
      ) {
        map.set((rec as SessionRecord).tokenHash, rec as SessionRecord);
      }
    }
  }
  return map;
}

const sessions: Map<string, SessionRecord> = loadSessions();
let sessionsSaveTimer: NodeJS.Timeout | null = null;

function persistSessionsNow(): void {
  if (sessionsSaveTimer) {
    clearTimeout(sessionsSaveTimer);
    sessionsSaveTimer = null;
  }
  atomicWriteJsonFile(SESSIONS_FILE, Array.from(sessions.values()));
}

function flushAllPendingPersistsNow(): void {
  if (saveTimer) persistMessagesNow();
  if (chatsSaveTimer) persistChatsNow();
  if (usersSaveTimer) persistUsersNow();
  if (sessionsSaveTimer) persistSessionsNow();
  if (guestLimitsSaveTimer) persistGuestLimitsNow();
  if (syncStateSaveTimer) persistSyncStateNow();
}

let shutdownHandlersRegistered = false;
if (!shutdownHandlersRegistered) {
  shutdownHandlersRegistered = true;
  const onShutdown = (signal: string) => {
    try {
      flushAllPendingPersistsNow();
    } catch (err) {
      console.error(`Error flushing persistence on ${signal}:`, err);
    }
    if (signal === 'SIGINT' || signal === 'SIGTERM') {
      process.exit(0);
    }
  };
  process.once('SIGINT', () => onShutdown('SIGINT'));
  process.once('SIGTERM', () => onShutdown('SIGTERM'));
  process.once('beforeExit', () => onShutdown('beforeExit'));
}

function schedulePersistSessions(): void {
  if (sessionsSaveTimer) {
    return;
  }
  sessionsSaveTimer = setTimeout(() => {
    sessionsSaveTimer = null;
    persistSessionsNow();
  }, 250);
}

function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function createSession(profile: StoredUserProfile): {token: string; session: SessionRecord} {
  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashSessionToken(token);
  const session: SessionRecord = {
    tokenHash,
    senderId: profile.senderId,
    username: profile.name,
    createdAt: Date.now(),
  };
  sessions.set(tokenHash, session);
  persistSessionsNow();
  return {token, session};
}

function createGuestSession(profile: StoredUserProfile): {token: string; session: SessionRecord} {
  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashSessionToken(token);
  const session: SessionRecord = {
    tokenHash,
    senderId: profile.senderId,
    username: profile.name,
    createdAt: Date.now(),
    isGuest: true,
  };
  guestSessions.set(tokenHash, session);
  return {token, session};
}

function getValidSession(token: string): SessionRecord | null {
  if (!token || typeof token !== 'string') {
    return null;
  }
  const trimmed = token.trim();
  if (!trimmed || trimmed.length > 256) {
    return null;
  }
  const tokenHash = hashSessionToken(trimmed);
  const session = sessions.get(tokenHash);
  if (session) {
    if (Date.now() - session.createdAt > SESSION_TTL_MS) {
      sessions.delete(tokenHash);
      schedulePersistSessions();
      return null;
    }
    return session;
  }
  const guestSession = guestSessions.get(tokenHash);
  if (guestSession) {
    return guestSession;
  }
  return null;
}

function parseSessionCookie(cookieHeader: unknown): string {
  if (typeof cookieHeader !== 'string' || !cookieHeader) {
    return '';
  }
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const eqIdx = pair.indexOf('=');
    if (eqIdx === -1) {
      continue;
    }
    const name = pair.slice(0, eqIdx).trim();
    if (name !== SESSION_COOKIE_NAME) {
      continue;
    }
    const rawVal = pair.slice(eqIdx + 1).trim();
    try {
      return decodeURIComponent(rawVal);
    } catch {
      return rawVal;
    }
  }
  return '';
}

function isSecureRequest(req?: Request): boolean {
  if (!req) {
    return true;
  }
  if (req.secure) {
    return true;
  }
  const forwardedProto = req.headers['x-forwarded-proto'];
  const proto = Array.isArray(forwardedProto) ? forwardedProto[0] : forwardedProto;
  if (typeof proto === 'string' && proto.split(',')[0].trim().toLowerCase() === 'https') {
    return true;
  }
  return false;
}

function setSessionCookie(res: Response, token: string, req?: Request): void {
  const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
  const cookieAttrs = isSecureRequest(req)
    ? 'HttpOnly; Secure; SameSite=None; Partitioned'
    : 'HttpOnly; SameSite=Lax';
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; Max-Age=${maxAgeSec}; ${cookieAttrs}`,
  );
}

function clearSessionCookie(res: Response, req?: Request): void {
  const cookieAttrs = isSecureRequest(req)
    ? 'HttpOnly; Secure; SameSite=None; Partitioned'
    : 'HttpOnly; SameSite=Lax';
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; ${cookieAttrs}`,
  );
}

function getExpectedHost(req: http.IncomingMessage): string {
  const forwardedHost = req.headers['x-forwarded-host'];
  const raw = Array.isArray(forwardedHost) ? forwardedHost[0] : forwardedHost;
  if (raw && typeof raw === 'string') {
    return raw.split(',')[0].trim().toLowerCase();
  }
  const host = req.headers.host;
  return typeof host === 'string' ? host.trim().toLowerCase() : '';
}

function isOriginMatchingHost(originHeader: unknown, expectedHost: string): boolean {
  if (typeof originHeader !== 'string' || !originHeader.trim() || !expectedHost) {
    return false;
  }
  try {
    const parsed = new URL(originHeader.trim());
    return parsed.host.toLowerCase() === expectedHost;
  } catch {
    return false;
  }
}

function hasValidCsrfProof(req: Request): boolean {
  const xRequestedWith = req.headers['x-requested-with'];
  if (typeof xRequestedWith === 'string' && xRequestedWith.trim().length > 0) {
    return true;
  }
  const expectedHost = getExpectedHost(req);
  if (isOriginMatchingHost(req.headers.origin, expectedHost)) {
    return true;
  }
  if (isOriginMatchingHost(req.headers.referer, expectedHost)) {
    return true;
  }
  return false;
}

interface AuthenticatedRequest extends Request {
  authUser?: SessionRecord;
}

function extractBearerToken(req: Request): string {
  const header = req.headers.authorization;
  if (!header || typeof header !== 'string') {
    return '';
  }
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : '';
}

function extractAuthCredentials(req: Request): {token: string; source: 'bearer' | 'cookie' | 'none'} {
  const bearer = extractBearerToken(req);
  if (bearer) {
    return {token: bearer, source: 'bearer'};
  }
  const cookieToken = parseSessionCookie(req.headers.cookie);
  if (cookieToken) {
    return {token: cookieToken, source: 'cookie'};
  }
  return {token: '', source: 'none'};
}

const MUTATION_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const {token, source} = extractAuthCredentials(req);
  if (source === 'cookie' && MUTATION_METHODS.has(req.method.toUpperCase())) {
    if (!hasValidCsrfProof(req)) {
      res.status(403).json({error: 'Ongeldige herkomst van verzoek.'});
      return;
    }
  }
  const session = getValidSession(token);
  if (!session) {
    if (source === 'cookie') {
      clearSessionCookie(res, req);
    }
    res.status(401).json({error: 'Log eerst in om door te gaan.'});
    return;
  }
  const profile = getSessionUserProfile(session);
  const blocked = isProfileHardBlocked(profile);
  if (!profile || blocked) {
    if (source === 'cookie') {
      clearSessionCookie(res, req);
    }
    if (profile && blocked) {
      res.status(403).json(buildBlockedAccountPayload(profile));
      return;
    }
    res.status(401).json({error: 'Log eerst in om door te gaan.'});
    return;
  }
  if (session.isGuest) {
    const pendingTimer = guestCleanupTimers.get(session.senderId);
    if (pendingTimer) {
      clearTimeout(pendingTimer);
      guestCleanupTimers.delete(session.senderId);
    }
  }
  (req as AuthenticatedRequest).authUser = session;
  next();
}

const STICKER_CLIENT_ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;

function extractStickerClientOwner(req: Request): string | null {
  const raw = req.headers['x-sticker-client-id'];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  if (!STICKER_CLIENT_ID_RE.test(trimmed)) {
    return null;
  }
  return `anon:${trimmed}`;
}

function resolveOptionalStickerAuth(
  req: Request,
  res: Response,
): {ok: boolean; session: SessionRecord | null} {
  const {token, source} = extractAuthCredentials(req);
  if (source === 'cookie' && MUTATION_METHODS.has(req.method.toUpperCase())) {
    if (!hasValidCsrfProof(req)) {
      res.status(403).json({error: 'Ongeldige herkomst van verzoek.'});
      return {ok: false, session: null};
    }
  }
  if (!token) {
    return {ok: true, session: null};
  }
  const session = getValidSession(token);
  if (!session) {
    if (source === 'cookie') {
      clearSessionCookie(res, req);
    }
    return {ok: true, session: null};
  }
  const profile = getSessionUserProfile(session);
  if (!profile) {
    if (source === 'cookie') {
      clearSessionCookie(res, req);
    }
    return {ok: true, session: null};
  }
  if (isProfileHardBlocked(profile)) {
    if (source === 'cookie') {
      clearSessionCookie(res, req);
    }
    res.status(403).json(buildBlockedAccountPayload(profile));
    return {ok: false, session: null};
  }
  if (session.isGuest) {
    const pendingTimer = guestCleanupTimers.get(session.senderId);
    if (pendingTimer) {
      clearTimeout(pendingTimer);
      guestCleanupTimers.delete(session.senderId);
    }
  }
  return {ok: true, session};
}

interface VerifiedGoogleTokenUser {
  uid: string;
  email: string;
  name: string;
  picture?: string;
}

async function verifyGoogleIdToken(idToken: unknown): Promise<VerifiedGoogleTokenUser | null> {
  if (!adminAuth || typeof idToken !== 'string' || !idToken.trim() || idToken.length > 8192) {
    return null;
  }
  try {
    const decoded = await adminAuth.verifyIdToken(idToken.trim());
    if (!decoded || !decoded.uid || decoded.email_verified !== true) {
      return null;
    }
    const email = typeof decoded.email === 'string' ? decoded.email.trim().toLowerCase() : '';
    const displayName =
      typeof decoded.name === 'string'
        ? decoded.name.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME_LENGTH)
        : '';
    const picture = sanitizeAvatarUrl(decoded.picture);
    return {
      uid: decoded.uid,
      email,
      name: displayName,
      picture,
    };
  } catch {
    return null;
  }
}

function buildSuggestedGoogleUsername(googleUser: VerifiedGoogleTokenUser): string {
  const candidates = [
    googleUser.name,
    googleUser.email ? googleUser.email.split('@')[0] : '',
  ];
  for (const rawCandidate of candidates) {
    const clean = sanitizeText(rawCandidate, MAX_NAME_LENGTH).replace(/\s+/g, ' ');
    if (!clean) {
      continue;
    }
    const lower = clean.toLowerCase();
    if (lower === 'anoniem' || lower === 'test' || lower === 'niet ingelogd') {
      continue;
    }
    if (!userProfiles[lower] && !guestProfiles.has(lower)) {
      return clean;
    }
  }
  return '';
}

function serializeAuthPayload(profile: StoredUserProfile, token?: string, clientIp?: string) {
  const isGuest = Boolean(profile.isGuest);
  const myLower = profile.name.trim().toLowerCase();
  return {
    ...(token ? {token} : {}),
    senderId: profile.senderId,
    username: profile.name,
    avatarUrl: profile.avatarUrl ?? null,
    bio: isGuest ? null : (profile.bio ?? null),
    verifiedColor: getUserBadgeColor(profile.name, profile),
    blockedUsers: profile.blockedUsers ?? [],
    blockedByUsers: getBlockedByUsers(myLower),
    hasPassword: isGuest ? false : Boolean(profile.passwordHash),
    email: isGuest ? null : (profile.email ?? profile.googleEmail ?? null),
    googleEmail: isGuest ? null : (profile.googleEmail ?? null),
    isGuest,
    isTester: isGuest ? false : Boolean(profile.isTester),
    ...(isGuest && clientIp ? {guestLimits: buildGuestLimitsStatus(clientIp)} : {}),
  };
}

function isUserInChat(chat: ChatConversation, usernameLower: string): boolean {
  if (chat.type === 'public') {
    return true;
  }
  if (!usernameLower) {
    return false;
  }
  return Boolean(chat.participants?.includes(usernameLower));
}

function getChatsForUser(senderName?: string): ChatConversation[] {
  const lower = (senderName || '').trim().toLowerCase();
  return chats.filter((c) => {
    if (c.id in syncState.deletedChatIds) {
      return false;
    }
    if (c.type === 'public') {
      return true;
    }
    return isUserInChat(c, lower);
  });
}

function hasViewerBlockedSender(viewerName?: string, senderName?: string): boolean {
  if (!senderName) {
    return false;
  }
  const senderLower = senderName.trim().toLowerCase();
  if (!senderLower) {
    return false;
  }
  const senderProfile = userProfiles[senderLower];
  if (isProfileHardBlocked(senderProfile)) {
    return true;
  }
  if (!viewerName) {
    return false;
  }
  const viewerLower = viewerName.trim().toLowerCase();
  if (!viewerLower || viewerLower === senderLower) {
    return false;
  }
  const viewerProfile = getAnyUserProfile(viewerLower);
  return Boolean(viewerProfile?.blockedUsers?.includes(senderLower));
}

function getMessagesForUser(senderName?: string): ChatMessage[] {
  const userChats = getChatsForUser(senderName);
  const chatById = new Map(userChats.map((c) => [c.id, c]));
  return messages.filter((m) => {
    const chat = chatById.get(m.chatId || 'public');
    if (!chat) {
      return false;
    }
    if (isDirectChat(chat)) {
      return true;
    }
    return !hasViewerBlockedSender(senderName, m.senderName);
  });
}

function getProfilesMap(): Record<string, string> {
  const map: Record<string, string> = {};
  for (const [key, profile] of Object.entries(userProfiles)) {
    if (profile.avatarUrl) {
      map[key] = profile.avatarUrl;
    }
  }
  for (const [key, profile] of guestProfiles.entries()) {
    if (profile.avatarUrl) {
      map[key] = profile.avatarUrl;
    }
  }
  return map;
}

function getBiosMap(): Record<string, string> {
  const map: Record<string, string> = {};
  for (const [key, profile] of Object.entries(userProfiles)) {
    if (profile.bio && profile.bio.trim()) {
      map[key] = profile.bio.trim();
    }
  }
  return map;
}

function sanitizeAttachments(raw: unknown): MediaAttachment[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const clean: MediaAttachment[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') {
      continue;
    }
    const rec = item as Record<string, unknown>;
    const url = typeof rec.url === 'string' ? rec.url.trim() : '';
    if (!SAFE_UPLOAD_URL_RE.test(url)) {
      continue;
    }
    const ext = path.extname(url).toLowerCase();
    const rawMime = typeof rec.mimeType === 'string' ? rec.mimeType.trim().slice(0, 128) : '';
    const mimeType = EXT_TO_MIME[ext]?.split(';')[0] || rawMime || 'application/octet-stream';
    const fileName = sanitizeText(rec.fileName, 160) || `bestand${ext}`;
    const kind = classifyAttachmentKind(fileName || url, mimeType);
    const id = typeof rec.id === 'string' && rec.id.length <= 64 ? rec.id : crypto.randomUUID();
    const size =
      typeof rec.size === 'number' && Number.isFinite(rec.size) && rec.size >= 0 ? rec.size : 0;
    const isSticker = rec.isSticker === true && kind === 'image';

    clean.push({
      id,
      url,
      kind,
      mimeType,
      fileName,
      size,
      ...(isSticker ? {isSticker: true} : {}),
    });
  }
  return clean;
}

function sanitizeSafeExtension(originalName: string, mimeType: string): string {
  const rawExt = path.extname(originalName).toLowerCase();
  if (/^\.[a-z0-9]{1,16}$/.test(rawExt)) {
    return rawExt;
  }
  const baseMime = (mimeType || '').split(';')[0].trim().toLowerCase();
  const fromMime = MIME_TO_EXT[baseMime];
  if (fromMime) {
    return fromMime;
  }
  return '.bin';
}

function resolveSafeUploadPath(fileUrlOrName: string): string | null {
  const filename = fileUrlOrName.startsWith('/uploads/')
    ? fileUrlOrName.slice('/uploads/'.length)
    : fileUrlOrName;
  if (!SAFE_UPLOAD_FILENAME_RE.test(filename)) {
    return null;
  }
  const resolved = path.resolve(UPLOADS_DIR, filename);
  if (!resolved.startsWith(`${UPLOADS_DIR}${path.sep}`)) {
    return null;
  }
  return resolved;
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, UPLOADS_DIR);
  },
  filename: (_req, file, cb) => {
    const safeExt = sanitizeSafeExtension(file.originalname, file.mimetype);
    cb(null, `${crypto.randomUUID()}${safeExt}`);
  },
});

const upload = multer({
  storage,
  limits: {
    fileSize: 500 * 1024 * 1024,
    files: 20,
    fieldSize: 2 * 1024 * 1024,
  },
});

const uploadSticker = multer({
  storage,
  limits: {fileSize: 5 * 1024 * 1024, files: 1},
  fileFilter: (_req, file, cb) => {
    const origExt = path.extname(file.originalname).toLowerCase();
    const resolvedExtMime = EXT_TO_MIME[origExt];
    let normalizedMime = (file.mimetype || '').split(';')[0].trim().toLowerCase();
    if (normalizedMime === 'image/jpg' || normalizedMime === 'image/pjpeg') {
      normalizedMime = 'image/jpeg';
    } else if (normalizedMime === 'image/x-png') {
      normalizedMime = 'image/png';
    }
    const isAllowedImageMime = ALLOWED_IMAGE_MIMES.has(normalizedMime);
    const isAllowedImageExt = Boolean(resolvedExtMime && ALLOWED_IMAGE_MIMES.has(resolvedExtMime));
    if (
      isAllowedImageMime ||
      ((!normalizedMime || normalizedMime === 'application/octet-stream') && isAllowedImageExt)
    ) {
      cb(null, true);
      return;
    }
    cb(new Error('Alleen afbeeldingen (JPG, PNG, GIF, WEBP) zijn toegestaan.'));
  },
});

const uploadAvatar = multer({
  storage,
  limits: {fileSize: 15 * 1024 * 1024, files: 1},
  fileFilter: (_req, file, cb) => {
    const origExt = path.extname(file.originalname).toLowerCase();
    const resolvedExtMime = EXT_TO_MIME[origExt];
    let normalizedMime = (file.mimetype || '').split(';')[0].trim().toLowerCase();
    if (normalizedMime === 'image/jpg' || normalizedMime === 'image/pjpeg') {
      normalizedMime = 'image/jpeg';
    } else if (normalizedMime === 'image/x-png') {
      normalizedMime = 'image/png';
    }
    const isAllowedImageMime = ALLOWED_IMAGE_MIMES.has(normalizedMime);
    const isAllowedImageExt = Boolean(resolvedExtMime && ALLOWED_IMAGE_MIMES.has(resolvedExtMime));
    if (
      isAllowedImageMime ||
      ((!normalizedMime || normalizedMime === 'application/octet-stream') && isAllowedImageExt)
    ) {
      cb(null, true);
      return;
    }
    cb(new Error('Alleen afbeeldingen (JPG, PNG, GIF, WEBP) zijn toegestaan.'));
  },
});

interface AliveWebSocket extends WebSocket {
  connectionId: string;
  clientIp: string;
  isAlive: boolean;
  missedHeartbeats?: number;
  isAuthenticated: boolean;
  isGuest?: boolean;
  tokenHash?: string;
  upgradeCookieToken?: string;
  senderId?: string;
  senderName?: string;
  typingChatId?: string;
  activeCallJoinedAt?: number;
  activeCallDate?: string;
  wsRateWindowStart?: number;
  wsRateCount?: number;
}

interface InternalCallRoom {
  chatId: string;
  startedBy: string;
  startedAt: number;
  callMessageId: string;
  hasVideoEver: boolean;
  uniqueJoinerNames: Set<string>;
  participants: Map<string, CallParticipant>;
}

const MAX_CALL_PARTICIPANTS = 100;
const CALL_RECONNECT_GRACE_MS = 25_000;
const activeCalls = new Map<string, InternalCallRoom>();
const pendingCallGraceTimers = new Map<string, NodeJS.Timeout>();

const app = express();
app.set('trust proxy', true);
app.disable('x-powered-by');
app.use((req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  res.setHeader(
    'Permissions-Policy',
    'camera=(self), microphone=(self), display-capture=(self), geolocation=(), payment=(), usb=()',
  );
  if (isSecureRequest(req)) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});
app.use(express.json({limit: '10mb'}));
app.use((req: Request, _res: Response, next: NextFunction) => {
  if (req.body && typeof req.body === 'object') {
    sanitizePrototypeKeys(req.body);
  }
  next();
});

const server = http.createServer(app);
const wss = new WebSocketServer({
  server,
  path: '/ws',
  maxPayload: 1024 * 1024,
  perMessageDeflate: false,
});

function getOnlineNamesSet(): Set<string> {
  const online = new Set<string>();
  for (const client of wss.clients) {
    const aliveClient = client as AliveWebSocket;
    if (
      aliveClient.readyState === WebSocket.OPEN &&
      aliveClient.isAuthenticated &&
      aliveClient.senderName
    ) {
      online.add(aliveClient.senderName.trim().toLowerCase());
    }
  }
  return online;
}

function getAuthenticatedOnlineCount(): number {
  let count = 0;
  for (const client of wss.clients) {
    const aliveClient = client as AliveWebSocket;
    if (aliveClient.readyState === WebSocket.OPEN && aliveClient.isAuthenticated) {
      count += 1;
    }
  }
  return count;
}

function sendToClient(client: AliveWebSocket, payload: ServerWsEvent): void {
  if (client.readyState !== WebSocket.OPEN) {
    return;
  }
  try {
    client.send(JSON.stringify(payload));
  } catch (err) {
    console.error('Failed to send WS message to client:', err);
  }
}

function broadcastEvent(
  payload: ServerWsEvent,
  predicate?: (client: AliveWebSocket) => boolean,
): void {
  const raw = JSON.stringify(payload);
  for (const client of wss.clients) {
    const aliveClient = client as AliveWebSocket;
    if (aliveClient.readyState !== WebSocket.OPEN) {
      continue;
    }
    if (predicate && !predicate(aliveClient)) {
      continue;
    }
    try {
      aliveClient.send(raw);
    } catch (err) {
      console.error('Failed to broadcast WS message to client:', err);
    }
  }
}

function broadcastPresence(): void {
  broadcastEvent({type: 'presence', onlineCount: getAuthenticatedOnlineCount()});
}

function canClientSeeChat(client: AliveWebSocket, chat: ChatConversation): boolean {
  if (!client.isAuthenticated || !client.senderName) {
    return false;
  }
  if (chat.type === 'public') {
    return true;
  }
  return isUserInChat(chat, client.senderName.trim().toLowerCase());
}

function broadcastChatScopedEvent(
  chat: ChatConversation,
  payload: ServerWsEvent,
  senderNameForBlockFilter?: string,
): void {
  broadcastEvent(payload, (client) => {
    if (!canClientSeeChat(client, chat)) {
      return false;
    }
    if (
      senderNameForBlockFilter &&
      hasViewerBlockedSender(client.senderName, senderNameForBlockFilter)
    ) {
      return false;
    }
    return true;
  });
}

function clearSocketTyping(ws: AliveWebSocket): void {
  const oldChatId = ws.typingChatId;
  const senderName = ws.senderName;
  ws.typingChatId = undefined;
  if (!oldChatId || !senderName) {
    return;
  }
  const senderLower = senderName.trim().toLowerCase();
  for (const client of wss.clients) {
    const aliveClient = client as AliveWebSocket;
    if (
      aliveClient !== ws &&
      aliveClient.readyState === WebSocket.OPEN &&
      aliveClient.isAuthenticated &&
      aliveClient.typingChatId === oldChatId &&
      aliveClient.senderName?.trim().toLowerCase() === senderLower
    ) {
      return;
    }
  }
  const chat = chats.find((c) => c.id === oldChatId);
  if (!chat) {
    return;
  }
  broadcastChatScopedEvent(
    chat,
    {type: 'typing:update', chatId: oldChatId, senderName, isTyping: false},
    senderName,
  );
}

function toPublicCallRoom(room: InternalCallRoom): ActiveCallRoom {
  return {
    chatId: room.chatId,
    startedBy: room.startedBy,
    startedAt: room.startedAt,
    participants: Array.from(room.participants.values()),
  };
}

function getCallsForUser(senderName?: string): ActiveCallRoom[] {
  const visibleIds = new Set(getChatsForUser(senderName).map((c) => c.id));
  const result: ActiveCallRoom[] = [];
  for (const room of activeCalls.values()) {
    if (visibleIds.has(room.chatId) || room.chatId === 'public') {
      result.push(toPublicCallRoom(room));
    }
  }
  return result;
}

function getChatTitleForNotification(chat: ChatConversation, callerName: string): string {
  if (chat.type === 'public') {
    return chat.name || 'De publieke groepschat';
  }
  if (chat.hasCustomName && chat.name.trim()) {
    return chat.name.trim();
  }
  const callerLower = callerName.trim().toLowerCase();
  const others = (chat.participantNames ?? []).filter(
    (p) => p.trim().toLowerCase() !== callerLower,
  );
  return others.length > 0 ? others.join(', ') : chat.name;
}

function syncUserSocketsFromProfile(profile: StoredUserProfile, oldLower?: string): void {
  const newLower = profile.name.trim().toLowerCase();
  for (const client of wss.clients) {
    const aliveClient = client as AliveWebSocket;
    if (!aliveClient.isAuthenticated) {
      continue;
    }
    const clientLower = (aliveClient.senderName || '').trim().toLowerCase();
    if (
      aliveClient.senderId === profile.senderId ||
      (oldLower && clientLower === oldLower) ||
      clientLower === newLower
    ) {
      aliveClient.senderName = profile.name;
    }
  }
  if (profile.isGuest) {
    for (const session of guestSessions.values()) {
      if (
        session.senderId === profile.senderId ||
        (oldLower && session.username.toLowerCase() === oldLower)
      ) {
        session.username = profile.name;
      }
    }
    return;
  }
  for (const session of sessions.values()) {
    if (
      session.senderId === profile.senderId ||
      (oldLower && session.username.toLowerCase() === oldLower)
    ) {
      session.username = profile.name;
    }
  }
  persistSessionsNow();
}

function promoteDraftChatIfNeeded(chatId: string): ChatConversation | null {
  if (chatId in syncState.deletedChatIds) {
    return null;
  }
  const existing = chats.find((c) => c.id === chatId);
  if (existing) {
    return existing;
  }
  const draft = pendingDraftChats.get(chatId);
  if (!draft) {
    return null;
  }
  pendingDraftChats.delete(chatId);
  chats.push(draft);
  if (!draft.isGuest) {
    persistChatsNow();
  }
  broadcastChatScopedEvent(draft, {type: 'chat:new', chat: draft});
  return draft;
}

function findSocketByConnectionId(connectionId: string): AliveWebSocket | undefined {
  for (const client of wss.clients) {
    const aliveClient = client as AliveWebSocket;
    if (aliveClient.connectionId === connectionId) {
      return aliveClient;
    }
  }
  return undefined;
}

function getActiveGuestCallElapsedMsForIp(ipKey: string, nowMs = Date.now()): {
  elapsedMs: number;
  activeSockets: AliveWebSocket[];
} {
  const today = getAmsterdamDateKey(nowMs);
  let elapsedMs = 0;
  const activeSockets: AliveWebSocket[] = [];
  for (const client of wss.clients) {
    const aliveClient = client as AliveWebSocket;
    if (
      aliveClient.readyState === WebSocket.OPEN &&
      aliveClient.isAuthenticated &&
      aliveClient.isGuest &&
      aliveClient.clientIp === ipKey &&
      typeof aliveClient.activeCallJoinedAt === 'number'
    ) {
      if (aliveClient.activeCallDate && aliveClient.activeCallDate !== today) {
        aliveClient.activeCallDate = today;
        aliveClient.activeCallJoinedAt = nowMs;
      }
      elapsedMs += Math.max(0, nowMs - aliveClient.activeCallJoinedAt);
      activeSockets.push(aliveClient);
    }
  }
  return {elapsedMs, activeSockets};
}

function getLiveGuestCallMsUsed(ipKey: string, nowMs = Date.now()): number {
  const rec = getGuestLimitRecord(ipKey, nowMs);
  const {elapsedMs} = getActiveGuestCallElapsedMsForIp(ipKey, nowMs);
  return rec.callMsUsed + elapsedMs;
}

function buildGuestLimitsStatus(ipKey: string, nowMs = Date.now()): GuestLimitsStatus {
  const rec = getGuestLimitRecord(ipKey, nowMs);
  const liveCallMs = getLiveGuestCallMsUsed(ipKey, nowMs);
  return {
    date: rec.date,
    messagesUsed: Math.min(GUEST_MAX_MESSAGES_PER_DAY, rec.messagesUsed),
    maxMessages: GUEST_MAX_MESSAGES_PER_DAY,
    callSecondsUsed: Math.min(GUEST_MAX_CALL_SECONDS_PER_DAY, Math.floor(liveCallMs / 1000)),
    maxCallSeconds: GUEST_MAX_CALL_SECONDS_PER_DAY,
    aiImagesUsed: Math.min(GUEST_MAX_AI_IMAGES_PER_DAY, rec.aiImagesUsed || 0),
    maxAiImages: GUEST_MAX_AI_IMAGES_PER_DAY,
    canSendMedia: false,
    canSendFiles: false,
    canSendAudio: false,
  };
}

function broadcastGuestLimitsForIp(ipKey: string): void {
  if (!ipKey) {
    return;
  }
  const guestLimits = buildGuestLimitsStatus(ipKey);
  broadcastEvent({type: 'guest:limits', guestLimits}, (client) =>
    Boolean(client.isAuthenticated && client.isGuest && client.clientIp === ipKey),
  );
}

function flushGuestCallDuration(ws: AliveWebSocket, nowMs = Date.now()): void {
  if (!ws.isGuest || !ws.clientIp || typeof ws.activeCallJoinedAt !== 'number') {
    return;
  }
  const rec = getGuestLimitRecord(ws.clientIp, nowMs);
  if (ws.activeCallDate === rec.date) {
    const elapsed = Math.max(0, nowMs - ws.activeCallJoinedAt);
    rec.callMsUsed = Math.min(GUEST_MAX_CALL_MS_PER_DAY, rec.callMsUsed + elapsed);
    schedulePersistGuestLimits();
  }
  ws.activeCallJoinedAt = undefined;
  ws.activeCallDate = undefined;
}

function rescheduleGuestCallLimitTimer(ipKey: string): void {
  const existingTimer = guestCallLimitTimers.get(ipKey);
  if (existingTimer) {
    clearTimeout(existingTimer);
    guestCallLimitTimers.delete(ipKey);
  }
  if (!ipKey) {
    return;
  }
  const now = Date.now();
  const rec = getGuestLimitRecord(ipKey, now);
  const {elapsedMs, activeSockets} = getActiveGuestCallElapsedMsForIp(ipKey, now);
  if (activeSockets.length === 0) {
    return;
  }
  const liveMs = rec.callMsUsed + elapsedMs;
  const remainingMs = Math.max(0, GUEST_MAX_CALL_MS_PER_DAY - liveMs);
  const delayMs = remainingMs === 0 ? 10 : Math.max(50, Math.ceil(remainingMs / activeSockets.length));

  const timer = setTimeout(() => {
    guestCallLimitTimers.delete(ipKey);
    const tickNow = Date.now();
    const {activeSockets: currentActive} = getActiveGuestCallElapsedMsForIp(ipKey, tickNow);
    for (const sock of currentActive) {
      flushGuestCallDuration(sock, tickNow);
    }
    const updatedRec = getGuestLimitRecord(ipKey, tickNow);
    if (updatedRec.callMsUsed < GUEST_MAX_CALL_MS_PER_DAY - 150) {
      for (const sock of currentActive) {
        let stillInCall = false;
        for (const room of activeCalls.values()) {
          if (room.participants.has(sock.connectionId)) {
            stillInCall = true;
            break;
          }
        }
        if (stillInCall) {
          sock.activeCallJoinedAt = tickNow;
          sock.activeCallDate = updatedRec.date;
        }
      }
      rescheduleGuestCallLimitTimer(ipKey);
      return;
    }

    updatedRec.callMsUsed = GUEST_MAX_CALL_MS_PER_DAY;
    persistGuestLimitsNow();
    const finalLimits = buildGuestLimitsStatus(ipKey, tickNow);
    const limitMessage =
      'Dagelijkse bellimiet van 1 minuut bereikt zonder account. Log in om onbeperkt te bellen.';

    for (const sock of currentActive) {
      const sockChatIds: string[] = [];
      for (const [cid, room] of activeCalls.entries()) {
        if (room.participants.has(sock.connectionId)) {
          sockChatIds.push(cid);
        }
      }
      removeConnectionFromCalls(sock.connectionId, 'ended');
      sendToClient(sock, {
        type: 'call:limit-reached',
        chatId: sockChatIds[0] || 'public',
        message: limitMessage,
        guestLimits: finalLimits,
      });
      sendToClient(sock, {type: 'error', message: limitMessage});
    }
    broadcastGuestLimitsForIp(ipKey);
  }, delayMs);

  guestCallLimitTimers.set(ipKey, timer);
}

function cancelCallReconnectGrace(connectionId: string): void {
  const existingTimer = pendingCallGraceTimers.get(connectionId);
  if (existingTimer) {
    clearTimeout(existingTimer);
    pendingCallGraceTimers.delete(connectionId);
  }
}

function scheduleCallReconnectGrace(ws: AliveWebSocket): void {
  const connectionId = ws.connectionId;
  if (!connectionId) {
    return;
  }
  const isInAnyCall = Array.from(activeCalls.values()).some((room) =>
    room.participants.has(connectionId),
  );
  if (!isInAnyCall) {
    return;
  }
  const hadActiveGuestCall = Boolean(ws.isGuest && typeof ws.activeCallJoinedAt === 'number');
  if (hadActiveGuestCall) {
    flushGuestCallDuration(ws);
    if (ws.clientIp) {
      rescheduleGuestCallLimitTimer(ws.clientIp);
      broadcastGuestLimitsForIp(ws.clientIp);
    }
  }
  if (!ws.senderId) {
    removeConnectionFromCalls(connectionId, 'ended');
    return;
  }
  cancelCallReconnectGrace(connectionId);
  const timer = setTimeout(() => {
    pendingCallGraceTimers.delete(connectionId);
    removeConnectionFromCalls(connectionId, 'ended');
  }, CALL_RECONNECT_GRACE_MS);
  pendingCallGraceTimers.set(connectionId, timer);
}

function removeConnectionFromCalls(connectionId: string, reason: 'ended' | 'missed' | 'declined' = 'ended'): void {
  cancelCallReconnectGrace(connectionId);
  const ws = findSocketByConnectionId(connectionId);
  const hadActiveGuestCall = Boolean(ws?.isGuest && typeof ws.activeCallJoinedAt === 'number');
  if (ws && hadActiveGuestCall) {
    flushGuestCallDuration(ws);
  }

  for (const [chatId, room] of activeCalls.entries()) {
    if (!room.participants.has(connectionId)) {
      continue;
    }
    room.participants.delete(connectionId);
    const chat = chats.find((c) => c.id === chatId) ?? DEFAULT_PUBLIC_CHAT;

    if (room.participants.size === 0) {
      activeCalls.delete(chatId);
      broadcastChatScopedEvent(chat, {type: 'call:state', chatId, call: null});
      const callMsg = messages.find((m) => m.id === room.callMessageId);
      if (callMsg && callMsg.callEvent) {
        const finalStatus =
          reason === 'declined'
            ? 'declined'
            : room.uniqueJoinerNames.size >= 2
              ? 'ended'
              : 'missed';
        callMsg.callEvent.status = finalStatus;
        callMsg.callEvent.endedAt = Date.now();
        callMsg.callEvent.hasVideo = room.hasVideoEver;
        callMsg.callEvent.participantNames = Array.from(room.uniqueJoinerNames);
        if (!callMsg.isGuest) {
          persistMessagesNow();
        }
        broadcastChatScopedEvent(chat, {type: 'message:call-updated', message: callMsg, syncSeq: syncState.syncSeq});
      }
    } else {
      broadcastChatScopedEvent(chat, {
        type: 'call:state',
        chatId,
        call: toPublicCallRoom(room),
      });
    }
  }

  if (ws && hadActiveGuestCall && ws.clientIp) {
    rescheduleGuestCallLimitTimer(ws.clientIp);
    broadcastGuestLimitsForIp(ws.clientIp);
  }
}

function cleanupGuestBySenderId(senderId: string): void {
  const pendingTimer = guestCleanupTimers.get(senderId);
  if (pendingTimer) {
    clearTimeout(pendingTimer);
    guestCleanupTimers.delete(senderId);
  }

  for (const [hash, sess] of guestSessions.entries()) {
    if (sess.senderId === senderId) {
      guestSessions.delete(hash);
    }
  }

  guestStickers = guestStickers.filter((s) => s.ownerSenderId !== senderId);

  let removedProfile: StoredUserProfile | undefined;
  let removedLower = '';
  for (const [lower, profile] of guestProfiles.entries()) {
    if (profile.senderId === senderId) {
      removedProfile = profile;
      removedLower = lower;
      guestProfiles.delete(lower);
      break;
    }
  }

  if (removedLower) {
    for (const [draftId, draft] of pendingDraftChats.entries()) {
      if (draft.participants?.includes(removedLower)) {
        pendingDraftChats.delete(draftId);
      }
    }
  }

  if (removedProfile) {
    broadcastEvent({type: 'guest:status', name: removedProfile.name, isGuest: false});
    broadcastEvent({type: 'profile:updated', name: removedProfile.name, avatarUrl: null});
  }
}

function renameUserProfile(
  oldName: string,
  newName: string,
  isGuest = false,
): StoredUserProfile | null {
  const oldLower = oldName.trim().toLowerCase();
  const newLower = newName.trim().toLowerCase();
  const profile = isGuest ? guestProfiles.get(oldLower) : userProfiles[oldLower];
  if (!profile) {
    return null;
  }

  profile.name = newName;
  profile.lastSeenAt = Date.now();

  if (isGuest) {
    if (oldLower !== newLower) {
      guestProfiles.delete(oldLower);
      guestProfiles.set(newLower, profile);
    }
    for (const other of guestProfiles.values()) {
      if (Array.isArray(other.blockedUsers) && other.blockedUsers.includes(oldLower)) {
        other.blockedUsers = Array.from(
          new Set(other.blockedUsers.map((u) => (u === oldLower ? newLower : u))),
        );
      }
    }
  } else {
    if (oldLower !== newLower) {
      delete userProfiles[oldLower];
      userProfiles[newLower] = profile;
    }
    for (const other of Object.values(userProfiles)) {
      if (Array.isArray(other.blockedUsers) && other.blockedUsers.includes(oldLower)) {
        other.blockedUsers = Array.from(
          new Set(other.blockedUsers.map((u) => (u === oldLower ? newLower : u))),
        );
      }
    }
    persistUsersNow();
  }

  const updateChatRecord = (chat: ChatConversation): boolean => {
    let changed = false;
    if (Array.isArray(chat.participants)) {
      const next = chat.participants.map((p) => (p === oldLower ? newLower : p));
      if (next.some((v, idx) => v !== chat.participants![idx])) {
        chat.participants = Array.from(new Set(next));
        changed = true;
      }
    }
    if (Array.isArray(chat.guestParticipants)) {
      const nextGuests = chat.guestParticipants.map((p) => (p === oldLower ? newLower : p));
      if (nextGuests.some((v, idx) => v !== chat.guestParticipants![idx])) {
        chat.guestParticipants = Array.from(new Set(nextGuests));
        changed = true;
      }
    }
    if (Array.isArray(chat.participantNames)) {
      const nextNames = chat.participantNames.map((n) =>
        n.trim().toLowerCase() === oldLower ? newName : n,
      );
      if (nextNames.some((v, idx) => v !== chat.participantNames![idx])) {
        chat.participantNames = nextNames;
        changed = true;
      }
    }
    if (chat.readBy && typeof chat.readBy[oldLower] === 'number') {
      const prevTs = chat.readBy[oldLower];
      delete chat.readBy[oldLower];
      chat.readBy[newLower] = Math.max(chat.readBy[newLower] ?? 0, prevTs);
      changed = true;
    }
    return changed;
  };

  let persistentChatsChanged = false;
  for (const chat of chats) {
    if (updateChatRecord(chat)) {
      if (!chat.isGuest && !isGuest) {
        persistentChatsChanged = true;
      }
      broadcastChatScopedEvent(chat, {type: 'chat:updated', chat});
    }
  }
  for (const draft of pendingDraftChats.values()) {
    updateChatRecord(draft);
  }
  if (persistentChatsChanged) {
    persistChatsNow();
  }

  let persistentMessagesChanged = false;
  for (const msg of messages) {
    let msgModified = false;
    if (
      msg.senderName.trim().toLowerCase() === oldLower &&
      Boolean(msg.senderGuest) === isGuest
    ) {
      msg.senderName = newName;
      msgModified = true;
    }
    if (!isGuest && msg.deletedBy && msg.deletedBy.trim().toLowerCase() === oldLower) {
      msg.deletedBy = newName;
      msgModified = true;
    }
    if (msg.callEvent) {
      if (
        msg.callEvent.initiatorName.trim().toLowerCase() === oldLower &&
        Boolean(msg.callEvent.initiatorGuest) === isGuest
      ) {
        msg.callEvent.initiatorName = newName;
        msgModified = true;
      }
      if (Array.isArray(msg.callEvent.participantNames)) {
        const nextP = msg.callEvent.participantNames.map((n) =>
          n.trim().toLowerCase() === oldLower ? newName : n,
        );
        if (nextP.some((v, idx) => v !== msg.callEvent!.participantNames[idx])) {
          msg.callEvent.participantNames = Array.from(new Set(nextP));
          msgModified = true;
        }
      }
    }
    if (oldLower !== newLower && msg.reactions) {
      for (const [emoji, users] of Object.entries(msg.reactions)) {
        if (Array.isArray(users) && users.includes(oldLower)) {
          msg.reactions[emoji] = Array.from(
            new Set(users.map((u) => (u === oldLower ? newLower : u))),
          );
          msgModified = true;
        }
      }
    }
    if (msgModified && !msg.isGuest && !msg.senderGuest) {
      persistentMessagesChanged = true;
    }
  }
  if (persistentMessagesChanged) {
    persistMessagesNow();
  }
  if (persistentChatsChanged || persistentMessagesChanged) {
    nextSyncSeq();
    persistSyncStateNow();
  }

  if (!isGuest) {
    let reportsChanged = false;
    for (const report of reports) {
      if (report.reporterName.trim().toLowerCase() === oldLower) {
        report.reporterName = newName;
        reportsChanged = true;
      }
      if (report.targetName.trim().toLowerCase() === oldLower) {
        report.targetName = newName;
        reportsChanged = true;
      }
    }
    if (reportsChanged) {
      persistReportsNow();
    }
    let unblockChanged = false;
    for (const reqItem of unblockRequests) {
      if (reqItem.username.trim().toLowerCase() === oldLower) {
        reqItem.username = newName;
        unblockChanged = true;
      }
    }
    if (unblockChanged) {
      persistUnblockRequestsNow();
    }
  }

  for (const [chatId, room] of activeCalls.entries()) {
    let roomChanged = false;
    if (room.startedBy.trim().toLowerCase() === oldLower) {
      room.startedBy = newName;
      roomChanged = true;
    }
    if (room.uniqueJoinerNames.has(oldName)) {
      room.uniqueJoinerNames.delete(oldName);
      room.uniqueJoinerNames.add(newName);
      roomChanged = true;
    }
    for (const participant of room.participants.values()) {
      if (
        participant.senderId === profile.senderId ||
        participant.senderName.trim().toLowerCase() === oldLower
      ) {
        participant.senderName = newName;
        roomChanged = true;
      }
    }
    if (roomChanged) {
      const chat = chats.find((c) => c.id === chatId) ?? DEFAULT_PUBLIC_CHAT;
      broadcastChatScopedEvent(chat, {
        type: 'call:state',
        chatId,
        call: toPublicCallRoom(room),
      });
    }
  }

  syncUserSocketsFromProfile(profile, oldLower);
  if (isGuest && oldLower !== newLower) {
    broadcastEvent({type: 'guest:status', name: oldName, isGuest: false});
    broadcastEvent({type: 'guest:status', name: newName, isGuest: true});
  }
  broadcastEvent({
    type: 'profile:renamed',
    oldName,
    newName,
    avatarUrl: profile.avatarUrl ?? null,
    bio: isGuest ? null : (profile.bio ?? null),
    verifiedColor: getUserBadgeColor(profile.name, profile),
    isGuest,
  });

  return profile;
}

function searchUsers(query: string, excludeName?: string): UserSummary[] {
  const onlineSet = getOnlineNamesSet();
  const qLower = query.trim().toLowerCase();
  const excludeLower = (excludeName || '').trim().toLowerCase();
  const viewerProfile = excludeLower ? getAnyUserProfile(excludeLower) : undefined;
  const viewerBlockedSet = new Set(viewerProfile?.blockedUsers ?? []);

  const combined = new Map<string, StoredUserProfile>();
  for (const [k, v] of Object.entries(userProfiles)) {
    combined.set(k, v);
  }
  for (const [k, v] of guestProfiles.entries()) {
    if (!combined.has(k)) {
      combined.set(k, v);
    }
  }
  for (const chat of chats) {
    if (chat.isGuest || !Array.isArray(chat.participantNames)) {
      continue;
    }
    for (const rawName of chat.participantNames) {
      const cleanName = typeof rawName === 'string' ? rawName.trim() : '';
      if (!cleanName || cleanName.toLowerCase() === 'anoniem') {
        continue;
      }
      const lower = cleanName.toLowerCase();
      if (!combined.has(lower)) {
        combined.set(lower, {
          senderId: '',
          name: cleanName,
          lastSeenAt: chat.createdAt || 0,
        });
      }
    }
  }

  const results: UserSummary[] = [];
  for (const [lower, profile] of combined.entries()) {
    if (lower === 'anoniem' || (excludeLower && lower === excludeLower)) {
      continue;
    }
    if (isProfileHardBlocked(profile) || viewerBlockedSet.has(lower)) {
      continue;
    }
    if (qLower && !profile.name.toLowerCase().includes(qLower)) {
      continue;
    }
    const isGuestUser = Boolean(profile.isGuest || (guestProfiles.has(lower) && !userProfiles[lower]));
    results.push({
      name: profile.name,
      avatarUrl: profile.avatarUrl,
      ...(profile.bio && !isGuestUser ? {bio: profile.bio} : {}),
      online: onlineSet.has(lower),
      verifiedColor: getUserBadgeColor(profile.name, profile),
      ...(isGuestUser ? {isGuest: true} : {}),
    });
  }

  results.sort((a, b) => {
    if (qLower) {
      const aStarts = a.name.toLowerCase().startsWith(qLower) ? 1 : 0;
      const bStarts = b.name.toLowerCase().startsWith(qLower) ? 1 : 0;
      if (aStarts !== bStarts) {
        return bStarts - aStarts;
      }
    }
    if (a.online !== b.online) {
      return a.online ? -1 : 1;
    }
    const aSeen = combined.get(a.name.toLowerCase())?.lastSeenAt ?? 0;
    const bSeen = combined.get(b.name.toLowerCase())?.lastSeenAt ?? 0;
    if (bSeen !== aSeen) {
      return bSeen - aSeen;
    }
    return a.name.localeCompare(b.name, 'nl', {sensitivity: 'base'});
  });

  return results.slice(0, 100);
}

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ok: true});
});

app.post('/api/auth/register/request-code', async (req: Request, res: Response) => {
  const now = Date.now();
  pruneEmailChallenges(now);
  const clientIp = extractRequestIp(req);
  if (!checkSlidingRateLimit(authRateLimitByIp, `reg-req:${clientIp}`, 25, 15 * 60 * 1000, now)) {
    res.status(429).json({error: 'Te veel registratieverzoeken. Probeer het over enkele minuten opnieuw.'});
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const rawUsername = typeof body.username === 'string' ? body.username : '';
  const rawPassword = typeof body.password === 'string' ? body.password : '';
  const cleanName = sanitizeText(rawUsername, MAX_NAME_LENGTH).replace(/\s+/g, ' ');
  const cleanEmail = normalizeEmail(body.email);

  if (!cleanName || cleanName.toLowerCase() === 'anoniem' || cleanName.toLowerCase() === 'test') {
    res.status(400).json({error: 'Vul een geldige naam in.'});
    return;
  }
  if (!cleanEmail) {
    res.status(400).json({error: 'Vul een geldig e-mailadres in.'});
    return;
  }
  if (rawPassword.length < MIN_PASSWORD_LENGTH) {
    res.status(400).json({error: `Wachtwoord moet minimaal ${MIN_PASSWORD_LENGTH} tekens lang zijn.`});
    return;
  }
  if (rawPassword.length > MAX_PASSWORD_LENGTH) {
    res.status(400).json({error: 'Wachtwoord is te lang.'});
    return;
  }

  const lower = cleanName.toLowerCase();
  if (lower === 'niet ingelogd') {
    res.status(400).json({error: 'Vul een geldige naam in.'});
    return;
  }
  const existing = userProfiles[lower];
  if (isProfileHardBlocked(existing)) {
    res.status(403).json({error: 'Deze gebruikersnaam is geblokkeerd.'});
    return;
  }
  if (guestProfiles.has(lower) || (existing && (existing.passwordHash || existing.googleUid))) {
    res.status(409).json({error: 'Deze naam is al in gebruik. Log in of kies een andere naam.'});
    return;
  }
  if (isEmailAlreadyUsedByOtherUser(cleanEmail, lower)) {
    res.status(409).json({error: 'Dit e-mailadres is al gekoppeld aan een account.'});
    return;
  }

  const cooldownKey = `register:${cleanEmail}`;
  const cooldownUntil = emailChallengeCooldowns.get(cooldownKey) ?? 0;
  if (now < cooldownUntil) {
    const waitSec = Math.max(1, Math.ceil((cooldownUntil - now) / 1000));
    res.status(429).json({
      error: `Wacht nog ${waitSec} seconden voordat je opnieuw een verificatiecode aanvraagt.`,
    });
    return;
  }
  if (
    !checkSlidingRateLimit(emailRateLimitByIp, clientIp, 20, 15 * 60 * 1000, now) ||
    !checkSlidingRateLimit(emailRateLimitByAddress, cleanEmail, 8, 15 * 60 * 1000, now)
  ) {
    res.status(429).json({error: 'Te veel verificatieverzoeken. Probeer het over enkele minuten opnieuw.'});
    return;
  }

  const challengeId = crypto.randomUUID();
  const code = crypto.randomInt(100000, 1000000).toString();
  const challenge: EmailVerificationChallenge = {
    id: challengeId,
    purpose: 'register',
    username: cleanName,
    usernameLower: lower,
    email: cleanEmail,
    passwordHash: hashPassword(rawPassword),
    codeDigestHex: createEmailCodeDigestHex(challengeId, cleanEmail, code),
    createdAt: now,
    expiresAt: now + EMAIL_CODE_TTL_MS,
    resendAvailableAt: now + EMAIL_CODE_RESEND_COOLDOWN_MS,
    attempts: 0,
  };
  emailChallenges.set(challengeId, challenge);
  emailChallengeCooldowns.set(cooldownKey, challenge.resendAvailableAt);

  try {
    await sendVerificationCodeEmail({
      toEmail: cleanEmail,
      code,
      username: cleanName,
      purpose: 'register',
    });
  } catch (err) {
    emailChallenges.delete(challengeId);
    emailChallengeCooldowns.delete(cooldownKey);
    if (err instanceof EmailServiceNotConfiguredError) {
      res.status(503).json({error: err.message});
      return;
    }
    console.error('Failed to send registration verification email:', err);
    res.status(502).json({
      error: 'Verificatie-e-mail kon niet worden verzonden. Controleer je e-mailadres of probeer het opnieuw.',
    });
    return;
  }

  res.json({
    challengeId,
    maskedEmail: maskEmailAddress(cleanEmail),
    expiresInSeconds: Math.floor(EMAIL_CODE_TTL_MS / 1000),
    resendCooldownSeconds: Math.floor(EMAIL_CODE_RESEND_COOLDOWN_MS / 1000),
  });
});

app.post('/api/auth/register', (req: Request, res: Response) => {
  const now = Date.now();
  pruneEmailChallenges(now);
  const body = (req.body ?? {}) as Record<string, unknown>;
  const rawUsername = typeof body.username === 'string' ? body.username : '';
  const rawPassword = typeof body.password === 'string' ? body.password : '';
  const cleanName = sanitizeText(rawUsername, MAX_NAME_LENGTH).replace(/\s+/g, ' ');
  const cleanEmail = normalizeEmail(body.email);
  const challengeId = typeof body.challengeId === 'string' ? body.challengeId.trim() : '';
  const code = typeof body.code === 'string' ? body.code.replace(/\s+/g, '') : '';

  if (!cleanName || cleanName.toLowerCase() === 'anoniem' || cleanName.toLowerCase() === 'test') {
    res.status(400).json({error: 'Vul een geldige naam in.'});
    return;
  }
  if (!cleanEmail) {
    res.status(400).json({error: 'Vul een geldig e-mailadres in.'});
    return;
  }
  if (rawPassword.length < MIN_PASSWORD_LENGTH) {
    res.status(400).json({error: `Wachtwoord moet minimaal ${MIN_PASSWORD_LENGTH} tekens lang zijn.`});
    return;
  }
  if (rawPassword.length > MAX_PASSWORD_LENGTH) {
    res.status(400).json({error: 'Wachtwoord is te lang.'});
    return;
  }
  if (!challengeId || !/^\d{6}$/.test(code)) {
    res.status(400).json({error: 'Vul de 6-cijferige verificatiecode uit je e-mail in.'});
    return;
  }

  const lower = cleanName.toLowerCase();
  if (lower === 'niet ingelogd') {
    res.status(400).json({error: 'Vul een geldige naam in.'});
    return;
  }

  const challenge = emailChallenges.get(challengeId);
  if (
    !challenge ||
    challenge.purpose !== 'register' ||
    challenge.usernameLower !== lower ||
    challenge.email !== cleanEmail
  ) {
    res.status(400).json({error: 'Verificatiesessie is verlopen of ongeldig. Vraag een nieuwe code aan.'});
    return;
  }
  if (now >= challenge.expiresAt) {
    emailChallenges.delete(challengeId);
    res.status(400).json({error: 'Verificatiecode is verlopen. Vraag een nieuwe code aan.'});
    return;
  }
  if (!challenge.passwordHash || !verifyPassword(rawPassword, challenge.passwordHash)) {
    res.status(400).json({error: 'Wachtwoord komt niet overeen met de aanvraag.'});
    return;
  }

  if (!verifyEmailCodeDigest(challenge.id, challenge.email, code, challenge.codeDigestHex)) {
    challenge.attempts += 1;
    if (challenge.attempts >= EMAIL_CODE_MAX_ATTEMPTS) {
      emailChallenges.delete(challengeId);
      res.status(400).json({
        error: 'Te vaak een onjuiste code ingevoerd. Vraag een nieuwe verificatiecode aan.',
      });
      return;
    }
    res.status(401).json({error: 'Onjuiste verificatiecode. Controleer je e-mail en probeer het opnieuw.'});
    return;
  }

  const existing = userProfiles[lower];
  if (isProfileHardBlocked(existing)) {
    emailChallenges.delete(challengeId);
    res.status(403).json({error: 'Deze gebruikersnaam is geblokkeerd.'});
    return;
  }
  if (guestProfiles.has(lower) || (existing && (existing.passwordHash || existing.googleUid))) {
    emailChallenges.delete(challengeId);
    res.status(409).json({error: 'Deze naam is al in gebruik. Log in of kies een andere naam.'});
    return;
  }
  if (isEmailAlreadyUsedByOtherUser(cleanEmail, lower)) {
    emailChallenges.delete(challengeId);
    res.status(409).json({error: 'Dit e-mailadres is al gekoppeld aan een account.'});
    return;
  }

  emailChallenges.delete(challengeId);

  const profile: StoredUserProfile = {
    senderId: existing?.senderId || crypto.randomUUID(),
    name: cleanName,
    email: cleanEmail,
    emailVerifiedAt: now,
    avatarUrl: existing?.avatarUrl,
    passwordHash: challenge.passwordHash,
    verified: existing?.verified,
    badgeColor: existing?.badgeColor,
    blockedUsers: existing?.blockedUsers,
    lastSeenAt: now,
  };
  userProfiles[lower] = profile;
  persistUsersNow();

  const {token} = createSession(profile);
  setSessionCookie(res, token, req);
  res.status(201).json(serializeAuthPayload(profile, token));
});

app.post('/api/auth/login/request-code', async (req: Request, res: Response) => {
  const now = Date.now();
  pruneEmailChallenges(now);
  const clientIp = extractRequestIp(req);
  if (!checkSlidingRateLimit(authRateLimitByIp, `login-req:${clientIp}`, 35, 15 * 60 * 1000, now)) {
    res.status(429).json({error: 'Te veel inlogpogingen. Probeer het over enkele minuten opnieuw.'});
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const rawUsername = typeof body.username === 'string' ? body.username : '';
  const rawPassword = typeof body.password === 'string' ? body.password : '';
  const cleanName = sanitizeText(rawUsername, MAX_NAME_LENGTH).replace(/\s+/g, ' ');
  const cleanEmail = normalizeEmail(body.email);

  if (!cleanName || !rawPassword) {
    res.status(400).json({error: 'Vul je naam, e-mailadres en wachtwoord in.'});
    return;
  }
  if (!cleanEmail) {
    res.status(400).json({error: 'Vul een geldig e-mailadres in.'});
    return;
  }

  const lower = cleanName.toLowerCase();
  const failKey = `${clientIp}:${lower}`;
  if (isSlidingLimitExceeded(authFailedLoginByKey, failKey, 10, 15 * 60 * 1000, now)) {
    res.status(429).json({error: 'Te veel mislukte inlogpogingen. Probeer het over 15 minuten opnieuw.'});
    return;
  }
  const profile = userProfiles[lower];
  if (profile && !profile.passwordHash && profile.googleUid) {
    res.status(401).json({
      error: 'Dit account gebruikt Google-inloggen. Log in met Google of stel een wachtwoord in via Instellingen.',
    });
    return;
  }
  if (!profile || !profile.passwordHash || !verifyPassword(rawPassword, profile.passwordHash)) {
    recordSlidingFailure(authFailedLoginByKey, failKey, 15 * 60 * 1000, now);
    res.status(401).json({error: 'Onjuiste naam, e-mailadres of wachtwoord.'});
    return;
  }
  if (isProfileHardBlocked(profile)) {
    res.status(403).json(buildBlockedAccountPayload(profile));
    return;
  }

  const accountEmail = (profile.email || profile.googleEmail || '').trim().toLowerCase();
  if (accountEmail && accountEmail !== cleanEmail) {
    res.status(401).json({error: 'Dit e-mailadres komt niet overeen met dit account.'});
    return;
  }
  if (!accountEmail && isEmailAlreadyUsedByOtherUser(cleanEmail, lower)) {
    res.status(409).json({error: 'Dit e-mailadres hoort al bij een ander account.'});
    return;
  }

  const cooldownKey = `login:${cleanEmail}`;
  const cooldownUntil = emailChallengeCooldowns.get(cooldownKey) ?? 0;
  if (now < cooldownUntil) {
    const waitSec = Math.max(1, Math.ceil((cooldownUntil - now) / 1000));
    res.status(429).json({
      error: `Wacht nog ${waitSec} seconden voordat je opnieuw een verificatiecode aanvraagt.`,
    });
    return;
  }
  if (
    !checkSlidingRateLimit(emailRateLimitByIp, clientIp, 20, 15 * 60 * 1000, now) ||
    !checkSlidingRateLimit(emailRateLimitByAddress, cleanEmail, 8, 15 * 60 * 1000, now)
  ) {
    res.status(429).json({error: 'Te veel verificatieverzoeken. Probeer het over enkele minuten opnieuw.'});
    return;
  }

  const challengeId = crypto.randomUUID();
  const code = crypto.randomInt(100000, 1000000).toString();
  const challenge: EmailVerificationChallenge = {
    id: challengeId,
    purpose: 'login',
    username: profile.name,
    usernameLower: lower,
    email: cleanEmail,
    codeDigestHex: createEmailCodeDigestHex(challengeId, cleanEmail, code),
    createdAt: now,
    expiresAt: now + EMAIL_CODE_TTL_MS,
    resendAvailableAt: now + EMAIL_CODE_RESEND_COOLDOWN_MS,
    attempts: 0,
  };
  emailChallenges.set(challengeId, challenge);
  emailChallengeCooldowns.set(cooldownKey, challenge.resendAvailableAt);

  try {
    await sendVerificationCodeEmail({
      toEmail: cleanEmail,
      code,
      username: profile.name,
      purpose: 'login',
    });
  } catch (err) {
    emailChallenges.delete(challengeId);
    emailChallengeCooldowns.delete(cooldownKey);
    if (err instanceof EmailServiceNotConfiguredError) {
      res.status(503).json({error: err.message});
      return;
    }
    console.error('Failed to send login verification email:', err);
    res.status(502).json({
      error: 'Verificatie-e-mail kon niet worden verzonden. Controleer je e-mailadres of probeer het opnieuw.',
    });
    return;
  }

  res.json({
    challengeId,
    maskedEmail: maskEmailAddress(cleanEmail),
    expiresInSeconds: Math.floor(EMAIL_CODE_TTL_MS / 1000),
    resendCooldownSeconds: Math.floor(EMAIL_CODE_RESEND_COOLDOWN_MS / 1000),
  });
});

app.post('/api/auth/login', (req: Request, res: Response) => {
  const now = Date.now();
  pruneEmailChallenges(now);
  const clientIp = extractRequestIp(req);
  if (!checkSlidingRateLimit(authRateLimitByIp, `login-verify:${clientIp}`, 35, 15 * 60 * 1000, now)) {
    res.status(429).json({error: 'Te veel inlogpogingen. Probeer het over enkele minuten opnieuw.'});
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const rawUsername = typeof body.username === 'string' ? body.username : '';
  const rawPassword = typeof body.password === 'string' ? body.password : '';
  const cleanName = sanitizeText(rawUsername, MAX_NAME_LENGTH).replace(/\s+/g, ' ');
  const cleanEmail = normalizeEmail(body.email);
  const challengeId = typeof body.challengeId === 'string' ? body.challengeId.trim() : '';
  const code = typeof body.code === 'string' ? body.code.replace(/\s+/g, '') : '';

  if (!cleanName || !rawPassword) {
    res.status(400).json({error: 'Vul je naam, e-mailadres en wachtwoord in.'});
    return;
  }
  if (!cleanEmail) {
    res.status(400).json({error: 'Vul een geldig e-mailadres in.'});
    return;
  }
  if (!challengeId || !/^\d{6}$/.test(code)) {
    res.status(400).json({error: 'Vul de 6-cijferige verificatiecode uit je e-mail in.'});
    return;
  }

  const lower = cleanName.toLowerCase();
  const failKey = `${clientIp}:${lower}`;
  if (isSlidingLimitExceeded(authFailedLoginByKey, failKey, 10, 15 * 60 * 1000, now)) {
    res.status(429).json({error: 'Te veel mislukte inlogpogingen. Probeer het over 15 minuten opnieuw.'});
    return;
  }
  const profile = userProfiles[lower];
  if (profile && !profile.passwordHash && profile.googleUid) {
    res.status(401).json({
      error: 'Dit account gebruikt Google-inloggen. Log in met Google of stel een wachtwoord in via Instellingen.',
    });
    return;
  }
  if (!profile || !profile.passwordHash || !verifyPassword(rawPassword, profile.passwordHash)) {
    recordSlidingFailure(authFailedLoginByKey, failKey, 15 * 60 * 1000, now);
    res.status(401).json({error: 'Onjuiste naam, e-mailadres of wachtwoord.'});
    return;
  }
  if (isProfileHardBlocked(profile)) {
    res.status(403).json(buildBlockedAccountPayload(profile));
    return;
  }

  const accountEmail = (profile.email || profile.googleEmail || '').trim().toLowerCase();
  if (accountEmail && accountEmail !== cleanEmail) {
    res.status(401).json({error: 'Dit e-mailadres komt niet overeen met dit account.'});
    return;
  }
  if (!accountEmail && isEmailAlreadyUsedByOtherUser(cleanEmail, lower)) {
    res.status(409).json({error: 'Dit e-mailadres hoort al bij een ander account.'});
    return;
  }

  const challenge = emailChallenges.get(challengeId);
  if (
    !challenge ||
    challenge.purpose !== 'login' ||
    challenge.usernameLower !== lower ||
    challenge.email !== cleanEmail
  ) {
    res.status(400).json({error: 'Verificatiesessie is verlopen of ongeldig. Vraag een nieuwe code aan.'});
    return;
  }
  if (now >= challenge.expiresAt) {
    emailChallenges.delete(challengeId);
    res.status(400).json({error: 'Verificatiecode is verlopen. Vraag een nieuwe code aan.'});
    return;
  }
  if (!verifyEmailCodeDigest(challenge.id, challenge.email, code, challenge.codeDigestHex)) {
    challenge.attempts += 1;
    if (challenge.attempts >= EMAIL_CODE_MAX_ATTEMPTS) {
      emailChallenges.delete(challengeId);
      res.status(400).json({
        error: 'Te vaak een onjuiste code ingevoerd. Vraag een nieuwe verificatiecode aan.',
      });
      return;
    }
    res.status(401).json({error: 'Onjuiste verificatiecode. Controleer je e-mail en probeer het opnieuw.'});
    return;
  }

  emailChallenges.delete(challengeId);

  profile.email = cleanEmail;
  profile.emailVerifiedAt = now;
  profile.lastSeenAt = now;
  persistUsersNow();

  const {token} = createSession(profile);
  setSessionCookie(res, token, req);
  res.json(serializeAuthPayload(profile, token));
});

app.post('/api/auth/guest', (req: Request, res: Response) => {
  const clientIp = extractRequestIp(req);
  if (!checkSlidingRateLimit(authRateLimitByIp, `guest:${clientIp}`, 30, 15 * 60 * 1000, Date.now())) {
    res.status(429).json({error: 'Te veel verzoeken. Probeer het zo opnieuw.'});
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const rawUsername = typeof body.username === 'string' ? body.username : '';
  let cleanName = sanitizeText(rawUsername, MAX_NAME_LENGTH).replace(/\s+/g, ' ');

  if (cleanName) {
    const lower = cleanName.toLowerCase();
    if (isReservedNameLower(lower)) {
      res.status(400).json({error: 'Kies een geldige naam om zonder account door te gaan.'});
      return;
    }
    if (userProfiles[lower]) {
      res.status(409).json({
        error: 'Deze naam hoort al bij een account. Log in of kies een andere naam.',
      });
      return;
    }
    if (guestProfiles.has(lower)) {
      res.status(409).json({
        error: 'Deze gastnaam is nu al in gebruik. Kies een andere naam.',
      });
      return;
    }
  } else {
    let idx = 1;
    while (idx < 10000) {
      const candidate = idx === 1 ? 'Gast' : `Gast ${idx}`;
      const candidateLower = candidate.toLowerCase();
      if (
        !isReservedNameLower(candidateLower) &&
        !userProfiles[candidateLower] &&
        !guestProfiles.has(candidateLower)
      ) {
        cleanName = candidate;
        break;
      }
      idx += 1;
    }
    if (!cleanName) {
      cleanName = `Gast ${crypto.randomBytes(2).toString('hex')}`;
    }
  }

  const profile: StoredUserProfile = {
    senderId: `guest-${crypto.randomUUID()}`,
    name: cleanName,
    lastSeenAt: Date.now(),
    isGuest: true,
  };
  guestProfiles.set(cleanName.toLowerCase(), profile);
  const {token} = createGuestSession(profile);
  clearSessionCookie(res, req);
  broadcastEvent({type: 'guest:status', name: profile.name, isGuest: true});
  res.status(201).json(serializeAuthPayload(profile, token, clientIp));
});

app.post('/api/auth/tester/verify', (req: Request, res: Response) => {
  const clientIp = extractRequestIp(req);
  if (!checkSlidingRateLimit(authRateLimitByIp, `tester:${clientIp}`, 10, 15 * 60 * 1000, Date.now())) {
    res.status(429).json({error: 'Te veel pogingen. Probeer het later opnieuw.'});
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const rawCode = typeof body.code === 'string' ? body.code : '';
  if (!rawCode.trim()) {
    res.status(400).json({error: 'Vul een code in.'});
    return;
  }
  if (!verifyTesterAccessCode(rawCode)) {
    res.status(401).json({error: 'Onjuiste code. Probeer het opnieuw.'});
    return;
  }

  const grantToken = createTesterGrant(clientIp);
  const nextTesterName = peekNextTesterName();
  const adminProfile = userProfiles.admin;
  const matsProfile = userProfiles.mats;

  res.json({
    ok: true,
    grantToken,
    accounts: [
      {
        id: 'admin',
        name: adminProfile?.name || 'Admin',
        badgeColor: 'red',
        avatarUrl: adminProfile?.avatarUrl ?? null,
      },
      {
        id: 'mats',
        name: matsProfile?.name || 'Mats',
        badgeColor: 'blue',
        avatarUrl: matsProfile?.avatarUrl ?? null,
      },
      {
        id: 'tester',
        name: nextTesterName,
        badgeColor: 'blue',
        avatarUrl: null,
      },
    ],
  });
});

app.post('/api/auth/tester', (req: Request, res: Response) => {
  const clientIp = extractRequestIp(req);
  const body = (req.body ?? {}) as Record<string, unknown>;
  const rawGrant = typeof body.grantToken === 'string' ? body.grantToken : '';
  const rawCode = typeof body.code === 'string' ? body.code : '';
  const requestedAccount =
    body.account === 'admin' || body.account === 'mats' || body.account === 'tester'
      ? body.account
      : 'tester';

  if (rawGrant.trim()) {
    if (!consumeTesterGrant(rawGrant, clientIp)) {
      res.status(401).json({error: 'Toegangssessie verlopen. Voer de code opnieuw in.'});
      return;
    }
  } else {
    if (!checkSlidingRateLimit(authRateLimitByIp, `tester:${clientIp}`, 10, 15 * 60 * 1000, Date.now())) {
      res.status(429).json({error: 'Te veel pogingen. Probeer het later opnieuw.'});
      return;
    }
    if (!rawCode.trim()) {
      res.status(400).json({error: 'Vul een code in.'});
      return;
    }
    if (!verifyTesterAccessCode(rawCode)) {
      res.status(401).json({error: 'Onjuiste code. Probeer het opnieuw.'});
      return;
    }
  }

  let profile: StoredUserProfile;
  let shouldBroadcastBadge = false;
  let badgeColor: BadgeColor = 'blue';

  if (requestedAccount === 'admin' || requestedAccount === 'mats') {
    const result = getOrCreateBuiltInAccount(requestedAccount);
    profile = result.profile;
    profile.lastSeenAt = Date.now();
    schedulePersistUsers();
    shouldBroadcastBadge = result.created;
    badgeColor = requestedAccount === 'admin' ? 'red' : 'blue';
  } else {
    const testerName = allocateNextTesterName();
    profile = {
      senderId: crypto.randomUUID(),
      name: testerName,
      verified: true,
      badgeColor: 'blue',
      isTester: true,
      lastSeenAt: Date.now(),
    };
    userProfiles[testerName.toLowerCase()] = profile;
    persistUsersNow();
    shouldBroadcastBadge = true;
    badgeColor = 'blue';
  }

  if (shouldBroadcastBadge) {
    broadcastEvent({
      type: 'profile:verified',
      name: profile.name,
      badgeColor,
    });
  }

  const {token} = createSession(profile);
  setSessionCookie(res, token, req);
  res.status(201).json(serializeAuthPayload(profile, token));
});

app.post('/api/auth/google', async (req: Request, res: Response) => {
  const clientIp = extractRequestIp(req);
  if (!checkSlidingRateLimit(authRateLimitByIp, `google:${clientIp}`, 40, 15 * 60 * 1000, Date.now())) {
    res.status(429).json({error: 'Te veel inlogpogingen. Probeer het over enkele minuten opnieuw.'});
    return;
  }
  if (!adminAuth) {
    res.status(503).json({error: 'Google-inloggen is nog niet geconfigureerd op deze server.'});
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const googleUser = await verifyGoogleIdToken(body.idToken);
  if (!googleUser) {
    res.status(401).json({error: 'Google-verificatie mislukt of verlopen. Probeer het opnieuw.'});
    return;
  }

  const existingMatch = findUserByGoogleIdentity(googleUser.uid, googleUser.email);
  if (existingMatch) {
    const {profile} = existingMatch;
    if (isProfileHardBlocked(profile)) {
      res.status(403).json(buildBlockedAccountPayload(profile));
      return;
    }
    let changed = false;
    if (!profile.googleUid) {
      profile.googleUid = googleUser.uid;
      changed = true;
    }
    if (googleUser.email && profile.googleEmail !== googleUser.email) {
      profile.googleEmail = googleUser.email;
      changed = true;
    }
    if (googleUser.email && !profile.email) {
      profile.email = googleUser.email;
      profile.emailVerifiedAt = Date.now();
      changed = true;
    }
    if (!profile.avatarUrl && googleUser.picture) {
      profile.avatarUrl = googleUser.picture;
      changed = true;
    }
    profile.lastSeenAt = Date.now();
    if (changed) {
      persistUsersNow();
    } else {
      schedulePersistUsers();
    }

    const {token} = createSession(profile);
    setSessionCookie(res, token, req);
    res.json({
      status: 'ok',
      ...serializeAuthPayload(profile, token),
    });
    return;
  }

  const rawUsername = typeof body.username === 'string' ? body.username : '';
  const cleanName = sanitizeText(rawUsername, MAX_NAME_LENGTH).replace(/\s+/g, ' ');

  if (!cleanName) {
    res.json({
      status: 'needs_username',
      email: googleUser.email,
      suggestedName: buildSuggestedGoogleUsername(googleUser),
      avatarUrl: googleUser.picture ?? null,
    });
    return;
  }

  const lower = cleanName.toLowerCase();
  if (lower === 'anoniem' || lower === 'test' || lower === 'niet ingelogd') {
    res.status(400).json({error: 'Vul een geldige naam in.'});
    return;
  }

  const existingByName = userProfiles[lower];
  if (isProfileHardBlocked(existingByName)) {
    res.status(403).json({error: 'Deze gebruikersnaam is geblokkeerd.'});
    return;
  }
  if (
    guestProfiles.has(lower) ||
    (existingByName && (existingByName.passwordHash || existingByName.googleUid))
  ) {
    res.status(409).json({error: 'Deze gebruikersnaam is al in gebruik. Kies een andere naam.'});
    return;
  }

  const profile: StoredUserProfile = {
    senderId: existingByName?.senderId || crypto.randomUUID(),
    name: cleanName,
    email: googleUser.email || existingByName?.email || undefined,
    emailVerifiedAt: googleUser.email ? Date.now() : existingByName?.emailVerifiedAt,
    avatarUrl: existingByName?.avatarUrl ?? googleUser.picture,
    googleUid: googleUser.uid,
    googleEmail: googleUser.email || undefined,
    verified: existingByName?.verified,
    badgeColor: existingByName?.badgeColor,
    blockedUsers: existingByName?.blockedUsers,
    lastSeenAt: Date.now(),
  };
  userProfiles[lower] = profile;
  persistUsersNow();

  if (profile.avatarUrl) {
    broadcastEvent({
      type: 'profile:updated',
      name: profile.name,
      avatarUrl: profile.avatarUrl,
    });
  }

  const {token} = createSession(profile);
  setSessionCookie(res, token, req);
  res.status(201).json({
    status: 'ok',
    ...serializeAuthPayload(profile, token),
  });
});

app.post('/api/profile/google/link', requireAuth, async (req: Request, res: Response) => {
  const auth = (req as AuthenticatedRequest).authUser!;
  if (auth.isGuest) {
    res.status(403).json({error: 'Maak eerst een account om Google te koppelen.'});
    return;
  }
  if (!adminAuth) {
    res.status(503).json({error: 'Google-koppeling is niet beschikbaar.'});
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const googleUser = await verifyGoogleIdToken(body.idToken);
  if (!googleUser) {
    res.status(401).json({error: 'Google-verificatie mislukt. Probeer het opnieuw.'});
    return;
  }

  const myLower = auth.username.trim().toLowerCase();
  const profile = userProfiles[myLower];
  if (!profile) {
    res.status(404).json({error: 'Profiel niet gevonden.'});
    return;
  }

  const existingMatch = findUserByGoogleIdentity(googleUser.uid, googleUser.email);
  if (existingMatch && existingMatch.key !== myLower) {
    res.status(409).json({error: 'Dit Google-account is al gekoppeld aan een ander account.'});
    return;
  }

  profile.googleUid = googleUser.uid;
  profile.googleEmail = googleUser.email || undefined;
  if (googleUser.email && !profile.email) {
    profile.email = googleUser.email;
    profile.emailVerifiedAt = Date.now();
  }
  if (!profile.avatarUrl && googleUser.picture) {
    profile.avatarUrl = googleUser.picture;
    broadcastEvent({
      type: 'profile:updated',
      name: profile.name,
      avatarUrl: profile.avatarUrl,
    });
  }
  persistUsersNow();

  res.json({
    ok: true,
    googleEmail: profile.googleEmail ?? null,
    avatarUrl: profile.avatarUrl ?? null,
  });
});

app.post('/api/profile/google/unlink', requireAuth, (req: Request, res: Response) => {
  const auth = (req as AuthenticatedRequest).authUser!;
  if (auth.isGuest) {
    res.status(403).json({error: 'Niet beschikbaar zonder account.'});
    return;
  }
  const myLower = auth.username.trim().toLowerCase();
  const profile = userProfiles[myLower];
  if (!profile) {
    res.status(404).json({error: 'Profiel niet gevonden.'});
    return;
  }
  if (!profile.passwordHash) {
    res.status(400).json({
      error: 'Stel eerst een wachtwoord in voordat je Google ontkoppelt.',
    });
    return;
  }
  delete profile.googleUid;
  delete profile.googleEmail;
  persistUsersNow();
  res.json({ok: true});
});

app.post('/api/auth/logout', (req: Request, res: Response) => {
  const {token, source} = extractAuthCredentials(req);
  if (source === 'cookie' && !hasValidCsrfProof(req)) {
    res.status(403).json({error: 'Ongeldige herkomst van verzoek.'});
    return;
  }
  if (token) {
    const tokenHash = hashSessionToken(token);
    const session = sessions.get(tokenHash);
    if (session) {
      const profile = userProfiles[session.username.toLowerCase()];
      if (profile) {
        profile.lastSeenAt = Date.now();
        schedulePersistUsers();
      }
    }
    if (sessions.delete(tokenHash)) {
      persistSessionsNow();
    }
    const guestSession = guestSessions.get(tokenHash);
    for (const client of wss.clients) {
      const aliveClient = client as AliveWebSocket;
      if (aliveClient.tokenHash === tokenHash) {
        clearSocketTyping(aliveClient);
        removeConnectionFromCalls(aliveClient.connectionId);
        aliveClient.isAuthenticated = false;
        aliveClient.isGuest = undefined;
        aliveClient.tokenHash = undefined;
        aliveClient.upgradeCookieToken = undefined;
        aliveClient.senderId = undefined;
        aliveClient.senderName = undefined;
      }
    }
    if (guestSession) {
      cleanupGuestBySenderId(guestSession.senderId);
    }
    broadcastPresence();
  }
  clearSessionCookie(res, req);
  res.json({ok: true});
});

app.get('/api/auth/me', (req: Request, res: Response) => {
  const {token, source} = extractAuthCredentials(req);
  const auth = getValidSession(token);
  if (!auth) {
    if (source === 'cookie') {
      clearSessionCookie(res, req);
    }
    res.json({authenticated: false});
    return;
  }
  const profile = getSessionUserProfile(auth);
  const blocked = isProfileHardBlocked(profile);
  if (!profile || blocked) {
    if (source === 'cookie') {
      clearSessionCookie(res, req);
    }
    if (profile && blocked) {
      res.json({
        authenticated: false,
        isBlocked: true,
        username: profile.name,
        suspendedUntil: profile.suspendedUntil ?? null,
      });
      return;
    }
    res.json({authenticated: false});
    return;
  }
  res.json({
    authenticated: true,
    onlineCount: getAuthenticatedOnlineCount(),
    ...serializeAuthPayload(profile, token || undefined, extractRequestIp(req)),
  });
});

app.get('/api/users', requireAuth, (req: Request, res: Response) => {
  const auth = (req as AuthenticatedRequest).authUser!;
  const q = typeof req.query.q === 'string' ? req.query.q : '';
  res.json({users: searchUsers(q, auth.username)});
});

app.post('/api/profile/name', requireAuth, (req: Request, res: Response) => {
  const auth = (req as AuthenticatedRequest).authUser!;
  const currentProfile = getSessionUserProfile(auth);
  if (!currentProfile) {
    res.status(404).json({error: 'Profiel niet gevonden.'});
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const cleanName = sanitizeText(body.name, MAX_NAME_LENGTH).replace(/\s+/g, ' ');
  const newLower = cleanName.toLowerCase();
  const oldLower = currentProfile.name.trim().toLowerCase();

  if (!cleanName || newLower === 'anoniem' || newLower === 'niet ingelogd') {
    res.status(400).json({error: 'Vul een geldige naam in.'});
    return;
  }
  if (newLower !== oldLower && !canProfileClaimName(newLower, currentProfile)) {
    res.status(403).json({error: 'Deze gebruikersnaam is gereserveerd.'});
    return;
  }
  if (newLower !== oldLower && (userProfiles[newLower] || guestProfiles.has(newLower))) {
    res.status(409).json({error: 'Deze gebruikersnaam is al in gebruik.'});
    return;
  }

  const updated = renameUserProfile(currentProfile.name, cleanName, Boolean(auth.isGuest));
  if (!updated) {
    res.status(404).json({error: 'Profiel niet gevonden.'});
    return;
  }
  res.json({
    ok: true,
    name: updated.name,
    verifiedColor: getUserBadgeColor(updated.name, updated),
  });
});

app.post('/api/profile/password', requireAuth, (req: Request, res: Response) => {
  const auth = (req as AuthenticatedRequest).authUser!;
  if (auth.isGuest) {
    res.status(403).json({error: 'Maak eerst een account om een wachtwoord in te stellen.'});
    return;
  }
  if (!checkSlidingRateLimit(authRateLimitByIp, `pwd:${auth.senderId}`, 15, 15 * 60 * 1000, Date.now())) {
    res.status(429).json({error: 'Te veel wachtwoordwijzigingen. Probeer het over enkele minuten opnieuw.'});
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const newPassword = typeof body.password === 'string' ? body.password : '';
  if (newPassword.length < MIN_PASSWORD_LENGTH) {
    res.status(400).json({error: `Wachtwoord moet minimaal ${MIN_PASSWORD_LENGTH} tekens lang zijn.`});
    return;
  }
  if (newPassword.length > MAX_PASSWORD_LENGTH) {
    res.status(400).json({error: 'Wachtwoord is te lang.'});
    return;
  }
  const myLower = auth.username.trim().toLowerCase();
  const profile = userProfiles[myLower];
  if (!profile) {
    res.status(404).json({error: 'Profiel niet gevonden.'});
    return;
  }
  profile.passwordHash = hashPassword(newPassword);
  persistUsersNow();

  // Revoke all other sessions for this user while keeping the current active session intact.
  const revokedHashes = new Set<string>();
  for (const [hash, sess] of sessions.entries()) {
    if (hash !== auth.tokenHash && sess.senderId === auth.senderId) {
      sessions.delete(hash);
      revokedHashes.add(hash);
    }
  }
  if (revokedHashes.size > 0) {
    persistSessionsNow();
    for (const client of wss.clients) {
      const aliveClient = client as AliveWebSocket;
      if (aliveClient.tokenHash && revokedHashes.has(aliveClient.tokenHash)) {
        clearSocketTyping(aliveClient);
        removeConnectionFromCalls(aliveClient.connectionId);
        aliveClient.isAuthenticated = false;
        aliveClient.tokenHash = undefined;
        aliveClient.senderId = undefined;
        aliveClient.senderName = undefined;
        sendToClient(aliveClient, {type: 'auth:required', message: 'Wachtwoord gewijzigd. Log opnieuw in.'});
      }
    }
  }
  res.json({ok: true, hasPassword: true});
});

app.put(
  '/api/profile/avatar',
  requireAuth,
  (req: Request, res: Response, next: NextFunction) => {
    uploadAvatar.single('avatar')(req, res, (err) => {
      if (err) {
        res.status(400).json({error: err instanceof Error ? err.message : 'Upload mislukt.'});
        return;
      }
      next();
    });
  },
  (req: Request, res: Response) => {
    const auth = (req as AuthenticatedRequest).authUser!;
    const file = req.file;
    if (!file) {
      res.status(400).json({error: 'Geen geldige afbeelding ontvangen.'});
      return;
    }
    const uploadedPath = resolveSafeUploadPath(file.filename);
    const ext = path.extname(file.filename).toLowerCase();
    try {
      if (!uploadedPath || !isValidImageBuffer(fs.readFileSync(uploadedPath).subarray(0, 16), ext)) {
        if (uploadedPath && fs.existsSync(uploadedPath)) {
          fs.unlinkSync(uploadedPath);
        }
        res.status(400).json({error: 'Ongeldige afbeeldingsinhoud.'});
        return;
      }
    } catch {
      res.status(400).json({error: 'Afbeelding kon niet worden gecontroleerd.'});
      return;
    }
    const profile = getSessionUserProfile(auth);
    if (!profile) {
      if (uploadedPath && fs.existsSync(uploadedPath)) {
        fs.unlinkSync(uploadedPath);
      }
      res.status(404).json({error: 'Profiel niet gevonden.'});
      return;
    }
    const avatarUrl = `/uploads/${file.filename}`;
    profile.avatarUrl = avatarUrl;
    if (!auth.isGuest) {
      persistUsersNow();
    }
    broadcastEvent({
      type: 'profile:updated',
      name: profile.name,
      avatarUrl,
      bio: auth.isGuest ? null : (profile.bio ?? null),
    });
    res.json({avatarUrl});
  },
);

app.delete('/api/profile/avatar', requireAuth, (req: Request, res: Response) => {
  const auth = (req as AuthenticatedRequest).authUser!;
  const profile = getSessionUserProfile(auth);
  if (!profile) {
    res.status(404).json({error: 'Profiel niet gevonden.'});
    return;
  }
  delete profile.avatarUrl;
  if (!auth.isGuest) {
    persistUsersNow();
  }
  broadcastEvent({
    type: 'profile:updated',
    name: profile.name,
    avatarUrl: null,
    bio: auth.isGuest ? null : (profile.bio ?? null),
  });
  res.json({ok: true});
});

app.post('/api/profile/bio', requireAuth, (req: Request, res: Response) => {
  const auth = (req as AuthenticatedRequest).authUser!;
  if (auth.isGuest) {
    res.status(403).json({error: 'Log in om een bio in te stellen.'});
    return;
  }
  const profile = userProfiles[auth.username.trim().toLowerCase()];
  if (!profile) {
    res.status(404).json({error: 'Profiel niet gevonden.'});
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const rawBio = typeof body.bio === 'string' ? body.bio : '';
  const cleanBio = sanitizeText(rawBio, 160);
  if (cleanBio) {
    profile.bio = cleanBio;
  } else {
    delete profile.bio;
  }
  persistUsersNow();
  broadcastEvent({
    type: 'profile:updated',
    name: profile.name,
    avatarUrl: profile.avatarUrl ?? null,
    bio: profile.bio ?? null,
  });
  res.json({ok: true, bio: profile.bio ?? ''});
});

app.post('/api/reports', requireAuth, (req: Request, res: Response) => {
  const auth = (req as AuthenticatedRequest).authUser!;
  if (!checkSlidingRateLimit(reportRateLimitByUser, auth.senderId, 25, 15 * 60 * 1000, Date.now())) {
    res.status(429).json({error: 'Te veel meldingen verzonden. Probeer het later opnieuw.'});
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const rawTarget = typeof body.targetName === 'string' ? body.targetName : '';
  const cleanTarget = sanitizeText(rawTarget, MAX_NAME_LENGTH).replace(/\s+/g, ' ');
  const targetLower = cleanTarget.toLowerCase();
  const reporterLower = auth.username.trim().toLowerCase();
  const cleanReason = sanitizeText(body.reason, 500);

  if (!cleanTarget || targetLower === 'anoniem') {
    res.status(400).json({error: 'Ongeldige gebruiker.'});
    return;
  }
  if (targetLower === reporterLower) {
    res.status(400).json({error: 'Je kunt jezelf niet melden.'});
    return;
  }
  if (!cleanReason) {
    res.status(400).json({error: 'Vul een reden in om te melden.'});
    return;
  }

  let newlyBlocked = false;
  const reporterProfile = getSessionUserProfile(auth);
  if (reporterProfile) {
    const currentBlocked = reporterProfile.blockedUsers ?? [];
    if (!currentBlocked.includes(targetLower)) {
      reporterProfile.blockedUsers = [...currentBlocked, targetLower];
      newlyBlocked = true;
      if (!auth.isGuest) {
        persistUsersNow();
      }
    }
  }

  const targetProfile = getAnyUserProfile(targetLower);
  const canonicalTargetName = targetProfile?.name || cleanTarget;
  const report: StoredReport = {
    id: crypto.randomUUID(),
    reporterName: auth.username,
    targetName: canonicalTargetName,
    reason: cleanReason,
    createdAt: Date.now(),
    ...(auth.isGuest ? {isGuest: true} : {}),
  };
  reports.unshift(report);
  if (reports.length > 500) {
    reports = reports.slice(0, 500);
  }
  if (!auth.isGuest) {
    persistReportsNow();
  }

  if (newlyBlocked && !auth.isGuest && userProfiles[targetLower]) {
    recordUserBlockAndCheckSuspension(targetLower, reporterLower);
  }
  endActiveCallsBetweenUsers(reporterLower, targetLower);

  broadcastEvent(
    {type: 'user:personal-block', targetName: canonicalTargetName, blocked: true},
    (client) =>
      Boolean(client.isAuthenticated && client.senderName?.trim().toLowerCase() === reporterLower),
  );
  broadcastEvent(
    {type: 'user:blocked-by', byName: auth.username, blocked: true},
    (client) =>
      Boolean(client.isAuthenticated && client.senderName?.trim().toLowerCase() === targetLower),
  );
  broadcastEvent({type: 'report:new', report}, (client) =>
    Boolean(
      client.isAuthenticated &&
        !client.isGuest &&
        client.senderName &&
        isProfileModerator(userProfiles[client.senderName.trim().toLowerCase()]),
    ),
  );

  res.status(201).json({ok: true, report});
});

app.get('/api/reports', requireAuth, (req: Request, res: Response) => {
  const auth = (req as AuthenticatedRequest).authUser!;
  if (auth.isGuest || !isProfileModerator(getSessionUserProfile(auth))) {
    res.status(403).json({error: 'Geen toegang.'});
    return;
  }
  res.json({reports});
});

app.delete('/api/reports/:id', requireAuth, (req: Request, res: Response) => {
  const auth = (req as AuthenticatedRequest).authUser!;
  if (auth.isGuest || !isProfileModerator(getSessionUserProfile(auth))) {
    res.status(403).json({error: 'Geen toegang.'});
    return;
  }
  const reportId = req.params.id;
  reports = reports.filter((r) => r.id !== reportId);
  persistReportsNow();
  res.json({ok: true});
});

app.post('/api/users/unblock-request', (req: Request, res: Response) => {
  const clientIp = extractRequestIp(req);
  if (!checkSlidingRateLimit(authRateLimitByIp, `unblock:${clientIp}`, 10, 15 * 60 * 1000, Date.now())) {
    res.status(429).json({error: 'Te veel aanvragen vanaf dit netwerk. Probeer het later opnieuw.'});
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const rawUsername = typeof body.username === 'string' ? body.username : '';
  const cleanUsername = sanitizeText(rawUsername, MAX_NAME_LENGTH).replace(/\s+/g, ' ');
  const rawExplanation = typeof body.explanation === 'string' ? body.explanation : '';
  const cleanExplanation = sanitizeText(rawExplanation, 1000);

  if (!cleanUsername) {
    res.status(400).json({error: 'Vul je gebruikersnaam in.'});
    return;
  }
  if (!cleanExplanation) {
    res.status(400).json({error: 'Vul een uitleg in om account openzetting aan te vragen.'});
    return;
  }

  const targetLower = cleanUsername.toLowerCase();
  const targetProfile = userProfiles[targetLower];
  if (!targetProfile || !isProfileHardBlocked(targetProfile)) {
    res.status(400).json({error: 'Dit account bestaat niet of is momenteel niet vastgezet.'});
    return;
  }

  const existingPending = unblockRequests.find(
    (r) => r.username.trim().toLowerCase() === targetLower && r.status === 'pending',
  );
  if (existingPending) {
    res.status(409).json({
      error: 'Er staat al een aanvraag open voor dit account. Een beheerder beoordeelt je aanvraag.',
    });
    return;
  }

  const reqObj: UnblockRequest = {
    id: crypto.randomUUID(),
    username: targetProfile.name,
    explanation: cleanExplanation,
    createdAt: Date.now(),
    status: 'pending',
  };

  unblockRequests.unshift(reqObj);
  if (unblockRequests.length > 500) {
    unblockRequests = unblockRequests.slice(0, 500);
  }
  persistUnblockRequestsNow();

  broadcastEvent({type: 'unblock-request:new', request: reqObj}, (client) =>
    Boolean(
      client.isAuthenticated &&
        !client.isGuest &&
        client.senderName &&
        isProfileModerator(userProfiles[client.senderName.trim().toLowerCase()]),
    ),
  );

  res.status(201).json({ok: true, request: reqObj});
});

app.get('/api/admin/unblock-requests', requireAuth, (req: Request, res: Response) => {
  const auth = (req as AuthenticatedRequest).authUser!;
  if (auth.isGuest || !isProfileModerator(getSessionUserProfile(auth))) {
    res.status(403).json({error: 'Geen toegang.'});
    return;
  }
  res.json({unblockRequests});
});

app.post('/api/admin/unblock-requests/:id/reject', requireAuth, (req: Request, res: Response) => {
  const auth = (req as AuthenticatedRequest).authUser!;
  if (auth.isGuest || !isProfileModerator(getSessionUserProfile(auth))) {
    res.status(403).json({error: 'Geen toegang.'});
    return;
  }
  const reqId = req.params.id;
  const targetReq = unblockRequests.find((r) => r.id === reqId);
  if (!targetReq) {
    res.status(404).json({error: 'Aanvraag niet gevonden.'});
    return;
  }
  targetReq.status = 'rejected';
  targetReq.resolvedAt = Date.now();
  targetReq.resolvedBy = auth.username;
  persistUnblockRequestsNow();
  res.json({ok: true, request: targetReq});
});

app.delete('/api/admin/unblock-requests/:id', requireAuth, (req: Request, res: Response) => {
  const auth = (req as AuthenticatedRequest).authUser!;
  if (auth.isGuest || !isProfileModerator(getSessionUserProfile(auth))) {
    res.status(403).json({error: 'Geen toegang.'});
    return;
  }
  const reqId = req.params.id;
  unblockRequests = unblockRequests.filter((r) => r.id !== reqId);
  persistUnblockRequestsNow();
  res.json({ok: true});
});

app.post('/api/admin/users/unblock', requireAuth, (req: Request, res: Response) => {
  const auth = (req as AuthenticatedRequest).authUser!;
  if (auth.isGuest || !isProfileModerator(getSessionUserProfile(auth))) {
    res.status(403).json({error: 'Geen toegang.'});
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const targetName = sanitizeText(body.username, MAX_NAME_LENGTH).replace(/\s+/g, ' ');
  const targetLower = targetName.toLowerCase();

  const targetProfile = userProfiles[targetLower];
  if (!targetProfile) {
    res.status(404).json({error: 'Gebruiker niet gevonden.'});
    return;
  }

  targetProfile.isBlocked = false;
  delete targetProfile.suspendedUntil;
  delete targetProfile.blockHistory;
  persistUsersNow();

  const now = Date.now();
  for (const reqItem of unblockRequests) {
    if (reqItem.username.trim().toLowerCase() === targetLower && reqItem.status === 'pending') {
      reqItem.status = 'approved';
      reqItem.resolvedAt = now;
      reqItem.resolvedBy = auth.username;
    }
  }
  persistUnblockRequestsNow();

  broadcastEvent({
    type: 'user:blocked',
    username: targetProfile.name,
    isBlocked: false,
    suspendedUntil: null,
  });
  res.json({ok: true});
});

app.post('/api/users/personal-block', requireAuth, (req: Request, res: Response) => {
  const auth = (req as AuthenticatedRequest).authUser!;
  const body = (req.body ?? {}) as Record<string, unknown>;
  const targetName = sanitizeText(body.targetName, MAX_NAME_LENGTH).replace(/\s+/g, ' ');
  const targetLower = targetName.toLowerCase();
  const shouldBlock = body.blocked === true;
  const myLower = auth.username.trim().toLowerCase();

  if (!targetLower || targetLower === 'anoniem') {
    res.status(400).json({error: 'Ongeldige gebruiker.'});
    return;
  }
  if (targetLower === myLower) {
    res.status(400).json({error: 'Je kunt jezelf niet blokkeren.'});
    return;
  }
  if (shouldBlock && isProtectedUserLower(targetLower)) {
    res.status(403).json({error: `${targetName} kan niet geblokkeerd worden.`});
    return;
  }
  const profile = getSessionUserProfile(auth);
  if (!profile) {
    res.status(404).json({error: 'Profiel niet gevonden.'});
    return;
  }

  const existing = profile.blockedUsers ?? [];
  const wasBlocked = existing.includes(targetLower);
  profile.blockedUsers = shouldBlock
    ? Array.from(new Set([...existing, targetLower]))
    : existing.filter((u) => u !== targetLower);
  if (!auth.isGuest) {
    persistUsersNow();
  }

  const targetProfile = getAnyUserProfile(targetLower);
  const canonicalTargetName = targetProfile?.name || targetName;

  if (shouldBlock && !wasBlocked && !auth.isGuest && userProfiles[targetLower]) {
    recordUserBlockAndCheckSuspension(targetLower, myLower);
  }
  if (shouldBlock) {
    endActiveCallsBetweenUsers(myLower, targetLower);
  }

  broadcastEvent(
    {type: 'user:personal-block', targetName: canonicalTargetName, blocked: shouldBlock},
    (client) =>
      Boolean(client.isAuthenticated && client.senderName?.trim().toLowerCase() === myLower),
  );
  broadcastEvent(
    {type: 'user:blocked-by', byName: auth.username, blocked: shouldBlock},
    (client) =>
      Boolean(client.isAuthenticated && client.senderName?.trim().toLowerCase() === targetLower),
  );
  res.json({ok: true, blockedUsers: profile.blockedUsers});
});

app.get('/api/admin/users', requireAuth, (req: Request, res: Response) => {
  const auth = (req as AuthenticatedRequest).authUser!;
  if (auth.isGuest || !isProfileModerator(getSessionUserProfile(auth))) {
    res.status(403).json({error: 'Geen toegang.'});
    return;
  }
  const onlineSet = getOnlineNamesSet();
  const usersList: AdminUserRecord[] = Object.values(userProfiles)
    .map((p) => {
      const lower = p.name.trim().toLowerCase();
      const isBlocked = isProfileHardBlocked(p);
      return {
        name: p.name,
        avatarUrl: p.avatarUrl,
        online: onlineSet.has(lower),
        verifiedColor: getUserBadgeColor(p.name, p),
        isBlocked,
        suspendedUntil: isBlocked ? (p.suspendedUntil ?? null) : null,
        isBuiltInVerified: Boolean(getBuiltInBadgeColor(lower)),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'nl', {sensitivity: 'base'}));
  res.json({users: usersList});
});

app.post('/api/admin/users/verify', requireAuth, (req: Request, res: Response) => {
  const auth = (req as AuthenticatedRequest).authUser!;
  if (auth.isGuest || !isProfileModerator(getSessionUserProfile(auth))) {
    res.status(403).json({error: 'Geen toegang.'});
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const targetName = sanitizeText(body.username, MAX_NAME_LENGTH).replace(/\s+/g, ' ');
  const targetLower = targetName.toLowerCase();
  const verified = body.verified !== false;
  const rawColor = typeof body.badgeColor === 'string' ? (body.badgeColor as BadgeColor) : 'blue';
  const badgeColor: BadgeColor = VALID_BADGE_COLORS.has(rawColor) ? rawColor : 'blue';

  if (getBuiltInBadgeColor(targetLower)) {
    res.status(400).json({error: 'Standaard verificatie kan niet worden aangepast.'});
    return;
  }
  const targetProfile = userProfiles[targetLower];
  if (!targetProfile) {
    res.status(404).json({error: 'Gebruiker niet gevonden.'});
    return;
  }
  targetProfile.verified = verified;
  if (verified) {
    targetProfile.badgeColor = badgeColor;
  } else {
    delete targetProfile.badgeColor;
  }
  persistUsersNow();

  const effectiveColor = verified ? badgeColor : null;
  broadcastEvent({
    type: 'profile:verified',
    name: targetProfile.name,
    badgeColor: effectiveColor,
  });
  res.json({ok: true, badgeColor: effectiveColor});
});

app.post('/api/admin/users/block', requireAuth, (req: Request, res: Response) => {
  const auth = (req as AuthenticatedRequest).authUser!;
  if (auth.isGuest || !isProfileModerator(getSessionUserProfile(auth))) {
    res.status(403).json({error: 'Geen toegang.'});
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const targetName = sanitizeText(body.username, MAX_NAME_LENGTH).replace(/\s+/g, ' ');
  const targetLower = targetName.toLowerCase();
  const isBlocked = body.blocked !== false;

  if (isProtectedUserLower(targetLower)) {
    res.status(403).json({error: `${targetName} kan niet geblokkeerd worden.`});
    return;
  }
  const targetProfile = userProfiles[targetLower];
  if (!targetProfile) {
    res.status(404).json({error: 'Gebruiker niet gevonden.'});
    return;
  }
  targetProfile.isBlocked = isBlocked;
  if (!isBlocked) {
    delete targetProfile.suspendedUntil;
    delete targetProfile.blockHistory;
  }
  persistUsersNow();

  if (isBlocked) {
    revokeBlockedUserSessions(targetLower, targetProfile.name, targetProfile.suspendedUntil ?? null);
  } else {
    const now = Date.now();
    let reqChanged = false;
    for (const reqItem of unblockRequests) {
      if (reqItem.username.trim().toLowerCase() === targetLower && reqItem.status === 'pending') {
        reqItem.status = 'approved';
        reqItem.resolvedAt = now;
        reqItem.resolvedBy = auth.username;
        reqChanged = true;
      }
    }
    if (reqChanged) {
      persistUnblockRequestsNow();
    }
  }

  broadcastEvent({
    type: 'user:blocked',
    username: targetProfile.name,
    isBlocked,
    suspendedUntil: isBlocked ? (targetProfile.suspendedUntil ?? null) : null,
  });
  res.json({ok: true, isBlocked});
});

app.post('/api/admin/users/delete', requireAuth, (req: Request, res: Response) => {
  const auth = (req as AuthenticatedRequest).authUser!;
  if (auth.isGuest || !isProfileModerator(getSessionUserProfile(auth))) {
    res.status(403).json({error: 'Geen toegang.'});
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const targetName = sanitizeText(body.username, MAX_NAME_LENGTH).replace(/\s+/g, ' ');
  const targetLower = targetName.toLowerCase();

  if (isProtectedUserLower(targetLower)) {
    res.status(403).json({error: `${targetName} kan niet verwijderd worden.`});
    return;
  }
  const targetProfile = userProfiles[targetLower];
  if (!targetProfile) {
    res.status(404).json({error: 'Gebruiker niet gevonden.'});
    return;
  }

  const deletedSenderId = targetProfile.senderId;
  const deletedDisplayName = targetProfile.name;
  delete userProfiles[targetLower];
  for (const other of Object.values(userProfiles)) {
    if (Array.isArray(other.blockedUsers)) {
      other.blockedUsers = other.blockedUsers.filter((u) => u !== targetLower);
    }
  }
  persistUsersNow();

  for (const [hash, sess] of sessions.entries()) {
    if (sess.username.trim().toLowerCase() === targetLower) {
      sessions.delete(hash);
    }
  }
  persistSessionsNow();

  stickers = stickers.filter((s) => s.ownerSenderId !== deletedSenderId);
  persistStickersNow();

  reports = reports.filter(
    (r) =>
      r.targetName.trim().toLowerCase() !== targetLower &&
      r.reporterName.trim().toLowerCase() !== targetLower,
  );
  persistReportsNow();

  for (const client of wss.clients) {
    const aliveClient = client as AliveWebSocket;
    if (
      aliveClient.isAuthenticated &&
      aliveClient.senderName?.trim().toLowerCase() === targetLower
    ) {
      sendToClient(aliveClient, {type: 'user:deleted', username: deletedDisplayName});
      removeConnectionFromCalls(aliveClient.connectionId);
      aliveClient.isAuthenticated = false;
      aliveClient.tokenHash = undefined;
      aliveClient.senderId = undefined;
      aliveClient.senderName = undefined;
    }
  }

  broadcastEvent({type: 'user:deleted', username: deletedDisplayName});
  broadcastPresence();
  res.json({ok: true});
});

app.post('/api/chats', requireAuth, (req: Request, res: Response) => {
  const auth = (req as AuthenticatedRequest).authUser!;
  const body = (req.body ?? {}) as Record<string, unknown>;
  const rawTargets = Array.isArray(body.targetNames)
    ? body.targetNames
    : typeof body.targetName === 'string'
      ? [body.targetName]
      : [];
  const rawGroupName = sanitizeText(body.chatName, 40).replace(/\s+/g, ' ');

  const myLower = auth.username.trim().toLowerCase();
  const participantNames: string[] = [auth.username];
  const participantSet = new Set<string>([myLower]);

  for (const raw of rawTargets) {
    const clean = sanitizeText(raw, MAX_NAME_LENGTH).replace(/\s+/g, ' ');
    const lower = clean.toLowerCase();
    if (!clean || lower === 'anoniem' || participantSet.has(lower)) {
      continue;
    }
    const targetProfile = getAnyUserProfile(lower);
    if (isProfileHardBlocked(targetProfile)) {
      res.status(400).json({error: `${clean} is geblokkeerd.`});
      return;
    }
    participantSet.add(lower);
    participantNames.push(targetProfile?.name || clean);
  }

  if (participantSet.size < 2) {
    res.status(400).json({error: 'Voeg minstens één andere gebruiker toe.'});
    return;
  }

  const participants = Array.from(participantSet).sort();
  if (!rawGroupName && participants.length === 2) {
    const existing = chats.find(
      (c) =>
        c.type === 'private' &&
        !c.hasCustomName &&
        Array.isArray(c.participants) &&
        c.participants.length === 2 &&
        c.participants.every((p, idx) => p === participants[idx]),
    );
    if (existing) {
      res.json({chat: existing});
      return;
    }
    for (const draft of pendingDraftChats.values()) {
      if (
        draft.type === 'private' &&
        !draft.hasCustomName &&
        Array.isArray(draft.participants) &&
        draft.participants.length === 2 &&
        draft.participants.every((p, idx) => p === participants[idx])
      ) {
        res.json({chat: draft});
        return;
      }
    }
    const otherLower = participants.find((p) => p !== myLower);
    if (otherLower && hasPersonalBlockBetween(myLower, otherLower)) {
      res.status(403).json({
        error: 'Je kunt geen chat starten omdat een van jullie de ander heeft geblokkeerd.',
      });
      return;
    }
  }

  const guestParticipants = participants.filter(
    (p) => guestProfiles.has(p) && !userProfiles[p],
  );
  const isGuestChat = Boolean(auth.isGuest || guestParticipants.length > 0);
  const chat: ChatConversation = {
    id: crypto.randomUUID(),
    name:
      rawGroupName ||
      participantNames
        .filter((n) => n.trim().toLowerCase() !== myLower)
        .join(', '),
    hasCustomName: Boolean(rawGroupName),
    type: 'private',
    participants,
    participantNames,
    ...(guestParticipants.length > 0 ? {guestParticipants} : {}),
    ...(isGuestChat ? {isGuest: true} : {}),
    readBy: {[myLower]: Date.now()},
    createdAt: Date.now(),
  };

  pendingDraftChats.set(chat.id, chat);
  res.status(201).json({chat});
});

app.patch('/api/chats/:id/name', requireAuth, (req: Request, res: Response) => {
  const auth = (req as AuthenticatedRequest).authUser!;
  const chatId = req.params.id;
  const cleanName = sanitizeText((req.body ?? {}).name, 40).replace(/\s+/g, ' ');
  if (!cleanName) {
    res.status(400).json({error: 'Vul een geldige groepsnaam in.'});
    return;
  }
  const chat = chats.find((c) => c.id === chatId);
  if (!chat) {
    res.status(404).json({error: 'Chat niet gevonden.'});
    return;
  }
  const myLower = auth.username.trim().toLowerCase();
  const isMod = !auth.isGuest && isProfileModerator(getSessionUserProfile(auth));
  if (!isUserInChat(chat, myLower) && !isMod) {
    res.status(403).json({error: 'Geen toegang tot deze chat.'});
    return;
  }
  chat.name = cleanName;
  chat.hasCustomName = true;
  if (!chat.isGuest) {
    persistChatsNow();
  }
  broadcastChatScopedEvent(chat, {type: 'chat:updated', chat});
  res.json({chat});
});

app.put(
  '/api/chats/:id/avatar',
  requireAuth,
  (req: Request, res: Response, next: NextFunction) => {
    uploadAvatar.single('avatar')(req, res, (err) => {
      if (err) {
        res.status(400).json({error: err instanceof Error ? err.message : 'Upload mislukt.'});
        return;
      }
      next();
    });
  },
  (req: Request, res: Response) => {
    const auth = (req as AuthenticatedRequest).authUser!;
    const chatId = req.params.id;
    const file = req.file;
    if (!file) {
      res.status(400).json({error: 'Geen geldige afbeelding ontvangen.'});
      return;
    }
    const uploadedPath = resolveSafeUploadPath(file.filename);
    const ext = path.extname(file.filename).toLowerCase();
    try {
      if (!uploadedPath || !isValidImageBuffer(fs.readFileSync(uploadedPath).subarray(0, 16), ext)) {
        if (uploadedPath && fs.existsSync(uploadedPath)) {
          fs.unlinkSync(uploadedPath);
        }
        res.status(400).json({error: 'Ongeldige afbeeldingsinhoud.'});
        return;
      }
    } catch {
      res.status(400).json({error: 'Afbeelding kon niet worden gecontroleerd.'});
      return;
    }
    const chat = chats.find((c) => c.id === chatId);
    if (!chat) {
      if (uploadedPath && fs.existsSync(uploadedPath)) {
        fs.unlinkSync(uploadedPath);
      }
      res.status(404).json({error: 'Chat niet gevonden.'});
      return;
    }
    const myLower = auth.username.trim().toLowerCase();
    const isMod = !auth.isGuest && isProfileModerator(getSessionUserProfile(auth));
    if (!isUserInChat(chat, myLower) && !isMod) {
      if (uploadedPath && fs.existsSync(uploadedPath)) {
        fs.unlinkSync(uploadedPath);
      }
      res.status(403).json({error: 'Geen toegang tot deze chat.'});
      return;
    }
    chat.avatarUrl = `/uploads/${file.filename}`;
    if (!chat.isGuest) {
      persistChatsNow();
    }
    broadcastChatScopedEvent(chat, {type: 'chat:updated', chat});
    res.json({chat});
  },
);

app.delete('/api/chats/:id/avatar', requireAuth, (req: Request, res: Response) => {
  const auth = (req as AuthenticatedRequest).authUser!;
  const chatId = req.params.id;
  const chat = chats.find((c) => c.id === chatId);
  if (!chat) {
    res.status(404).json({error: 'Chat niet gevonden.'});
    return;
  }
  const myLower = auth.username.trim().toLowerCase();
  const isMod = !auth.isGuest && isProfileModerator(getSessionUserProfile(auth));
  if (!isUserInChat(chat, myLower) && !isMod) {
    res.status(403).json({error: 'Geen toegang tot deze chat.'});
    return;
  }
  delete chat.avatarUrl;
  if (!chat.isGuest) {
    persistChatsNow();
  }
  broadcastChatScopedEvent(chat, {type: 'chat:updated', chat});
  res.json({chat});
});

app.delete('/api/chats/:id', requireAuth, (req: Request, res: Response) => {
  const auth = (req as AuthenticatedRequest).authUser!;
  const chatId = req.params.id;
  if (chatId === 'public') {
    res.status(400).json({error: 'De publieke groepschat kan niet worden verwijderd.'});
    return;
  }
  if (pendingDraftChats.has(chatId)) {
    pendingDraftChats.delete(chatId);
    res.json({ok: true, syncSeq: syncState.syncSeq});
    return;
  }
  const chatIdx = chats.findIndex((c) => c.id === chatId);
  if (chatIdx === -1) {
    res.json({ok: true, alreadyDeleted: true, syncSeq: syncState.syncSeq});
    return;
  }
  const chat = chats[chatIdx];
  const myLower = auth.username.trim().toLowerCase();
  const isMod = !auth.isGuest && isProfileModerator(getSessionUserProfile(auth));
  if (!isUserInChat(chat, myLower) && !isMod) {
    res.status(403).json({error: 'Geen toegang tot deze chat.'});
    return;
  }
  if (activeCalls.has(chatId)) {
    activeCalls.delete(chatId);
    broadcastChatScopedEvent(chat, {type: 'call:state', chatId, call: null});
  }
  chats.splice(chatIdx, 1);
  messages = messages.filter((m) => (m.chatId || 'public') !== chatId);
  const seq = chat.isGuest ? nextSyncSeq() : recordDeletedChatId(chatId, true);
  if (!chat.isGuest) {
    persistChatsNow();
    persistMessagesNow();
  }
  broadcastChatScopedEvent(chat, {type: 'chat:deleted', chatId, syncSeq: seq});
  res.json({ok: true, syncSeq: seq});
});

app.get('/api/locale', (req: Request, res: Response) => {
  const rawCountry =
    (req.headers['cf-ipcountry'] as string | undefined) ||
    (req.headers['x-appengine-country'] as string | undefined) ||
    (req.headers['x-vercel-ip-country'] as string | undefined) ||
    (req.headers['x-country-code'] as string | undefined) ||
    (req.headers['x-geo-country'] as string | undefined) ||
    '';
  const country = rawCountry.trim().toUpperCase();
  const validCountry = /^[A-Z]{2}$/.test(country) && country !== 'XX' && country !== 'ZZ' ? country : null;
  const language = validCountry ? (validCountry === 'NL' ? 'nl' : 'en') : null;
  res.setHeader('Cache-Control', 'no-store');
  res.json({country: validCountry, language});
});

app.post('/api/chats/restore-from-backup', requireAuth, (req: Request, res: Response) => {
  const auth = (req as AuthenticatedRequest).authUser!;
  if (auth.isGuest) {
    res.status(403).json({error: 'Alleen ingelogde accounts kunnen back-ups herstellen.'});
    return;
  }

  const body = (req.body ?? {}) as Record<string, unknown>;
  const rawChats = Array.isArray(body.chats) ? body.chats.slice(0, 500) : [];
  const rawMessages = Array.isArray(body.messages) ? body.messages : [];
  const myLower = auth.username.trim().toLowerCase();
  const validIdRe = /^[a-zA-Z0-9_-]{1,128}$/;
  const validDeletedKinds = new Set(['text', 'image', 'video', 'audio', 'file']);

  let restoredChatsCount = 0;
  let restoredMessagesCount = 0;
  const existingChatIds = new Set(chats.map((c) => c.id));
  const touchedChatIds = new Set<string>();

  for (const item of rawChats) {
    if (!item || typeof item !== 'object') {
      continue;
    }
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === 'string' ? rec.id.trim() : '';
    if (!validIdRe.test(id) || id in syncState.deletedChatIds) {
      continue;
    }
    if (existingChatIds.has(id)) {
      const existing = chats.find((c) => c.id === id);
      if (
        existing &&
        typeof rec.lastMessageAt === 'number' &&
        Number.isFinite(rec.lastMessageAt) &&
        rec.lastMessageAt > (existing.lastMessageAt ?? 0)
      ) {
        existing.lastMessageAt = Math.round(rec.lastMessageAt);
        touchedChatIds.add(id);
      }
      continue;
    }

    const type: 'public' | 'private' = id === 'public' || rec.type === 'public' ? 'public' : 'private';
    const participants = Array.isArray(rec.participants)
      ? Array.from(
          new Set(
            rec.participants
              .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
              .map((p) => sanitizeText(p, MAX_NAME_LENGTH).toLowerCase())
              .filter(Boolean),
          ),
        ).slice(0, 250)
      : [];

    if (type === 'private' && !participants.includes(myLower)) {
      continue;
    }

    const participantNames = Array.isArray(rec.participantNames)
      ? rec.participantNames
          .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
          .map((p) => sanitizeText(p, MAX_NAME_LENGTH))
          .filter(Boolean)
          .slice(0, 250)
      : participants;

    const cleanName = sanitizeText(rec.name, 80) || 'Chat';
    const createdAt =
      typeof rec.createdAt === 'number' && Number.isFinite(rec.createdAt) && rec.createdAt >= 0
        ? Math.round(rec.createdAt)
        : Date.now();
    const avatarUrl = sanitizeAvatarUrl(rec.avatarUrl);

    const restoredChat: ChatConversation = {
      id,
      name: cleanName,
      type,
      createdAt,
      ...(typeof rec.hasCustomName === 'boolean' ? {hasCustomName: rec.hasCustomName} : {}),
      ...(avatarUrl ? {avatarUrl} : {}),
      ...(type === 'private' ? {participants, participantNames} : {}),
      ...(typeof rec.lastMessageAt === 'number' && Number.isFinite(rec.lastMessageAt) && rec.lastMessageAt >= 0
        ? {lastMessageAt: Math.round(rec.lastMessageAt)}
        : {}),
    };
    chats.push(restoredChat);
    existingChatIds.add(id);
    touchedChatIds.add(id);
    restoredChatsCount += 1;
  }

  const existingMessageIds = new Set(messages.map((m) => m.id));
  const chatById = new Map(chats.map((c) => [c.id, c]));

  for (const item of rawMessages) {
    if (!item || typeof item !== 'object') {
      continue;
    }
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === 'string' ? rec.id.trim() : '';
    const chatId = typeof rec.chatId === 'string' ? rec.chatId.trim() : 'public';
    if (!validIdRe.test(id) || !validIdRe.test(chatId)) {
      continue;
    }
    if (id in syncState.deletedMessageIds || chatId in syncState.deletedChatIds) {
      continue;
    }
    const parentChat = chatById.get(chatId);
    if (!parentChat || (parentChat.type === 'private' && !isUserInChat(parentChat, myLower))) {
      continue;
    }

    const senderName = sanitizeText(rec.senderName, 64) || 'Gebruiker';
    const senderId = typeof rec.senderId === 'string' ? rec.senderId.trim().slice(0, 128) : '';
    const clientId =
      typeof rec.clientId === 'string' && rec.clientId.trim()
        ? rec.clientId.trim().slice(0, 128)
        : id;
    const deletedKind =
      typeof rec.deletedKind === 'string' && validDeletedKinds.has(rec.deletedKind)
        ? (rec.deletedKind as ChatMessage['deletedKind'])
        : undefined;
    const deletedBy =
      deletedKind && typeof rec.deletedBy === 'string' ? sanitizeText(rec.deletedBy, 64) : undefined;
    const text = deletedKind ? '' : sanitizeText(rec.text, 4000);
    const attachments = deletedKind ? [] : sanitizeAttachments(rec.attachments);
    if (!deletedKind && !text && attachments.length === 0) {
      continue;
    }

    if (existingMessageIds.has(id)) {
      if (!deletedKind) {
        const existing = messages.find((m) => m.id === id);
        if (existing && !existing.deletedBy && !existing.deletedKind && !existing.callEvent) {
          let healed = false;
          if (!existing.text && text) {
            existing.text = text;
            healed = true;
          }
          if (existing.attachments.length === 0 && attachments.length > 0) {
            existing.attachments = attachments;
            healed = true;
          }
          if (healed) {
            touchedChatIds.add(chatId);
            restoredMessagesCount += 1;
          }
        }
      }
      continue;
    }

    const createdAt =
      typeof rec.createdAt === 'number' && Number.isFinite(rec.createdAt) && rec.createdAt >= 0
        ? Math.round(rec.createdAt)
        : Date.now();
    const editedAt =
      typeof rec.editedAt === 'number' && Number.isFinite(rec.editedAt) && rec.editedAt >= 0
        ? Math.round(rec.editedAt)
        : undefined;

    messages.push({
      id,
      clientId,
      chatId,
      senderId,
      senderName,
      text,
      attachments,
      createdAt,
      ...(editedAt ? {editedAt} : {}),
      ...(deletedKind ? {deletedKind} : {}),
      ...(deletedBy ? {deletedBy} : {}),
    });
    existingMessageIds.add(id);
    touchedChatIds.add(chatId);
    restoredMessagesCount += 1;
  }

  if (restoredChatsCount > 0 || restoredMessagesCount > 0) {
    messages.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
    for (const cid of touchedChatIds) {
      enforceMessageRetention(cid);
    }
    nextSyncSeq();
    persistChatsNow();
    persistMessagesNow();

    for (const client of wss.clients) {
      const aliveClient = client as AliveWebSocket;
      if (aliveClient.readyState !== WebSocket.OPEN || !aliveClient.isAuthenticated || !aliveClient.senderName) {
        continue;
      }
      const lower = aliveClient.senderName.trim().toLowerCase();
      const clientProfile = userProfiles[lower] ?? guestProfiles.get(lower);
      if (!clientProfile) {
        continue;
      }
      const snapshot = buildSyncSnapshotForUser(clientProfile, aliveClient.clientIp || '');
      try {
        aliveClient.send(
          JSON.stringify({
            type: 'chats:sync',
            connectionId: aliveClient.connectionId,
            ...snapshot,
          }),
        );
      } catch (err) {
        console.error('Failed to broadcast restored chats snapshot:', err);
      }
    }
  }

  res.json({ok: true, restoredChatsCount, restoredMessagesCount});
});

function buildSyncSnapshotForUser(profile: StoredUserProfile, clientIp: string) {
  const myLower = profile.name.trim().toLowerCase();
  const guestLimits = profile.isGuest ? buildGuestLimitsStatus(clientIp) : undefined;
  return {
    chats: getChatsForUser(profile.name),
    messages: getMessagesForUser(profile.name),
    profiles: getProfilesMap(),
    bios: getBiosMap(),
    verifiedBadges: getVerifiedBadgesMap(),
    guestUsers: getGuestUsersArray(),
    blockedUsers: profile.blockedUsers ?? [],
    blockedByUsers: getBlockedByUsers(myLower),
    calls: getCallsForUser(profile.name),
    onlineCount: getAuthenticatedOnlineCount(),
    syncSeq: syncState.syncSeq,
    deletedMessageIds: getDeletedMessageIdsList(),
    deletedChatIds: getDeletedChatIdsList(),
    ...(guestLimits ? {guestLimits} : {}),
  };
}

function resolveChatForMessageBroadcast(chatId: string): ChatConversation | null {
  const normalized = chatId || 'public';
  const existing = chats.find((c) => c.id === normalized);
  if (existing) {
    return existing;
  }
  const draft = pendingDraftChats.get(normalized);
  if (draft) {
    return draft;
  }
  if (normalized === 'public') {
    return DEFAULT_PUBLIC_CHAT;
  }
  return null;
}

type MessageMutationError = {
  ok: false;
  status: number;
  error: string;
  rejected?: boolean;
  guestLimits?: GuestLimitsStatus;
  alreadyDeleted?: boolean;
};

function createChatMessageMutation(params: {
  myProfile: StoredUserProfile;
  isGuest: boolean;
  clientIp: string;
  chatId: string;
  id?: unknown;
  text: unknown;
  attachments: unknown;
  originSocket?: AliveWebSocket;
}): {ok: true; message: ChatMessage; duplicate: boolean; syncSeq: number} | MessageMutationError {
  const {myProfile, isGuest, clientIp, originSocket} = params;
  const myName = myProfile.name;
  const myLower = myName.trim().toLowerCase();
  const targetChatId = params.chatId || 'public';
  const clientMessageId =
    typeof params.id === 'string' && params.id.trim().length > 0 && params.id.trim().length <= 64
      ? params.id.trim()
      : crypto.randomUUID();

  // If this message ID was already hard-deleted, never resurrect it on retry
  if (clientMessageId in syncState.deletedMessageIds) {
    return {
      ok: false,
      status: 410,
      error: 'Dit bericht is al verwijderd.',
      rejected: true,
      alreadyDeleted: true,
    };
  }

  // Idempotency: if this message already exists, acknowledge it instead of duplicating
  const existingMsg = messages.find(
    (m) => m.id === clientMessageId || (Boolean(m.clientId) && m.clientId === clientMessageId),
  );
  if (existingMsg) {
    const existingChat = resolveChatForMessageBroadcast(existingMsg.chatId || 'public');
    if (existingChat && !isUserInChat(existingChat, myLower)) {
      return {ok: false, status: 403, error: 'Geen toegang tot deze chat.'};
    }
    return {
      ok: true,
      message: existingMsg,
      duplicate: true,
      syncSeq: syncState.syncSeq,
    };
  }

  const chat = promoteDraftChatIfNeeded(targetChatId);
  if (!chat || !isUserInChat(chat, myLower)) {
    return {ok: false, status: 403, error: 'Geen toegang tot deze chat.'};
  }
  if (getDirectChatFrozenInfo(chat).isFrozen) {
    return {
      ok: false,
      status: 403,
      error: 'Deze chat is bevroren omdat een van jullie de ander heeft geblokkeerd.',
      rejected: true,
    };
  }

  const cleanText = sanitizeText(params.text, MAX_TEXT_LENGTH);
  const rawHasAttachments = Array.isArray(params.attachments) && params.attachments.length > 0;
  const attachments = sanitizeAttachments(params.attachments);
  if (!cleanText && attachments.length === 0 && !rawHasAttachments) {
    return {ok: false, status: 400, error: 'Bericht mag niet leeg zijn.'};
  }
  if (!cleanText && attachments.length === 0 && rawHasAttachments) {
    return {
      ok: false,
      status: 400,
      error: 'De bijlage kon niet worden verwerkt. Probeer het opnieuw.',
      rejected: true,
    };
  }

  const now = Date.now();
  if (isGuest) {
    if (attachments.length > 0 || rawHasAttachments) {
      return {
        ok: false,
        status: 403,
        error:
          'Zonder account kun je geen foto’s, video’s, audioberichten of bestanden versturen. Log in om media te delen.',
        rejected: true,
        guestLimits: buildGuestLimitsStatus(clientIp, now),
      };
    }
    const limitRec = getGuestLimitRecord(clientIp, now);
    if (limitRec.messagesUsed >= GUEST_MAX_MESSAGES_PER_DAY) {
      return {
        ok: false,
        status: 429,
        error:
          'Dagelijkse limiet bereikt: zonder account kun je maximaal 3 berichten per dag sturen. Log in voor onbeperkt chatten.',
        rejected: true,
        guestLimits: buildGuestLimitsStatus(clientIp, now),
      };
    }
    limitRec.messagesUsed += 1;
    persistGuestLimitsNow();
  }

  const isGuestMsg = Boolean(isGuest || chat.isGuest);
  const message: ChatMessage = {
    id: clientMessageId,
    clientId: clientMessageId,
    chatId: chat.id,
    senderId: myProfile.senderId,
    senderName: myName,
    ...(isGuest ? {senderGuest: true} : {}),
    ...(isGuestMsg ? {isGuest: true} : {}),
    text: cleanText,
    attachments,
    createdAt: now,
  };
  messages.push(message);
  enforceMessageRetention(chat.id);
  chat.lastMessageAt = now;
  chat.readBy = {...(chat.readBy ?? {}), [myLower]: Math.max(chat.readBy?.[myLower] ?? 0, now)};

  const seq = nextSyncSeq();
  if (!isGuestMsg) {
    persistMessagesNow();
    persistSyncStateNow();
  }
  if (!chat.isGuest && !isGuest) {
    persistChatsNow();
  }

  if (originSocket) {
    clearSocketTyping(originSocket);
  }
  broadcastChatScopedEvent(chat, {type: 'message:new', message, syncSeq: seq}, myName);
  broadcastChatScopedEvent(chat, {
    type: 'chat:read',
    chatId: chat.id,
    readerName: myName,
    readAt: now,
  });
  if (isGuest) {
    broadcastGuestLimitsForIp(clientIp);
  }
  return {ok: true, message, duplicate: false, syncSeq: seq};
}

function editChatMessageMutation(params: {
  myProfile: StoredUserProfile;
  isGuest: boolean;
  messageId: string;
  text: unknown;
  attachments?: unknown;
}): {ok: true; message: ChatMessage; syncSeq: number} | MessageMutationError {
  const {myProfile, isGuest, messageId} = params;
  const myName = myProfile.name;
  const myLower = myName.trim().toLowerCase();

  const target = messages.find((m) => m.id === messageId);
  if (!target || target.deletedBy || target.deletedKind) {
    return {ok: false, status: 404, error: 'Dit bericht bestaat niet meer of is al verwijderd.'};
  }
  const targetChat = chats.find((c) => c.id === (target.chatId || 'public'));
  if (targetChat && getDirectChatFrozenInfo(targetChat).isFrozen) {
    return {
      ok: false,
      status: 403,
      error: 'Deze chat is bevroren omdat een van jullie de ander heeft geblokkeerd.',
    };
  }
  if (target.senderId !== myProfile.senderId && target.senderName.trim().toLowerCase() !== myLower) {
    return {ok: false, status: 403, error: 'Je kunt alleen je eigen berichten bewerken.'};
  }
  const cleanText = sanitizeText(params.text, MAX_TEXT_LENGTH);
  const rawHasAttachments = Array.isArray(params.attachments) && params.attachments.length > 0;
  const attachments =
    params.attachments !== undefined
      ? sanitizeAttachments(params.attachments)
      : target.attachments;
  if (isGuest && (attachments.length > 0 || rawHasAttachments)) {
    return {
      ok: false,
      status: 403,
      error:
        'Zonder account kun je geen foto’s, video’s, audioberichten of bestanden toevoegen.',
    };
  }
  if (!cleanText && attachments.length === 0) {
    return {ok: false, status: 400, error: 'Bericht mag niet leeg zijn.'};
  }
  target.text = cleanText;
  target.attachments = attachments;
  target.editedAt = Date.now();
  const seq = nextSyncSeq();
  if (!target.isGuest && !target.senderGuest) {
    persistMessagesNow();
    persistSyncStateNow();
  }
  const chat = resolveChatForMessageBroadcast(target.chatId || 'public');
  const event: ServerWsEvent = {
    type: 'message:edited',
    messageId: target.id,
    chatId: chat?.id || target.chatId || 'public',
    text: target.text,
    attachments: target.attachments,
    editedAt: target.editedAt,
    syncSeq: seq,
  };
  if (chat) {
    broadcastChatScopedEvent(chat, event);
  }
  return {ok: true, message: target, syncSeq: seq};
}

const SERVER_EMOJI_GRAPHEME_RE =
  /^(?:\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic}|\p{Emoji_Modifier})*|\p{Regional_Indicator}{2}|[0-9#*]\uFE0F?\u20E3)$/u;

function isValidReactionEmojiServer(value: unknown): value is string {
  if (typeof value !== 'string') {
    return false;
  }
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 32) {
    return false;
  }
  const SegmenterCtor = (Intl as unknown as {
    Segmenter?: new (locales?: string, options?: {granularity: 'grapheme'}) => {
      segment(input: string): Iterable<{segment: string}>;
    };
  }).Segmenter;
  if (typeof SegmenterCtor === 'function') {
    const seg = new SegmenterCtor(undefined, {granularity: 'grapheme'});
    const parts = Array.from(seg.segment(trimmed), (s) => s.segment);
    return parts.length === 1 && SERVER_EMOJI_GRAPHEME_RE.test(parts[0]);
  }
  return SERVER_EMOJI_GRAPHEME_RE.test(trimmed);
}

function toggleMessageReactionMutation(params: {
  myProfile: StoredUserProfile;
  messageId: string;
  emoji: string;
}): {ok: true; syncSeq: number} | MessageMutationError {
  const {myProfile, messageId} = params;
  const cleanEmoji = params.emoji.trim();
  if (!isValidReactionEmojiServer(cleanEmoji)) {
    return {ok: false, status: 400, error: 'Ongeldige emoji.'};
  }
  const myName = myProfile.name.trim();
  const myLower = myName.toLowerCase();
  const target = messages.find((m) => m.id === messageId);
  if (!target || target.deletedBy || target.deletedKind) {
    return {ok: false, status: 404, error: 'Bericht niet gevonden.'};
  }
  const chat = resolveChatForMessageBroadcast(target.chatId || 'public');
  if (!chat || !isUserInChat(chat, myLower)) {
    return {ok: false, status: 403, error: 'Geen toegang tot dit gesprek.'};
  }
  if (getDirectChatFrozenInfo(chat).isFrozen) {
    return {
      ok: false,
      status: 403,
      error: 'Deze chat is bevroren omdat een van jullie de ander heeft geblokkeerd.',
    };
  }

  const nextReactions: Record<string, string[]> = {...(target.reactions ?? {})};
  const currentUsers = Array.isArray(nextReactions[cleanEmoji]) ? [...nextReactions[cleanEmoji]] : [];
  const existingIdx = currentUsers.findIndex((name) => name.trim().toLowerCase() === myLower);

  if (existingIdx !== -1) {
    currentUsers.splice(existingIdx, 1);
    if (currentUsers.length === 0) {
      delete nextReactions[cleanEmoji];
    } else {
      nextReactions[cleanEmoji] = currentUsers;
    }
  } else {
    if (!nextReactions[cleanEmoji] && Object.keys(nextReactions).length >= 25) {
      return {ok: false, status: 400, error: 'Maximaal aantal verschillende reacties bereikt.'};
    }
    currentUsers.push(myName);
    nextReactions[cleanEmoji] = currentUsers;
  }

  if (Object.keys(nextReactions).length === 0) {
    delete target.reactions;
  } else {
    target.reactions = nextReactions;
  }

  const seq = nextSyncSeq();
  if (!target.isGuest && !target.senderGuest) {
    schedulePersistMessages();
    persistSyncStateNow();
  }
  broadcastChatScopedEvent(chat, {
    type: 'message:reaction-updated',
    messageId: target.id,
    chatId: chat.id,
    reactions: target.reactions ?? {},
    syncSeq: seq,
  });
  return {ok: true, syncSeq: seq};
}

function deleteChatMessageMutation(params: {
  myProfile: StoredUserProfile;
  isGuest: boolean;
  messageId: string;
}):
  | {
      ok: true;
      messageId: string;
      chatId: string;
      hard: boolean;
      alreadyGone?: boolean;
      deletedKind?: DeletedMessageKind;
      deletedBy?: string;
      syncSeq: number;
    }
  | MessageMutationError {
  const {myProfile, isGuest, messageId} = params;
  const myName = myProfile.name;
  const myLower = myName.trim().toLowerCase();

  const targetIdx = messages.findIndex((m) => m.id === messageId);
  if (targetIdx === -1) {
    // Message is already absent on the server; confirm hard delete so phantom client copies vanish
    return {
      ok: true,
      messageId,
      chatId: '',
      hard: true,
      alreadyGone: true,
      syncSeq: syncState.syncSeq,
    };
  }
  const target = messages[targetIdx];
  const chatId = target.chatId || 'public';
  const chat = resolveChatForMessageBroadcast(chatId);
  const isAlreadyDeleted = Boolean(target.deletedBy || target.deletedKind);

  if (isAlreadyDeleted) {
    const canRemoveNotice = !isGuest && canProfileHardDeleteDeleted(myProfile);
    if (!canRemoveNotice) {
      // Converge caller to the authoritative soft-deleted state instead of silently ignoring
      return {
        ok: true,
        messageId: target.id,
        chatId,
        hard: false,
        deletedKind: target.deletedKind ?? 'text',
        deletedBy: target.deletedBy,
        syncSeq: syncState.syncSeq,
      };
    }
    messages.splice(targetIdx, 1);
    const isPersistent = !target.isGuest && !target.senderGuest;
    const seq = isPersistent ? recordDeletedMessageId(target.id, true) : nextSyncSeq();
    if (isPersistent) {
      persistMessagesNow();
    }
    if (chat) {
      broadcastChatScopedEvent(chat, {
        type: 'message:deleted',
        messageId: target.id,
        chatId: chat.id,
        hard: true,
        syncSeq: seq,
      });
    }
    return {ok: true, messageId: target.id, chatId, hard: true, syncSeq: seq};
  }

  const isOwn =
    target.senderId === myProfile.senderId ||
    target.senderName.trim().toLowerCase() === myLower;
  const isMod = !isGuest && isProfileModerator(myProfile);
  if (!isOwn && !isMod) {
    return {ok: false, status: 403, error: 'Je kunt alleen je eigen berichten verwijderen.'};
  }

  let deletedKind: DeletedMessageKind = 'text';
  if (target.attachments.length > 0 && !target.text.trim()) {
    const firstKind = target.attachments[0].kind;
    if (firstKind === 'image' || firstKind === 'video' || firstKind === 'audio') {
      deletedKind = firstKind;
    } else {
      deletedKind = 'file';
    }
  }
  target.text = '';
  target.attachments = [];
  delete target.callEvent;
  delete target.editedAt;
  target.deletedKind = deletedKind;
  target.deletedBy = myName;

  const seq = nextSyncSeq();
  if (!target.isGuest && !target.senderGuest) {
    persistMessagesNow();
    persistSyncStateNow();
  }

  if (chat) {
    broadcastChatScopedEvent(chat, {
      type: 'message:deleted',
      messageId: target.id,
      chatId: chat.id,
      deletedKind,
      deletedBy: myName,
      syncSeq: seq,
    });
  }
  return {
    ok: true,
    messageId: target.id,
    chatId,
    hard: false,
    deletedKind,
    deletedBy: myName,
    syncSeq: seq,
  };
}

app.get('/api/sync', requireAuth, (req: Request, res: Response) => {
  const auth = (req as AuthenticatedRequest).authUser!;
  const profile = getSessionUserProfile(auth);
  if (!profile) {
    res.status(401).json({error: 'Log eerst in om door te gaan.'});
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  res.json(buildSyncSnapshotForUser(profile, extractRequestIp(req)));
});

app.post('/api/messages', requireAuth, (req: Request, res: Response) => {
  const auth = (req as AuthenticatedRequest).authUser!;
  const profile = getSessionUserProfile(auth);
  if (!profile) {
    res.status(401).json({error: 'Log eerst in om door te gaan.'});
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const result = createChatMessageMutation({
    myProfile: profile,
    isGuest: Boolean(auth.isGuest),
    clientIp: extractRequestIp(req),
    chatId: typeof body.chatId === 'string' ? body.chatId : 'public',
    id: body.id,
    text: body.text,
    attachments: body.attachments,
  });
  if (!result.ok) {
    res.status(result.status).json({
      error: result.error,
      ...(result.rejected ? {rejected: true} : {}),
      ...(result.alreadyDeleted ? {alreadyDeleted: true} : {}),
      ...(result.guestLimits ? {guestLimits: result.guestLimits} : {}),
    });
    return;
  }
  res.json({
    ok: true,
    message: result.message,
    duplicate: result.duplicate,
    syncSeq: result.syncSeq,
  });
});

app.patch('/api/messages/:id', requireAuth, (req: Request, res: Response) => {
  const auth = (req as AuthenticatedRequest).authUser!;
  const profile = getSessionUserProfile(auth);
  if (!profile) {
    res.status(401).json({error: 'Log eerst in om door te gaan.'});
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const result = editChatMessageMutation({
    myProfile: profile,
    isGuest: Boolean(auth.isGuest),
    messageId: req.params.id,
    text: body.text,
    attachments: body.attachments,
  });
  if (!result.ok) {
    res.status(result.status).json({error: result.error});
    return;
  }
  res.json({ok: true, message: result.message, syncSeq: result.syncSeq});
});

app.delete('/api/messages/:id', requireAuth, (req: Request, res: Response) => {
  const auth = (req as AuthenticatedRequest).authUser!;
  const profile = getSessionUserProfile(auth);
  if (!profile) {
    res.status(401).json({error: 'Log eerst in om door te gaan.'});
    return;
  }
  const result = deleteChatMessageMutation({
    myProfile: profile,
    isGuest: Boolean(auth.isGuest),
    messageId: req.params.id,
  });
  if (!result.ok) {
    res.status(result.status).json({error: result.error});
    return;
  }
  res.json(result);
});

app.post(
  '/api/upload',
  requireAuth,
  (req: Request, res: Response, next: NextFunction) => {
    const auth = (req as AuthenticatedRequest).authUser!;
    if (!checkSlidingRateLimit(uploadRateLimitByKey, auth.senderId, 120, 15 * 60 * 1000, Date.now())) {
      res.status(429).json({error: 'Te veel uploads in korte tijd. Wacht even en probeer het opnieuw.'});
      return;
    }
    upload.array('files')(req, res, (err) => {
      if (err) {
        const status =
          err && typeof err === 'object' && 'code' in err && err.code === 'LIMIT_FILE_SIZE'
            ? 413
            : 400;
        res.status(status).json({
          error:
            status === 413
              ? 'Bestand is te groot (maximaal 500 MB per bestand).'
              : err instanceof Error
                ? err.message
                : 'Uploaden van bestand mislukt.',
        });
        return;
      }
      next();
    });
  },
  (req: Request, res: Response) => {
    const auth = (req as AuthenticatedRequest).authUser!;
    const uploadedFiles = (req.files as Express.Multer.File[] | undefined) ?? [];
    if (auth.isGuest) {
      for (const file of uploadedFiles) {
        try {
          if (file.path && fs.existsSync(file.path)) {
            fs.unlinkSync(file.path);
          }
        } catch {
          // ignore cleanup errors
        }
      }
      res.status(403).json({
        error:
          'Zonder account kun je geen foto’s, video’s, audioberichten of bestanden versturen. Log in om media te delen.',
      });
      return;
    }
    if (uploadedFiles.length === 0) {
      res.status(400).json({error: 'Geen geldige bestanden ontvangen.'});
      return;
    }
    const attachments: MediaAttachment[] = uploadedFiles.map((file) => {
      const url = `/uploads/${file.filename}`;
      const ext = path.extname(file.filename).toLowerCase();
      const mimeType = EXT_TO_MIME[ext]?.split(';')[0] || file.mimetype || 'application/octet-stream';
      const fileName = sanitizeText(file.originalname, 160) || file.filename;
      const kind = classifyAttachmentKind(fileName, mimeType);
      if (kind === 'audio' && (ext === '.weba' || ext === '.ogg' || ext === '.oga' || ext === '.opus')) {
        void getOrBuildCompatM4aAsset(file.path, file.filename);
      }
      return {
        id: crypto.randomUUID(),
        url,
        kind,
        mimeType,
        fileName,
        size: file.size,
      };
    });
    res.json({attachments});
  },
);

app.post('/api/ai/generate-images', requireAuth, async (req: Request, res: Response) => {
  const auth = (req as AuthenticatedRequest).authUser!;
  const body = (req.body ?? {}) as Record<string, unknown>;
  const rawPrompt = typeof body.prompt === 'string' ? sanitizeText(body.prompt, 1200) : '';
  const style = typeof body.style === 'string' ? sanitizeText(body.style, 100) : '';
  const wantsStream =
    body.stream === true || Boolean(req.headers.accept?.includes('application/x-ndjson'));

  if (!rawPrompt) {
    res.status(400).json({error: 'Geef een prompt op om een afbeelding te genereren.'});
    return;
  }

  const isGuestUser = Boolean(auth.isGuest);
  const ipKey = extractRequestIp(req);
  const now = Date.now();
  if (!checkSlidingRateLimit(uploadRateLimitByKey, `ai-img:${auth.senderId}:${ipKey}`, 20, 15 * 60 * 1000, now)) {
    const rateErr = 'Te veel AI-verzoeken in korte tijd. Wacht even en probeer het opnieuw.';
    if (wantsStream) {
      res.status(200);
      res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
      res.write(`${JSON.stringify({type: 'error', error: rateErr})}\n`);
      res.end();
      return;
    }
    res.status(429).json({error: rateErr});
    return;
  }

  if (isGuestUser) {
    const limitRec = getGuestLimitRecord(ipKey, now);
    if ((limitRec.aiImagesUsed || 0) >= GUEST_MAX_AI_IMAGES_PER_DAY) {
      const limitErr = 'Dagelijkse limiet bereikt: zonder account kun je maximaal 4 AI-afbeeldingen per dag genereren. Log in voor onbeperkt genereren.';
      if (wantsStream) {
        res.status(200);
        res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
        res.write(`${JSON.stringify({type: 'error', error: limitErr, guestLimits: buildGuestLimitsStatus(ipKey, now)})}\n`);
        res.end();
        return;
      }
      res.status(403).json({
        error: limitErr,
        guestLimits: buildGuestLimitsStatus(ipKey, now),
      });
      return;
    }
  }

  const abortController = new AbortController();
  const triggerAbort = () => {
    if (!abortController.signal.aborted) {
      abortController.abort();
    }
  };
  req.on('aborted', triggerAbort);
  res.on('close', () => {
    if (!res.writableEnded) {
      triggerAbort();
    }
  });

  if (wantsStream) {
    res.status(200);
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const writeEvent = (payload: Record<string, unknown>) => {
      if (!res.writableEnded && !abortController.signal.aborted) {
        res.write(`${JSON.stringify(payload)}\n`);
      }
    };

    try {
      await generateCloudflareFluxImages({
        prompt: rawPrompt,
        style,
        count: 2,
        signal: abortController.signal,
        onImage: (imageUrl, index) => {
          if (isGuestUser) {
            const limitRec = getGuestLimitRecord(ipKey, Date.now());
            limitRec.aiImagesUsed = Math.min(GUEST_MAX_AI_IMAGES_PER_DAY, (limitRec.aiImagesUsed || 0) + 1);
            schedulePersistGuestLimits();
          }
          writeEvent({type: 'image', index, imageUrl});
        },
      });
      if (isGuestUser) {
        broadcastGuestLimitsForIp(ipKey);
      }
      writeEvent({type: 'done'});
      if (!res.writableEnded) {
        res.end();
      }
    } catch (err) {
      if (abortController.signal.aborted) {
        if (!res.writableEnded) {
          res.end();
        }
        return;
      }
      console.error('Cloudflare FLUX.2 image generation failed:', err instanceof Error ? err.message : err);
      writeEvent({
        type: 'error',
        error:
          err instanceof Error && err.message
            ? err.message
            : 'Genereren van afbeeldingen via Cloudflare FLUX.2 mislukt.',
      });
      if (!res.writableEnded) {
        res.end();
      }
    }
    return;
  }

  try {
    const imageUrls = await generateCloudflareFluxImages({
      prompt: rawPrompt,
      style,
      count: 2,
      signal: abortController.signal,
    });
    if (isGuestUser) {
      const limitRec = getGuestLimitRecord(ipKey, now);
      limitRec.aiImagesUsed = Math.min(GUEST_MAX_AI_IMAGES_PER_DAY, (limitRec.aiImagesUsed || 0) + imageUrls.length);
      schedulePersistGuestLimits();
      broadcastGuestLimitsForIp(ipKey);
    }
    if (!res.headersSent) {
      res.json({imageUrls, ...(isGuestUser ? {guestLimits: buildGuestLimitsStatus(ipKey, now)} : {})});
    }
  } catch (err) {
    if (abortController.signal.aborted) {
      return;
    }
    console.error('Cloudflare FLUX.2 image generation failed:', err instanceof Error ? err.message : err);
    if (!res.headersSent) {
      res.status(502).json({
        error:
          err instanceof Error && err.message
            ? err.message
            : 'Genereren van afbeeldingen via Cloudflare FLUX.2 mislukt.',
      });
    }
  }
});

const GEMINI_REPLY_MODEL = 'gemini-3.5-flash-lite';
const replySuggestionsCache = new Map<string, {suggestions: string[]; cachedAt: number}>();
const REPLY_SUGGESTIONS_CACHE_TTL_MS = 60_000;

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function summarizeChatMessageForPrompt(
  msg: Pick<ChatMessage, 'senderName' | 'text' | 'attachments' | 'deletedKind' | 'deletedBy' | 'callEvent'>,
  viewerLower: string,
): {authorLabel: string; isViewer: boolean; content: string} | null {
  if (msg.deletedKind || msg.deletedBy || msg.callEvent) {
    return null;
  }
  const senderName = (msg.senderName || 'Gebruiker').trim() || 'Gebruiker';
  const senderLower = senderName.toLowerCase();
  const isViewer = Boolean(viewerLower && senderLower === viewerLower);
  const cleanText = sanitizeText(msg.text || '', 450)
    .replace(/@\[([^\]\n]+)\]/g, '@$1')
    .trim();
  const attachmentTags = (msg.attachments ?? []).map((att) => {
    if (att.isSticker) return `[sticker${att.fileName ? `: ${att.fileName}` : ''}]`;
    if (att.kind === 'image') return '[foto]';
    if (att.kind === 'video') return '[video]';
    if (att.kind === 'audio') return '[audiobericht]';
    return `[bestand${att.fileName ? `: ${att.fileName}` : ''}]`;
  });
  const combined = [cleanText, attachmentTags.join(' ')].filter(Boolean).join(' ').trim();
  if (!combined) {
    return null;
  }
  return {
    authorLabel: senderName,
    isViewer,
    content: combined,
  };
}

function buildStarterReplySuggestions(
  chat: ChatConversation,
  myLower: string,
): string[] {
  const isGroup =
    chat.type === 'public' ||
    Boolean(chat.hasCustomName) ||
    (chat.participants?.length ?? 0) > 2;
  if (isGroup) {
    return ['Hallo!', 'Hoe gaat het?', 'Hallo, iedereen'];
  }
  const partnerFromNames = (chat.participantNames ?? []).find(
    (name) => name.trim().toLowerCase() !== myLower,
  );
  const partnerFromIds = (chat.participants ?? []).find((p) => p !== myLower);
  const partnerProfile = partnerFromIds ? getAnyUserProfile(partnerFromIds) : undefined;
  const partnerDisplay =
    (partnerFromNames || partnerProfile?.name || partnerFromIds || '').trim();
  return [
    'Hallo!',
    'Hoe gaat het?',
    partnerDisplay ? `Hallo, ${partnerDisplay}` : 'Hallo, iedereen',
  ];
}

function normalizeAiSuggestions(raw: unknown): string[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return Array.from(
    new Set(
      raw
        .map((item) =>
          typeof item === 'string'
            ? item
                .replace(/^\d+[.)]\s*/, '')
                .replace(/^["'“”„-]+|["'“”„]+$/g, '')
                .replace(/\s+/g, ' ')
                .trim()
            : '',
        )
        .filter((item) => item.length > 0 && item.length <= 90),
    ),
  ).slice(0, 3);
}

app.post('/api/ai/reply-suggestions', requireAuth, async (req: Request, res: Response) => {
  const auth = (req as AuthenticatedRequest).authUser!;
  if (auth.isGuest) {
    res.status(403).json({
      suggestions: [],
      error: 'Log in om berichtsuggesties te gebruiken.',
    });
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const requestedChatId =
    typeof body.chatId === 'string' && body.chatId.trim() ? body.chatId.trim() : 'public';

  const chat =
    chats.find((c) => c.id === requestedChatId) || pendingDraftChats.get(requestedChatId) || null;
  if (!chat) {
    res.status(404).json({error: 'Chat niet gevonden.'});
    return;
  }

  const myLower = auth.username.trim().toLowerCase();
  const isMod = !auth.isGuest && isProfileModerator(getSessionUserProfile(auth));
  if (!isUserInChat(chat, myLower) && !isMod) {
    res.status(403).json({error: 'Geen toegang tot deze chat.'});
    return;
  }

  if (getDirectChatFrozenInfo(chat).isFrozen) {
    res.json({suggestions: [], contextKey: `${requestedChatId}:frozen`});
    return;
  }

  const isDirect =
    chat.type === 'private' && !chat.hasCustomName && (chat.participants?.length ?? 0) === 2;
  const persistedRecent = messages
    .filter((m) => {
      if ((m.chatId || 'public') !== requestedChatId || m.deletedKind || m.deletedBy || m.callEvent) {
        return false;
      }
      if (!isDirect && hasViewerBlockedSender(auth.username, m.senderName)) {
        return false;
      }
      return true;
    })
    .slice(-14);

  const rawPending = Array.isArray(body.pendingMessages) ? body.pendingMessages : [];
  const mergedMessages: Array<Pick<ChatMessage, 'id' | 'clientId' | 'senderName' | 'text' | 'attachments' | 'createdAt' | 'editedAt' | 'deletedKind' | 'deletedBy' | 'callEvent'>> = [...persistedRecent];

  for (const item of rawPending) {
    if (!item || typeof item !== 'object') {
      continue;
    }
    const rec = item as Record<string, unknown>;
    const clientId = typeof rec.clientId === 'string' ? rec.clientId.trim() : '';
    const textVal = typeof rec.text === 'string' ? sanitizeText(rec.text, 500) : '';
    const createdAtVal = typeof rec.createdAt === 'number' && Number.isFinite(rec.createdAt) ? rec.createdAt : Date.now();
    if (!textVal && !Array.isArray(rec.attachments)) {
      continue;
    }
    const alreadyExists = mergedMessages.some(
      (m) =>
        (clientId && (m.clientId === clientId || m.id === clientId)) ||
        (m.senderName.trim().toLowerCase() === myLower &&
          m.text.trim() === textVal.trim() &&
          Math.abs(m.createdAt - createdAtVal) < 5000),
    );
    if (!alreadyExists) {
      mergedMessages.push({
        id: clientId || `pending-${createdAtVal}`,
        clientId: clientId || `pending-${createdAtVal}`,
        senderName: auth.username,
        text: textVal,
        attachments: [],
        createdAt: createdAtVal,
      });
    }
  }

  const recentMessages = mergedMessages.slice(-14);
  const lastRelevantMsg = recentMessages[recentMessages.length - 1];
  const contextKey = `${requestedChatId}:${lastRelevantMsg?.clientId || lastRelevantMsg?.id || 'empty'}:${lastRelevantMsg?.editedAt || lastRelevantMsg?.createdAt || 0}:${recentMessages.length}`;

  if (recentMessages.length === 0) {
    res.json({
      suggestions: buildStarterReplySuggestions(chat, myLower),
      contextKey,
    });
    return;
  }

  const cacheKey = `${myLower}:${contextKey}`;
  const now = Date.now();
  const cached = replySuggestionsCache.get(cacheKey);
  if (cached && cached.suggestions.length === 3 && now - cached.cachedAt < REPLY_SUGGESTIONS_CACHE_TTL_MS) {
    res.json({suggestions: cached.suggestions, contextKey});
    return;
  }

  const ai = getGeminiClient();
  if (!ai) {
    res.status(500).json({
      error: 'GEMINI_API_KEY is niet geconfigureerd. Voeg een sleutel toe in Settings > Secrets.',
    });
    return;
  }

  const structuredTurns = recentMessages
    .map((m) => summarizeChatMessageForPrompt(m, myLower))
    .filter((turn): turn is NonNullable<ReturnType<typeof summarizeChatMessageForPrompt>> => Boolean(turn));

  if (structuredTurns.length === 0) {
    res.json({
      suggestions: buildStarterReplySuggestions(chat, myLower),
      contextKey,
    });
    return;
  }

  const lastTurn = structuredTurns[structuredTurns.length - 1];
  const chatTitleHint =
    chat.id === 'public'
      ? 'Algemene groepschat (publiek)'
      : !isDirect
        ? `Groepschat "${chat.name || 'Groep'}"`
        : `1-op-1 privéchat met ${
            (chat.participantNames ?? []).find((n) => n.trim().toLowerCase() !== myLower) ||
            chat.name ||
            'de ander'
          }`;

  const numberedTranscript = structuredTurns
    .map(
      (turn, idx) =>
        `${idx + 1}. ${turn.isViewer ? `[JIJ - ${turn.authorLabel}]` : `[ANDER - ${turn.authorLabel}]`}: ${turn.content}`,
    )
    .join('\n');

  const speakerFocusInstruction = lastTurn.isViewer
    ? `BELANGRIJK: Bericht #${structuredTurns.length} (het allerlaatste bericht) is door JIJ (${auth.username}) zelf verstuurd.\n` +
      `De ander heeft nog NIET geantwoord op dat bericht. Geef dus 3 korte vervolgberichten die ${auth.username} zelf daarna nog kan toevoegen (bijv. een extra detail, vraag of afronding). Reageer NOOIT alsof iemand anders jou dat bericht stuurde!`
    : `BELANGRIJK: Bericht #${structuredTurns.length} (het allerlaatste bericht) is gestuurd door ${lastTurn.authorLabel} aan JIJ (${auth.username}).\n` +
      `Geef 3 korte, natuurlijke antwoorden die ${auth.username} nu rechtstreeks aan ${lastTurn.authorLabel} terugstuurt, passend bij de volledige context.`;

  const systemInstruction =
    `Je bent een snelle Nederlandse chatsuggestie-assistent voor Opentalk.\n` +
    `Je schrijft UITSLUITEND vanuit het perspectief van gebruiker "${auth.username}" (gemarkeerd als [JIJ]).\n` +
    `Let nauwkeurig op wie elk bericht heeft gestuurd ([JIJ] vs [ANDER]). Haal zenders nooit door elkaar.\n` +
    `Lever ALTIJD precies 3 verschillende, korte, natuurlijke Nederlandse opties (2 tot 9 woorden per optie, geen aanhalingstekens, geen nummering).`;

  const buildPrompt = (retryHint?: string) =>
    `Gesprek: ${chatTitleHint}\n` +
    `Berichtengeschiedenis (van oud naar nieuw):\n${numberedTranscript}\n\n` +
    `${speakerFocusInstruction}\n` +
    `Geef 3 gevarieerde keuzes die inhoudelijk en qua toon kloppen met het gesprek.` +
    (retryHint ? `\n${retryHint}` : '');

  const callGeminiSuggestions = async (promptText: string) =>
    ai.models.generateContent({
      model: GEMINI_REPLY_MODEL,
      contents: promptText,
      config: {
        systemInstruction,
        thinkingConfig: {
          thinkingLevel: ThinkingLevel.MINIMAL,
        },
        maxOutputTokens: 256,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            suggestions: {
              type: Type.ARRAY,
              minItems: '3',
              maxItems: '3',
              items: {
                type: Type.STRING,
              },
              description: 'Exact 3 korte, verschillende Nederlandse chatreacties vanuit het perspectief van JIJ.',
            },
          },
          required: ['suggestions'],
        },
      },
    });

  try {
    let response = await callGeminiSuggestions(buildPrompt());
    let parsed = JSON.parse((response.text ?? '').trim() || '{}') as {suggestions?: unknown};
    let cleaned = normalizeAiSuggestions(parsed.suggestions);

    if (cleaned.length < 3) {
      response = await callGeminiSuggestions(
        buildPrompt('LET OP: Het resultaat MOET exact 3 verschillende suggesties bevatten.'),
      );
      parsed = JSON.parse((response.text ?? '').trim() || '{}') as {suggestions?: unknown};
      const retryCleaned = normalizeAiSuggestions(parsed.suggestions);
      cleaned = Array.from(new Set([...cleaned, ...retryCleaned])).slice(0, 3);
    }

    if (cleaned.length === 0) {
      res.status(502).json({error: 'Geen geldige reactiesuggesties ontvangen van AI.'});
      return;
    }

    replySuggestionsCache.set(cacheKey, {suggestions: cleaned, cachedAt: now});
    if (replySuggestionsCache.size > 250) {
      const oldestKey = replySuggestionsCache.keys().next().value;
      if (oldestKey) {
        replySuggestionsCache.delete(oldestKey);
      }
    }

    res.json({suggestions: cleaned, contextKey});
  } catch (err) {
    console.error('Gemini reply suggestions failed:', err);
    const errMessage = err instanceof Error ? err.message : 'Kon geen reactiesuggesties ophalen.';
    const statusCode = /API_KEY_INVALID|PERMISSION_DENIED/i.test(errMessage)
      ? 403
      : /RESOURCE_EXHAUSTED|429/i.test(errMessage)
        ? 429
        : 502;
    res.status(statusCode).json({error: errMessage});
  }
});

function isPrivateOrReservedIp(ip: string): boolean {
  const cleanIp = ip.split('%')[0].trim().toLowerCase();
  const family = net.isIP(cleanIp);
  if (family === 4) {
    const octets = cleanIp.split('.').map(Number);
    if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = octets;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 192 && b === 0 && octets[2] === 0) return true;
    if (a === 192 && b === 0 && octets[2] === 2) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;
    if (a === 198 && b === 51 && octets[2] === 100) return true;
    if (a === 203 && b === 0 && octets[2] === 113) return true;
    if (a >= 224) return true;
    return false;
  }
  if (family === 6) {
    if (cleanIp === '::' || cleanIp === '::1') return true;
    if (cleanIp.startsWith('::ffff:')) {
      return isPrivateOrReservedIp(cleanIp.slice(7));
    }
    if (cleanIp.startsWith('fe8') || cleanIp.startsWith('fe9') || cleanIp.startsWith('fea') || cleanIp.startsWith('feb')) {
      return true;
    }
    if (cleanIp.startsWith('fc') || cleanIp.startsWith('fd')) {
      return true;
    }
    if (cleanIp.startsWith('ff')) {
      return true;
    }
    return false;
  }
  return true;
}



app.get('/api/stickers', (req: Request, res: Response) => {
  const {ok, session} = resolveOptionalStickerAuth(req, res);
  if (!ok) {
    return;
  }
  if (session) {
    res.json({stickers: getStickersForSender(session.senderId, Boolean(session.isGuest))});
    return;
  }
  const anonOwner = extractStickerClientOwner(req);
  if (anonOwner) {
    res.json({stickers: getStickersForSender(anonOwner, true)});
    return;
  }
  res.json({stickers: []});
});

const DATA_IMAGE_URL_RE = /^data:(image\/(?:webp|png|jpeg|jpg|gif));base64,([A-Za-z0-9+/=\s]+)$/i;

function isValidImageBuffer(buf: Buffer, ext: string): boolean {
  if (buf.length < 8) {
    return false;
  }
  if (ext === '.png') {
    return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  }
  if (ext === '.jpg' || ext === '.jpeg' || ext === '.jfif') {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (ext === '.gif') {
    return buf.subarray(0, 4).toString('ascii') === 'GIF8';
  }
  if (ext === '.webp') {
    return (
      buf.length >= 12 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

app.post(
  '/api/stickers',
  (req: Request, res: Response, next: NextFunction) => {
    const {ok, session} = resolveOptionalStickerAuth(req, res);
    if (!ok) {
      return;
    }
    if (session) {
      (req as AuthenticatedRequest).authUser = session;
    }
    if (req.is('application/json')) {
      next();
      return;
    }
    uploadSticker.single('sticker')(req, res, (err) => {
      if (err) {
        const status =
          err && typeof err === 'object' && 'code' in err && err.code === 'LIMIT_FILE_SIZE'
            ? 413
            : 400;
        res.status(status).json({
          error:
            status === 413
              ? 'Stickerbestand is te groot (maximaal 5 MB).'
              : err instanceof Error
                ? err.message
                : 'Sticker upload mislukt.',
        });
        return;
      }
      next();
    });
  },
  (req: Request, res: Response) => {
    const auth = (req as AuthenticatedRequest).authUser;
    const isPersistentAccount = Boolean(auth && !auth.isGuest);
    const ownerSenderId = auth?.senderId ?? extractStickerClientOwner(req) ?? '';
    let stickerUrl = '';
    let stickerSize = 0;
    const stickerName = sanitizeText((req.body ?? {}).name, 40) || 'Sticker';

    if (req.is('application/json')) {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const rawDataUrl = typeof body.imageDataUrl === 'string' ? body.imageDataUrl.trim() : '';
      const match = DATA_IMAGE_URL_RE.exec(rawDataUrl);
      if (!match) {
        res.status(400).json({error: 'Ongeldig afbeeldingsformaat voor sticker.'});
        return;
      }
      let mime = match[1].toLowerCase();
      if (mime === 'image/jpg') {
        mime = 'image/jpeg';
      }
      const ext = MIME_TO_EXT[mime] || '.png';
      const base64Clean = match[2].replace(/\s+/g, '');
      const buffer = Buffer.from(base64Clean, 'base64');
      if (buffer.length === 0 || buffer.length > 5 * 1024 * 1024 || !isValidImageBuffer(buffer, ext)) {
        res.status(400).json({error: 'Ongeldige of te grote sticker-afbeelding.'});
        return;
      }
      const filename = `${crypto.randomUUID()}${ext}`;
      const targetPath = path.resolve(UPLOADS_DIR, filename);
      if (!targetPath.startsWith(`${UPLOADS_DIR}${path.sep}`)) {
        res.status(500).json({error: 'Sticker opslaan mislukt.'});
        return;
      }
      try {
        fs.writeFileSync(targetPath, buffer);
      } catch (err) {
        console.error('Failed to write sticker file:', err);
        res.status(500).json({error: 'Sticker kon niet worden opgeslagen op de server.'});
        return;
      }
      stickerUrl = `/uploads/${filename}`;
      stickerSize = buffer.length;
    } else {
      const file = req.file;
      if (!file) {
        res.status(400).json({error: 'Geen geldige afbeelding ontvangen.'});
        return;
      }
      const ext = path.extname(file.filename).toLowerCase();
      const uploadedPath = resolveSafeUploadPath(file.filename);
      if (!uploadedPath) {
        res.status(400).json({error: 'Ongeldig stickerbestand.'});
        return;
      }
      try {
        const fileHeader = fs.readFileSync(uploadedPath).subarray(0, 16);
        if (!isValidImageBuffer(fileHeader, ext)) {
          fs.unlinkSync(uploadedPath);
          res.status(400).json({error: 'Ongeldige afbeeldingsinhoud voor sticker.'});
          return;
        }
      } catch {
        res.status(500).json({error: 'Sticker kon niet worden gecontroleerd.'});
        return;
      }
      stickerUrl = `/uploads/${file.filename}`;
      stickerSize = file.size;
    }

    const sticker: StoredSticker = {
      id: crypto.randomUUID(),
      url: stickerUrl,
      name: stickerName,
      size: stickerSize,
      createdAt: Date.now(),
      ownerSenderId: ownerSenderId || 'anon',
    };
    if (isPersistentAccount) {
      stickers.unshift(sticker);
      persistStickersNow();
    } else if (ownerSenderId) {
      guestStickers.unshift(sticker);
      if (guestStickers.length > 500) {
        guestStickers = guestStickers.slice(0, 500);
      }
    }
    const publicSticker = toPublicSticker(sticker);
    if (auth?.senderId) {
      broadcastEvent(
        {type: 'sticker:added', sticker: publicSticker},
        (client) => Boolean(client.isAuthenticated && client.senderId === auth.senderId),
      );
    }
    res.status(201).json({sticker: publicSticker});
  },
);

app.post('/api/stickers/from-attachment', (req: Request, res: Response) => {
  const {ok, session} = resolveOptionalStickerAuth(req, res);
  if (!ok) {
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const url = typeof body.url === 'string' ? body.url.trim() : '';
  if (!SAFE_UPLOAD_URL_RE.test(url)) {
    res.status(400).json({error: 'Ongeldige sticker-URL.'});
    return;
  }
  const isPersistentAccount = Boolean(session && !session.isGuest);
  const ownerSenderId = session?.senderId ?? extractStickerClientOwner(req) ?? '';
  if (ownerSenderId) {
    const pool = isPersistentAccount ? stickers : guestStickers;
    const existing = pool.find((s) => s.ownerSenderId === ownerSenderId && s.url === url);
    if (existing) {
      res.json({sticker: toPublicSticker(existing), alreadySaved: true});
      return;
    }
  }
  const sticker: StoredSticker = {
    id: crypto.randomUUID(),
    url,
    name: sanitizeText(body.name, 40) || 'Sticker',
    size: typeof body.size === 'number' && Number.isFinite(body.size) ? body.size : 0,
    createdAt: Date.now(),
    ownerSenderId: ownerSenderId || 'anon',
  };
  if (isPersistentAccount) {
    stickers.unshift(sticker);
    persistStickersNow();
  } else if (ownerSenderId) {
    guestStickers.unshift(sticker);
    if (guestStickers.length > 500) {
      guestStickers = guestStickers.slice(0, 500);
    }
  }
  const publicSticker = toPublicSticker(sticker);
  if (session?.senderId) {
    broadcastEvent(
      {type: 'sticker:added', sticker: publicSticker},
      (client) => Boolean(client.isAuthenticated && client.senderId === session.senderId),
    );
  }
  res.status(201).json({sticker: publicSticker, alreadySaved: false});
});

app.delete('/api/stickers/:id', (req: Request, res: Response) => {
  const {ok, session} = resolveOptionalStickerAuth(req, res);
  if (!ok) {
    return;
  }
  const stickerId = req.params.id;
  if (session && !session.isGuest) {
    const prevLen = stickers.length;
    stickers = stickers.filter(
      (s) => !(s.id === stickerId && s.ownerSenderId === session.senderId),
    );
    if (stickers.length !== prevLen) {
      persistStickersNow();
      broadcastEvent(
        {type: 'sticker:deleted', stickerId},
        (client) => Boolean(client.isAuthenticated && client.senderId === session.senderId),
      );
    }
    res.json({ok: true});
    return;
  }

  const ownerSenderId = session?.senderId ?? extractStickerClientOwner(req);
  if (ownerSenderId) {
    const prevLen = guestStickers.length;
    guestStickers = guestStickers.filter(
      (s) => !(s.id === stickerId && s.ownerSenderId === ownerSenderId),
    );
    if (session?.senderId && guestStickers.length !== prevLen) {
      broadcastEvent(
        {type: 'sticker:deleted', stickerId},
        (client) => Boolean(client.isAuthenticated && client.senderId === session.senderId),
      );
    }
  }
  res.json({ok: true});
});

const execFileAsync = promisify(execFile);
const brotliCompressAsync = promisify(zlib.brotliCompress);
const gzipCompressAsync = promisify(zlib.gzip);

const OPTIMIZED_MAX_FFMPEG_BYTES = 200 * 1024 * 1024;
const OPTIMIZED_MAX_ZLIB_BYTES = 80 * 1024 * 1024;
const OPTIMIZED_RASTER_EXTS = new Set([
  '.jpg',
  '.jpeg',
  '.jfif',
  '.png',
  '.webp',
  '.bmp',
  '.tif',
  '.tiff',
]);
const OPTIMIZED_VIDEO_EXTS = new Set(['.mp4', '.mov', '.m4v', '.avi', '.mkv', '.ogv', '.3gp']);
const OPTIMIZED_AUDIO_EXTS = new Set([
  '.mp3',
  '.wav',
  '.ogg',
  '.oga',
  '.opus',
  '.m4a',
  '.aac',
  '.flac',
  '.weba',
]);

interface OptimizedMediaMeta {
  variant: 'media' | 'zlib' | 'none';
  mediaPath?: string;
  mediaMime?: string;
  brPath?: string;
  gzPath?: string;
}

const optimizationInFlight = new Map<string, Promise<OptimizedMediaMeta>>();
const optimizedMetaCache = new Map<string, OptimizedMediaMeta>();

function parseCookieValue(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) {
    return null;
  }
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) {
      continue;
    }
    const key = part.slice(0, eqIdx).trim();
    if (key === name) {
      try {
        return decodeURIComponent(part.slice(eqIdx + 1).trim());
      } catch {
        return part.slice(eqIdx + 1).trim();
      }
    }
  }
  return null;
}

async function probeHasVideoStream(sourcePath: string): Promise<boolean> {
  try {
    const {stdout} = await execFileAsync(
      'ffprobe',
      [
        '-v',
        'error',
        '-select_streams',
        'v:0',
        '-show_entries',
        'stream=codec_type',
        '-of',
        'csv=p=0',
        sourcePath,
      ],
      {timeout: 8000},
    );
    return stdout.trim().toLowerCase().includes('video');
  } catch {
    return false;
  }
}

async function runFfmpegOptimize(
  args: string[],
  sourceSize: number,
  finalPath: string,
  mime: string,
): Promise<OptimizedMediaMeta | null> {
  const tmpPath = `${finalPath}.tmp-${crypto.randomUUID()}`;
  try {
    await execFileAsync('ffmpeg', args.concat([tmpPath]), {timeout: 35000});
    const stat = fs.statSync(tmpPath);
    if (stat.size > 0 && stat.size < sourceSize) {
      fs.renameSync(tmpPath, finalPath);
      return {variant: 'media', mediaPath: finalPath, mediaMime: mime};
    }
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup error
    }
    return null;
  } catch {
    try {
      if (fs.existsSync(tmpPath)) {
        fs.unlinkSync(tmpPath);
      }
    } catch {
      // Ignore cleanup error
    }
    return null;
  }
}

async function buildOptimizedAsset(
  sourcePath: string,
  baseFilename: string,
  ext: string,
): Promise<OptimizedMediaMeta> {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(sourcePath);
  } catch {
    return {variant: 'none'};
  }
  const sourceSize = stat.size;
  if (sourceSize <= 1024) {
    return {variant: 'none'};
  }

  const safeKey = baseFilename.replace(/[^a-z0-9._-]/gi, '_');

  // 1. Animated GIF -> animated WebP
  if (ext === '.gif' && sourceSize <= OPTIMIZED_MAX_FFMPEG_BYTES) {
    const outPath = path.resolve(OPTIMIZED_DIR, `${safeKey}.opt.webp`);
    if (fs.existsSync(outPath)) {
      return {variant: 'media', mediaPath: outPath, mediaMime: 'image/webp'};
    }
    const result = await runFfmpegOptimize(
      [
        '-y',
        '-i',
        sourcePath,
        '-vf',
        "scale='min(960,iw)':'min(960,ih)':force_original_aspect_ratio=decrease",
        '-c:v',
        'libwebp',
        '-quality',
        '75',
        '-loop',
        '0',
        '-vsync',
        '0',
        '-f',
        'webp',
      ],
      sourceSize,
      outPath,
      'image/webp',
    );
    if (result) {
      return result;
    }
  }

  // 2. Raster images -> WebP (max 1600px, quality 78; preserve animated WebPs)
  if (OPTIMIZED_RASTER_EXTS.has(ext) && sourceSize <= OPTIMIZED_MAX_FFMPEG_BYTES) {
    let skipStaticWebp = false;
    if (ext === '.webp') {
      if (sourceSize <= 70 * 1024) {
        skipStaticWebp = true;
      } else {
        try {
          const fd = fs.openSync(sourcePath, 'r');
          const headerBuf = Buffer.alloc(64);
          const bytesRead = fs.readSync(fd, headerBuf, 0, 64, 0);
          fs.closeSync(fd);
          if (headerBuf.subarray(0, bytesRead).includes(Buffer.from('ANIM'))) {
            skipStaticWebp = true;
          }
        } catch {
          skipStaticWebp = true;
        }
      }
    }
    if (!skipStaticWebp) {
      const outPath = path.resolve(OPTIMIZED_DIR, `${safeKey}.opt.webp`);
      if (fs.existsSync(outPath)) {
        return {variant: 'media', mediaPath: outPath, mediaMime: 'image/webp'};
      }
      const result = await runFfmpegOptimize(
        [
          '-y',
          '-i',
          sourcePath,
          '-vf',
          "scale='min(1600,iw)':'min(1600,ih)':force_original_aspect_ratio=decrease",
          '-c:v',
          'libwebp',
          '-quality',
          ext === '.webp' ? '72' : '78',
          '-compression_level',
          '4',
          '-f',
          'webp',
        ],
        sourceSize,
        outPath,
        'image/webp',
      );
      if (result) {
        return result;
      }
    }
  }

  // 3. Videos & WebM (probe WebM to distinguish audio-only vs video)
  const isVideoFile =
    OPTIMIZED_VIDEO_EXTS.has(ext) ||
    (ext === '.webm' && sourceSize <= OPTIMIZED_MAX_FFMPEG_BYTES && (await probeHasVideoStream(sourcePath)));
  if (isVideoFile && sourceSize <= OPTIMIZED_MAX_FFMPEG_BYTES) {
    const outPath = path.resolve(OPTIMIZED_DIR, `${safeKey}.opt.mp4`);
    if (fs.existsSync(outPath)) {
      return {variant: 'media', mediaPath: outPath, mediaMime: 'video/mp4'};
    }
    const result = await runFfmpegOptimize(
      [
        '-y',
        '-i',
        sourcePath,
        '-vf',
        "scale='min(1280,iw)':'min(1280,ih)':force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2",
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '26',
        '-pix_fmt',
        'yuv420p',
        '-movflags',
        '+faststart',
        '-c:a',
        'aac',
        '-b:a',
        '96k',
        '-ac',
        '2',
        '-f',
        'mp4',
      ],
      sourceSize,
      outPath,
      'video/mp4',
    );
    if (result) {
      return result;
    }
  }

  // 4. Audio (including .weba and audio-only .webm)
  const isAudioFile = OPTIMIZED_AUDIO_EXTS.has(ext) || (ext === '.webm' && !isVideoFile);
  if (isAudioFile && sourceSize <= OPTIMIZED_MAX_FFMPEG_BYTES) {
    const outPath = path.resolve(OPTIMIZED_DIR, `${safeKey}.opt.m4a`);
    if (fs.existsSync(outPath)) {
      return {variant: 'media', mediaPath: outPath, mediaMime: 'audio/mp4'};
    }
    const result = await runFfmpegOptimize(
      [
        '-y',
        '-i',
        sourcePath,
        '-vn',
        '-c:a',
        'aac',
        '-b:a',
        '64k',
        '-ac',
        '2',
        '-movflags',
        '+faststart',
        '-f',
        'mp4',
      ],
      sourceSize,
      outPath,
      'audio/mp4',
    );
    if (result) {
      return result;
    }
  }

  // 5. Generic lossless Brotli / Gzip compression for documents, text, code, 3D models, fonts, PDFs, etc.
  if (
    sourceSize <= OPTIMIZED_MAX_ZLIB_BYTES &&
    ext !== '.gz' &&
    ext !== '.br' &&
    !OPTIMIZED_VIDEO_EXTS.has(ext) &&
    !OPTIMIZED_AUDIO_EXTS.has(ext) &&
    !OPTIMIZED_RASTER_EXTS.has(ext) &&
    ext !== '.gif'
  ) {
    const brPath = path.resolve(OPTIMIZED_DIR, `${safeKey}.br`);
    const gzPath = path.resolve(OPTIMIZED_DIR, `${safeKey}.gz`);
    const metaOut: OptimizedMediaMeta = {variant: 'zlib'};
    let rawBuffer: Buffer | null = null;

    if (fs.existsSync(brPath)) {
      metaOut.brPath = brPath;
    } else {
      try {
        rawBuffer = rawBuffer ?? fs.readFileSync(sourcePath);
        const compressed = await brotliCompressAsync(rawBuffer, {
          params: {
            [zlib.constants.BROTLI_PARAM_QUALITY]: 6,
          },
        });
        if (compressed.length > 0 && compressed.length < sourceSize * 0.96) {
          const tmpBr = `${brPath}.tmp-${crypto.randomUUID()}`;
          fs.writeFileSync(tmpBr, compressed);
          fs.renameSync(tmpBr, brPath);
          metaOut.brPath = brPath;
        }
      } catch {
        // Ignore brotli failure
      }
    }

    if (fs.existsSync(gzPath)) {
      metaOut.gzPath = gzPath;
    } else {
      try {
        rawBuffer = rawBuffer ?? fs.readFileSync(sourcePath);
        const compressed = await gzipCompressAsync(rawBuffer, {level: 9});
        if (compressed.length > 0 && compressed.length < sourceSize * 0.96) {
          const tmpGz = `${gzPath}.tmp-${crypto.randomUUID()}`;
          fs.writeFileSync(tmpGz, compressed);
          fs.renameSync(tmpGz, gzPath);
          metaOut.gzPath = gzPath;
        }
      } catch {
        // Ignore gzip failure
      }
    }

    if (metaOut.brPath || metaOut.gzPath) {
      return metaOut;
    }
  }

  return {variant: 'none'};
}

async function getOrBuildOptimizedAsset(
  sourcePath: string,
  filename: string,
  ext: string,
): Promise<OptimizedMediaMeta> {
  const cached = optimizedMetaCache.get(filename);
  if (cached) {
    if (
      (cached.variant === 'media' && cached.mediaPath && fs.existsSync(cached.mediaPath)) ||
      (cached.variant === 'zlib' &&
        ((cached.brPath && fs.existsSync(cached.brPath)) ||
          (cached.gzPath && fs.existsSync(cached.gzPath)))) ||
      cached.variant === 'none'
    ) {
      return cached;
    }
    optimizedMetaCache.delete(filename);
  }

  const existingJob = optimizationInFlight.get(filename);
  if (existingJob) {
    return existingJob;
  }

  const job = buildOptimizedAsset(sourcePath, filename, ext)
    .then((meta) => {
      optimizedMetaCache.set(filename, meta);
      return meta;
    })
    .catch(() => ({variant: 'none' as const}))
    .finally(() => {
      optimizationInFlight.delete(filename);
    });

  optimizationInFlight.set(filename, job);
  return job;
}

const compatAudioInFlight = new Map<string, Promise<string | null>>();

async function getOrBuildCompatM4aAsset(sourcePath: string, filename: string): Promise<string | null> {
  const safeKey = filename.replace(/[^a-z0-9._-]/gi, '_');
  const outPath = path.resolve(OPTIMIZED_DIR, `${safeKey}.compat.m4a`);
  if (fs.existsSync(outPath)) {
    try {
      if (fs.statSync(outPath).size > 0) {
        return outPath;
      }
    } catch {
      // Rebuild below
    }
  }
  const existing = compatAudioInFlight.get(filename);
  if (existing) {
    return existing;
  }
  const job = (async (): Promise<string | null> => {
    const tmpPath = `${outPath}.tmp-${crypto.randomUUID()}`;
    try {
      await execFileAsync(
        'ffmpeg',
        [
          '-y',
          '-i',
          sourcePath,
          '-vn',
          '-c:a',
          'aac',
          '-b:a',
          '96k',
          '-ac',
          '1',
          '-movflags',
          '+faststart',
          '-f',
          'mp4',
          tmpPath,
        ],
        {timeout: 35000},
      );
      const stat = fs.statSync(tmpPath);
      if (stat.size > 0) {
        fs.renameSync(tmpPath, outPath);
        return outPath;
      }
      try {
        fs.unlinkSync(tmpPath);
      } catch {
        // ignore cleanup error
      }
      return null;
    } catch {
      try {
        if (fs.existsSync(tmpPath)) {
          fs.unlinkSync(tmpPath);
        }
      } catch {
        // ignore cleanup error
      }
      return null;
    }
  })().finally(() => {
    compatAudioInFlight.delete(filename);
  });
  compatAudioInFlight.set(filename, job);
  return job;
}

const INLINE_ACTIVE_EXTS = new Set([
  '.html',
  '.htm',
  '.xhtml',
  '.svg',
  '.svgz',
  '.xml',
  '.js',
  '.mjs',
  '.cjs',
  '.wasm',
]);

app.get('/uploads/:filename', async (req: Request, res: Response) => {
  const resolved = resolveSafeUploadPath(req.params.filename);
  if (!resolved || !fs.existsSync(resolved)) {
    res.status(404).end();
    return;
  }
  const filename = path.basename(resolved);
  const ext = path.extname(resolved).toLowerCase();
  const originalContentType = EXT_TO_MIME[ext] || 'application/octet-stream';
  const querySaver = req.query.saver === '1';
  const cookieSaver = parseCookieValue(req.headers.cookie, 'opentalk_data_saver') === '1';
  const saverRequested = querySaver || cookieSaver;

  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (ext === '.pdf') {
    res.setHeader('Content-Security-Policy', "default-src 'none'; object-src 'self'");
  } else {
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
  }
  if (INLINE_ACTIVE_EXTS.has(ext)) {
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  }

  if (req.query.format === 'm4a' && (OPTIMIZED_AUDIO_EXTS.has(ext) || ext === '.webm')) {
    if (ext === '.m4a') {
      res.setHeader('Content-Type', 'audio/mp4');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.sendFile(resolved);
      return;
    }
    const compatPath = await getOrBuildCompatM4aAsset(resolved, filename);
    if (compatPath) {
      res.setHeader('Content-Type', 'audio/mp4');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.sendFile(compatPath);
      return;
    }
  }

  if (saverRequested) {
    const optimized = await getOrBuildOptimizedAsset(resolved, filename, ext);
    if (optimized.variant === 'media' && optimized.mediaPath && optimized.mediaMime) {
      res.setHeader('Content-Type', optimized.mediaMime);
      res.setHeader('X-Data-Saver', 'optimized');
      if (querySaver) {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        res.setHeader('Vary', 'Accept-Encoding');
      } else {
        res.setHeader('Cache-Control', 'private, no-cache');
        res.setHeader('Vary', 'Accept-Encoding, Cookie');
      }
      res.sendFile(optimized.mediaPath);
      return;
    }

    if (optimized.variant === 'zlib' && !req.headers.range) {
      const acceptEncoding = String(req.headers['accept-encoding'] || '').toLowerCase();
      if (optimized.brPath && /\bbr\b/.test(acceptEncoding)) {
        res.setHeader('Content-Type', originalContentType);
        res.setHeader('Content-Encoding', 'br');
        res.setHeader('X-Data-Saver', 'brotli');
        res.setHeader(
          'Cache-Control',
          querySaver ? 'public, max-age=31536000, immutable' : 'private, no-cache',
        );
        res.setHeader('Vary', querySaver ? 'Accept-Encoding' : 'Accept-Encoding, Cookie');
        res.sendFile(optimized.brPath);
        return;
      }
      if (optimized.gzPath && /\bgzip\b/.test(acceptEncoding)) {
        res.setHeader('Content-Type', originalContentType);
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('X-Data-Saver', 'gzip');
        res.setHeader(
          'Cache-Control',
          querySaver ? 'public, max-age=31536000, immutable' : 'private, no-cache',
        );
        res.setHeader('Vary', querySaver ? 'Accept-Encoding' : 'Accept-Encoding, Cookie');
        res.sendFile(optimized.gzPath);
        return;
      }
    }
  }

  res.setHeader('Content-Type', originalContentType);
  if (querySaver) {
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  } else {
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('Vary', 'Cookie');
  }
  res.sendFile(resolved);
});

wss.on('connection', (rawWs, req) => {
  const ws = rawWs as AliveWebSocket;
  ws.connectionId = crypto.randomUUID();
  ws.clientIp = extractRequestIp(req);
  ws.isAlive = true;
  ws.missedHeartbeats = 0;
  ws.isAuthenticated = false;
  const originHeader = req.headers.origin;
  const allowUpgradeCookie =
    !originHeader || isOriginMatchingHost(originHeader, getExpectedHost(req));
  ws.upgradeCookieToken = allowUpgradeCookie ? parseSessionCookie(req.headers.cookie) : undefined;

  const authenticateWithToken = (token: string): boolean => {
    const session = getValidSession(token);
    if (!session) {
      return false;
    }
    const profile = getSessionUserProfile(session);
    if (!profile) {
      return false;
    }
    if (isProfileHardBlocked(profile)) {
      sendToClient(ws, {
        type: 'user:blocked',
        username: profile.name,
        isBlocked: true,
        suspendedUntil: profile.suspendedUntil ?? null,
      });
      return false;
    }
    if (session.isGuest) {
      const pendingTimer = guestCleanupTimers.get(profile.senderId);
      if (pendingTimer) {
        clearTimeout(pendingTimer);
        guestCleanupTimers.delete(profile.senderId);
      }
    }
    ws.isAuthenticated = true;
    ws.isGuest = Boolean(session.isGuest);
    ws.tokenHash = session.tokenHash;
    ws.senderId = profile.senderId;
    ws.senderName = profile.name;
    profile.lastSeenAt = Date.now();
    if (!session.isGuest) {
      schedulePersistUsers();
    } else {
      broadcastEvent({type: 'guest:status', name: profile.name, isGuest: true});
    }

    const guestLimits = session.isGuest ? buildGuestLimitsStatus(ws.clientIp) : undefined;
    const myLower = profile.name.trim().toLowerCase();

    sendToClient(ws, {
      type: 'auth:ok',
      senderId: profile.senderId,
      senderName: profile.name,
      avatarUrl: profile.avatarUrl,
      bio: session.isGuest ? null : (profile.bio ?? null),
      verifiedColor: getUserBadgeColor(profile.name, profile),
      blockedUsers: profile.blockedUsers ?? [],
      blockedByUsers: getBlockedByUsers(myLower),
      hasPassword: session.isGuest ? false : Boolean(profile.passwordHash),
      email: session.isGuest ? null : (profile.email ?? profile.googleEmail ?? null),
      googleEmail: session.isGuest ? null : (profile.googleEmail ?? null),
      isGuest: Boolean(session.isGuest),
      isTester: session.isGuest ? false : Boolean(profile.isTester),
      ...(guestLimits ? {guestLimits} : {}),
    });

    sendToClient(ws, {
      type: 'init',
      connectionId: ws.connectionId,
      messages: getMessagesForUser(profile.name),
      chats: getChatsForUser(profile.name),
      profiles: getProfilesMap(),
      bios: getBiosMap(),
      verifiedBadges: getVerifiedBadgesMap(),
      guestUsers: getGuestUsersArray(),
      calls: getCallsForUser(profile.name),
      onlineCount: getAuthenticatedOnlineCount(),
      syncSeq: syncState.syncSeq,
      deletedMessageIds: getDeletedMessageIdsList(),
      deletedChatIds: getDeletedChatIdsList(),
      ...(guestLimits ? {guestLimits} : {}),
    });

    broadcastPresence();
    return true;
  };

  if (!ws.upgradeCookieToken || !authenticateWithToken(ws.upgradeCookieToken)) {
    sendToClient(ws, {type: 'auth:required'});
  }

  ws.on('pong', () => {
    ws.isAlive = true;
    ws.missedHeartbeats = 0;
  });

  ws.on('message', (data) => {
    const nowMs = Date.now();
    ws.isAlive = true;
    ws.missedHeartbeats = 0;

    if (!ws.wsRateWindowStart || nowMs - ws.wsRateWindowStart >= 5000) {
      ws.wsRateWindowStart = nowMs;
      ws.wsRateCount = 1;
    } else {
      ws.wsRateCount = (ws.wsRateCount ?? 0) + 1;
      if (ws.wsRateCount > 240) {
        return;
      }
    }

    let parsed: ClientWsEvent | null = null;
    try {
      parsed = JSON.parse(data.toString()) as ClientWsEvent;
    } catch {
      return;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return;
    }
    sanitizePrototypeKeys(parsed);

    if (parsed.type === 'ping') {
      sendToClient(ws, {
        type: 'pong',
        syncSeq: syncState.syncSeq,
        onlineCount: getAuthenticatedOnlineCount(),
        serverTime: Date.now(),
      });
      return;
    }

    if (parsed.type === 'auth:session') {
      if (typeof parsed.token === 'string' && parsed.token.trim()) {
        const incomingHash = hashSessionToken(parsed.token.trim());
        if (ws.isAuthenticated && ws.tokenHash === incomingHash) {
          const existingSession = getValidSession(parsed.token.trim());
          const existingProfile = existingSession ? getSessionUserProfile(existingSession) : undefined;
          if (existingProfile && !isProfileHardBlocked(existingProfile)) {
            return;
          }
        }
      }
      if (!authenticateWithToken(parsed.token)) {
        sendToClient(ws, {type: 'auth:required', message: 'Sessie verlopen.'});
      }
      return;
    }

    if (parsed.type === 'auth:logout') {
      const wasGuest = Boolean(ws.isGuest);
      const logoutSenderId = ws.senderId;
      clearSocketTyping(ws);
      removeConnectionFromCalls(ws.connectionId);
      ws.isAuthenticated = false;
      ws.isGuest = undefined;
      ws.tokenHash = undefined;
      ws.senderId = undefined;
      ws.senderName = undefined;
      if (wasGuest && logoutSenderId) {
        cleanupGuestBySenderId(logoutSenderId);
      }
      broadcastPresence();
      return;
    }

    if (!ws.isAuthenticated || !ws.senderName || !ws.senderId) {
      sendToClient(ws, {type: 'auth:required'});
      return;
    }

    const myName = ws.senderName;
    const myLower = myName.trim().toLowerCase();
    const myProfile = ws.isGuest ? guestProfiles.get(myLower) : userProfiles[myLower];
    if (!myProfile || isProfileHardBlocked(myProfile)) {
      sendToClient(ws, {
        type: 'user:blocked',
        username: myProfile?.name || myName,
        isBlocked: true,
        suspendedUntil: myProfile?.suspendedUntil ?? null,
      });
      ws.isAuthenticated = false;
      return;
    }

    if (parsed.type === 'sync:request') {
      const snapshot = buildSyncSnapshotForUser(myProfile, ws.clientIp);
      sendToClient(ws, {
        type: 'chats:sync',
        connectionId: ws.connectionId,
        chats: snapshot.chats,
        messages: snapshot.messages,
        profiles: snapshot.profiles,
        verifiedBadges: snapshot.verifiedBadges,
        guestUsers: snapshot.guestUsers,
        blockedUsers: snapshot.blockedUsers,
        blockedByUsers: snapshot.blockedByUsers,
        calls: snapshot.calls,
        onlineCount: snapshot.onlineCount,
        syncSeq: snapshot.syncSeq,
        deletedMessageIds: snapshot.deletedMessageIds,
        deletedChatIds: snapshot.deletedChatIds,
      });
      return;
    }

    if (parsed.type === 'message:send') {
      const clientMessageId =
        typeof parsed.id === 'string' && parsed.id.trim().length > 0 && parsed.id.trim().length <= 64
          ? parsed.id.trim()
          : crypto.randomUUID();
      const result = createChatMessageMutation({
        myProfile,
        isGuest: Boolean(ws.isGuest),
        clientIp: ws.clientIp,
        chatId: parsed.chatId || 'public',
        id: clientMessageId,
        text: parsed.text,
        attachments: parsed.attachments,
        originSocket: ws,
      });
      if (!result.ok) {
        if (result.alreadyDeleted) {
          sendToClient(ws, {
            type: 'message:deleted',
            messageId: clientMessageId,
            hard: true,
            syncSeq: syncState.syncSeq,
          });
          return;
        }
        if (result.rejected) {
          sendToClient(ws, {
            type: 'message:rejected',
            messageId: clientMessageId,
            error: result.error,
            ...(result.guestLimits ? {guestLimits: result.guestLimits} : {}),
          });
        }
        sendToClient(ws, {type: 'error', message: result.error});
        return;
      }
      sendToClient(ws, {
        type: 'message:ack',
        message: result.message,
        clientId: clientMessageId,
        ...(result.duplicate ? {duplicate: true} : {}),
        syncSeq: result.syncSeq,
      });
      return;
    }

    if (parsed.type === 'typing:set') {
      const targetChatId = typeof parsed.chatId === 'string' ? parsed.chatId : 'public';
      const chat = chats.find((c) => c.id === targetChatId);
      if (!chat || !isUserInChat(chat, myLower) || getDirectChatFrozenInfo(chat).isFrozen) {
        return;
      }
      if (parsed.isTyping) {
        if (ws.typingChatId && ws.typingChatId !== chat.id) {
          clearSocketTyping(ws);
        }
        ws.typingChatId = chat.id;
        broadcastChatScopedEvent(
          chat,
          {type: 'typing:update', chatId: chat.id, senderName: myName, isTyping: true},
          myName,
        );
      } else if (ws.typingChatId === chat.id) {
        clearSocketTyping(ws);
      }
      return;
    }

    if (parsed.type === 'message:edit') {
      const result = editChatMessageMutation({
        myProfile,
        isGuest: Boolean(ws.isGuest),
        messageId: parsed.messageId,
        text: parsed.text,
        attachments: parsed.attachments,
      });
      if (!result.ok) {
        sendToClient(ws, {
          type: 'message:op-rejected',
          op: 'edit',
          messageId: parsed.messageId,
          error: result.error,
          syncSeq: syncState.syncSeq,
        });
        sendToClient(ws, {type: 'error', message: result.error});
      }
      return;
    }

    if (parsed.type === 'message:delete') {
      const result = deleteChatMessageMutation({
        myProfile,
        isGuest: Boolean(ws.isGuest),
        messageId: parsed.messageId,
      });
      if (!result.ok) {
        sendToClient(ws, {
          type: 'message:op-rejected',
          op: 'delete',
          messageId: parsed.messageId,
          error: result.error,
          syncSeq: syncState.syncSeq,
        });
        sendToClient(ws, {type: 'error', message: result.error});
        return;
      }
      // Guarantee the requesting socket always receives confirmation/convergence
      sendToClient(ws, {
        type: 'message:deleted',
        messageId: result.messageId,
        ...(result.chatId ? {chatId: result.chatId} : {}),
        ...(result.hard ? {hard: true} : {deletedKind: result.deletedKind, deletedBy: result.deletedBy}),
        syncSeq: result.syncSeq,
      });
      return;
    }

    if (parsed.type === 'message:react') {
      if (typeof parsed.messageId !== 'string' || typeof parsed.emoji !== 'string') {
        return;
      }
      toggleMessageReactionMutation({
        myProfile,
        messageId: parsed.messageId,
        emoji: parsed.emoji,
      });
      return;
    }

    if (parsed.type === 'chat:read') {
      const chat = chats.find((c) => c.id === parsed.chatId);
      if (!chat || !isUserInChat(chat, myLower)) {
        return;
      }
      const readAt = typeof parsed.readAt === 'number' && Number.isFinite(parsed.readAt)
        ? Math.min(parsed.readAt, Date.now() + 60000)
        : Date.now();
      chat.readBy = {
        ...(chat.readBy ?? {}),
        [myLower]: Math.max(chat.readBy?.[myLower] ?? 0, readAt),
      };
      if (!chat.isGuest && !ws.isGuest) {
        schedulePersistChats();
      }
      broadcastChatScopedEvent(chat, {
        type: 'chat:read',
        chatId: chat.id,
        readerName: myName,
        readAt: chat.readBy[myLower],
      });
      return;
    }

    if (parsed.type === 'call:join') {
      const chat = promoteDraftChatIfNeeded(parsed.chatId);
      if (!chat || !isUserInChat(chat, myLower)) {
        return;
      }
      if (getDirectChatFrozenInfo(chat).isFrozen) {
        sendToClient(ws, {
          type: 'error',
          message: 'Deze chat is bevroren omdat een van jullie de ander heeft geblokkeerd.',
        });
        return;
      }
      const now = Date.now();
      if (ws.isGuest) {
        const liveCallMs = getLiveGuestCallMsUsed(ws.clientIp, now);
        if (liveCallMs >= GUEST_MAX_CALL_MS_PER_DAY) {
          const limits = buildGuestLimitsStatus(ws.clientIp, now);
          const msg =
            'Dagelijkse bellimiet van 1 minuut bereikt zonder account. Log in om onbeperkt te bellen.';
          sendToClient(ws, {type: 'guest:limits', guestLimits: limits});
          sendToClient(ws, {
            type: 'call:limit-reached',
            chatId: chat.id,
            message: msg,
            guestLimits: limits,
          });
          sendToClient(ws, {type: 'error', message: msg});
          return;
        }
      }

      let room = activeCalls.get(chat.id);
      if (room) {
        // Swap out any disconnected/grace-pending entry belonging to the same user reconnecting
        for (const [existingConnId, existingPart] of Array.from(room.participants.entries())) {
          if (existingConnId === ws.connectionId || existingPart.senderId !== myProfile.senderId) {
            continue;
          }
          const existingSocket = findSocketByConnectionId(existingConnId);
          if (
            pendingCallGraceTimers.has(existingConnId) ||
            !existingSocket ||
            existingSocket.readyState !== WebSocket.OPEN
          ) {
            cancelCallReconnectGrace(existingConnId);
            room.participants.delete(existingConnId);
          }
        }

        if (!room.participants.has(ws.connectionId) && room.participants.size >= MAX_CALL_PARTICIPANTS) {
          const fullMessage = `Dit gesprek zit vol (maximaal ${MAX_CALL_PARTICIPANTS} deelnemers tegelijk).`;
          sendToClient(ws, {
            type: 'call:join-rejected',
            chatId: chat.id,
            reason: 'room-full',
            maxParticipants: MAX_CALL_PARTICIPANTS,
            message: fullMessage,
          });
          sendToClient(ws, {type: 'error', message: fullMessage});
          return;
        }
      }

      if (!room) {
        const callMessageId = crypto.randomUUID();
        room = {
          chatId: chat.id,
          startedBy: myName,
          startedAt: now,
          callMessageId,
          hasVideoEver: Boolean(parsed.videoEnabled || parsed.screenEnabled),
          uniqueJoinerNames: new Set([myName]),
          participants: new Map(),
        };
        activeCalls.set(chat.id, room);

        const isGuestCall = Boolean(ws.isGuest || chat.isGuest);
        const callMessage: ChatMessage = {
          id: callMessageId,
          clientId: callMessageId,
          chatId: chat.id,
          senderId: myProfile.senderId,
          senderName: myName,
          ...(ws.isGuest ? {senderGuest: true} : {}),
          ...(isGuestCall ? {isGuest: true} : {}),
          text: '',
          attachments: [],
          createdAt: now,
          callEvent: {
            initiatorName: myName,
            ...(ws.isGuest ? {initiatorGuest: true} : {}),
            startedAt: now,
            status: 'ongoing',
            hasVideo: Boolean(parsed.videoEnabled || parsed.screenEnabled),
            participantNames: [myName],
          },
        };
        messages.push(callMessage);
        enforceMessageRetention(chat.id);
        chat.lastMessageAt = now;
        const callSeq = nextSyncSeq();
        if (!isGuestCall) {
          persistMessagesNow();
          persistSyncStateNow();
        }
        if (!chat.isGuest && !ws.isGuest) {
          persistChatsNow();
        }
        broadcastChatScopedEvent(chat, {type: 'message:new', message: callMessage, syncSeq: callSeq});

        const chatTitle = getChatTitleForNotification(chat, myName);
        const isGroup =
          chat.type === 'public' ||
          (chat.participantNames?.length ?? 0) > 2 ||
          Boolean(chat.hasCustomName);
        broadcastEvent(
          {
            type: 'call:incoming',
            chatId: chat.id,
            callerConnectionId: ws.connectionId,
            callerName: myName,
            ...(ws.isGuest ? {callerGuest: true} : {}),
            chatTitle,
            isGroup,
            startedAt: now,
          },
          (client) =>
            canClientSeeChat(client, chat) &&
            client.connectionId !== ws.connectionId &&
            !hasViewerBlockedSender(client.senderName, myName),
        );
      } else {
        room.uniqueJoinerNames.add(myName);
        if (parsed.videoEnabled || parsed.screenEnabled) {
          room.hasVideoEver = true;
        }
        const callMsg = messages.find((m) => m.id === room!.callMessageId);
        if (callMsg?.callEvent) {
          callMsg.callEvent.hasVideo = room.hasVideoEver;
          callMsg.callEvent.participantNames = Array.from(room.uniqueJoinerNames);
          if (!callMsg.isGuest) {
            persistMessagesNow();
          }
          broadcastChatScopedEvent(chat, {
            type: 'message:call-updated',
            message: callMsg,
            syncSeq: syncState.syncSeq,
          });
        }
      }

      cancelCallReconnectGrace(ws.connectionId);
      room.participants.set(ws.connectionId, {
        connectionId: ws.connectionId,
        senderId: myProfile.senderId,
        senderName: myName,
        ...(ws.isGuest ? {isGuest: true} : {}),
        avatarUrl: myProfile.avatarUrl,
        audioEnabled: Boolean(parsed.audioEnabled),
        videoEnabled: Boolean(parsed.videoEnabled),
        screenEnabled: Boolean(parsed.screenEnabled),
        joinedAt: now,
      });

      if (ws.isGuest) {
        if (typeof ws.activeCallJoinedAt !== 'number') {
          ws.activeCallJoinedAt = now;
          ws.activeCallDate = getAmsterdamDateKey(now);
        }
        rescheduleGuestCallLimitTimer(ws.clientIp);
        broadcastGuestLimitsForIp(ws.clientIp);
      }

      broadcastChatScopedEvent(chat, {
        type: 'call:state',
        chatId: chat.id,
        call: toPublicCallRoom(room),
      });
      return;
    }

    if (parsed.type === 'call:leave') {
      removeConnectionFromCalls(ws.connectionId, 'ended');
      return;
    }

    if (parsed.type === 'call:decline') {
      const room = activeCalls.get(parsed.chatId);
      const chat = chats.find((c) => c.id === parsed.chatId) ?? DEFAULT_PUBLIC_CHAT;
      if (!room || !isUserInChat(chat, myLower)) {
        return;
      }
      broadcastChatScopedEvent(chat, {
        type: 'call:declined',
        chatId: chat.id,
        declinedBy: myName,
      });
      const isOneOnOnePrivate =
        chat.type === 'private' &&
        !chat.hasCustomName &&
        (chat.participantNames?.length ?? 0) <= 2;
      if (isOneOnOnePrivate && room.participants.size === 1) {
        const onlyConnId = Array.from(room.participants.keys())[0];
        const onlyParticipant = onlyConnId ? room.participants.get(onlyConnId) : undefined;
        if (onlyConnId && onlyParticipant && onlyParticipant.senderName.trim().toLowerCase() !== myLower) {
          removeConnectionFromCalls(onlyConnId, 'declined');
        }
      }
      return;
    }

    if (parsed.type === 'call:media-state') {
      const room = activeCalls.get(parsed.chatId);
      if (!room) {
        return;
      }
      const part = room.participants.get(ws.connectionId);
      if (!part) {
        return;
      }
      part.audioEnabled = Boolean(parsed.audioEnabled);
      part.videoEnabled = Boolean(parsed.videoEnabled);
      part.screenEnabled = Boolean(parsed.screenEnabled);
      if (part.videoEnabled || part.screenEnabled) {
        room.hasVideoEver = true;
      }
      const chat = chats.find((c) => c.id === room.chatId) ?? DEFAULT_PUBLIC_CHAT;
      broadcastChatScopedEvent(chat, {
        type: 'call:state',
        chatId: room.chatId,
        call: toPublicCallRoom(room),
      });
      return;
    }

    if (parsed.type === 'call:signal') {
      const room = activeCalls.get(parsed.chatId);
      if (!room || !room.participants.has(ws.connectionId)) {
        return;
      }
      if (!room.participants.has(parsed.targetConnectionId)) {
        return;
      }
      const sig = parsed.signal as unknown as {
        type?: unknown;
        sdp?: {type?: unknown; sdp?: unknown} | null;
        candidate?: {candidate?: unknown} | null;
      } | null | undefined;
      if (!sig || typeof sig !== 'object') {
        return;
      }
      const sigType = sig.type;
      if (sigType === 'offer' || sigType === 'answer') {
        const sdpObj = sig.sdp;
        if (
          !sdpObj ||
          typeof sdpObj !== 'object' ||
          typeof sdpObj.type !== 'string' ||
          typeof sdpObj.sdp !== 'string' ||
          sdpObj.sdp.length > 65_536
        ) {
          return;
        }
      } else if (sigType === 'ice') {
        const candObj = sig.candidate;
        if (
          !candObj ||
          typeof candObj !== 'object' ||
          typeof candObj.candidate !== 'string' ||
          candObj.candidate.length > 4_096
        ) {
          return;
        }
      } else {
        return;
      }
      const targetSocket = findSocketByConnectionId(parsed.targetConnectionId);
      if (targetSocket && targetSocket.readyState === WebSocket.OPEN) {
        sendToClient(targetSocket, {
          type: 'call:signal',
          chatId: room.chatId,
          fromConnectionId: ws.connectionId,
          signal: parsed.signal,
        });
      }
      return;
    }

    if (parsed.type === 'call:sticker') {
      const room = activeCalls.get(parsed.chatId);
      if (!room || !room.participants.has(ws.connectionId)) {
        return;
      }
      const roomChat = chats.find((c) => c.id === room.chatId);
      if (getDirectChatFrozenInfo(roomChat).isFrozen) {
        return;
      }
      const rawUrl = typeof parsed.stickerUrl === 'string' ? parsed.stickerUrl.trim() : '';
      if (!/^\/uploads\/[a-zA-Z0-9._-]+$/.test(rawUrl)) {
        return;
      }
      const stickerId =
        typeof parsed.stickerId === 'string' ? parsed.stickerId.trim().slice(0, 100) : '';
      const stickerName =
        typeof parsed.stickerName === 'string' ? parsed.stickerName.trim().slice(0, 60) : 'Sticker';
      const reaction = {
        id: crypto.randomUUID(),
        chatId: room.chatId,
        connectionId: ws.connectionId,
        senderName: myName,
        ...(ws.isGuest ? {senderGuest: true} : {}),
        stickerId: stickerId || crypto.randomUUID(),
        stickerUrl: rawUrl,
        stickerName: stickerName || 'Sticker',
        createdAt: Date.now(),
      };
      for (const client of wss.clients) {
        const aliveClient = client as AliveWebSocket;
        if (
          aliveClient.readyState === WebSocket.OPEN &&
          aliveClient.connectionId !== ws.connectionId &&
          room.participants.has(aliveClient.connectionId) &&
          !hasViewerBlockedSender(aliveClient.senderName, myName)
        ) {
          sendToClient(aliveClient, {
            type: 'call:sticker',
            chatId: room.chatId,
            reaction,
          });
        }
      }
    }
  });

  ws.on('close', () => {
    clearSocketTyping(ws);
    scheduleCallReconnectGrace(ws);
    if (ws.isGuest && ws.senderId) {
      const closingSenderId = ws.senderId;
      let hasRemainingConnection = false;
      for (const client of wss.clients) {
        const aliveClient = client as AliveWebSocket;
        if (
          aliveClient !== ws &&
          aliveClient.readyState === WebSocket.OPEN &&
          aliveClient.isAuthenticated &&
          aliveClient.senderId === closingSenderId
        ) {
          hasRemainingConnection = true;
          break;
        }
      }
      if (!hasRemainingConnection && !guestCleanupTimers.has(closingSenderId)) {
        const timer = setTimeout(() => {
          cleanupGuestBySenderId(closingSenderId);
        }, 5 * 60 * 1000);
        guestCleanupTimers.set(closingSenderId, timer);
      }
    }
    broadcastPresence();
  });
});

const heartbeatInterval = setInterval(() => {
  for (const client of wss.clients) {
    const aliveClient = client as AliveWebSocket;
    if (!aliveClient.isAlive) {
      const missed = (aliveClient.missedHeartbeats ?? 0) + 1;
      aliveClient.missedHeartbeats = missed;
      if (missed >= 3) {
        aliveClient.terminate();
        continue;
      }
    } else {
      aliveClient.missedHeartbeats = 0;
    }
    aliveClient.isAlive = false;
    try {
      aliveClient.ping();
    } catch {
      // Ignore ping error on closing sockets
    }
  }
}, 30000);

wss.on('close', () => {
  clearInterval(heartbeatInterval);
});

async function startServer() {
  if (!IS_PROD) {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {middlewareMode: true},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

void startServer();
