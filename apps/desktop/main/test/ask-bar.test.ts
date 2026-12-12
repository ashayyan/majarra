import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LogEntry } from '../src/log.js';
import type { GlobalShortcutLike } from '../src/kill-switch.js';
import {
  AskBar,
  askBarBounds,
  openAskBarSettings,
  sendAskBarDraft,
  type AskBarChoice,
  type AskBarSettings,
  type AskBarWindowLike,
} from '../src/ask-bar.js';

const dirs: string[] = [];
const tempDir = () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'majarra-askbar-'));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** Stand-in for Electron's globalShortcut; `taken` lists chords another app holds. */
class FakeShortcuts implements GlobalShortcutLike {
  readonly registered = new Map<string, () => void>();
  readonly taken = new Set<string>();
  register(accelerator: string, callback: () => void): boolean {
    if (this.taken.has(accelerator) || this.registered.has(accelerator)) return false;
    this.registered.set(accelerator, callback);
    return true;
  }
  unregister(accelerator: string): void {
    this.registered.delete(accelerator);
  }
  press(accelerator: string): void {
    this.registered.get(accelerator)?.();
  }
}

class FakeWindow implements AskBarWindowLike {
  visible = false;
  destroyed = false;
  presented = 0;
  isDestroyed = () => this.destroyed;
  isVisible = () => this.visible;
  present = () => {
    this.presented += 1;
    this.visible = true;
  };
  hide = () => {
    this.visible = false;
  };
  destroy = () => {
    this.destroyed = true;
    this.visible = false;
  };
}

function memorySettings(start: AskBarChoice = { enabled: true, accelerator: 'Control+Alt+Space' }): AskBarSettings & { saved: AskBarChoice[] } {
  let current = start;
  const saved: AskBarChoice[] = [];
  return {
    saved,
    get: () => current,
    set: (choice) => {
      current = choice;
      saved.push(choice);
      return choice;
    },
  };
}

function setup(start?: AskBarChoice) {
  const shortcuts = new FakeShortcuts();
  const settings = memorySettings(start);
  const windows: FakeWindow[] = [];
  const drafts: string[] = [];
  const logs: LogEntry[] = [];
  let windowTakesDrafts = true;
  const bar = new AskBar({
    globalShortcut: shortcuts,
    settings,
    log: (entry) => logs.push(entry),
    createWindow: () => {
      const win = new FakeWindow();
      windows.push(win);
      return win;
    },
    sendDraft: (text) => {
      if (!windowTakesDrafts) return false;
      drafts.push(text);
      return true;
    },
  });
  return { bar, shortcuts, settings, windows, drafts, logs, noWindow: () => (windowTakesDrafts = false) };
}

describe('ask bar settings (P12-B1)', () => {
  it('starts on with Ctrl+Alt+Space and keeps a change in settings.json beside other keys', () => {
    const dir = tempDir();
    writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ locale: 'ar' }));
    const settings = openAskBarSettings(dir);
    expect(settings.get()).toEqual({ enabled: true, accelerator: 'Control+Alt+Space' });
    settings.set({ enabled: false, accelerator: 'Control+Alt+K' });
    const file = JSON.parse(readFileSync(path.join(dir, 'settings.json'), 'utf8'));
    expect(file).toEqual({ locale: 'ar', askBar: { enabled: false, accelerator: 'Control+Alt+K' } });
    expect(openAskBarSettings(dir).get()).toEqual({ enabled: false, accelerator: 'Control+Alt+K' });
  });

  it('ignores a saved chord it cannot use, such as the kill switch', () => {
    const dir = tempDir();
    writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ askBar: { enabled: true, accelerator: 'CommandOrControl+Shift+.' } }));
    expect(openAskBarSettings(dir).get()).toEqual({ enabled: true, accelerator: 'Control+Alt+Space' });
  });
});

describe('ask bar hotkey (P12-B1)', () => {
  it('registers the chord on start and the hotkey opens, then hides, the bar', () => {
    const { bar, shortcuts, windows } = setup();
    expect(bar.start()).toEqual({ enabled: true, accelerator: 'Control+Alt+Space', registered: true, problem: null, offer: null });
    shortcuts.press('Control+Alt+Space');
    expect(windows).toHaveLength(1);
    expect(windows[0]?.visible).toBe(true);
    shortcuts.press('Control+Alt+Space');
    expect(windows[0]?.visible).toBe(false);
    shortcuts.press('Control+Alt+Space');
    expect(windows).toHaveLength(1);
    expect(windows[0]?.presented).toBe(2);
  });

  it('logs a chord another app holds and stays usable', () => {
    const { bar, shortcuts, logs } = setup();
    shortcuts.taken.add('Control+Alt+Space');
    expect(bar.start()).toMatchObject({ enabled: true, registered: false, offer: 'Control+Alt+M' });
    expect(logs).toEqual([{ event: 'ask-bar-hotkey-unavailable', accelerator: 'Control+Alt+Space' }]);
    // The offer was only tried: nothing is held until the person picks it.
    expect(shortcuts.registered.size).toBe(0);
  });

  it('offers the next free chord, or none when every offer is held elsewhere', () => {
    const { bar, shortcuts } = setup();
    for (const chord of ['Control+Alt+Space', 'Control+Alt+M']) shortcuts.taken.add(chord);
    expect(bar.start().offer).toBe('Control+Alt+J');
    for (const chord of ['Control+Alt+J', 'Alt+Shift+M', 'Control+Alt+Shift+Space']) shortcuts.taken.add(chord);
    expect(bar.state().offer).toBeNull();
  });

  it('does not register while off', () => {
    const { bar, shortcuts } = setup({ enabled: false, accelerator: 'Control+Alt+Space' });
    expect(bar.start()).toMatchObject({ enabled: false, registered: false });
    expect(shortcuts.registered.size).toBe(0);
  });

  it('moves to a new chord, letting go of the old one', () => {
    const { bar, shortcuts, settings } = setup();
    bar.start();
    expect(bar.set({ enabled: true, accelerator: 'alt+ctrl+k' })).toEqual({
      enabled: true,
      accelerator: 'Control+Alt+K',
      registered: true,
      problem: null,
      offer: null,
    });
    expect([...shortcuts.registered.keys()]).toEqual(['Control+Alt+K']);
    expect(settings.saved.at(-1)).toEqual({ enabled: true, accelerator: 'Control+Alt+K' });
  });

  it('keeps the old chord when the new one is taken, and saves nothing', () => {
    const { bar, shortcuts, settings } = setup();
    bar.start();
    shortcuts.taken.add('Control+Alt+K');
    expect(bar.set({ enabled: true, accelerator: 'Control+Alt+K' })).toEqual({
      enabled: true,
      accelerator: 'Control+Alt+Space',
      registered: true,
      problem: 'taken',
      offer: 'Control+Alt+M',
    });
    expect([...shortcuts.registered.keys()]).toEqual(['Control+Alt+Space']);
    expect(settings.saved).toEqual([]);
  });

  it('turning on with a taken chord saves the choice and says so', () => {
    const { bar, shortcuts, settings } = setup({ enabled: false, accelerator: 'Control+Alt+Space' });
    bar.start();
    shortcuts.taken.add('Control+Alt+Space');
    expect(bar.set({ enabled: true, accelerator: 'Control+Alt+Space' })).toEqual({
      enabled: true,
      accelerator: 'Control+Alt+Space',
      registered: false,
      problem: 'taken',
      offer: 'Control+Alt+M',
    });
    expect(settings.saved).toEqual([{ enabled: true, accelerator: 'Control+Alt+Space' }]);
  });

  it('turning off lets go of the chord and hides the bar', () => {
    const { bar, shortcuts, windows } = setup();
    bar.start();
    bar.open();
    expect(bar.set({ enabled: false, accelerator: 'Control+Alt+Space' })).toMatchObject({ enabled: false, registered: false });
    expect(shortcuts.registered.size).toBe(0);
    expect(windows[0]?.visible).toBe(false);
  });

  it('refuses the kill switch chord', () => {
    const { bar } = setup();
    expect(() => bar.set({ enabled: true, accelerator: 'Control+Shift+.' })).toThrow(TypeError);
  });

  it('quitting lets go of the chord and destroys the window', () => {
    const { bar, shortcuts, windows } = setup();
    bar.start();
    bar.open();
    bar.dispose();
    expect(shortcuts.registered.size).toBe(0);
    expect(windows[0]?.destroyed).toBe(true);
    expect(() => bar.close()).not.toThrow();
  });

  it('makes a new window if the old one was destroyed', () => {
    const { bar, windows } = setup();
    bar.open();
    windows[0]?.destroy();
    bar.open();
    expect(windows).toHaveLength(2);
  });
});

describe('ask bar submit (P12-B1)', () => {
  it('hands the trimmed text to Majarra as a draft and hides the bar', () => {
    const { bar, windows, drafts, logs } = setup();
    bar.open();
    expect(bar.submit('  What is this?  ')).toBe(true);
    expect(drafts).toEqual(['What is this?']);
    expect(windows[0]?.visible).toBe(false);
    // The log keeps the length only, never the words.
    expect(logs).toEqual([{ event: 'ask-bar-submit', sent: true, length: 13 }]);
  });

  it('keeps the bar open when no window took the draft', () => {
    const { bar, windows, noWindow } = setup();
    bar.open();
    noWindow();
    expect(bar.submit('hello')).toBe(false);
    expect(windows[0]?.visible).toBe(true);
  });

  it('ignores blank text', () => {
    const { bar, drafts } = setup();
    expect(bar.submit('   ')).toBe(false);
    expect(drafts).toEqual([]);
  });
});

describe('sendAskBarDraft (P12-B1)', () => {
  it('pushes a valid draft on askBar.draft', () => {
    const target = { isDestroyed: () => false, send: vi.fn() };
    expect(sendAskBarDraft(target, 'hi')).toBe(true);
    expect(target.send).toHaveBeenCalledWith('askBar.draft', { text: 'hi' });
  });

  it('sends nothing to a closed window, nothing too long, and survives a throwing send', () => {
    expect(sendAskBarDraft(null, 'hi')).toBe(false);
    expect(sendAskBarDraft({ isDestroyed: () => true, send: vi.fn() }, 'hi')).toBe(false);
    const target = { isDestroyed: () => false, send: vi.fn() };
    expect(sendAskBarDraft(target, 'a'.repeat(4001))).toBe(false);
    expect(target.send).not.toHaveBeenCalled();
    const throwing = {
      isDestroyed: () => false,
      send: () => {
        throw new Error('gone');
      },
    };
    expect(sendAskBarDraft(throwing, 'hi')).toBe(false);
  });
});

describe('askBarBounds (P12-B1)', () => {
  it('centres the bar a quarter of the way down the screen it opens on', () => {
    expect(askBarBounds({ x: 0, y: 0, width: 1920, height: 1040 })).toEqual({ x: 640, y: 260, width: 640, height: 132 });
    expect(askBarBounds({ x: 1920, y: 0, width: 1280, height: 680 })).toEqual({ x: 2240, y: 170, width: 640, height: 132 });
  });

  it('fits a narrow screen', () => {
    expect(askBarBounds({ x: 0, y: 0, width: 400, height: 300 })).toEqual({ x: 16, y: 75, width: 368, height: 132 });
  });
});
