import { z } from 'zod';

/**
 * The ask bar (P12-B1, ROADMAP R10 "Point at it"): a global hotkey opens a small bar over the app
 * in front, and what the person types there goes to Majarra. The hotkey is the person's choice,
 * checked here so main and the renderer agree on what a usable chord is.
 */

export const ASK_BAR_ACCELERATOR_DEFAULT = 'Control+Alt+Space';
export const ASK_BAR_ACCELERATOR_MAX = 60;
export const ASK_BAR_TEXT_MAX = 4000;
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
});
export type AskBarState = z.output<typeof askBarStateSchema>;

export const askBarRequestSchemas = {
  'askBar.get': z.strictObject({}),
  /** Turn the hotkey on or off and choose its chord. */
  'askBar.set': z.strictObject({ enabled: z.boolean(), accelerator: acceleratorSchema }),
  /** From the bar: hide it (Esc, or after sending). */
  'askBar.close': z.strictObject({}),
  /** From the bar: hand the text to Majarra's window as a new chat's draft, then hide the bar. */
  'askBar.submit': z.strictObject({ text: z.string().trim().min(1).max(ASK_BAR_TEXT_MAX) }),
} as const;

export const askBarResponseSchemas = {
  'askBar.get': askBarStateSchema,
  'askBar.set': askBarStateSchema,
  'askBar.close': z.strictObject({ closed: z.literal(true) }),
  'askBar.submit': z.strictObject({ sent: z.literal(true) }),
} as const;

/** What main pushes to Majarra's own window on ASK_BAR_DRAFT_CHANNEL. */
export const askBarDraftPayloadSchema = z.strictObject({ text: z.string().min(1).max(ASK_BAR_TEXT_MAX) });
export type AskBarDraftPayload = z.output<typeof askBarDraftPayloadSchema>;

export type AskBarChannel = keyof typeof askBarRequestSchemas;
