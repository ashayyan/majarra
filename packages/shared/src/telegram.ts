import { z } from 'zod';

/**
 * Messaging gateway v1: Telegram (P8-B6). The person makes their own bot with BotFather and gives
 * Majarra its token, which goes straight from the clipboard into the vault in main: no token is
 * typed into Majarra's window, and none ever crosses IPC. Their own Telegram chat is paired by
 * sending the bot a one-time code shown here; only paired chats count, and answers go back only
 * to the chat that asked. Chat ids stay in main: the window sees only how many are paired.
 */

export const TELEGRAM_STATES = ['off', 'connecting', 'on', 'failed'] as const;
export type TelegramStateView = (typeof TELEGRAM_STATES)[number];

/** Why Telegram stopped: no token, a refused token, or a webhook or other program on the bot. */
export const TELEGRAM_FAILURES = ['TELEGRAM_NO_TOKEN', 'TELEGRAM_AUTH', 'TELEGRAM_CONFLICT'] as const;

/** Chats that can be paired at once; pairing one more lets the oldest go. */
export const TELEGRAM_PAIRED_MAX = 5;

/** The pairing code as shown: 8 letters and digits with no 0, 1, I or O. */
export const TELEGRAM_PAIR_CODE_PATTERN = /^[A-HJ-NP-Z2-9]{8}$/;

/** Refusals of telegram.*. Never carries the clipboard's text. */
export const TELEGRAM_ERROR_CODES = Object.freeze([
  'TELEGRAM_CLIPBOARD_EMPTY',
  'TELEGRAM_TOKEN_SHAPE',
  'TELEGRAM_NEEDS_TOKEN',
  'TELEGRAM_NEEDS_ON',
  'TELEGRAM_TARGET_GONE',
] as const);
export type TelegramErrorCode = (typeof TELEGRAM_ERROR_CODES)[number];

/** Where Telegram messages go: a plain chat, one bot, or a room. */
export const telegramRouteSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('chat') }),
  z.strictObject({ kind: z.literal('bot'), botId: z.uuid() }),
  z.strictObject({ kind: z.literal('room'), roomId: z.uuid() }),
]);
export type TelegramRoute = z.output<typeof telegramRouteSchema>;

export const telegramViewSchema = z.strictObject({
  /** Polling at all. Off until the person turns it on. */
  enabled: z.boolean(),
  route: telegramRouteSchema,
  /** Whether the bot token is in the vault. Never the token itself. */
  token: z.boolean(),
  /** How many Telegram chats are paired. Never their ids. */
  paired: z.number().int().min(0).max(TELEGRAM_PAIRED_MAX),
  /** The code waiting to be sent to the bot, or null. */
  pairing: z.strictObject({ code: z.string().regex(TELEGRAM_PAIR_CODE_PATTERN), expiresAt: z.iso.datetime() }).nullable(),
  state: z.enum(TELEGRAM_STATES),
  failure: z.enum(TELEGRAM_FAILURES).nullable(),
});
export type TelegramView = z.output<typeof telegramViewSchema>;

export const telegramRequestSchemas = {
  'telegram.get': z.strictObject({}),
  /** Save the choices; turning on needs the token (TELEGRAM_NEEDS_TOKEN); a gone bot or room is TELEGRAM_TARGET_GONE. */
  'telegram.set': z.strictObject({ enabled: z.boolean(), route: telegramRouteSchema }),
  /** Main reads the clipboard once, keeps the token if it has the right shape, and clears the clipboard. */
  'telegram.pasteToken': z.strictObject({}),
  /** Show a new one-time code to send to the bot. Needs the gateway on (TELEGRAM_NEEDS_ON). */
  'telegram.pair': z.strictObject({}),
  /** Unpair every chat and drop a waiting code. */
  'telegram.unpair': z.strictObject({}),
  /** Turn off, unpair every chat and delete the token from the vault. */
  'telegram.forget': z.strictObject({}),
} as const;

export const telegramResponseSchemas = {
  'telegram.get': telegramViewSchema,
  'telegram.set': telegramViewSchema,
  'telegram.pasteToken': telegramViewSchema,
  'telegram.pair': telegramViewSchema,
  'telegram.unpair': telegramViewSchema,
  'telegram.forget': telegramViewSchema,
} as const;

export type TelegramChannel = keyof typeof telegramRequestSchemas;
