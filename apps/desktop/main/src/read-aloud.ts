import path from 'node:path';
import { readAloudSchema, type ModelToolsResponses } from '@majarra/shared';
import { readSettingsFile, SETTINGS_FILE_NAME, writeSettingsKey } from './settings-file.js';

type ReadAloud = ModelToolsResponses['settings.getReadAloud'];
const SETTINGS_KEY = 'readAloud';

export interface ReadAloudSettings {
  get(): ReadAloud;
  set(next: ReadAloud): ReadAloud;
}

/** The voice and speed replies are read aloud with; null is the PC's own voice. */
export function openReadAloud(dataDir: string): ReadAloudSettings {
  const file = path.join(dataDir, SETTINGS_FILE_NAME);
  const saved = readAloudSchema.safeParse(readSettingsFile(file)?.[SETTINGS_KEY]);
  let now: ReadAloud = saved.success ? saved.data : { voice: null, rate: 1 };
  return {
    get: () => now,
    set(next) {
      now = next;
      writeSettingsKey(dataDir, file, SETTINGS_KEY, now);
      return now;
    },
  };
}
