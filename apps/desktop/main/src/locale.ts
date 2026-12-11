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

/** The whole settings object, or null when there is no readable JSON object in the file. */
export function readSettingsFile(file: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function readSaved(file: string): Locale | null {
  const locale = localeSchema.safeParse(readSettingsFile(file)?.locale);
  return locale.success ? locale.data : null;
}

/**
 * Save one key of the settings file, keeping the others (the language and the onboarding state
 * share it). Write then rename, so a crash never leaves a half-written file behind. Never throws:
 * a failed write keeps the value for this session only.
 */
export function writeSettingsKey(dataDir: string, file: string, key: string, value: unknown): void {
  try {
    mkdirSync(dataDir, { recursive: true });
    const next = { ...(readSettingsFile(file) ?? {}), [key]: value };
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify(next));
    renameSync(tmp, file);
  } catch {
    // Not fatal.
  }
}

function write(dataDir: string, file: string, locale: Locale): void {
  writeSettingsKey(dataDir, file, 'locale', locale);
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
