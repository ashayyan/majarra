import { createContext, useCallback, useContext, useLayoutEffect, type ReactNode } from 'react';
import ar from './ar.json';
import en from './en.json';

// P0-F2: all UI copy lives in ar.json / en.json. Arabic is the source of truth for keys;
// en must have every Arabic key (checked here at compile time and in test/i18n.test.tsx).
export type Locale = 'ar' | 'en';
export type MessageKey = keyof typeof ar;

const messages: Record<Locale, Record<MessageKey, string>> = { ar, en };

export const LOCALE_DIR: Readonly<Record<Locale, 'rtl' | 'ltr'>> = { ar: 'rtl', en: 'ltr' };

export function translate(locale: Locale, key: MessageKey): string {
  return messages[locale][key];
}

const LocaleContext = createContext<Locale>('ar');

export function I18nProvider({ locale, children }: { locale: Locale; children: ReactNode }) {
  useLayoutEffect(() => {
    document.documentElement.setAttribute('lang', locale);
    document.documentElement.setAttribute('dir', LOCALE_DIR[locale]);
  }, [locale]);

  return <LocaleContext value={locale}>{children}</LocaleContext>;
}

export function useLocale(): Locale {
  return useContext(LocaleContext);
}

export function useT(): (key: MessageKey) => string {
  const locale = useLocale();
  return useCallback((key: MessageKey) => translate(locale, key), [locale]);
}
