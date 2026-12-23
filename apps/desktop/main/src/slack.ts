import path from 'node:path';
import { SLACK_OWNER_PATTERN, type SlackView } from '@majarra/shared';
import { SLACK_APP_TOKEN_PATTERN, SLACK_BOT_TOKEN_PATTERN, type SlackBridge } from '@majarra/core';
import { SETTINGS_FILE_NAME, readSettingsFile, writeSettingsKey } from './settings-file.js';
import { SlackRuleError } from './ipc-router.js';

/**
 * Bots in Slack (P12-I1), main's side. The choices live in `dataDir/settings.json` under "slack";
 * the two tokens live only in the vault, under fixed labels. A token reaches the vault from the
 * clipboard when the person presses Paste: main reads the clipboard once, keeps the text only if it
 * has the token's shape, and then clears the clipboard. No token is typed into Majarra's window,
 * returned over IPC or logged.
 */

export const SLACK_APP_TOKEN_LABEL = 'slack.app-token';
export const SLACK_BOT_TOKEN_LABEL = 'slack.bot-token';

const SETTINGS_KEY = 'slack';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface SlackSaved {
  readonly enabled: boolean;
  readonly ownerId: string;
  readonly botId: string | null;
}

/** The saved choice, or null when missing or broken (then: off, no owner, no bot). */
export function readSlackSaved(raw: unknown): SlackSaved | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { enabled, ownerId, botId } = raw as Record<string, unknown>;
  if (typeof enabled !== 'boolean' || typeof ownerId !== 'string' || !SLACK_OWNER_PATTERN.test(ownerId)) return null;
  if (botId !== null && (typeof botId !== 'string' || !UUID.test(botId))) return null;
  return { enabled, ownerId, botId };
}

export interface SlackVault {
  get(label: string): string | null;
  put(label: string, value: string): Promise<void>;
  has(label: string): boolean;
  delete(label: string): boolean;
}

export interface SlackForIpc {
  get(): SlackView;
  set(choice: SlackSaved): SlackView;
  pasteToken(kind: 'app' | 'bot'): Promise<SlackView>;
  forget(): SlackView;
}

export interface SlackOptions {
  readonly dataDir: string;
  /** Null while the vault cannot open: tokens then count as missing. */
  readonly vault: () => SlackVault | null;
  readonly readClipboard: () => Promise<string> | string;
  readonly clearClipboard: () => void;
  /** A bridge for this owner and bot; started and stopped here. */
  readonly makeBridge: (ownerId: string, botId: string | null) => SlackBridge;
  /** Whether a bot still exists; a deleted bot falls back to a plain chat. */
  readonly botExists: (botId: string) => boolean;
  readonly log: (entry: { event: string; code?: string }) => void;
  readonly audit?: (kind: 'secret_put' | 'secret_delete', summary: string) => void;
}

export interface Slack extends SlackForIpc {
  /** Start listening if the saved choice is on. Never throws. */
  start(): void;
  runEnded(runId: string): void;
  dispose(): void;
}

export function createSlack(options: SlackOptions): Slack {
  const file = path.join(options.dataDir, SETTINGS_FILE_NAME);
  let saved: SlackSaved = readSlackSaved(readSettingsFile(file)?.[SETTINGS_KEY]) ?? { enabled: false, ownerId: '', botId: null };
  let bridge: SlackBridge | null = null;

  const has = (label: string): boolean => {
    try {
      return options.vault()?.has(label) ?? false;
    } catch {
      return false;
    }
  };

  const view = (): SlackView => ({
    enabled: saved.enabled,
    ownerId: saved.ownerId,
    botId: saved.botId,
    appToken: has(SLACK_APP_TOKEN_LABEL),
    botToken: has(SLACK_BOT_TOKEN_LABEL),
    state: bridge?.state() ?? 'off',
    failure: bridge?.failure() ?? null,
  });

  const stopBridge = () => {
    const old = bridge;
    bridge = null;
    old?.stop();
  };

  const restart = () => {
    stopBridge();
    if (!saved.enabled || saved.ownerId === '') return;
    const botId = saved.botId !== null && options.botExists(saved.botId) ? saved.botId : null;
    try {
      bridge = options.makeBridge(saved.ownerId, botId);
      bridge.start();
    } catch {
      bridge = null;
      options.log({ event: 'slack-start-failed' });
    }
  };

  const save = (next: SlackSaved) => {
    saved = next;
    writeSettingsKey(options.dataDir, file, SETTINGS_KEY, saved);
  };

  return {
    get: view,
    set(choice) {
      if (choice.enabled) {
        if (choice.ownerId === '') throw new SlackRuleError('SLACK_NEEDS_OWNER');
        if (!has(SLACK_APP_TOKEN_LABEL) || !has(SLACK_BOT_TOKEN_LABEL)) throw new SlackRuleError('SLACK_NEEDS_TOKENS');
      }
      const changed = choice.enabled !== saved.enabled || choice.ownerId !== saved.ownerId || choice.botId !== saved.botId;
      save({ enabled: choice.enabled, ownerId: choice.ownerId, botId: choice.botId });
      // A failed bridge is tried again on any save, so fixing a token and pressing Save is enough.
      if (changed || bridge?.state() === 'failed' || (saved.enabled && bridge === null)) restart();
      options.log({ event: 'slack-set', code: saved.enabled ? 'on' : 'off' });
      return view();
    },
    async pasteToken(kind) {
      const vault = options.vault();
      if (!vault) throw new SlackRuleError('SLACK_NEEDS_TOKENS');
      let text: string;
      try {
        text = (await options.readClipboard()).trim();
      } catch {
        text = '';
      }
      if (text.length === 0) throw new SlackRuleError('SLACK_CLIPBOARD_EMPTY');
      const pattern = kind === 'app' ? SLACK_APP_TOKEN_PATTERN : SLACK_BOT_TOKEN_PATTERN;
      // The text is never kept, logged or returned unless it is the token asked for.
      if (!pattern.test(text)) throw new SlackRuleError('SLACK_TOKEN_SHAPE');
      await vault.put(kind === 'app' ? SLACK_APP_TOKEN_LABEL : SLACK_BOT_TOKEN_LABEL, text);
      try {
        options.clearClipboard();
      } catch {
        // The token is saved either way.
      }
      options.audit?.('secret_put', kind === 'app' ? 'Slack app token' : 'Slack bot token');
      options.log({ event: 'slack-token-saved', code: kind });
      if (saved.enabled) restart();
      return view();
    },
    forget() {
      stopBridge();
      const vault = options.vault();
      let removed = false;
      if (vault) {
        removed = vault.delete(SLACK_APP_TOKEN_LABEL) || removed;
        removed = vault.delete(SLACK_BOT_TOKEN_LABEL) || removed;
      }
      save({ ...saved, enabled: false });
      if (removed) options.audit?.('secret_delete', 'Slack tokens');
      options.log({ event: 'slack-forgot' });
      return view();
    },
    start() {
      if (saved.enabled) restart();
    },
    runEnded(runId) {
      bridge?.runEnded(runId);
    },
    dispose: stopBridge,
  };
}
