import { z } from 'zod';
import { PC_APPS_MAX, PC_APP_INPUT_MAX, pcAppExe } from './pc.js';
import { attachedFileSchema, attachmentIdsSchema, attachRefusalSchema, ATTACH_FILES_MAX } from './attachments.js';
import { secretOk } from './paste.js';

/**
 * The ask bar (P12-B1, ROADMAP R10 "Point at it"): a global hotkey opens a small bar over the app
 * in front, and what the person types there goes to Majarra. The hotkey is the person's choice,
 * checked here so main and the renderer agree on what a usable chord is.
 */

export const ASK_BAR_ACCELERATOR_DEFAULT = 'Control+Alt+Space';
export const ASK_BAR_ACCELERATOR_MAX = 60;
export const ASK_BAR_TEXT_MAX = 4000;
/** Most apps the bar may read from when pointing is on (P12-F1). */
export const ASK_BAR_POINT_APPS_MAX = PC_APPS_MAX;
/** Longest draft the bar hands Majarra's window: the person's text and the quoted item. */
export const ASK_BAR_DRAFT_MAX = 8000;
/** Chords offered, in order, when the chosen one is held by another app. */
export const ASK_BAR_OFFERS = ['Control+Alt+Space', 'Control+Alt+M', 'Control+Alt+J', 'Alt+Shift+M', 'Control+Alt+Shift+Space'] as const;

/** The kill switch's chord (main's KILL_SWITCH_ACCELERATOR); the ask bar may never take it. */
const KILL_SWITCH_CHORD = 'CommandOrControl+Shift+.';

const MODIFIERS: Readonly<Record<string, string>> = {
  control: 'Control',
  ctrl: 'Control',
  commandorcontrol: 'Control',
  cmdorctrl: 'Control',
  alt: 'Alt',
  option: 'Alt',
  shift: 'Shift',
  super: 'Super',
  win: 'Super',
  meta: 'Super',
  command: 'Super',
  cmd: 'Super',
};

const NAMED_KEYS: Readonly<Record<string, string>> = {
  space: 'Space',
  enter: 'Enter',
  return: 'Enter',
  tab: 'Tab',
  backspace: 'Backspace',
  insert: 'Insert',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pagedown: 'PageDown',
  up: 'Up',
  down: 'Down',
  left: 'Left',
  right: 'Right',
};

const PUNCTUATION = new Set(['.', ',', '/', ';', "'", '[', ']', '\\', '-', '=', '`']);

function normaliseKey(raw: string): string | null {
  if (/^[a-z0-9]$/i.test(raw)) return raw.toUpperCase();
  if (/^f([1-9]|1[0-9]|2[0-4])$/i.test(raw)) return raw.toUpperCase();
  if (PUNCTUATION.has(raw)) return raw;
  return NAMED_KEYS[raw.toLowerCase()] ?? null;
}

/**
 * One spelling of a chord on Windows: modifiers in a fixed order then the key, so
 * "ctrl+alt+space" and "Alt+CommandOrControl+Space" compare equal. Null when it is not a chord a
 * global hotkey can use: it needs Control, Alt or Super (Shift alone would eat typing), exactly
 * one key, and no modifier twice.
 */
export function normaliseAccelerator(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > ASK_BAR_ACCELERATOR_MAX) return null;
  // "+" is a separator, so a chord ending in the plus key is not supported.
  const parts = value.split('+').map((part) => part.trim());
  if (parts.some((part) => part.length === 0)) return null;
  const last = parts[parts.length - 1];
  const key = last === undefined ? null : normaliseKey(last);
  if (!key) return null;
  const mods = new Set<string>();
  for (const part of parts.slice(0, -1)) {
    const mod = MODIFIERS[part.toLowerCase()];
    if (!mod || mods.has(mod)) return null;
    mods.add(mod);
  }
  if (!mods.has('Control') && !mods.has('Alt') && !mods.has('Super')) return null;
  const order = ['Control', 'Alt', 'Shift', 'Super'].filter((mod) => mods.has(mod));
  return [...order, key].join('+');
}

/** True when the chord is usable and is not the kill switch's. */
export function isAskBarAccelerator(value: unknown): value is string {
  const chord = normaliseAccelerator(value);
  return chord !== null && chord !== normaliseAccelerator(KILL_SWITCH_CHORD);
}

const pointAppName = z
  .string()
  .max(PC_APP_INPUT_MAX)
  .refine((v) => pcAppExe(v) !== null, { message: 'Not a program file' });

/**
 * P12-F1: the item the bar read when it opened, as the bar shows it on its chip. Main has already
 * gated and capped it (P12-B2); these limits only keep a bad sender out.
 */
export const askBarItemSchema = z.strictObject({
  exe: z.string().min(1).max(261),
  title: z.string().max(201),
  kind: z.string().max(65),
  name: z.string().max(301),
  text: z.string().max(2001),
});
export type AskBarItem = z.output<typeof askBarItemSchema>;

const acceleratorSchema = z
  .string()
  .max(ASK_BAR_ACCELERATOR_MAX)
  .refine(isAskBarAccelerator, { message: 'A chord with Control, Alt or Win and one key, not the kill switch' });

/**
 * The bar as main reports it. `registered` is false when the bar is on but Windows or another app
 * holds the chord; `problem` says why the last change was not made ("taken": the new chord is
 * held elsewhere, so the old one stays).
 */
export const askBarStateSchema = z.strictObject({
  enabled: z.boolean(),
  accelerator: acceleratorSchema,
  registered: z.boolean(),
  problem: z.enum(['taken']).nullable(),
  /** When the chord is held by another app: one this PC has free, to offer instead. */
  offer: acceleratorSchema.nullable(),
  /** P12-F1: read what the person points at when the bar opens. Off until they turn it on. */
  point: z.boolean(),
  /** The program files the bar may read from; nothing is read from any other app. */
  pointApps: z.array(z.string()).max(ASK_BAR_POINT_APPS_MAX),
});
export type AskBarState = z.output<typeof askBarStateSchema>;

export const askBarRequestSchemas = {
  'askBar.get': z.strictObject({}),
  /** Turn the hotkey on or off and choose its chord. */
  'askBar.set': z.strictObject({
    enabled: z.boolean(),
    accelerator: acceleratorSchema,
    /** Left out: unchanged. */
    point: z.boolean().optional(),
    /** Left out: unchanged. Each name is kept as its program file (`notepad.exe`). */
    pointApps: z.array(pointAppName).max(ASK_BAR_POINT_APPS_MAX).optional(),
  }),
  /** From the bar: what it read when it opened, or null when nothing was read or pointing is off. */
  'askBar.item': z.strictObject({}),
  /** From the bar: hide it (Esc, or after sending). */
  'askBar.close': z.strictObject({}),
  /** From the bar: hand the text to Majarra's window as a new chat's draft, then hide the bar. */
  'askBar.submit': z.strictObject({
    text: z.string().trim().min(1).max(ASK_BAR_TEXT_MAX),
    /** False when the person took the item off the bar; it is then left out of the draft. */
    withItem: z.boolean().optional(),
  }),
  /**
   * P12-B4, from the bar: start a new chat with the text and answer it in the bar. The item the bar
   * read goes with it as outside text, quoted and marked as data; the bar stays open.
   */
  'askBar.ask': z.strictObject({
    text: z.string().trim().min(1).max(ASK_BAR_TEXT_MAX),
    /** False when the person took the item off the bar; it is then left out. */
    withItem: z.boolean().optional(),
    /** The bot to ask; left out for Majarra's default engine. Main checks that it exists. */
    botId: z.string().min(1).max(128).optional(),
    /** P12-B5: work on it as a job (plan, steps, checks) until it is done, not one answer. */
    job: z.boolean().optional(),
    /**
     * P12-B6: check the figures in the item against the files and mail the bot can read. Main reads
     * the figures from the item and adds them to the question; it refuses when the item has none.
     */
    factCheck: z.boolean().optional(),
    /** P12-O3b: files picked with askBar.attach, by id. Their text goes as outside text too. */
    attachments: attachmentIdsSchema.optional(),
    secretOk,
  }),
  /**
   * P12-O3b, from the bar: main's own open dialog, over the bar, for files to send with the
   * question. The bar stays open while it shows; only ids and names come back.
   */
  'askBar.attach': z.strictObject({}),
  /** P12-B4, from the bar: show a chat it started in Majarra's window, then hide the bar. */
  'askBar.open': z.strictObject({ threadId: z.uuid() }),
} as const;

export const askBarResponseSchemas = {
  'askBar.get': askBarStateSchema,
  'askBar.set': askBarStateSchema,
  'askBar.item': z.strictObject({ item: askBarItemSchema.nullable() }),
  'askBar.close': z.strictObject({ closed: z.literal(true) }),
  'askBar.submit': z.strictObject({ sent: z.literal(true) }),
  // A run to follow, or (P12-B5) a job; the job's own runs show in Majarra's window.
  'askBar.ask': z.union([
    z.strictObject({ threadId: z.uuid(), runId: z.uuid() }),
    z.strictObject({ threadId: z.uuid(), jobId: z.string().min(1).max(128) }),
  ]),
  'askBar.attach': z.strictObject({
    files: z.array(attachedFileSchema).max(ATTACH_FILES_MAX),
    refused: z.array(attachRefusalSchema).max(ATTACH_FILES_MAX),
  }),
  'askBar.open': z.strictObject({ opened: z.literal(true) }),
} as const;

/**
 * What main pushes to Majarra's own window on ASK_BAR_DRAFT_CHANNEL: a new chat's draft, or
 * (P12-B4) a chat the bar started, to show.
 */
export const askBarDraftPayloadSchema = z.union([
  z.strictObject({ text: z.string().min(1).max(ASK_BAR_DRAFT_MAX) }),
  z.strictObject({ threadId: z.uuid() }),
]);
export type AskBarDraftPayload = z.output<typeof askBarDraftPayloadSchema>;

export type AskBarChannel = keyof typeof askBarRequestSchemas;
