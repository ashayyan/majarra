import path from 'node:path';
import {
  DEFAULT_BACKGROUND_SETTINGS,
  backgroundSettingsSchema,
  type BackgroundSettings,
  type BackgroundSettingsView,
  type LoginItemKind,
} from '@majarra/shared';
import { SETTINGS_FILE_NAME, readSettingsFile, writeSettingsKey } from './locale.js';

export interface BackgroundSettingsStore {
  get(): BackgroundSettingsView;
  /** Save them and return what is in effect. A failed write keeps them for this session only. */
  set(settings: BackgroundSettings): BackgroundSettingsView;
}

const SETTINGS_KEY = 'background';

/**
 * P5-B6: keep working when the window is closed, and start with the computer, in
 * `dataDir/settings.json` next to the UI language. Both off by default (a new profile, or a missing
 * or broken file). Starting with the computer needs keep working (a hidden window with no tray icon
 * could not be reached) and a platform that can add a startup entry (`loginItem` not 'none').
 */
export function openBackgroundSettings(dataDir: string, loginItem: LoginItemKind): BackgroundSettingsStore {
  const file = path.join(dataDir, SETTINGS_FILE_NAME);
  const normal = (s: BackgroundSettings): BackgroundSettings => ({
    keepWorking: s.keepWorking,
    startAtLogin: s.keepWorking && s.startAtLogin && loginItem !== 'none',
  });
  const parsed = backgroundSettingsSchema.safeParse(readSettingsFile(file)?.[SETTINGS_KEY]);
  let current = normal(parsed.success ? parsed.data : DEFAULT_BACKGROUND_SETTINGS);
  return {
    get: () => ({ ...current, loginItem }),
    set(settings) {
      current = normal(settings);
      writeSettingsKey(dataDir, file, SETTINGS_KEY, current);
      return { ...current, loginItem };
    },
  };
}
