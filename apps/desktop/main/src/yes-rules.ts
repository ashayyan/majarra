import path from 'node:path';
import { readYesRules, type YesRules } from '@majarra/shared';
import { SETTINGS_FILE_NAME, readSettingsFile, writeSettingsKey } from './locale.js';

export interface YesRulesSettings {
  get(): YesRules;
  /** Save the rules and return them. Spend and passwords are always stored as ask. */
  set(rules: YesRules): YesRules;
}

const SETTINGS_KEY = 'yesRules';

/**
 * Which actions need a yes (P12-L1), in `dataDir/settings.json` next to the UI language. Read once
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
