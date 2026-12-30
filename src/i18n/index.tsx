import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import {
  applyDocumentLanguage,
  detectInitialLanguage,
  getLanguage,
  getLocale,
  type Language,
  LANGUAGE_STORAGE_KEY,
  readStoredLanguage,
  setActiveLanguage,
  tr,
  translateServerMessage,
} from './core.ts';

export {
  detectInitialLanguage,
  getLanguage,
  getLocale,
  type Language,
  tr,
  translateServerMessage,
};

export interface LanguageContextValue {
  lang: Language;
  locale: string;
  isEnglish: boolean;
  isDutch: boolean;
  setLanguage: (next: Language) => void;
  t: (nl: string, en: string) => string;
}

const initialLanguage = getLanguage();

const LanguageContext = createContext<LanguageContextValue>({
  lang: initialLanguage,
  locale: getLocale(),
  isEnglish: initialLanguage === 'en',
  isDutch: initialLanguage === 'nl',
  setLanguage: () => {},
  t: (nl, en) => (getLanguage() === 'en' ? en : nl),
});

export function LanguageProvider({children}: {children: ReactNode}) {
  const [lang, setLangState] = useState<Language>(() => {
    const initial = detectInitialLanguage();
    setActiveLanguage(initial);
    return initial;
  });

  useEffect(() => {
    setActiveLanguage(lang);
    applyDocumentLanguage(lang);
  }, [lang]);

  // If the user has not explicitly picked a language yet, refine default via server geo header
  useEffect(() => {
    if (readStoredLanguage()) {
      return;
    }
    let cancelled = false;
    fetch('/api/locale', {method: 'GET', cache: 'no-store'})
      .then((res) => (res.ok ? res.json() : null))
      .then((data: {language?: string | null} | null) => {
        if (cancelled || readStoredLanguage()) {
          return;
        }
        if (data?.language === 'nl' || data?.language === 'en') {
          setActiveLanguage(data.language);
          setLangState(data.language);
        }
      })
      .catch(() => {
        // Keep local timezone/locale detection
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const setLanguage = useCallback((next: Language) => {
    setActiveLanguage(next);
    try {
      window.localStorage.setItem(LANGUAGE_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
    setLangState(next);
    applyDocumentLanguage(next);
  }, []);

  const t = useCallback((nl: string, en: string) => (lang === 'en' ? en : nl), [lang]);

  const value = useMemo<LanguageContextValue>(
    () => ({
      lang,
      locale: lang === 'nl' ? 'nl-NL' : 'en-US',
      isEnglish: lang === 'en',
      isDutch: lang === 'nl',
      setLanguage,
      t,
    }),
    [lang, setLanguage, t],
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage(): LanguageContextValue {
  return useContext(LanguageContext);
}
