import { useLocale, useSetLocale, useT, type Locale, type MessageKey } from './i18n';

const OPTIONS: readonly { locale: Locale; label: MessageKey }[] = [
  { locale: 'ar', label: 'languageArabic' },
  { locale: 'en', label: 'languageEnglish' },
];

/** D21: switch the UI language. Each name is written, and marked, in its own language. */
export function LanguageSwitch() {
  const t = useT();
  const locale = useLocale();
  const setLocale = useSetLocale();
  return (
    <div role="group" aria-label={t('language')} className="lang-switch">
      {OPTIONS.map((option) => (
        <button
          key={option.locale}
          type="button"
          className="btn btn-ghost"
          lang={option.locale}
          aria-pressed={locale === option.locale}
          onClick={() => setLocale(option.locale)}
        >
          {t(option.label)}
        </button>
      ))}
    </div>
  );
}
