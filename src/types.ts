export type AttachmentKind =
  | 'image'
  | 'video'
  | 'audio'
  | 'model3d'
  | 'document'
  | 'spreadsheet'
  | 'presentation'
  | 'code'
  | 'archive'
  | 'font'
  | 'file';

export type DeletedMessageKind = 'text' | 'image' | 'video' | 'audio' | 'file';

export interface MediaAttachment {
  id: string;
  url: string;
  kind: AttachmentKind;
  mimeType: string;
  fileName: string;
  size: number;
  isSticker?: boolean;
}

export interface UserSticker {
  id: string;
  url: string;
  name: string;
  size: number;
  createdAt: number;
}

export interface QueuedMedia {
  localId: string;
  file: File;
  previewUrl: string;
  kind: AttachmentKind;
  status: 'uploading' | 'ready' | 'error';
  progress: number;
  attachment?: MediaAttachment;
  error?: string;
}

export type BadgeColor =
  | 'blue'
  | 'red'
  | 'emerald'
  | 'amber'
  | 'purple'
  | 'pink'
  | 'cyan'
  | 'white';

export interface StoredReport {
  id: string;
  reporterUid?: string;
  reporterName: string;
  targetUid?: string;
  targetName: string;
  reason: string;
  createdAt: number;
  isGuest?: boolean;
}

export interface UnblockRequest {
  id: string;
  username: string;
  explanation: string;
  createdAt: number;
  status: 'pending' | 'approved' | 'rejected';
  resolvedAt?: number;
  resolvedBy?: string;
}

export interface AdminUserRecord {
  uid?: string;
  name: string;
  avatarUrl?: string;
  online: boolean;
  verifiedColor: BadgeColor | null;
  isBlocked: boolean;
  suspendedUntil?: number | null;
  isBuiltInVerified: boolean;
  isGuest?: boolean;
}

export interface UserSummary {
  uid?: string;
  name: string;
  avatarUrl?: string;
  bio?: string;
  online: boolean;
  verifiedColor?: BadgeColor | null;
  isGuest?: boolean;
}

export interface ChatConversation {
  id: string;
  name: string;
  hasCustomName?: boolean;
  avatarUrl?: string;
  type: 'public' | 'private';
  creatorUid?: string;
  participants?: string[];
  participantUids?: string[];
  participantNames?: string[];
  guestParticipants?: string[];
  isGuest?: boolean;
  readBy?: Record<string, number>;
  lastMessageAt?: number;
  createdAt: number;
}

export interface CallLogEvent {
  initiatorName: string;
  initiatorGuest?: boolean;
  startedAt: number;
  endedAt?: number;
  status: 'ongoing' | 'ended' | 'missed' | 'declined';
  hasVideo: boolean;
  participantNames: string[];
}

export interface ChatMessage {
  id: string;
  clientId: string;
  chatId?: string;
  senderUid?: string;
  senderId: string;
  senderName: string;
  senderGuest?: boolean;
  isGuest?: boolean;
  text: string;
  attachments: MediaAttachment[];
  createdAt: number;
  editedAt?: number;
  deletedKind?: DeletedMessageKind;
  deletedBy?: string;
  callEvent?: CallLogEvent;
  reactions?: Record<string, string[]>;
}

export interface CallParticipant {
  connectionId: string;
  senderId: string;
  senderName: string;
  avatarUrl?: string;
  isGuest?: boolean;
  audioEnabled: boolean;
  videoEnabled: boolean;
  screenEnabled?: boolean;
  joinedAt: number;
}

export interface ActiveCallRoom {
  chatId: string;
  startedBy: string;
  startedAt: number;
  participants: CallParticipant[];
}

export interface CallSignalPayload {
  type: 'offer' | 'answer' | 'ice';
  sdp?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
}

export interface CallStickerReaction {
  id: string;
  chatId: string;
  connectionId: string;
  senderName: string;
  senderGuest?: boolean;
  stickerId: string;
  stickerUrl: string;
  stickerName: string;
  createdAt: number;
}

export interface GuestLimitsStatus {
  date: string;
  messagesUsed: number;
  maxMessages: number;
  callSecondsUsed: number;
  maxCallSeconds: number;
  aiImagesUsed: number;
  maxAiImages: number;
  canSendMedia: boolean;
  canSendFiles: boolean;
  canSendAudio: boolean;
}

export type ServerWsEvent =
  | {
      type: 'init';
      connectionId: string;
      messages: ChatMessage[];
      chats: ChatConversation[];
      profiles: Record<string, string>;
      bios?: Record<string, string>;
      verifiedBadges?: Record<string, BadgeColor>;
      guestUsers?: string[];
      calls: ActiveCallRoom[];
      onlineCount: number;
      syncSeq?: number;
      deletedMessageIds?: string[];
      deletedChatIds?: string[];
      guestLimits?: GuestLimitsStatus;
    }
  | {
      type: 'auth:ok';
      senderId: string;
      senderName: string;
      avatarUrl?: string;
      bio?: string | null;
      verifiedColor?: BadgeColor | null;
      blockedUsers?: string[];
      blockedByUsers?: string[];
      hasPassword?: boolean;
      googleEmail?: string | null;
      email?: string | null;
      isGuest?: boolean;
      isTester?: boolean;
      guestLimits?: GuestLimitsStatus;
    }
  | {
      type: 'guest:limits';
      guestLimits: GuestLimitsStatus;
    }
  | {
      type: 'auth:required';
      message?: string;
    }
  | {
      type: 'chats:sync';
      connectionId?: string;
      chats: ChatConversation[];
      messages: ChatMessage[];
      profiles: Record<string, string>;
      bios?: Record<string, string>;
      verifiedBadges?: Record<string, BadgeColor>;
      guestUsers?: string[];
      blockedUsers?: string[];
      blockedByUsers?: string[];
      calls: ActiveCallRoom[];
      onlineCount?: number;
      syncSeq?: number;
      deletedMessageIds?: string[];
      deletedChatIds?: string[];
    }
  | {
      type: 'chat:new';
      chat: ChatConversation;
    }
  | {
      type: 'chat:updated';
      chat: ChatConversation;
    }
  | {
      type: 'chat:deleted';
      chatId: string;
      syncSeq?: number;
    }
  | {
      type: 'chat:read';
      chatId: string;
      readerName: string;
      readAt: number;
    }
  | {
      type: 'profile:updated';
      name: string;
      avatarUrl: string | null;
      bio?: string | null;
    }
  | {
      type: 'profile:renamed';
      oldName: string;
      newName: string;
      avatarUrl: string | null;
      bio?: string | null;
      verifiedColor?: BadgeColor | null;
      isGuest?: boolean;
    }
  | {
      type: 'profile:verified';
      name: string;
      badgeColor: BadgeColor | null;
    }
  | {
      type: 'guest:status';
      name: string;
      isGuest: boolean;
    }
  | {
      type: 'user:deleted';
      username: string;
    }
  | {
      type: 'user:blocked';
      username: string;
      isBlocked: boolean;
      suspendedUntil?: number | null;
    }
  | {
      type: 'user:personal-block';
      targetName: string;
      blocked: boolean;
    }
  | {
      type: 'user:blocked-by';
      byName: string;
      blocked: boolean;
    }
  | {
      type: 'report:new';
      report: StoredReport;
    }
  | {
      type: 'unblock-request:new';
      request: UnblockRequest;
    }
  | {
      type: 'message:new';
      message: ChatMessage;
      syncSeq?: number;
    }
  | {
      type: 'message:ack';
      message: ChatMessage;
      clientId: string;
      duplicate?: boolean;
      syncSeq?: number;
    }
  | {
      type: 'message:call-updated';
      message: ChatMessage;
      syncSeq?: number;
    }
  | {
      type: 'message:edited';
      messageId: string;
      chatId: string;
      text: string;
      attachments: MediaAttachment[];
      editedAt: number;
      syncSeq?: number;
    }
  | {
      type: 'message:reaction-updated';
      messageId: string;
      chatId: string;
      reactions: Record<string, string[]>;
      syncSeq?: number;
    }
  | {
      type: 'message:deleted';
      messageId: string;
      chatId?: string;
      deletedKind?: DeletedMessageKind;
      deletedBy?: string;
      hard?: boolean;
      syncSeq?: number;
    }
  | {
      type: 'message:op-rejected';
      op: 'edit' | 'delete';
      messageId: string;
      error: string;
      syncSeq?: number;
    }
  | {
      type: 'message:rejected';
      messageId: string;
      error: string;
      guestLimits?: GuestLimitsStatus;
    }
  | {
      type: 'call:limit-reached';
      chatId: string;
      message: string;
      guestLimits: GuestLimitsStatus;
    }
  | {
      type: 'identity:ok';
      senderName: string;
    }
  | {
      type: 'identity:rejected';
      requestedName: string;
      senderName: string;
      message: string;
    }
  | {
      type: 'presence';
      onlineCount: number;
    }
  | {
      type: 'call:state';
      chatId: string;
      call: ActiveCallRoom | null;
    }
  | {
      type: 'call:incoming';
      chatId: string;
      callerConnectionId: string;
      callerName: string;
      callerGuest?: boolean;
      chatTitle: string;
      isGroup: boolean;
      startedAt: number;
    }
  | {
      type: 'call:declined';
      chatId: string;
      declinedBy: string;
    }
  | {
      type: 'call:join-rejected';
      chatId: string;
      reason?: 'room-full' | 'frozen' | 'blocked';
      maxParticipants?: number;
      message: string;
    }
  | {
      type: 'call:signal';
      chatId: string;
      fromConnectionId: string;
      signal: CallSignalPayload;
    }
  | {
      type: 'call:sticker';
      chatId: string;
      reaction: CallStickerReaction;
    }
  | {
      type: 'typing:update';
      chatId: string;
      senderName: string;
      isTyping: boolean;
    }
  | {
      type: 'sticker:added';
      sticker: UserSticker;
    }
  | {
      type: 'sticker:deleted';
      stickerId: string;
    }
  | {
      type: 'pong';
      syncSeq: number;
      onlineCount: number;
      serverTime: number;
    }
  | {
      type: 'error';
      message: string;
    };

export interface GoogleImageResult {
  id: string;
  fullUrl: string;
  thumbUrl: string;
  title: string;
  source: string;
  width?: number;
  height?: number;
}

export type ClientWsEvent =
  | {
      type: 'auth:firebase';
      token: string;
      username?: string;
      senderId?: string;
      avatarUrl?: string;
    }
  | {
      type: 'auth:session';
      token: string;
    }
  | {
      type: 'auth:logout';
    }
  | {
      type: 'identity:set';
      senderId: string;
      senderName: string;
    }
  | {
      type: 'message:send';
      id: string;
      chatId?: string;
      senderId: string;
      senderName: string;
      text: string;
      attachments: MediaAttachment[];
    }
  | {
      type: 'message:edit';
      messageId: string;
      senderId: string;
      text: string;
      attachments?: MediaAttachment[];
    }
  | {
      type: 'message:delete';
      messageId: string;
      senderId: string;
    }
  | {
      type: 'message:react';
      messageId: string;
      emoji: string;
    }
  | {
      type: 'call:join';
      chatId: string;
      audioEnabled: boolean;
      videoEnabled: boolean;
      screenEnabled?: boolean;
      chatTitle?: string;
      chatType?: 'public' | 'private';
      participantUids?: string[];
    }
  | {
      type: 'call:leave';
      chatId: string;
    }
  | {
      type: 'call:media-state';
      chatId: string;
      audioEnabled: boolean;
      videoEnabled: boolean;
      screenEnabled?: boolean;
    }
  | {
      type: 'call:signal';
      chatId: string;
      targetConnectionId: string;
      signal: CallSignalPayload;
    }
  | {
      type: 'call:decline';
      chatId: string;
    }
  | {
      type: 'call:sticker';
      chatId: string;
      stickerId: string;
      stickerUrl: string;
      stickerName: string;
    }
  | {
      type: 'chat:read';
      chatId: string;
      readAt: number;
    }
  | {
      type: 'typing:set';
      chatId: string;
      isTyping: boolean;
    }
  | {
      type: 'sync:request';
    }
  | {
      type: 'ping';
    };

export interface FlightRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface SendFlightAttachmentPreview {
  id: string;
  kind: AttachmentKind;
  previewUrl: string;
  fileName: string;
  mimeType: string;
  isSticker?: boolean;
}

export interface SendFlightOrigin {
  originRect: FlightRect;
  textOriginRect?: FlightRect | null;
  mediaOriginRect?: FlightRect | null;
}

export interface ActiveSendFlight {
  messageId: string;
  text: string;
  attachments: SendFlightAttachmentPreview[];
  originRect: FlightRect;
  textOriginRect?: FlightRect | null;
  mediaOriginRect?: FlightRect | null;
  targetRect: FlightRect | null;
  createdAt: number;
}
