import { describe, expect, it } from 'vitest';
import { resolveKey, SHORTCUTS, threadShortcut, type KeyContext, type KeyLike } from '../src/keymap/keymap';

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

describe('keymap: Arabic keyboard layout (physical keys, event.code)', () => {
  it('Ctrl+K types ن on the Arabic layout and still opens the palette', () => {
    expect(resolveKey(ctrl('KeyK', { key: 'ن' }), OUTSIDE)).toEqual({ type: 'palette' });
  });

  it('Ctrl+N types ى and still starts a new chat', () => {
    expect(resolveKey(ctrl('KeyN', { key: 'ى' }), OUTSIDE)).toEqual({ type: 'newChat' });
  });

  it('Ctrl+digit with Arabic-Indic digits still jumps', () => {
    expect(resolveKey(ctrl('Digit4', { key: '٤' }), OUTSIDE)).toEqual({ type: 'thread', index: 3 });
  });

  it('Ctrl+Shift+. on the Arabic layout (key is not ".") still stops all', () => {
    expect(resolveKey(ctrl('Period', { key: 'ز', shiftKey: true }), OUTSIDE)).toEqual({ type: 'stopAll' });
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
    expect(SHORTCUTS.palette).toEqual({ keys: ['Ctrl', 'K'], aria: 'Control+K' });
    expect(SHORTCUTS.newChat).toEqual({ keys: ['Ctrl', 'N'], aria: 'Control+N' });
    expect(SHORTCUTS.stopAll).toEqual({ keys: ['Ctrl', 'Shift', '.'], aria: 'Control+Shift+Period' });
    expect(SHORTCUTS.cancelRun).toEqual({ keys: ['Esc'], aria: 'Escape' });
    expect(threadShortcut(0)).toEqual({ keys: ['Ctrl', '1'], aria: 'Control+1' });
    expect(threadShortcut(8)).toEqual({ keys: ['Ctrl', '9'], aria: 'Control+9' });
    expect(threadShortcut(9)).toBeNull();
  });
});
