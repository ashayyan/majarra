import { z } from 'zod';

/** UI languages (D21). English and Arabic are equal; Arabic is right-to-left. */
export const LOCALES = Object.freeze(['ar', 'en'] as const);

export const localeSchema = z.enum(LOCALES);

export type Locale = z.output<typeof localeSchema>;

/** Answer of settings.getLocale and settings.setLocale: the locale now in effect. */
export interface LocaleResponse {
  locale: Locale;
}
