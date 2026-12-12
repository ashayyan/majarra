import path from 'node:path';
import { botToBotSettingSchema, type BotToBotSetting } from '@majarra/shared';
import { SETTINGS_FILE_NAME, readSettingsFile, writeSettingsKey } from './locale.js';

export interface BotToBotSettings {
  get(): BotToBotSetting;
  /** Save the switch and return it. A failed write keeps it for this session only. */
  set(setting: BotToBotSetting): BotToBotSetting;
  /** Read on every room message, so a change applies to the next one. */
  on(): boolean;
}

const SETTINGS_KEY = 'botToBot';

/**
 * Whether bots may bring each other in by @mention (P12-H5), in `dataDir/settings.json` next to
 * the UI language. Read once when opened. No saved value (a new profile, or a missing or broken
 * file) means on.
 */
export function openBotToBotSettings(dataDir: string): BotToBotSettings {
  const file = path.join(dataDir, SETTINGS_FILE_NAME);
  const saved = readSettingsFile(file);
  const parsed = botToBotSettingSchema.safeParse(saved?.[SETTINGS_KEY]);
  let current = parsed.success ? parsed.data.on : true;
  return {
    get: () => ({ on: current }),
    set(setting) {
      current = setting.on;
      writeSettingsKey(dataDir, file, SETTINGS_KEY, { on: current });
      return { on: current };
    },
    on: () => current,
  };
}
