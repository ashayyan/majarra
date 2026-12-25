/**
 * Keymap (UX-5, docs/UX.md §1.7): the one table of app-wide shortcuts.
 *
 * - Ctrl+K           command palette
 * - Ctrl+1..9        n-th thread in the rail
 * - Ctrl+Tab         next chat in the rail; Ctrl+Shift+Tab the one before (P7-F3)
 * - Ctrl+N           new chat
 * - Ctrl+L           put the cursor in the message box (P7-F3)
 * - Ctrl+Shift+G     open the changes of a chat that has a git copy (P7-F3)
 * - Ctrl+/           the shortcuts sheet (P7-F3)
 * - Ctrl+Shift+.     stop all bots (the kill switch: works even with a dialog open)
 * - Esc              cancel the running turn, only while the thread has focus and no dialog is open
 *
 * Keys are matched on event.code (the physical key), so they work the same on every keyboard
 * layout. Plain keys other than Esc are never bound, so typing in a text field is never taken over;
 * Ctrl combos work everywhere.
 *
 * The person can give an action other keys (overrides.ts): always with Ctrl, never keys that are taken.
 *
 * Every action only moves, shows or stops. No key here sends a message, pays or approves anything
 * (keymap.test.ts checks every key and modifier mix). A waiting question has two keys of its own,
 * heard by its card and not by this table: Ctrl+Enter allows it once and Esc denies it (approval/ApprovalCard.tsx).
 */

import type { MessageKey } from '../i18n';

export type KeyAction =
  | { type: 'palette' }
  | { type: 'thread'; index: number }
  | { type: 'stepThread'; by: 1 | -1 }
  | { type: 'newChat' }
  | { type: 'focusComposer' }
  | { type: 'openChanges' }
  | { type: 'shortcuts' }
  | { type: 'stopAll' }
  | { type: 'cancelRun' };

/** The parts of a KeyboardEvent the keymap reads. */
export interface KeyLike {
  code: string;
  key: string;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  isComposing: boolean;
}

export interface KeyContext {
  /** A modal dialog (the palette) is open: it handles its own keys. */
  modalOpen: boolean;
  /** Focus is inside the thread (messages or composer). */
  inThread: boolean;
}

/** A shortcut as shown on key caps and as aria-keyshortcuts. */
export interface Shortcut {
  keys: readonly string[];
  aria: string;
}

/** A shortcut that holds Ctrl: the key by its place on the keyboard, and whether Shift goes with it. */
export interface AppKey extends Shortcut {
  code: string;
  shift: boolean;
}

/** What is written on the keys that are no letter or digit, and their names for a screen reader where the mark is none. */
const CAPS: Readonly<Record<string, string>> = {
  Comma: ',',
  Period: '.',
  Slash: '/',
  Semicolon: ';',
  Quote: "'",
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Backquote: '`',
};

export function appKey(code: string, shift: boolean): AppKey {
  const cap = CAPS[code] ?? code.replace(/^(?:Key|Digit|Numpad)(?=.)/, '');
  const mods = shift ? ['Shift'] : [];
  return { code, shift, keys: ['Ctrl', ...mods, cap], aria: ['Control', ...mods, code === 'Period' ? 'Period' : cap].join('+') };
}

export const SHORTCUTS = Object.freeze({
  palette: appKey('KeyK', false),
  newChat: appKey('KeyN', false),
  nextThread: appKey('Tab', false),
  prevThread: appKey('Tab', true),
  focusComposer: appKey('KeyL', false),
  openChanges: appKey('KeyG', true),
  shortcuts: appKey('Slash', false),
  stopAll: appKey('Period', true),
  cancelRun: { keys: ['Esc'], aria: 'Escape' },
}) satisfies Readonly<Record<string, Shortcut>>;

/** The actions whose keys the person can change. Esc is not one: it closes and stops everywhere. */
export type KeyActionName = Exclude<keyof typeof SHORTCUTS, 'cancelRun'>;
export const APP_KEYS = Object.keys(SHORTCUTS).filter((name): name is KeyActionName => name !== 'cancelRun');
/** The person's own keys (overrides.ts). Stop all's is a second one. */
export type OwnKeys = Readonly<Partial<Record<KeyActionName, AppKey>>>;

const ACTION: Readonly<Record<KeyActionName, KeyAction>> = {
  palette: { type: 'palette' },
  newChat: { type: 'newChat' },
  nextThread: { type: 'stepThread', by: 1 },
  prevThread: { type: 'stepThread', by: -1 },
  focusComposer: { type: 'focusComposer' },
  openChanges: { type: 'openChanges' },
  shortcuts: { type: 'shortcuts' },
  stopAll: { type: 'stopAll' },
};

/** The keys a waiting question answers to, while its chat is on show. */
export const QUESTION_KEYS = {
  allowOnce: { keys: ['Ctrl', 'Enter'], aria: 'Control+Enter' },
  deny: { keys: ['Esc'], aria: 'Escape' },
} as const satisfies Record<string, Shortcut>;

/** Rail threads reachable by Ctrl+digit. */
export const THREAD_KEYS = 9;

/** Ctrl+(index+1) for the first nine threads, null after. */
export function threadShortcut(index: number): Shortcut | null {
  if (!Number.isInteger(index) || index < 0 || index >= THREAD_KEYS) return null;
  const digit = String(index + 1);
  return { keys: ['Ctrl', digit], aria: `Control+${digit}` };
}

/** The digit a key types, 1 to 9: Ctrl with it opens that chat. */
export function digitOf(code: string): number | null {
  const digit = /^(?:Digit|Numpad)([1-9])$/.exec(code);
  return digit ? Number(digit[1]) : null;
}

const only = (e: KeyLike, mods: { ctrl: boolean; shift: boolean }) =>
  e.ctrlKey === mods.ctrl && e.shiftKey === mods.shift && !e.altKey && !e.metaKey;

export function resolveKey(e: KeyLike, ctx: KeyContext, own: OwnKeys = {}): KeyAction | null {
  if (e.isComposing) return null;
  const is = (key: AppKey | undefined) => key !== undefined && e.code === key.code && only(e, { ctrl: true, shift: key.shift });

  // The kill switch is never blocked, and its own keys always work.
  if (is(SHORTCUTS.stopAll) || is(own.stopAll)) return ACTION.stopAll;
  if (ctx.modalOpen) return null;

  const name = APP_KEYS.find((x) => x !== 'stopAll' && is(own[x] ?? SHORTCUTS[x]));
  if (name) return ACTION[name];
  const digit = digitOf(e.code);
  if (digit !== null && only(e, { ctrl: true, shift: false })) return { type: 'thread', index: digit - 1 };

  if (only(e, { ctrl: false, shift: false }) && e.code === 'Escape' && ctx.inThread) return { type: 'cancelRun' };
  return null;
}

/** Marks the thread region; Esc cancels only from inside it. */
export const THREAD_SCOPE_ATTR = 'data-keymap-scope';
export const THREAD_SCOPE = 'thread';

export function contextFor(target: EventTarget | null, modalOpen: boolean): KeyContext {
  const el = target instanceof Element ? target : null;
  return { modalOpen, inThread: Boolean(el?.closest(`[${THREAD_SCOPE_ATTR}="${THREAD_SCOPE}"]`)) };
}

/** Keys the palette itself answers to, as its footer shows them. */
export const PALETTE_KEYS = {
  move: ['↑', '↓'],
  run: ['Enter'],
  close: SHORTCUTS.cancelRun.keys,
} as const;

/** The sheet's own close key, besides Esc: the same one that opened it. */
export const isSheetToggle = (e: KeyLike, own: OwnKeys = {}): boolean => resolveKey(e, { modalOpen: false, inThread: false }, own)?.type === 'shortcuts';

/** One row of the shortcuts sheet. `id` is a SHORTCUTS or QUESTION_KEYS name, or 'thread' for Ctrl+1..9. */
export interface SheetRow {
  id: keyof typeof SHORTCUTS | keyof typeof QUESTION_KEYS | 'thread';
  label: MessageKey;
  shortcut: Shortcut;
}

export interface SheetGroup {
  title: MessageKey;
  rows: readonly SheetRow[];
}

/** What the shortcuts sheet (Ctrl+/) shows, in order. keymap.test.ts checks it covers SHORTCUTS. */
export const SHEET: readonly SheetGroup[] = [
  {
    title: 'shortcutsChats',
    rows: [
      { id: 'newChat', label: 'chatNew', shortcut: SHORTCUTS.newChat },
      { id: 'thread', label: 'keyThreadJump', shortcut: { keys: ['Ctrl', `1…${THREAD_KEYS}`], aria: 'Control+1' } },
      { id: 'nextThread', label: 'keyNextThread', shortcut: SHORTCUTS.nextThread },
      { id: 'prevThread', label: 'keyPrevThread', shortcut: SHORTCUTS.prevThread },
    ],
  },
  {
    title: 'shortcutsWriting',
    rows: [
      { id: 'focusComposer', label: 'cmdFocusComposer', shortcut: SHORTCUTS.focusComposer },
      { id: 'cancelRun', label: 'keyCancelRun', shortcut: SHORTCUTS.cancelRun },
      { id: 'stopAll', label: 'stopAll', shortcut: SHORTCUTS.stopAll },
    ],
  },
  {
    title: 'shortcutsAnswer',
    rows: [
      { id: 'allowOnce', label: 'keyAllowOnce', shortcut: QUESTION_KEYS.allowOnce },
      { id: 'deny', label: 'keyDeny', shortcut: QUESTION_KEYS.deny },
    ],
  },
  {
    title: 'shortcutsPanels',
    rows: [
      { id: 'palette', label: 'paletteTitle', shortcut: SHORTCUTS.palette },
      { id: 'openChanges', label: 'keyOpenChanges', shortcut: SHORTCUTS.openChanges },
      { id: 'shortcuts', label: 'keyShortcuts', shortcut: SHORTCUTS.shortcuts },
    ],
  },
];
