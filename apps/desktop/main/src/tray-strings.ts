import type { Locale } from '@majarra/shared';

/**
 * P5-B6: words of the tray icon and its menu, which main shows on its own. Chosen like the UI
 * language. Numbers stay in Latin digits in both languages (BRAND §4).
 */
export interface TrayWords {
  /** The icon's tooltip. */
  readonly tooltip: string;
  readonly open: string;
  readonly nothingRunning: string;
  readonly chatsRunning: (n: number) => string;
  readonly routinesRunning: (n: number) => string;
  readonly pauseRoutines: string;
  readonly resumeRoutines: string;
  readonly quit: string;
  /** The one notification after the window first hides, so the person knows where Majarra went. */
  readonly hiddenTitle: string;
  readonly hiddenBody: string;
}

const STRINGS: Readonly<Record<Locale, TrayWords>> = Object.freeze({
  ar: Object.freeze({
    tooltip: 'مجرة تعمل في الخلفية',
    open: 'افتح مجرة',
    nothingRunning: 'لا شيء يعمل الآن',
    chatsRunning: (n: number) => `المحادثات الجارية: ${n}`,
    routinesRunning: (n: number) => `المهام المجدولة الجارية: ${n}`,
    pauseRoutines: 'أوقف كل المهام المجدولة مؤقتًا',
    resumeRoutines: 'استأنف المهام المجدولة',
    quit: 'أنهِ مجرة',
    hiddenTitle: 'مجرة ما زالت تعمل',
    hiddenBody: 'أُغلقت النافذة وتواصل مجرة العمل في الخلفية. افتحها أو أنهِها من أيقونتها بجوار الساعة.',
  }),
  en: Object.freeze({
    tooltip: 'Majarra is working in the background',
    open: 'Open Majarra',
    nothingRunning: 'Nothing is running now',
    chatsRunning: (n: number) => `Chats running: ${n}`,
    routinesRunning: (n: number) => `Routines running: ${n}`,
    pauseRoutines: 'Pause all routines',
    resumeRoutines: 'Resume routines',
    quit: 'Quit Majarra',
    hiddenTitle: 'Majarra is still working',
    hiddenBody: 'The window is closed and Majarra keeps working in the background. Open or quit it from its icon by the clock.',
  }),
});

export function trayStrings(locale: Locale): TrayWords {
  return STRINGS[locale];
}
