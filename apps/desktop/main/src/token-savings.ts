import path from 'node:path';
import type { TokenSavings } from '@majarra/shared';
import { SETTINGS_FILE_NAME, readSettingsFile, writeSettingsKey } from './locale.js';

export interface TokenSavingsSettings {
  get(): TokenSavings;
  /** Save the switches and return them. A failed write keeps them for this session only. */
  set(savings: TokenSavings): TokenSavings;
  /** Read on every bridge tool call, so a change applies to the next one. */
  toolOutputStore(): boolean;
}

/** The key a hand edit of settings.json used before the switch was on the usage screen (P9-B4). */
const TOOL_OUTPUT_STORE_KEY = 'toolOutputStore';

/**
 * P9-F1: ways to save tokens, in `dataDir/settings.json` next to the UI language. Off by default
 * until P9-Q2 measures them (ROADMAP R5); only `true` turns one on, so a missing, broken or odd
 * value means off. Read once when opened.
 */
export function openTokenSavings(dataDir: string): TokenSavingsSettings {
  const file = path.join(dataDir, SETTINGS_FILE_NAME);
  let toolOutputStore = readSettingsFile(file)?.[TOOL_OUTPUT_STORE_KEY] === true;
  return {
    get: () => ({ toolOutputStore }),
    set(savings) {
      toolOutputStore = savings.toolOutputStore;
      writeSettingsKey(dataDir, file, TOOL_OUTPUT_STORE_KEY, toolOutputStore);
      return { toolOutputStore };
    },
    toolOutputStore: () => toolOutputStore,
  };
}
