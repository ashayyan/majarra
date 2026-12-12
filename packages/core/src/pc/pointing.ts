/**
 * Pointing (P12-B2): what the person points at when they open the ask bar, read so a bot can talk
 * about it. A read only: nothing is clicked or typed, and no bot asks for it; only the person's
 * hotkey does.
 *
 * The item is empty (never a partial read) when it is a password field, when the app is one that
 * stays closed to bots (password managers, banking apps, the system's security settings), or when
 * the person has not allowed pointing at that app. Every text field is capped, control characters
 * are dropped, and the item is always handed to a bot as untrusted screen text.
 */
import { closedApp, type PcApp, type PcClosedReason } from './pc-control.js';

/** The element under the pointer, or failing that the focused one. */
export type PointMode = 'pointer' | 'focus';

/** What the driver read, before the gate: raw and unchecked. */
export interface PointRead {
  readonly app: PcApp;
  /** The control's kind in the person's language, such as "edit" or "button". */
  readonly kind: string;
  readonly name: string;
  readonly value: string;
  /** Text the person selected inside the control, when it has any. */
  readonly selection: string;
  /** True when the control is a password field: nothing else of it is used. */
  readonly password: boolean;
}

/** The driver's side: one read of the element under the pointer or in focus. */
export interface PcPointer {
  /** Null when nothing can be read there (the desktop, a window that ended). */
  point(mode: PointMode, signal?: AbortSignal): Promise<PointRead | null>;
}

export const POINT_APP_MAX = 260;
export const POINT_TITLE_MAX = 200;
export const POINT_KIND_MAX = 64;
export const POINT_NAME_MAX = 300;
export const POINT_TEXT_MAX = 2_000;

/** The item a bot may be given. Its words came from the screen: untrusted. */
export interface PointedItem {
  readonly exe: string;
  readonly title: string;
  readonly kind: string;
  readonly name: string;
  /** The selection when there is one, else the control's value; empty when neither. */
  readonly text: string;
}

export type PointEmptyReason = 'nothing' | 'password' | 'not-allowed' | PcClosedReason;

export type PointResult =
  | { readonly status: 'item'; readonly item: PointedItem }
  | { readonly status: 'empty'; readonly reason: PointEmptyReason; readonly exe?: string };

export interface PointOptions {
  /** Whether the person allows pointing at this program (a lowercase file name such as `notepad.exe`). */
  readonly allowed: (exe: string) => boolean;
}

// eslint-disable-next-line no-control-regex
const BAD_IN_LINE = /[\u0000-\u001f\u007f-\u009f\u200b\u202a-\u202e\u2066-\u2069]/g;
// eslint-disable-next-line no-control-regex
const BAD_IN_TEXT = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200b\u202a-\u202e\u2066-\u2069]/g;

/**
 * Control characters and direction overrides out (each becomes a space), then capped. Selected
 * text keeps its new lines; every other field is one line.
 */
function clean(text: string, max: number, lines = false): string {
  const unified = text.normalize('NFC').replace(/\r\n?/g, '\n');
  const flat = unified.replace(lines ? BAD_IN_TEXT : BAD_IN_LINE, ' ');
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

/** The program file as the allow list keys it. */
export function pointExe(exe: string): string {
  return exe.trim().toLowerCase().replace(/^.*[\\/]/, '');
}

/**
 * Read what the person points at and gate it. A driver failure is an empty item, never an error
 * shown in the bar as if it came from the app.
 */
export async function readPointed(pointer: PcPointer, mode: PointMode, options: PointOptions, signal?: AbortSignal): Promise<PointResult> {
  let read: PointRead | null;
  try {
    read = await pointer.point(mode, signal);
  } catch {
    return { status: 'empty', reason: 'nothing' };
  }
  if (!read || typeof read.app?.exe !== 'string' || read.app.exe.trim() === '') return { status: 'empty', reason: 'nothing' };
  const exe = pointExe(read.app.exe);
  const closed = closedApp(read.app);
  if (closed) return { status: 'empty', reason: closed, exe };
  if (!options.allowed(exe)) return { status: 'empty', reason: 'not-allowed', exe };
  if (read.password) return { status: 'empty', reason: 'password', exe };
  const text = read.selection.trim() !== '' ? read.selection : read.value;
  const item: PointedItem = {
    exe: clean(exe, POINT_APP_MAX),
    title: clean(read.app.title, POINT_TITLE_MAX).trim(),
    kind: clean(read.kind, POINT_KIND_MAX).trim(),
    name: clean(read.name, POINT_NAME_MAX).trim(),
    text: clean(text, POINT_TEXT_MAX, true).trim(),
  };
  if (item.name === '' && item.text === '' && item.title === '') return { status: 'empty', reason: 'nothing', exe };
  return { status: 'item', item };
}
