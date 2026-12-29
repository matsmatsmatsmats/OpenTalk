import type {AttachmentKind, ChatMessage, MediaAttachment} from '../types.ts';
import {isNativeBrowserImage} from './fileTypes.ts';

const preloadedCache = new Map<string, HTMLImageElement>();
const loadedUrls = new Set<string>();
const listeners = new Map<string, Set<() => void>>();
const aspectRatioCache = new Map<string, number>();

export function setMediaAspectRatio(url: string, width: number, height: number): void {
  if (!url || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return;
  }
  const ratio = width / height;
  if (Number.isFinite(ratio) && ratio > 0.05 && ratio < 20) {
    aspectRatioCache.set(url, ratio);
  }
}

export function getMediaAspectRatio(url: string): number | undefined {
  if (!url) {
    return undefined;
  }
  return aspectRatioCache.get(url);
}

export function copyMediaAspectRatio(fromUrl: string, toUrl: string): void {
  if (!fromUrl || !toUrl) {
    return;
  }
  const ratio = aspectRatioCache.get(fromUrl);
  if (ratio !== undefined) {
    aspectRatioCache.set(toUrl, ratio);
  }
}

export function markImageLoaded(url: string): void {
  if (!url) {
    return;
  }
  notifyLoaded(url);
}

export function probeMediaAspectRatio(url: string, kind: AttachmentKind): void {
  if (!url || aspectRatioCache.has(url)) {
    return;
  }
  if (kind === 'image') {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        setMediaAspectRatio(url, img.naturalWidth, img.naturalHeight);
      }
      notifyLoaded(url);
    };
    img.src = url;
    return;
  }
  if (kind === 'video') {
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    const cleanup = () => {
      video.onloadedmetadata = null;
      video.onerror = null;
      video.removeAttribute('src');
      video.load();
    };
    video.onloadedmetadata = () => {
      if (video.videoWidth > 0 && video.videoHeight > 0) {
        setMediaAspectRatio(url, video.videoWidth, video.videoHeight);
      }
      cleanup();
    };
    video.onerror = cleanup;
    video.src = url;
  }
}

function notifyLoaded(url: string): void {
  loadedUrls.add(url);
  const set = listeners.get(url);
  if (set) {
    for (const cb of set) {
      cb();
    }
    listeners.delete(url);
  }
}

export function isImagePreloaded(url: string): boolean {
  if (!url) {
    return false;
  }
  if (loadedUrls.has(url)) {
    return true;
  }
  const cached = preloadedCache.get(url);
  return Boolean(cached && cached.complete && cached.naturalWidth > 0);
}

export function subscribeImageLoaded(url: string, cb: () => void): () => void {
  if (!url || isImagePreloaded(url)) {
    return () => {};
  }
  let set = listeners.get(url);
  if (!set) {
    set = new Set();
    listeners.set(url, set);
  }
  set.add(cb);
  return () => {
    set?.delete(cb);
    if (set && set.size === 0) {
      listeners.delete(url);
    }
  };
}

export function preloadImageUrl(url: string): void {
  if (!url || url.startsWith('blob:') || loadedUrls.has(url) || preloadedCache.has(url)) {
    return;
  }

  const img = new Image();
  img.referrerPolicy = 'no-referrer';
  img.decoding = 'async';
  preloadedCache.set(url, img);

  const handleReady = () => {
    if (img.naturalWidth > 0 && img.naturalHeight > 0) {
      setMediaAspectRatio(url, img.naturalWidth, img.naturalHeight);
    }
    if (typeof img.decode === 'function') {
      img
        .decode()
        .catch(() => {})
        .finally(() => notifyLoaded(url));
    } else {
      notifyLoaded(url);
    }
  };

  img.onload = handleReady;
  img.onerror = () => {
    preloadedCache.delete(url);
  };
  img.src = url;

  if (img.complete && img.naturalWidth > 0) {
    handleReady();
  }
}

export function preloadAttachments(attachments: MediaAttachment[]): void {
  for (const att of attachments) {
    if (att.kind === 'image' && att.url && isNativeBrowserImage(att.fileName || att.url, att.mimeType)) {
      preloadImageUrl(att.url);
    }
  }
}

export function preloadMessagesImages(messages: ChatMessage[]): void {
  for (const msg of messages) {
    if (!msg.deletedKind && msg.attachments.length > 0) {
      preloadAttachments(msg.attachments);
    }
  }
}
