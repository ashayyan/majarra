import { z } from 'zod';

/**
 * God mode (owner, 2026-12-17): for a set time, one bot or one chat works from A to Z without a
 * yes for each step: any app on the PC, installs, file moves and deletes (to the Recycle Bin),
 * the browser, sends inside the job, and purchases up to a spending cap. Off by default; only the
 * person turns it on, from a full-screen warning, by typing the confirmation phrase. It is kept
 * in memory only, so it is off again after a restart.
 *
 * What stays even in God mode (the floors, core policy/god-mode.ts): the kill switch, the cap,
 * every step in the logbook, never turning off antivirus, the firewall, Windows security or
 * updates, never opening password managers or banking apps, never typing a password or a card
 * number, never reading the engines' own token files, and no trades or crypto.
 */

/** The phrase the person types to turn it on, in either language (the screen shows the one for its language). */
export const GOD_MODE_PHRASES = Object.freeze({ en: 'I take the risk', ar: 'أتحمل المخاطرة' } as const);

/** How long it may stay on, in minutes; the screen offers these. 60 is the default. */
export const GOD_MODE_WINDOWS = Object.freeze([15, 60, 240] as const);
export type GodModeWindow = (typeof GOD_MODE_WINDOWS)[number];
export const GOD_MODE_WINDOW_DEFAULT: GodModeWindow = 60;

/** Highest spending cap one session may have, in its currency. */
export const GOD_MODE_CAP_MAX = 10_000;
export const GOD_MODE_CURRENCIES = Object.freeze(['SAR', 'USD', 'EUR', 'GBP', 'AED'] as const);
export type GodModeCurrency = (typeof GOD_MODE_CURRENCIES)[number];
/** Most sessions on at once (one per chat or bot). */
export const GOD_MODE_SESSIONS_MAX = 32;
/** Longest phrase the window may send. */
export const GOD_MODE_PHRASE_MAX = 100;

const fold = (s: string): string =>
  s
    .normalize('NFKC')
    // Arabic: drop tatweel and short vowels, one form of alef, ta marbuta as ha.
    .replace(/\p{Mn}|\u0640/gu, '')
    .replace(/[\u0622\u0623\u0625]/g, '\u0627')
    .replace(/\u0629/g, '\u0647')
    .toLowerCase()
    .replace(/[\s.!،,]+/g, ' ')
    .trim();

/** True when the typed text is the phrase in English or Arabic (case, spaces and end marks aside). */
export function godPhraseMatches(typed: unknown): boolean {
  if (typeof typed !== 'string' || typed.length > GOD_MODE_PHRASE_MAX) return false;
  const t = fold(typed);
  return t === fold(GOD_MODE_PHRASES.en) || t === fold(GOD_MODE_PHRASES.ar);
}

export const godModeScopeSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('chat'), threadId: z.uuid() }),
  z.strictObject({ kind: z.literal('bot'), botId: z.uuid() }),
]);
export type GodModeScope = z.infer<typeof godModeScopeSchema>;

const money = z.number().finite().min(0).max(GOD_MODE_CAP_MAX);

export const godModeSessionSchema = z.strictObject({
  id: z.string().min(1).max(64),
  scope: godModeScopeSchema,
  startedAt: z.string().max(40),
  /** When it turns itself off (the end of the window). */
  endsAt: z.string().max(40),
  /** It also turns off when the job it covers ends. */
  untilJobEnd: z.boolean(),
  cap: money,
  currency: z.enum(GOD_MODE_CURRENCIES),
  spent: money,
});
export type GodModeSessionView = z.infer<typeof godModeSessionSchema>;

export const godModeStateSchema = z.strictObject({
  sessions: z.array(godModeSessionSchema).max(GOD_MODE_SESSIONS_MAX),
  /** A connected app that can pay is there; without one no purchase goes through. */
  paymentReady: z.boolean(),
});
export type GodModeState = z.infer<typeof godModeStateSchema>;

/** Only the person turns it on or off, from the window; nothing here is on the MCP bridge. */
export const godModeRequestSchemas = {
  'godMode.get': z.strictObject({}),
  'godMode.enable': z.strictObject({
    scope: godModeScopeSchema,
    minutes: z.union([z.literal(15), z.literal(60), z.literal(240)]),
    untilJobEnd: z.boolean(),
    cap: money,
    currency: z.enum(GOD_MODE_CURRENCIES),
    // Checked here too, so a window that skipped the phrase is refused before main runs anything.
    phrase: z.string().max(GOD_MODE_PHRASE_MAX).refine(godPhraseMatches, { message: 'Type the phrase' }),
  }),
  // One session, or every session when none is named.
  'godMode.stop': z.strictObject({ id: z.string().min(1).max(64).optional() }),
} as const;

export const godModeResponseSchemas = {
  'godMode.get': godModeStateSchema,
  'godMode.enable': godModeStateSchema,
  'godMode.stop': godModeStateSchema,
} as const;

export type GodModeChannel = keyof typeof godModeRequestSchemas;
