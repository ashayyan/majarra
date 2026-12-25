import en from './en.json' with { type: 'json' };

/** P0-F2: every word a person can read lives in en.json. */
export type MessageKey = keyof typeof en;

/** The app's language, for Intl formatters. */
export const APP_LANG = 'en';

export const translate = (key: MessageKey): string => en[key];

/** The catalogue inside a component: always the same function, so it is safe in dependency lists. */
export const useT = (): ((key: MessageKey) => string) => translate;
