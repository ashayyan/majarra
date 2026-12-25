import { z } from 'zod';
import { JOB_ANSWER_MAX, JOB_GOAL_MAX, JOB_ITEMS_MAX, PARKED_KINDS, jobItemViewSchema } from './job.js';
import { secretOk } from './paste.js';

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

/** The phrase the person types to turn it on; the screen shows it. */
export const GOD_MODE_PHRASE = 'I take the risk';

/** How long it may stay on, in minutes; the screen offers these. 60 is the default. */
export const GOD_MODE_WINDOWS = Object.freeze([15, 60, 240, 720, 4320] as const);
/** Past this only engines whose terms allow work with nobody there go on. */
export const GOD_MODE_ATTENDED_MINUTES = 240;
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
    .toLowerCase()
    .replace(/[\s.!,]+/g, ' ')
    .trim();

/** True when the typed text is the phrase (case, spaces and end marks aside). */
export function godPhraseMatches(typed: unknown): boolean {
  if (typeof typed !== 'string' || typed.length > GOD_MODE_PHRASE_MAX) return false;
  return fold(typed) === fold(GOD_MODE_PHRASE);
}

export const godModeScopeSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('chat'), threadId: z.uuid() }),
  z.strictObject({ kind: z.literal('bot'), botId: z.uuid() }),
]);
export type GodModeScope = z.infer<typeof godModeScopeSchema>;

const money = z.number().finite().min(0).max(GOD_MODE_CAP_MAX);

/** Where a session works: this PC, or one computer from machine.list. */
export const godModeTargetSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('pc') }),
  z.strictObject({ kind: z.literal('machine'), machineId: z.uuid() }),
]);
export type GodModeTarget = z.output<typeof godModeTargetSchema>;

export const godModeSessionSchema = z.strictObject({
  target: godModeTargetSchema,
  /** paused: the PC restarted; nothing is covered until the person presses Carry on. */
  status: z.enum(['on', 'paused']),
  /** Parked steps that wait for the person. */
  waiting: z.number().int().min(0),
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

export const GOD_ENTRY_KINDS = ['done', 'chose', 'parked', 'refused', 'sent_back', 'snapshot', 'changed', 'keeps_running', 'bought', 'sent'] as const;
export const GOD_ANSWERS = ['allow', 'done', 'skip', 'text'] as const;
export const GOD_ENDINGS = ['done', 'window', 'person', 'kill_switch', 'app_closed', 'broken_seal'] as const;
export const godEntrySchema = z.strictObject({
  id: z.uuid(),
  at: z.iso.datetime(),
  kind: z.enum(GOD_ENTRY_KINDS),
  /** null once that chat was deleted. */
  threadId: z.uuid().nullable(),
  itemPosition: z.number().int().min(0).nullable(),
  text: z.string().max(300),
  why: z.string().max(300).nullable(),
  /** A parked entry only: what is needed, so the window can offer the right button. */
  parked: z.enum(PARKED_KINDS).nullable(),
  /** The secret's label, the app's name or the page's site. */
  about: z.string().max(200).nullable(),
  /** A page the person can open with godMode.openPage. */
  hasPage: z.boolean(),
  answer: z.enum(GOD_ANSWERS).nullable(),
  snapshotId: z.uuid().nullable(),
});
export type GodEntry = z.output<typeof godEntrySchema>;
export const godReportSchema = z.strictObject({
  session: godModeSessionSchema,
  goal: z.string().max(JOB_GOAL_MAX).nullable(),
  ended: z.enum(GOD_ENDINGS).nullable(),
  items: z.array(jobItemViewSchema).max(JOB_ITEMS_MAX),
  entries: z.array(godEntrySchema).max(2000),
  more: z.boolean(),
});
export type GodReport = z.output<typeof godReportSchema>;
export const godHistorySchema = z.strictObject({
  sessions: z.array(z.strictObject({ id: z.uuid(), goal: z.string().max(JOB_GOAL_MAX).nullable(), target: godModeTargetSchema, startedAt: z.iso.datetime(), ended: z.enum(GOD_ENDINGS).nullable(), waiting: z.number().int().min(0) })).max(50),
});
/** Why godMode.enable was refused. A wrong phrase never gets this far: the request schema refuses it. */
export const GOD_ERROR_CODES = Object.freeze(['NOT_THAT_PLACE', 'NO_PROGRAMS_THERE', 'ENGINE_NEEDS_YOU'] as const);
export type GodErrorCode = (typeof GOD_ERROR_CODES)[number];

/** Only the person turns it on or off, from the window; nothing here is on the MCP bridge. */
export const godModeRequestSchemas = {
  'godMode.get': z.strictObject({}),
  'godMode.enable': z.strictObject({
    scope: godModeScopeSchema,
    /** Left out: this PC. */
    target: godModeTargetSchema.default({ kind: 'pc' }),
    minutes: z.union([z.literal(15), z.literal(60), z.literal(240), z.literal(720), z.literal(4320)]),
    untilJobEnd: z.boolean(),
    cap: money,
    currency: z.enum(GOD_MODE_CURRENCIES),
    // Checked here too, so a window that skipped the phrase is refused before main runs anything.
    phrase: z.string().max(GOD_MODE_PHRASE_MAX).refine(godPhraseMatches, { message: 'Type the phrase' }),
  }),
  // One session, or every session when none is named.
  'godMode.stop': z.strictObject({ id: z.string().min(1).max(64).optional() }),
  // Carry on after a restart.
  'godMode.confirm': z.strictObject({ id: z.uuid() }),
  'godMode.report': z.strictObject({ id: z.uuid() }),
  'godMode.history': z.strictObject({ limit: z.number().int().min(1).max(50) }),
  'godMode.answer': z.union([
    z.strictObject({ entryId: z.uuid(), answer: z.enum(['allow', 'done', 'skip']) }),
    z.strictObject({ entryId: z.uuid(), answer: z.literal('text'), text: z.string().trim().min(1).max(JOB_ANSWER_MAX), secretOk }),
  ]),
  // Opens a parked sign-in or captcha page in the bots' own browser; the window never sees the address.
  'godMode.openPage': z.strictObject({ entryId: z.uuid() }),
  'godMode.restore': z.strictObject({ sessionId: z.uuid(), snapshotId: z.uuid() }),
} as const;

export const godModeResponseSchemas = {
  'godMode.get': godModeStateSchema,
  'godMode.enable': godModeStateSchema,
  'godMode.stop': godModeStateSchema,
  'godMode.confirm': godModeStateSchema,
  'godMode.report': godReportSchema.nullable(),
  'godMode.history': godHistorySchema,
  'godMode.answer': z.strictObject({ answered: z.boolean() }),
  'godMode.openPage': z.strictObject({ opened: z.boolean() }),
  'godMode.restore': z.strictObject({
    putBack: z.number().int().min(0),
    keptNewer: z.array(z.string().max(1024)).max(200),
    /** Files that are still not as they were. */
    notPutBack: z.array(z.string().max(1024)).max(200),
  }),
} as const;

export type GodModeChannel = keyof typeof godModeRequestSchemas;
export type GodModeResponses = { [K in GodModeChannel]: z.output<(typeof godModeResponseSchemas)[K]> };
