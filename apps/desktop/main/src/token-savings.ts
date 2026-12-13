import path from 'node:path';
import type { TokenSavings } from '@majarra/shared';
import { SETTINGS_FILE_NAME, readSettingsFile, writeSettingsKey } from './locale.js';

export interface TokenSavingsSettings {
  get(): TokenSavings;
  /** Save the switches and return them. A failed write keeps them for this session only. */
  set(savings: TokenSavings): TokenSavings;
  /** Read on every bridge tool call, so a change applies to the next one. */
  toolOutputStore(): boolean;
  /** P9-B3: read when a Claude process starts and on every Bash result it sends back. */
  outputTrim(): boolean;
}

/** The key a hand edit of settings.json used before the switch was on the usage screen (P9-B4). */
const TOOL_OUTPUT_STORE_KEY = 'toolOutputStore';
const OUTPUT_TRIM_KEY = 'outputTrim';

/**
 * P9-F1: ways to save tokens, in `dataDir/settings.json` next to the UI language. Off by default
 * until P9-Q2 measures them (ROADMAP R5); only `true` turns one on, so a missing, broken or odd
 * value means off. Read once when opened.
 */
export function openTokenSavings(dataDir: string): TokenSavingsSettings {
  const file = path.join(dataDir, SETTINGS_FILE_NAME);
  const saved = readSettingsFile(file);
  let toolOutputStore = saved?.[TOOL_OUTPUT_STORE_KEY] === true;
  let outputTrim = saved?.[OUTPUT_TRIM_KEY] === true;
  return {
    get: () => ({ toolOutputStore, outputTrim }),
    set(savings) {
      if (savings.toolOutputStore !== toolOutputStore) {
        toolOutputStore = savings.toolOutputStore;
        writeSettingsKey(dataDir, file, TOOL_OUTPUT_STORE_KEY, toolOutputStore);
      }
      if (savings.outputTrim !== outputTrim) {
        outputTrim = savings.outputTrim;
        writeSettingsKey(dataDir, file, OUTPUT_TRIM_KEY, outputTrim);
      }
      return { toolOutputStore, outputTrim };
    },
    toolOutputStore: () => toolOutputStore,
    outputTrim: () => outputTrim,
  };
}
