import path from 'node:path';
import { readYesRules, type AutoReviewSetting, type YesRules } from '@majarra/shared';
import { SETTINGS_FILE_NAME, readSettingsFile, writeSettingsKey } from './settings-file.js';

export interface YesRulesSettings {
  get(): YesRules;
  /** Save the rules and return them. Spend and passwords are always stored as ask. */
  set(rules: YesRules): YesRules;
}

const SETTINGS_KEY = 'yesRules';
const AUTO_REVIEW_KEY = 'autoReview';

export interface AutoReviewSettings {
  get(): AutoReviewSetting;
  set(setting: AutoReviewSetting): AutoReviewSetting;
}

/** Auto review on or off (P12-L3), and whether it may allow a low-risk step itself, in settings.json. Anything but a stored true reads as off. */
export function openAutoReviewSettings(dataDir: string): AutoReviewSettings {
  const file = path.join(dataDir, SETTINGS_FILE_NAME);
  const stored = readSettingsFile(file)?.[AUTO_REVIEW_KEY] as { enabled?: unknown; allowLow?: unknown } | null | undefined;
  let current: AutoReviewSetting = { enabled: stored?.enabled === true, allowLow: stored?.allowLow === true };
  return {
    get: () => ({ ...current }),
    set(setting) {
      current = { enabled: setting.enabled === true, allowLow: setting.allowLow === true };
      writeSettingsKey(dataDir, file, AUTO_REVIEW_KEY, current);
      return { ...current };
    },
  };
}

/**
 * Which actions need a yes (P12-L1), in `dataDir/settings.json`. Read once
 * when opened, field by field: a missing or broken value is the default for that field, and spend
 * and passwords read as ask whatever the file says.
 */
export function openYesRulesSettings(dataDir: string): YesRulesSettings {
  const file = path.join(dataDir, SETTINGS_FILE_NAME);
  let current = readYesRules(readSettingsFile(file)?.[SETTINGS_KEY]);
  return {
    get: () => ({ ...current }),
    set(rules) {
      current = readYesRules(rules);
      writeSettingsKey(dataDir, file, SETTINGS_KEY, current);
      return { ...current };
    },
  };
}
