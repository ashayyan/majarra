import path from 'node:path';
import { onboardingStateSchema, type OnboardingState } from '@majarra/shared';
import { SETTINGS_FILE_NAME, readSettingsFile, writeSettingsKey } from './locale.js';

export interface OnboardingSettings {
  get(): OnboardingState;
  /** Save the state and return it. A failed write keeps it for this session only. */
  set(state: OnboardingState): OnboardingState;
}

const FRESH: OnboardingState = Object.freeze({ done: false, step: 'meet' });
const SETTINGS_KEY = 'onboarding';

/**
 * First-run onboarding state (P5-F2) in `dataDir/settings.json`, next to the UI language. Read
 * once when opened. No saved state (a new profile, or one whose file is missing or broken) starts
 * at step 1, not done; once finished or skipped it stays done until the palette reopens it.
 */
export function openOnboardingSettings(dataDir: string): OnboardingSettings {
  const file = path.join(dataDir, SETTINGS_FILE_NAME);
  const saved = readSettingsFile(file);
  const parsed = onboardingStateSchema.safeParse(saved?.[SETTINGS_KEY]);
  let current: OnboardingState = parsed.success ? parsed.data : { ...FRESH };
  return {
    get: () => ({ ...current }),
    set(state) {
      current = { done: state.done, step: state.step };
      writeSettingsKey(dataDir, file, SETTINGS_KEY, current);
      return { ...current };
    },
  };
}
