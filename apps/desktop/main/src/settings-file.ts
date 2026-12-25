import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { moveIntoNow } from '@majarra/core';

/** Small JSON file next to the database for app settings that are not user content. */
export const SETTINGS_FILE_NAME = 'settings.json';

/** The whole settings object, or null when there is no readable JSON object in the file. */
export function readSettingsFile(file: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * Save one key of the settings file, keeping every other key. Write then rename, so a crash never
 * leaves a half-written file behind. Never throws: a failed write keeps the value for this session
 * only.
 */
export function writeSettingsKey(dataDir: string, file: string, key: string, value: unknown): void {
  try {
    mkdirSync(dataDir, { recursive: true });
    const next = { ...(readSettingsFile(file) ?? {}), [key]: value };
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify(next));
    moveIntoNow(tmp, file);
  } catch {
    // Not fatal.
  }
}
