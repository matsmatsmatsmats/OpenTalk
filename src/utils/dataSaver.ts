import {useCallback, useEffect, useState} from 'react';

const DATA_SAVER_STORAGE_KEY = 'opentalk_data_saver';
const DATA_SAVER_EVENT = 'opentalk-data-saver-change';
const SAFE_UPLOAD_PATH_RE = /^\/uploads\/[a-f0-9-]+(\.[a-z0-9]{1,16})?$/i;

function syncDataSaverCookie(enabled: boolean): void {
  if (typeof document === 'undefined') {
    return;
  }
  try {
    document.cookie = `opentalk_data_saver=${enabled ? '1' : '0'}; path=/; max-age=31536000; SameSite=Lax`;
  } catch {
    // Ignore cookie write failures
  }
}

export function isDataSaverEnabled(): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  try {
    return window.localStorage.getItem(DATA_SAVER_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setDataSaverEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(DATA_SAVER_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore storage quota/privacy failures
  }
  syncDataSaverCookie(enabled);
  window.dispatchEvent(new CustomEvent(DATA_SAVER_EVENT, {detail: enabled}));
}

export function initDataSaverCookie(): void {
  syncDataSaverCookie(isDataSaverEnabled());
}

export function optimizeMediaUrl(url: string, enabled: boolean = isDataSaverEnabled()): string {
  if (!url || !enabled) {
    return url;
  }
  const qIndex = url.indexOf('?');
  const pathPart = qIndex >= 0 ? url.slice(0, qIndex) : url;
  if (!SAFE_UPLOAD_PATH_RE.test(pathPart)) {
    return url;
  }
  if (qIndex >= 0) {
    const queryPart = url.slice(qIndex + 1);
    if (/(^|&)saver=1(&|$)/.test(queryPart)) {
      return url;
    }
    return `${url}&saver=1`;
  }
  return `${url}?saver=1`;
}

export function useDataSaver(): [boolean, (next: boolean) => void] {
  const [enabled, setEnabledState] = useState<boolean>(() => isDataSaverEnabled());

  useEffect(() => {
    syncDataSaverCookie(isDataSaverEnabled());
    const handleCustom = () => {
      setEnabledState(isDataSaverEnabled());
    };
    const handleStorage = (e: StorageEvent) => {
      if (e.key === DATA_SAVER_STORAGE_KEY) {
        const next = e.newValue === '1';
        syncDataSaverCookie(next);
        setEnabledState(next);
      }
    };
    window.addEventListener(DATA_SAVER_EVENT, handleCustom);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(DATA_SAVER_EVENT, handleCustom);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  const update = useCallback((next: boolean) => {
    setDataSaverEnabled(next);
  }, []);

  return [enabled, update];
}
