import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { TELEGRAM_PAIRED_MAX, type TelegramRoute, type TelegramView } from '@majarra/shared';
import { TELEGRAM_CHAT_ID_PATTERN, TELEGRAM_TOKEN_PATTERN, TelegramPairing, type TelegramBridge } from '@majarra/core';
import { SETTINGS_FILE_NAME, readSettingsFile, writeSettingsKey } from './settings-file.js';
import { TelegramRuleError } from './ipc-router.js';

/**
 * Messaging gateway v1: Telegram (P8-B6), main's side. The choices and the paired chat ids live in
 * `dataDir/settings.json` under "telegram"; the bot token lives only in the vault, under a fixed
 * label. The token reaches the vault from the clipboard when the person presses Paste: main reads
 * the clipboard once, keeps the text only if it has a bot token's shape, and then clears the
 * clipboard. No token is typed into Majarra's window, returned over IPC or logged, and the window
 * sees only how many chats are paired, never their ids.
 */

export const TELEGRAM_TOKEN_LABEL = 'telegram.bot-token';

const SETTINGS_KEY = 'telegram';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface TelegramSaved {
  readonly enabled: boolean;
  readonly route: TelegramRoute;
  /** Paired private chat ids, oldest first. */
  readonly paired: readonly string[];
}

const OFF: TelegramSaved = Object.freeze({ enabled: false, route: Object.freeze({ kind: 'chat' as const }), paired: Object.freeze([]) });

function readRoute(raw: unknown): TelegramRoute | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (r.kind === 'chat') return { kind: 'chat' };
  if (r.kind === 'bot' && typeof r.botId === 'string' && UUID.test(r.botId)) return { kind: 'bot', botId: r.botId };
  if (r.kind === 'room' && typeof r.roomId === 'string' && UUID.test(r.roomId)) return { kind: 'room', roomId: r.roomId };
  return null;
}

/** The saved choice, or null when missing or broken (then: off, plain chat, nothing paired). */
export function readTelegramSaved(raw: unknown): TelegramSaved | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { enabled, route, paired } = raw as Record<string, unknown>;
  if (typeof enabled !== 'boolean') return null;
  const r = readRoute(route);
  if (r === null) return null;
  if (!Array.isArray(paired) || paired.length > TELEGRAM_PAIRED_MAX) return null;
  if (!paired.every((id): id is string => typeof id === 'string' && TELEGRAM_CHAT_ID_PATTERN.test(id))) return null;
  return { enabled, route: r, paired: [...paired] };
}

export interface TelegramVault {
  get(label: string): string | null;
  put(label: string, value: string): Promise<void>;
  has(label: string): boolean;
  delete(label: string): boolean;
}

/** What the bridge asks main about chats: paired or not, the code, and a newly paired chat. */
export interface TelegramGate {
  isPaired(chatId: string): boolean;
  readonly pairing: { attempt(text: string): 'match' | 'wrong' | 'none' };
  onPaired(chatId: string): void;
}

export interface TelegramForIpc {
  get(): TelegramView;
  set(choice: { enabled: boolean; route: TelegramRoute }): TelegramView;
  pasteToken(): Promise<TelegramView>;
  pair(): TelegramView;
  unpair(): TelegramView;
  forget(): TelegramView;
}

export interface TelegramOptions {
  readonly dataDir: string;
  /** Null while the vault cannot open: the token then counts as missing. */
  readonly vault: () => TelegramVault | null;
  readonly readClipboard: () => Promise<string> | string;
  readonly clearClipboard: () => void;
  /** A bridge for this route; started and stopped here. */
  readonly makeBridge: (route: TelegramRoute, gate: TelegramGate) => TelegramBridge;
  readonly botExists: (botId: string) => boolean;
  readonly roomExists: (roomId: string) => boolean;
  readonly pairing?: TelegramPairing;
  readonly log: (entry: { event: string; code?: string; count?: number }) => void;
  readonly audit?: (kind: 'secret_put' | 'secret_delete', summary: string) => void;
}

export interface Telegram extends TelegramForIpc {
  /** Start polling if the saved choice is on. Never throws. */
  start(): void;
  dispose(): void;
}

export function createTelegram(options: TelegramOptions): Telegram {
  const file = path.join(options.dataDir, SETTINGS_FILE_NAME);
  let saved: TelegramSaved = readTelegramSaved(readSettingsFile(file)?.[SETTINGS_KEY]) ?? OFF;
  let bridge: TelegramBridge | null = null;
  const pairing = options.pairing ?? new TelegramPairing({ randomBytes: (n) => randomBytes(n) });

  const hasToken = (): boolean => {
    try {
      return options.vault()?.has(TELEGRAM_TOKEN_LABEL) ?? false;
    } catch {
      return false;
    }
  };

  const live = (route: TelegramRoute): boolean =>
    route.kind === 'chat' || (route.kind === 'bot' ? options.botExists(route.botId) : options.roomExists(route.roomId));

  const view = (): TelegramView => ({
    enabled: saved.enabled,
    route: saved.route,
    token: hasToken(),
    paired: saved.paired.length,
    pairing: saved.enabled ? pairing.current() : null,
    state: bridge?.state() ?? 'off',
    failure: bridge?.failure() ?? null,
  });

  const save = (next: TelegramSaved) => {
    saved = next;
    writeSettingsKey(options.dataDir, file, SETTINGS_KEY, saved);
  };

  const gate: TelegramGate = {
    isPaired: (chatId) => saved.paired.includes(chatId),
    pairing,
    onPaired: (chatId) => {
      if (!TELEGRAM_CHAT_ID_PATTERN.test(chatId)) return;
      const paired = [...saved.paired.filter((id) => id !== chatId), chatId];
      while (paired.length > TELEGRAM_PAIRED_MAX) paired.shift();
      save({ ...saved, paired });
      options.log({ event: 'telegram-chat-paired', count: paired.length });
    },
  };

  const stopBridge = () => {
    const old = bridge;
    bridge = null;
    old?.stop();
  };

  const restart = () => {
    stopBridge();
    if (!saved.enabled) return;
    // A bot or room deleted since it was chosen: messages go to a plain chat instead.
    const route: TelegramRoute = live(saved.route) ? saved.route : { kind: 'chat' };
    try {
      bridge = options.makeBridge(route, gate);
      bridge.start();
    } catch {
      bridge = null;
      options.log({ event: 'telegram-start-failed' });
    }
  };

  return {
    get: view,
    set(choice) {
      if (choice.enabled && !hasToken()) throw new TelegramRuleError('TELEGRAM_NEEDS_TOKEN');
      if (!live(choice.route)) throw new TelegramRuleError('TELEGRAM_TARGET_GONE');
      const sameRoute = JSON.stringify(choice.route) === JSON.stringify(saved.route);
      const changed = choice.enabled !== saved.enabled || !sameRoute;
      save({ ...saved, enabled: choice.enabled, route: choice.route });
      if (!saved.enabled) pairing.cancel();
      // A failed gateway is tried again on any save, so fixing the token and saving is enough.
      if (changed || bridge?.state() === 'failed' || (saved.enabled && bridge === null)) restart();
      options.log({ event: 'telegram-set', code: saved.enabled ? 'on' : 'off' });
      return view();
    },
    async pasteToken() {
      const vault = options.vault();
      if (!vault) throw new TelegramRuleError('TELEGRAM_NEEDS_TOKEN');
      let text: string;
      try {
        text = (await options.readClipboard()).trim();
      } catch {
        text = '';
      }
      if (text.length === 0) throw new TelegramRuleError('TELEGRAM_CLIPBOARD_EMPTY');
      // The text is never kept, logged or returned unless it is a bot token.
      if (!TELEGRAM_TOKEN_PATTERN.test(text)) throw new TelegramRuleError('TELEGRAM_TOKEN_SHAPE');
      await vault.put(TELEGRAM_TOKEN_LABEL, text);
      try {
        options.clearClipboard();
      } catch {
        // The token is saved either way.
      }
      options.audit?.('secret_put', 'Telegram bot token');
      options.log({ event: 'telegram-token-saved' });
      if (saved.enabled) restart();
      return view();
    },
    pair() {
      if (!saved.enabled || !hasToken()) throw new TelegramRuleError('TELEGRAM_NEEDS_ON');
      pairing.begin();
      options.log({ event: 'telegram-pair-code' });
      return view();
    },
    unpair() {
      pairing.cancel();
      save({ ...saved, paired: [] });
      options.log({ event: 'telegram-unpaired' });
      return view();
    },
    forget() {
      stopBridge();
      pairing.cancel();
      const vault = options.vault();
      const removed = vault ? vault.delete(TELEGRAM_TOKEN_LABEL) : false;
      save({ ...saved, enabled: false, paired: [] });
      if (removed) options.audit?.('secret_delete', 'Telegram bot token');
      options.log({ event: 'telegram-forgot' });
      return view();
    },
    start() {
      if (saved.enabled) restart();
    },
    dispose: stopBridge,
  };
}
