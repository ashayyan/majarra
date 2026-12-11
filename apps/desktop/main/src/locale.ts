import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { localeSchema, type Locale } from '@majarra/shared';

/** Small JSON file next to the database for app settings that are not user content. */
export const SETTINGS_FILE_NAME = 'settings.json';

/**
 * D21: the first preferred system language decides the UI language on first run.
 * Any Arabic variant (ar, ar-SA, ar-AE, ...) gives Arabic; everything else, or nothing, English.
 */
export function localeFromSystemLanguages(languages: readonly string[]): Locale {
  const first = languages[0];
  return typeof first === 'string' && /^ar(?:$|[-_])/i.test(first) ? 'ar' : 'en';
}

export interface LocaleSettings {
  get(): Locale;
  /** Save the choice and return it. A failed write keeps the choice for this session only. */
  set(locale: Locale): Locale;
}

function readSaved(file: string): Locale | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
    if (typeof parsed !== 'object' || parsed === null) return null;
    const locale = localeSchema.safeParse((parsed as { locale?: unknown }).locale);
    return locale.success ? locale.data : null;
  } catch {
    return null;
  }
}

function write(dataDir: string, file: string, locale: Locale): void {
  try {
    mkdirSync(dataDir, { recursive: true });
    // Write then rename, so a crash never leaves a half-written file behind.
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify({ locale }));
    renameSync(tmp, file);
  } catch {
    // Not fatal: the language still applies until the app closes.
  }
}

function systemLocale(systemLanguages: () => readonly string[]): Locale {
  try {
    return localeFromSystemLanguages(systemLanguages());
  } catch {
    return 'en';
  }
}

/**
 * The UI language setting in `dataDir/settings.json`. On first run (no file, or one we cannot
 * read) it follows the system language once and saves that, so it stays put until the person
 * switches it in the app.
 */
export function openLocaleSettings(dataDir: string, systemLanguages: () => readonly string[]): LocaleSettings {
  const file = path.join(dataDir, SETTINGS_FILE_NAME);
  let current: Locale | null = null;
  return {
    get() {
      if (current === null) {
        current = readSaved(file);
        if (current === null) {
          current = systemLocale(systemLanguages);
          write(dataDir, file, current);
        }
      }
      return current;
    },
    set(locale) {
      current = locale;
      write(dataDir, file, locale);
      return locale;
    },
  };
}
