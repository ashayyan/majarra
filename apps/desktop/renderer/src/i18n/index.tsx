import { createContext, useCallback, useContext, useLayoutEffect, useState, type ReactNode } from 'react';
import { saveLocale, type MajarraBridge } from '../bridge';
import ar from './ar.json';
import en from './en.json';
import type { Locale } from './locales';

export type { Locale };

// P0-F2: all UI copy lives in ar.json / en.json. Arabic is the source of truth for keys;
// en must have every Arabic key (checked here at compile time and in test/i18n.test.tsx).
export type MessageKey = keyof typeof ar;

const messages: Record<Locale, Record<MessageKey, string>> = { ar, en };

export const LOCALE_DIR: Readonly<Record<Locale, 'rtl' | 'ltr'>> = { ar: 'rtl', en: 'ltr' };

export function translate(locale: Locale, key: MessageKey): string {
  return messages[locale][key];
}

interface LocaleState {
  locale: Locale;
  setLocale: (locale: Locale) => void;
}

const LocaleContext = createContext<LocaleState>({ locale: 'ar', setLocale: () => undefined });

/**
 * Controlled provider: sets <html lang dir> from `locale`. `onLocaleChange` receives a switch
 * from useSetLocale(); without it the switch does nothing.
 */
export function I18nProvider({
  locale,
  onLocaleChange,
  children,
}: {
  locale: Locale;
  onLocaleChange?: (locale: Locale) => void;
  children: ReactNode;
}) {
  useLayoutEffect(() => {
    document.documentElement.setAttribute('lang', locale);
    document.documentElement.setAttribute('dir', LOCALE_DIR[locale]);
  }, [locale]);

  const setLocale = useCallback((next: Locale) => onLocaleChange?.(next), [onLocaleChange]);
  return <LocaleContext value={{ locale, setLocale }}>{children}</LocaleContext>;
}

/**
 * The app's root language state (D21). Starts in the locale main saved (or picked from the
 * Windows language on first run) and saves each switch through the bridge. A failed save keeps
 * the new language for this session.
 */
export function LocaleRoot({
  initialLocale,
  bridge,
  children,
}: {
  initialLocale: Locale;
  bridge: MajarraBridge | null;
  children: ReactNode;
}) {
  const [locale, setLocale] = useState<Locale>(initialLocale);
  const change = useCallback(
    (next: Locale) => {
      setLocale(next);
      if (bridge) void saveLocale(bridge, next);
    },
    [bridge],
  );
  return (
    <I18nProvider locale={locale} onLocaleChange={change}>
      {children}
    </I18nProvider>
  );
}

export function useLocale(): Locale {
  return useContext(LocaleContext).locale;
}

export function useSetLocale(): (locale: Locale) => void {
  return useContext(LocaleContext).setLocale;
}

export function useT(): (key: MessageKey) => string {
  const locale = useLocale();
  return useCallback((key: MessageKey) => translate(locale, key), [locale]);
}
