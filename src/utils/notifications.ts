import {useCallback, useEffect, useState} from 'react';
import type {ChatMessage} from '../types.ts';
import {tr} from '../i18n/index.tsx';

const NOTIF_ENABLED_KEY = 'talk_notifications_enabled';
const NOTIF_ASKED_KEY = 'talk_notifications_asked';
export const PUBLIC_CHAT_NOTIF_KEY = 'opentalk_public_chat_notifications';
export const PUBLIC_CHAT_NOTIF_EVENT = 'opentalk-public-chat-notifications-change';

export type BrowserNotificationPermission = NotificationPermission | 'unsupported';

export interface NotificationState {
  supported: boolean;
  permission: BrowserNotificationPermission;
  enabled: boolean;
}

export function isNotificationSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function hasAskedNotificationPermission(): boolean {
  try {
    return localStorage.getItem(NOTIF_ASKED_KEY) === '1';
  } catch {
    return false;
  }
}

function getStoredEnabledPreference(): boolean {
  try {
    return localStorage.getItem(NOTIF_ENABLED_KEY) !== '0';
  } catch {
    return true;
  }
}

export function setStoredEnabledPreference(enabled: boolean): void {
  try {
    localStorage.setItem(NOTIF_ENABLED_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore storage failures
  }
}

export function isPublicChatNotificationsEnabled(): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  try {
    return window.localStorage.getItem(PUBLIC_CHAT_NOTIF_KEY) === '1';
  } catch {
    return false;
  }
}

export function setPublicChatNotificationsEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(PUBLIC_CHAT_NOTIF_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore storage failures
  }
  window.dispatchEvent(new CustomEvent(PUBLIC_CHAT_NOTIF_EVENT, {detail: enabled}));
}

export function usePublicChatNotifications(): [boolean, (next: boolean) => void] {
  const [enabled, setEnabledState] = useState<boolean>(() => isPublicChatNotificationsEnabled());

  useEffect(() => {
    const handleCustom = () => {
      setEnabledState(isPublicChatNotificationsEnabled());
    };
    const handleStorage = (e: StorageEvent) => {
      if (e.key === PUBLIC_CHAT_NOTIF_KEY) {
        setEnabledState(e.newValue === '1');
      }
    };
    window.addEventListener(PUBLIC_CHAT_NOTIF_EVENT, handleCustom);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(PUBLIC_CHAT_NOTIF_EVENT, handleCustom);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  const update = useCallback((next: boolean) => {
    setPublicChatNotificationsEnabled(next);
  }, []);

  return [enabled, update];
}

function markAskedNotificationPermission(): void {
  try {
    localStorage.setItem(NOTIF_ASKED_KEY, '1');
  } catch {
    // Ignore storage failures
  }
}

export function getNotificationState(): NotificationState {
  if (!isNotificationSupported()) {
    return {
      supported: false,
      permission: 'unsupported',
      enabled: false,
    };
  }
  const permission = Notification.permission;
  const enabled = permission === 'granted' && getStoredEnabledPreference();
  return {
    supported: true,
    permission,
    enabled,
  };
}

export async function requestNotificationPermission(): Promise<BrowserNotificationPermission> {
  if (!isNotificationSupported()) {
    return 'unsupported';
  }
  markAskedNotificationPermission();
  if (Notification.permission === 'granted') {
    setStoredEnabledPreference(true);
    return 'granted';
  }
  if (Notification.permission === 'denied') {
    return 'denied';
  }
  try {
    const result = await Notification.requestPermission();
    if (result === 'granted') {
      setStoredEnabledPreference(true);
    }
    return result;
  } catch {
    return Notification.permission;
  }
}

export function formatMessageNotificationBody(message: ChatMessage): string {
  if (message.callEvent) {
    return message.callEvent.hasVideo
      ? tr('Videogesprek gestart', 'Video call started')
      : tr('Spraakoproep gestart', 'Voice call started');
  }
  const trimmed = message.text.trim();
  if (trimmed.length > 0) {
    return trimmed.length > 140 ? `${trimmed.slice(0, 137)}...` : trimmed;
  }

  const count = message.attachments.length;
  if (count > 0) {
    const hasVideo = message.attachments.some((a) => a.kind === 'video');
    const hasImage = message.attachments.some((a) => a.kind === 'image');
    const hasAudio = message.attachments.some((a) => a.kind === 'audio');
    if (hasVideo && !hasImage && !hasAudio) {
      return count === 1
        ? tr('Video gestuurd', 'Sent a video')
        : tr(`${count} video's gestuurd`, `Sent ${count} videos`);
    }
    if (hasImage && !hasVideo && !hasAudio) {
      return count === 1
        ? tr('Foto gestuurd', 'Sent a photo')
        : tr(`${count} foto's gestuurd`, `Sent ${count} photos`);
    }
    if (hasAudio && !hasVideo && !hasImage) {
      return count === 1
        ? tr('Audiobericht gestuurd', 'Sent a voice message')
        : tr(`${count} audioberichten gestuurd`, `Sent ${count} voice messages`);
    }
    return count === 1
      ? tr('Bestand gestuurd', 'Sent a file')
      : tr(`${count} bestanden gestuurd`, `Sent ${count} files`);
  }

  return tr('Nieuw bericht', 'New message');
}

export interface BrowserNotificationOptions {
  chatTitle?: string;
  onClick?: () => void;
}

export function showMessageBrowserNotification(
  message: ChatMessage,
  options?: BrowserNotificationOptions,
): boolean {
  if (!isNotificationSupported()) {
    return false;
  }
  if (Notification.permission !== 'granted') {
    return false;
  }

  const rawSender = message.senderName?.trim() || 'Opentalk';
  const sender = message.senderGuest
    ? `${rawSender} (${tr('niet ingelogd', 'guest')})`
    : rawSender;
  const chatTitle = options?.chatTitle?.trim();
  const title =
    chatTitle && chatTitle.toLowerCase() !== rawSender.toLowerCase()
      ? `${sender} · ${chatTitle}`
      : sender;
  const body = formatMessageNotificationBody(message);

  try {
    const notification = new Notification(title, {
      body,
      tag: `talk-msg-${message.id}-${Date.now()}`,
      icon: '/favicon.ico',
    });

    notification.onclick = () => {
      try {
        window.focus();
      } catch {
        // Ignore focus errors in restricted frames
      }
      options?.onClick?.();
      notification.close();
    };

    window.setTimeout(() => {
      notification.close();
    }, 6500);

    return true;
  } catch {
    return false;
  }
}

export function showNotificationsEnabledConfirmation(): void {
  if (!isNotificationSupported() || Notification.permission !== 'granted') {
    return;
  }
  try {
    const notification = new Notification('Opentalk', {
      body: tr('Browsermeldingen staan aan.', 'Browser notifications are enabled.'),
      tag: 'talk-notifications-enabled',
      icon: '/favicon.ico',
    });
    notification.onclick = () => {
      try {
        window.focus();
      } catch {
        // Ignore
      }
      notification.close();
    };
    window.setTimeout(() => {
      notification.close();
    }, 4500);
  } catch {
    // Ignore errors when browser restricts Notification constructor
  }
}

export function showCallBrowserNotification(options: {
  callerName: string;
  callerGuest?: boolean;
  chatTitle: string;
  isGroup: boolean;
  onClick?: () => void;
}): boolean {
  if (!isNotificationSupported() || Notification.permission !== 'granted') {
    return false;
  }

  const callerLabel = options.callerGuest
    ? `${options.callerName} (${tr('niet ingelogd', 'guest')})`
    : options.callerName;
  const title =
    options.isGroup && options.chatTitle
      ? tr(
          `${callerLabel} belt in ${options.chatTitle}`,
          `${callerLabel} is calling in ${options.chatTitle}`,
        )
      : tr(`${callerLabel} belt`, `${callerLabel} is calling`);

  try {
    const notification = new Notification(title, {
      body: tr('Inkomend gesprek · Klik om te openen', 'Incoming call · Click to open'),
      tag: `talk-call-${Date.now()}`,
      icon: '/favicon.ico',
    });

    notification.onclick = () => {
      try {
        window.focus();
      } catch {
        // Ignore focus errors in restricted frames
      }
      options.onClick?.();
      notification.close();
    };

    window.setTimeout(() => {
      notification.close();
    }, 10000);

    return true;
  } catch {
    return false;
  }
}
