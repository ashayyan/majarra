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

export const SHORTCUTS = {
  palette: { keys: ['Ctrl', 'K'], aria: 'Control+K' },
  newChat: { keys: ['Ctrl', 'N'], aria: 'Control+N' },
  nextThread: { keys: ['Ctrl', 'Tab'], aria: 'Control+Tab' },
  prevThread: { keys: ['Ctrl', 'Shift', 'Tab'], aria: 'Control+Shift+Tab' },
  focusComposer: { keys: ['Ctrl', 'L'], aria: 'Control+L' },
  openChanges: { keys: ['Ctrl', 'Shift', 'G'], aria: 'Control+Shift+G' },
  shortcuts: { keys: ['Ctrl', '/'], aria: 'Control+/' },
  stopAll: { keys: ['Ctrl', 'Shift', '.'], aria: 'Control+Shift+Period' },
  cancelRun: { keys: ['Esc'], aria: 'Escape' },
} as const satisfies Record<string, Shortcut>;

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

const DIGIT = /^(?:Digit|Numpad)([1-9])$/;

const only = (e: KeyLike, mods: { ctrl: boolean; shift: boolean }) =>
  e.ctrlKey === mods.ctrl && e.shiftKey === mods.shift && !e.altKey && !e.metaKey;

export function resolveKey(e: KeyLike, ctx: KeyContext): KeyAction | null {
  if (e.isComposing) return null;

  // The kill switch is never blocked.
  if (only(e, { ctrl: true, shift: true }) && e.code === 'Period') return { type: 'stopAll' };
  if (ctx.modalOpen) return null;

  if (only(e, { ctrl: true, shift: false })) {
    if (e.code === 'KeyK') return { type: 'palette' };
    if (e.code === 'KeyN') return { type: 'newChat' };
    if (e.code === 'KeyL') return { type: 'focusComposer' };
    if (e.code === 'Tab') return { type: 'stepThread', by: 1 };
    if (e.code === 'Slash') return { type: 'shortcuts' };
    const digit = DIGIT.exec(e.code);
    if (digit) return { type: 'thread', index: Number(digit[1]) - 1 };
    return null;
  }

  if (only(e, { ctrl: true, shift: true })) {
    if (e.code === 'Tab') return { type: 'stepThread', by: -1 };
    if (e.code === 'KeyG') return { type: 'openChanges' };
    return null;
  }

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

/** The sheet's own close key, besides Esc: the same Ctrl+/ that opened it. */
export function isSheetToggle(e: KeyLike): boolean {
  return !e.isComposing && only(e, { ctrl: true, shift: false }) && e.code === 'Slash';
}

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
