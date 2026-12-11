import type { Locale } from '@majarra/shared';

/**
 * Words main shows on its own when the renderer cannot (P1.5-F3 follow-up): native startup
 * dialogs and the load error page. Chosen like the UI language (saved choice, else Windows).
 * Suhail's voice: what happened, then what to do; no exclamation marks.
 */
export interface StartupStrings {
  /** Title of a native dialog. */
  readonly title: string;
  /** The local database could not be opened; the app quits. */
  readonly databaseFailed: string;
  /** Neither the interface nor its error page could load; the app quits. */
  readonly uiFailed: string;
  /** Heading of the load error page. */
  readonly loadErrorTitle: string;
  /** Body of the load error page. */
  readonly loadErrorBody: string;
}

const STRINGS: Readonly<Record<Locale, StartupStrings>> = Object.freeze({
  ar: Object.freeze({
    title: 'مجرة',
    databaseFailed: 'تعذّر فتح قاعدة البيانات المحلية، لذا لن يعمل التطبيق الآن.',
    uiFailed: 'تعذّر تحميل واجهة مجرة. أغلق التطبيق وافتحه من جديد، وإذا تكرر الخطأ فأعد تثبيت مجرة.',
    loadErrorTitle: 'تعذّر تحميل واجهة مجرة',
    loadErrorBody: 'لم نتمكن من فتح ملفات الواجهة. أغلق التطبيق وافتحه من جديد، وإذا تكرر الخطأ فأعد تثبيت مجرة.',
  }),
  en: Object.freeze({
    title: 'Majarra',
    databaseFailed: 'Majarra could not open its local database, so it cannot run right now.',
    uiFailed: 'Majarra could not load its interface. Close the app and open it again; if this keeps happening, reinstall Majarra.',
    loadErrorTitle: 'Majarra could not load its interface',
    loadErrorBody: 'The interface files would not open. Close the app and open it again; if this keeps happening, reinstall Majarra.',
  }),
});

export function startupStrings(locale: Locale): StartupStrings {
  return STRINGS[locale];
}
