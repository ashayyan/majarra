import { describe, expect, it } from 'vitest';
import { QUESTION_KEYS, resolveKey, SHEET, SHORTCUTS, threadShortcut, type KeyContext, type KeyLike } from '../src/keymap/keymap';

const OUTSIDE: KeyContext = { modalOpen: false, inThread: false };
const IN_THREAD: KeyContext = { modalOpen: false, inThread: true };
const MODAL: KeyContext = { modalOpen: true, inThread: true };

function key(code: string, init: Partial<KeyLike> = {}): KeyLike {
  return {
    code,
    key: init.key ?? '',
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    metaKey: false,
    isComposing: false,
    ...init,
  };
}
const ctrl = (code: string, init: Partial<KeyLike> = {}) => key(code, { ctrlKey: true, ...init });

describe('keymap: each binding', () => {
  it('Ctrl+K opens the command palette', () => {
    expect(resolveKey(ctrl('KeyK', { key: 'k' }), OUTSIDE)).toEqual({ type: 'palette' });
  });

  it('Ctrl+1..9 jump to the n-th thread in the rail (zero-based index)', () => {
    for (let n = 1; n <= 9; n += 1) {
      expect(resolveKey(ctrl(`Digit${n}`, { key: String(n) }), OUTSIDE)).toEqual({ type: 'thread', index: n - 1 });
    }
    expect(resolveKey(ctrl('Numpad3', { key: '3' }), OUTSIDE)).toEqual({ type: 'thread', index: 2 });
  });

  it('Ctrl+0 is not a thread jump', () => {
    expect(resolveKey(ctrl('Digit0', { key: '0' }), OUTSIDE)).toBeNull();
  });

  it('Ctrl+N starts a new chat', () => {
    expect(resolveKey(ctrl('KeyN', { key: 'n' }), OUTSIDE)).toEqual({ type: 'newChat' });
  });

  it('Ctrl+Shift+. stops all bots', () => {
    expect(resolveKey(ctrl('Period', { key: '>', shiftKey: true }), OUTSIDE)).toEqual({ type: 'stopAll' });
  });

  it('Ctrl+. and Shift+. alone do not stop anything', () => {
    expect(resolveKey(ctrl('Period', { key: '.' }), OUTSIDE)).toBeNull();
    expect(resolveKey(key('Period', { key: '>', shiftKey: true }), OUTSIDE)).toBeNull();
  });

  it('Esc cancels the running turn only when the thread has focus', () => {
    expect(resolveKey(key('Escape', { key: 'Escape' }), IN_THREAD)).toEqual({ type: 'cancelRun' });
    expect(resolveKey(key('Escape', { key: 'Escape' }), OUTSIDE)).toBeNull();
  });

  it('Esc does nothing while a dialog is open (the dialog closes itself)', () => {
    expect(resolveKey(key('Escape', { key: 'Escape' }), MODAL)).toBeNull();
  });

  it('Esc that ends an IME composition is not a cancel', () => {
    expect(resolveKey(key('Escape', { key: 'Escape', isComposing: true }), IN_THREAD)).toBeNull();
  });

  it('ignores the combos with extra modifiers: AltGr (Ctrl+Alt), Meta, Shift', () => {
    expect(resolveKey(ctrl('KeyK', { altKey: true }), OUTSIDE)).toBeNull();
    expect(resolveKey(ctrl('KeyK', { metaKey: true }), OUTSIDE)).toBeNull();
    expect(resolveKey(ctrl('KeyK', { shiftKey: true }), OUTSIDE)).toBeNull();
    expect(resolveKey(ctrl('Digit2', { shiftKey: true }), OUTSIDE)).toBeNull();
    expect(resolveKey(key('Escape', { shiftKey: true }), IN_THREAD)).toBeNull();
  });

  it('only the kill switch works while a dialog is open', () => {
    expect(resolveKey(ctrl('Period', { shiftKey: true }), MODAL)).toEqual({ type: 'stopAll' });
    expect(resolveKey(ctrl('KeyK'), MODAL)).toBeNull();
    expect(resolveKey(ctrl('Digit1'), MODAL)).toBeNull();
    expect(resolveKey(ctrl('KeyN'), MODAL)).toBeNull();
  });
});

describe('keymap: a non-Latin keyboard layout (physical keys, event.code)', () => {
  it('Ctrl+K types л on a Russian layout and still opens the palette', () => {
    expect(resolveKey(ctrl('KeyK', { key: 'л' }), OUTSIDE)).toEqual({ type: 'palette' });
  });

  it('Ctrl+N types т and still starts a new chat', () => {
    expect(resolveKey(ctrl('KeyN', { key: 'т' }), OUTSIDE)).toEqual({ type: 'newChat' });
  });

  it('Ctrl+digit still jumps when the key types a symbol (French layout)', () => {
    expect(resolveKey(ctrl('Digit4', { key: "'" }), OUTSIDE)).toEqual({ type: 'thread', index: 3 });
  });

  it('Ctrl+Shift+. on a Russian layout (key is not ".") still stops all', () => {
    expect(resolveKey(ctrl('Period', { key: 'Ю', shiftKey: true }), OUTSIDE)).toEqual({ type: 'stopAll' });
  });

  it('a letter that happens to be "k" on another physical key is not Ctrl+K', () => {
    expect(resolveKey(ctrl('Semicolon', { key: 'k' }), OUTSIDE)).toBeNull();
  });
});

describe('keymap: no stealing plain keys from text inputs', () => {
  it('plain letters, digits and the period are left alone, in the composer too', () => {
    for (const code of ['KeyK', 'KeyN', 'Digit1', 'Digit9', 'Period', 'Enter', 'Space']) {
      expect(resolveKey(key(code), IN_THREAD), code).toBeNull();
      expect(resolveKey(key(code, { shiftKey: true }), IN_THREAD), `Shift ${code}`).toBeNull();
    }
  });

  it('the Ctrl combos still work while typing in the composer', () => {
    expect(resolveKey(ctrl('KeyK'), IN_THREAD)).toEqual({ type: 'palette' });
    expect(resolveKey(ctrl('Digit2'), IN_THREAD)).toEqual({ type: 'thread', index: 1 });
  });

  it('leaves editing combos (copy, paste, undo, select all) alone', () => {
    for (const code of ['KeyC', 'KeyV', 'KeyX', 'KeyZ', 'KeyA']) {
      expect(resolveKey(ctrl(code), IN_THREAD), code).toBeNull();
    }
  });
});

describe('keymap: shortcut labels come from the same table', () => {
  it('names each shortcut for aria-keyshortcuts and shows Latin key caps', () => {
    expect(SHORTCUTS.palette).toEqual({ code: 'KeyK', shift: false, keys: ['Ctrl', 'K'], aria: 'Control+K' });
    expect(SHORTCUTS.newChat).toEqual({ code: 'KeyN', shift: false, keys: ['Ctrl', 'N'], aria: 'Control+N' });
    expect(SHORTCUTS.stopAll).toEqual({ code: 'Period', shift: true, keys: ['Ctrl', 'Shift', '.'], aria: 'Control+Shift+Period' });
    expect(SHORTCUTS.cancelRun).toEqual({ keys: ['Esc'], aria: 'Escape' });
    expect(threadShortcut(0)).toEqual({ keys: ['Ctrl', '1'], aria: 'Control+1' });
    expect(threadShortcut(8)).toEqual({ keys: ['Ctrl', '9'], aria: 'Control+9' });
    expect(threadShortcut(9)).toBeNull();
  });
});

describe('keymap P7-F3: the rest of the keyboard-first set', () => {
  it('Ctrl+L puts the cursor in the message box, from anywhere', () => {
    expect(resolveKey(ctrl('KeyL', { key: 'l' }), OUTSIDE)).toEqual({ type: 'focusComposer' });
    expect(resolveKey(ctrl('KeyL', { key: 'l' }), IN_THREAD)).toEqual({ type: 'focusComposer' });
  });

  it('Ctrl+Tab and Ctrl+Shift+Tab move to the next and previous chat in the rail', () => {
    expect(resolveKey(ctrl('Tab', { key: 'Tab' }), OUTSIDE)).toEqual({ type: 'stepThread', by: 1 });
    expect(resolveKey(ctrl('Tab', { key: 'Tab', shiftKey: true }), IN_THREAD)).toEqual({ type: 'stepThread', by: -1 });
    // Plain Tab and Shift+Tab stay focus moves.
    expect(resolveKey(key('Tab', { key: 'Tab' }), IN_THREAD)).toBeNull();
    expect(resolveKey(key('Tab', { key: 'Tab', shiftKey: true }), IN_THREAD)).toBeNull();
  });

  it('Ctrl+Shift+G opens the changes of a chat with a git copy', () => {
    expect(resolveKey(ctrl('KeyG', { key: 'G', shiftKey: true }), OUTSIDE)).toEqual({ type: 'openChanges' });
    expect(resolveKey(ctrl('KeyG', { key: 'g' }), OUTSIDE)).toBeNull();
  });

  it('Ctrl+/ shows the shortcuts sheet', () => {
    expect(resolveKey(ctrl('Slash', { key: '/' }), OUTSIDE)).toEqual({ type: 'shortcuts' });
    expect(resolveKey(ctrl('Slash', { key: '/' }), IN_THREAD)).toEqual({ type: 'shortcuts' });
  });

  it('none of the new ones work under an open dialog (it has its own keys)', () => {
    for (const e of [ctrl('KeyL'), ctrl('Tab'), ctrl('KeyG', { shiftKey: true }), ctrl('Slash')]) {
      expect(resolveKey(e, MODAL), e.code).toBeNull();
    }
  });

  it('on a Russian layout they follow the physical key, not the letter typed', () => {
    expect(resolveKey(ctrl('KeyL', { key: 'д' }), OUTSIDE)).toEqual({ type: 'focusComposer' });
    expect(resolveKey(ctrl('KeyG', { key: 'П', shiftKey: true }), OUTSIDE)).toEqual({ type: 'openChanges' });
    expect(resolveKey(ctrl('Slash', { key: '.' }), OUTSIDE)).toEqual({ type: 'shortcuts' });
    // "/" typed from another physical key (a Russian layout puts "." on Slash) is not Ctrl+/.
    expect(resolveKey(ctrl('Digit7', { key: '/' }), OUTSIDE)).toEqual({ type: 'thread', index: 6 });
    expect(resolveKey(ctrl('KeyQ', { key: 'l' }), OUTSIDE)).toBeNull();
  });

  it('the new shortcuts have labels from the same table', () => {
    expect(SHORTCUTS.focusComposer).toEqual({ code: 'KeyL', shift: false, keys: ['Ctrl', 'L'], aria: 'Control+L' });
    expect(SHORTCUTS.nextThread).toEqual({ code: 'Tab', shift: false, keys: ['Ctrl', 'Tab'], aria: 'Control+Tab' });
    expect(SHORTCUTS.prevThread).toEqual({ code: 'Tab', shift: true, keys: ['Ctrl', 'Shift', 'Tab'], aria: 'Control+Shift+Tab' });
    expect(SHORTCUTS.openChanges).toEqual({ code: 'KeyG', shift: true, keys: ['Ctrl', 'Shift', 'G'], aria: 'Control+Shift+G' });
    expect(SHORTCUTS.shortcuts).toEqual({ code: 'Slash', shift: false, keys: ['Ctrl', '/'], aria: 'Control+/' });
  });
});

describe('keymap P7-F3: no key sends, pays or approves on its own', () => {
  const SAFE = new Set(['palette', 'thread', 'stepThread', 'newChat', 'stopAll', 'cancelRun', 'focusComposer', 'openChanges', 'shortcuts']);
  const CODES = [
    ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((c) => `Key${c}`),
    ...'0123456789'.split('').map((d) => `Digit${d}`),
    'Enter', 'NumpadEnter', 'Space', 'Tab', 'Escape', 'Period', 'Comma', 'Slash', 'Semicolon', 'Quote', 'Backspace', 'Delete',
    'BracketLeft', 'BracketRight', 'Minus', 'Equal', 'Backquote', 'Backslash', 'ArrowUp', 'ArrowDown', 'F1', 'F5',
  ];

  it('every key and modifier mix maps only to moving, showing or stopping', () => {
    const seen = new Set<string>();
    for (const code of CODES) {
      for (let mask = 0; mask < 16; mask += 1) {
        const e = key(code, { ctrlKey: (mask & 1) > 0, shiftKey: (mask & 2) > 0, altKey: (mask & 4) > 0, metaKey: (mask & 8) > 0 });
        for (const ctx of [OUTSIDE, IN_THREAD, MODAL]) {
          const action = resolveKey(e, ctx);
          if (action) seen.add(action.type);
        }
      }
    }
    for (const type of seen) expect(SAFE.has(type), type).toBe(true);
  });

  it('Enter is never bound, with any modifier', () => {
    for (let mask = 0; mask < 16; mask += 1) {
      const e = key('Enter', { key: 'Enter', ctrlKey: (mask & 1) > 0, shiftKey: (mask & 2) > 0, altKey: (mask & 4) > 0, metaKey: (mask & 8) > 0 });
      expect(resolveKey(e, IN_THREAD)).toBeNull();
    }
  });
});

describe('keymap P7-F3: the sheet lists every shortcut once', () => {
  it('groups cover every SHORTCUTS entry, the keys of a waiting question and the thread jump', () => {
    const listed = SHEET.flatMap((g) => g.rows.map((r) => r.id));
    expect(new Set(listed).size).toBe(listed.length);
    for (const id of [...Object.keys(SHORTCUTS), ...Object.keys(QUESTION_KEYS)]) expect(listed, id).toContain(id);
    expect(listed).toContain('thread');
  });
});
