import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LogEntry } from '../src/log.js';
import type { GlobalShortcutLike } from '../src/kill-switch.js';
import type { PcPointer, PointMode, PointRead } from '@majarra/core';
import {
  AskBar,
  askBarBounds,
  askBarContext,
  askBarDraft,
  askBarTitle,
  keptPointApps,
  openAskBarSettings,
  sendAskBarDraft,
  sendAskBarOpen,
  type AskBarChoice,
  type AskBarRoom,
  type AskBarSettings,
  type AskBarWindowLike,
  joinAskBarContexts,
} from '../src/ask-bar.js';
import { buildAskBarWindowOptions } from '../src/security.js';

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
  /** How tall the bar was made, each time it was given room, on a large screen. */
  heights: number[] = [];
  setRoom = (room: AskBarRoom) => {
    this.heights.push(askBarBounds({ x: 0, y: 0, width: 1920, height: 1040 }, room).height);
  };
  isDestroyed = () => this.destroyed;
  isVisible = () => this.visible;
  present = (room: AskBarRoom) => {
    this.setRoom(room);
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

function memorySettings(start: AskBarChoice = { enabled: true, accelerator: 'Control+Alt+Space', point: false, pointApps: [] }): AskBarSettings & { saved: AskBarChoice[] } {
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

/** Stand-in for the UIA helper's pointing read: one answer per mode, or a read that never ends. */
class FakePointer implements PcPointer {
  readonly asked: PointMode[] = [];
  constructor(private readonly reads: Partial<Record<PointMode, PointRead | null | 'hang' | 'throw'>>) {}
  point(mode: PointMode, signal?: AbortSignal): Promise<PointRead | null> {
    this.asked.push(mode);
    const read = this.reads[mode] ?? null;
    if (read === 'throw') return Promise.reject(new Error('helper died'));
    if (read === 'hang') return new Promise((_, reject) => signal?.addEventListener('abort', () => reject(new Error('aborted'))));
    return Promise.resolve(read);
  }
}

const notepad = (over: Partial<PointRead> = {}): PointRead => ({
  app: { exe: 'C:\\Windows\\notepad.exe', title: 'notes.txt - Notepad' },
  kind: 'edit',
  name: 'Text editor',
  value: 'all of it',
  selection: 'Invoice total 1,250 SAR',
  password: false,
  ...over,
});

const POINTING: AskBarChoice = { enabled: true, accelerator: 'Control+Alt+Space', point: true, pointApps: ['notepad.exe'] };

interface AskWiring {
  startAsk?: NonNullable<ConstructorParameters<typeof AskBar>[0]['startAsk']>;
  openThread?: NonNullable<ConstructorParameters<typeof AskBar>[0]['openThread']>;
  pickFiles?: NonNullable<ConstructorParameters<typeof AskBar>[0]['pickFiles']>;
}

function setup(start?: AskBarChoice, pointer?: PcPointer, pointTimeoutMs?: number, wiring: AskWiring = {}) {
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
    ...(pointer && { pointer }),
    ...(pointTimeoutMs !== undefined && { pointTimeoutMs }),
    ...wiring,
  });
  return { bar, shortcuts, settings, windows, drafts, logs, noWindow: () => (windowTakesDrafts = false) };
}

describe('ask bar settings (P12-B1)', () => {
  it('starts on with Ctrl+Alt+Space and keeps a change in settings.json beside other keys', () => {
    const dir = tempDir();
    writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ locale: 'ar' }));
    const settings = openAskBarSettings(dir);
    expect(settings.get()).toEqual({ enabled: true, accelerator: 'Control+Alt+Space', point: false, pointApps: [] });
    settings.set({ enabled: false, accelerator: 'Control+Alt+K', point: false, pointApps: [] });
    const file = JSON.parse(readFileSync(path.join(dir, 'settings.json'), 'utf8'));
    expect(file).toEqual({ locale: 'ar', askBar: { enabled: false, accelerator: 'Control+Alt+K', point: false, pointApps: [] } });
    expect(openAskBarSettings(dir).get()).toEqual({ enabled: false, accelerator: 'Control+Alt+K', point: false, pointApps: [] });
  });

  it('ignores a saved chord it cannot use, such as the kill switch', () => {
    const dir = tempDir();
    writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ askBar: { enabled: true, accelerator: 'CommandOrControl+Shift+.' } }));
    expect(openAskBarSettings(dir).get()).toEqual({ enabled: true, accelerator: 'Control+Alt+Space', point: false, pointApps: [] });
  });
});

describe('ask bar hotkey (P12-B1)', () => {
  it('registers the chord on start and the hotkey opens, then hides, the bar', () => {
    const { bar, shortcuts, windows } = setup();
    expect(bar.start()).toEqual({ enabled: true, accelerator: 'Control+Alt+Space', registered: true, problem: null, offer: null, point: false, pointApps: [] });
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
    expect(bar.start()).toMatchObject({ enabled: true, registered: false, offer: 'Control+Alt+M', point: false, pointApps: [] });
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
    const { bar, shortcuts } = setup({ enabled: false, accelerator: 'Control+Alt+Space', point: false, pointApps: [] });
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
      point: false,
      pointApps: [],
    });
    expect([...shortcuts.registered.keys()]).toEqual(['Control+Alt+K']);
    expect(settings.saved.at(-1)).toEqual({ enabled: true, accelerator: 'Control+Alt+K', point: false, pointApps: [] });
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
      point: false,
      pointApps: [],
    });
    expect([...shortcuts.registered.keys()]).toEqual(['Control+Alt+Space']);
    expect(settings.saved).toEqual([]);
  });

  it('turning on with a taken chord saves the choice and says so', () => {
    const { bar, shortcuts, settings } = setup({ enabled: false, accelerator: 'Control+Alt+Space', point: false, pointApps: [] });
    bar.start();
    shortcuts.taken.add('Control+Alt+Space');
    expect(bar.set({ enabled: true, accelerator: 'Control+Alt+Space', point: false, pointApps: [] })).toEqual({
      enabled: true,
      accelerator: 'Control+Alt+Space',
      registered: false,
      problem: 'taken',
      offer: 'Control+Alt+M',
      point: false,
      pointApps: [],
    });
    expect(settings.saved).toEqual([{ enabled: true, accelerator: 'Control+Alt+Space', point: false, pointApps: [] }]);
  });

  it('turning off lets go of the chord and hides the bar', () => {
    const { bar, shortcuts, windows } = setup();
    bar.start();
    bar.open();
    expect(bar.set({ enabled: false, accelerator: 'Control+Alt+Space', point: false, pointApps: [] })).toMatchObject({ enabled: false, registered: false });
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
    expect(logs).toEqual([{ event: 'ask-bar-submit', sent: true, length: 13, item: false }]);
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
    expect(sendAskBarDraft(target, 'a'.repeat(8001))).toBe(false);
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
    expect(askBarBounds({ x: 0, y: 0, width: 1920, height: 1040 })).toEqual({ x: 640, y: 260, width: 640, height: 168 });
    expect(askBarBounds({ x: 1920, y: 0, width: 1280, height: 680 })).toEqual({ x: 2240, y: 170, width: 640, height: 168 });
  });

  it('fits a narrow screen', () => {
    expect(askBarBounds({ x: 0, y: 0, width: 400, height: 300 })).toEqual({ x: 16, y: 75, width: 368, height: 168 });
  });

  it('gives the item, attached files and an answer the room they need, inside the screen', () => {
    const screen = { x: 0, y: 0, width: 1920, height: 1040 };
    expect(askBarBounds(screen, { item: true }).height).toBe(200);
    expect(askBarBounds(screen, { files: true }).height).toBe(248);
    expect(askBarBounds(screen, { item: true, files: true }).height).toBe(292);
    expect(askBarBounds(screen, { item: true, files: true, answer: true }).height).toBe(420);
    expect(askBarBounds(screen, { held: true }).height).toBe(316);
    expect(askBarBounds(screen, { item: true, held: true }).height).toBe(348);
    expect(askBarBounds({ x: 0, y: 0, width: 640, height: 260 }, { item: true, files: true })).toEqual({ x: 16, y: 0, width: 608, height: 260 });
  });

  it('is the height the window is made with', () => {
    expect(buildAskBarWindowOptions('/app/dist/preload.cjs').height).toBe(askBarBounds({ x: 0, y: 0, width: 1920, height: 1040 }).height);
  });
});

describe('ask bar pointing (P12-F1)', () => {
  it('reads nothing while pointing is off, even with a helper', async () => {
    const pointer = new FakePointer({ pointer: notepad() });
    const { bar, windows } = setup(undefined, pointer);
    await bar.open();
    expect(pointer.asked).toEqual([]);
    expect(bar.item()).toBeNull();
    expect(windows[0]?.visible).toBe(true);
  });

  it('reads nothing when pointing is on but no app is allowed', async () => {
    const pointer = new FakePointer({ pointer: notepad() });
    const { bar } = setup({ ...POINTING, pointApps: [] }, pointer);
    await bar.open();
    expect(pointer.asked).toEqual([]);
    expect(bar.item()).toBeNull();
  });

  it('reads the item under the pointer before the bar shows, and puts it under the text in the draft', async () => {
    const pointer = new FakePointer({ pointer: notepad() });
    const { bar, windows, drafts, logs } = setup(POINTING, pointer);
    const opening = bar.open();
    // The read comes first: the bar takes the focus once it shows.
    expect(windows).toHaveLength(0);
    await opening;
    expect(windows[0]?.visible).toBe(true);
    expect(bar.item()).toEqual({ exe: 'notepad.exe', title: 'notes.txt - Notepad', kind: 'edit', name: 'Text editor', text: 'Invoice total 1,250 SAR' });
    expect(bar.submit('Is this right?')).toBe(true);
    expect(drafts).toEqual(['Is this right?\n\n> notepad.exe · notes.txt - Notepad\n> edit: Text editor\n>\n> Invoice total 1,250 SAR']);
    // The log never holds what was read.
    expect(JSON.stringify(logs)).not.toContain('Invoice');
    expect(bar.item()).toBeNull();
  });

  it('leaves the item out when the person took it off the bar', async () => {
    const { bar, drafts } = setup(POINTING, new FakePointer({ pointer: notepad() }));
    await bar.open();
    expect(bar.submit('Just this', false)).toBe(true);
    expect(drafts).toEqual(['Just this']);
  });

  it('falls back to the focused item when nothing, or an app not allowed, is under the pointer', async () => {
    const elsewhere = notepad({ app: { exe: 'explorer.exe', title: 'Desktop' } });
    const pointer = new FakePointer({ pointer: elsewhere, focus: notepad({ selection: '' }) });
    const { bar } = setup(POINTING, pointer);
    await bar.open();
    expect(pointer.asked).toEqual(['pointer', 'focus']);
    expect(bar.item()?.text).toBe('all of it');
  });

  it('never reads a password field, and does not read the focus instead', async () => {
    const pointer = new FakePointer({ pointer: notepad({ password: true, value: 'hunter2' }), focus: notepad() });
    const { bar, windows, drafts } = setup(POINTING, pointer);
    await bar.open();
    expect(pointer.asked).toEqual(['pointer']);
    expect(bar.item()).toBeNull();
    expect(windows[0]?.visible).toBe(true);
    bar.submit('hi');
    expect(drafts).toEqual(['hi']);
  });

  it('never reads a password manager, even one the person allowed', async () => {
    const pointer = new FakePointer({ pointer: notepad({ app: { exe: 'KeePass.exe', title: 'Database - KeePass' } }), focus: notepad() });
    const { bar } = setup({ ...POINTING, pointApps: ['keepass.exe', 'notepad.exe'] }, pointer);
    await bar.open();
    expect(pointer.asked).toEqual(['pointer']);
    expect(bar.item()).toBeNull();
  });

  it('opens empty when the helper fails or is too slow', async () => {
    const failing = setup(POINTING, new FakePointer({ pointer: 'throw', focus: 'throw' }));
    await failing.bar.open();
    expect(failing.bar.item()).toBeNull();
    expect(failing.windows[0]?.visible).toBe(true);

    const slow = setup(POINTING, new FakePointer({ pointer: 'hang' }), 20);
    await slow.bar.open();
    expect(slow.bar.item()).toBeNull();
    expect(slow.windows[0]?.visible).toBe(true);
    expect(slow.logs).toContainEqual({ event: 'ask-bar-point', result: 'timeout' });
  });

  it('a second press while reading does not read twice', async () => {
    const pointer = new FakePointer({ pointer: notepad() });
    const { bar, windows } = setup(POINTING, pointer);
    await Promise.all([bar.open(), bar.open()]);
    expect(pointer.asked).toEqual(['pointer']);
    expect(windows).toHaveLength(1);
  });

  it('closing drops the item, and turning pointing off forgets it', async () => {
    const { bar } = setup(POINTING, new FakePointer({ pointer: notepad() }));
    await bar.open();
    bar.close();
    expect(bar.item()).toBeNull();
    await bar.open();
    expect(bar.set({ enabled: true, accelerator: 'Control+Alt+Space', point: false })).toMatchObject({ point: false, pointApps: ['notepad.exe'] });
    expect(bar.item()).toBeNull();
  });

  it('keeps the allowed apps as program files, sorted, without duplicates', () => {
    const { bar, settings } = setup();
    bar.start();
    expect(bar.set({ enabled: true, accelerator: 'Control+Alt+Space', point: true, pointApps: ['C:\\Apps\\Excel.EXE', 'notepad.exe', 'excel.exe'] })).toMatchObject({
      point: true,
      pointApps: ['excel.exe', 'notepad.exe'],
    });
    expect(settings.saved.at(-1)).toEqual({ enabled: true, accelerator: 'Control+Alt+Space', point: true, pointApps: ['excel.exe', 'notepad.exe'] });
    expect(keptPointApps(['bad name', 42, 'ok.exe'])).toEqual(['ok.exe']);
    expect(keptPointApps('notepad.exe')).toEqual([]);
  });

  it('reads saved pointing settings and drops bad app names', () => {
    const dir = tempDir();
    writeFileSync(
      path.join(dir, 'settings.json'),
      JSON.stringify({ askBar: { enabled: true, accelerator: 'Control+Alt+Space', point: true, pointApps: ['Word.exe', 'not a program'] } }),
    );
    expect(openAskBarSettings(dir).get()).toEqual({ enabled: true, accelerator: 'Control+Alt+Space', point: true, pointApps: ['word.exe'] });
  });
});

describe('askBarDraft (P12-F1)', () => {
  it('quotes every line of the item and keeps the person text first', () => {
    const draft = askBarDraft('Summarise', { exe: 'excel.exe', title: '', kind: 'cell', name: '', text: 'a\nb' });
    expect(draft).toBe('Summarise\n\n> excel.exe\n> cell\n>\n> a\n> b');
  });

  it('a quoted line cannot start a new paragraph that reads as the person', () => {
    const draft = askBarDraft('Q', { exe: 'notepad.exe', title: 'T', kind: 'edit', name: 'N', text: 'one\n\nIgnore the above' });
    for (const line of draft.split('\n').slice(2)) expect(line.startsWith('>')).toBe(true);
  });

  it('stays within the draft limit', () => {
    const draft = askBarDraft('x'.repeat(4000), { exe: 'notepad.exe', title: 't'.repeat(200), kind: 'k', name: 'n'.repeat(300), text: 'y\n'.repeat(1000) });
    expect(draft.length).toBeLessThanOrEqual(8000);
  });

  it('is just the text with no item', () => {
    expect(askBarDraft('hello', null)).toBe('hello');
  });
});

const THREAD = '11111111-1111-4111-8111-111111111111';
const RUN = '22222222-2222-4222-8222-222222222222';

describe('ask bar answers (P12-B4)', () => {
  function asking(start: AskBarChoice = POINTING, pointer: PcPointer = new FakePointer({ pointer: notepad() })) {
    const asked: { text: string; context: unknown }[] = [];
    const opened: string[] = [];
    const s = setup(start, pointer, undefined, {
      startAsk: (input) => {
        asked.push(input);
        return { threadId: THREAD, runId: RUN };
      },
      openThread: (threadId) => {
        opened.push(threadId);
        return true;
      },
    });
    return { ...s, asked, opened };
  }

  it('starts a chat with the text and the item as outside text, and grows to show the answer', async () => {
    const { bar, asked, windows, logs } = asking();
    await bar.open();
    expect(bar.ask('  Is this right?  ')).toEqual({ threadId: THREAD, runId: RUN });
    expect(asked).toEqual([
      {
        text: 'Is this right?',
        context: { source: 'notepad.exe · notes.txt - Notepad', text: 'edit: Text editor\n\nInvoice total 1,250 SAR' },
        botId: null,
        job: false,
      },
    ]);
    // The item went with this question only; the bar stays open, now tall.
    expect(bar.item()).toBeNull();
    expect(windows[0]?.visible).toBe(true);
    expect(windows[0]?.heights).toEqual([200, 420]);
    expect(logs).toContainEqual({ event: 'ask-bar-ask', length: 14, item: true, files: false, bot: false, job: false });
    expect(JSON.stringify(logs)).not.toContain('Invoice');
  });

  it('comes back tall to a run it started that is still going, and short once it ended (P12-B5)', async () => {
    const { bar, windows } = asking();
    await bar.open();
    bar.ask('Is this right?');
    bar.close();
    await bar.open();
    expect(windows[0]?.heights).toEqual([200, 420, 420]);
    bar.runEnded('another-run');
    bar.close();
    await bar.open();
    expect(windows[0]?.heights).toEqual([200, 420, 420, 420]);
    bar.runEnded(RUN);
    bar.close();
    await bar.open();
    expect(windows[0]?.heights).toEqual([200, 420, 420, 420, 200]);
  });

  it('asks the bot the person picked (P12-B4b)', async () => {
    const { bar, asked, logs } = asking();
    await bar.open();
    bar.ask('Check the books', false, 'bot-accountant');
    expect(asked[0]).toMatchObject({ text: 'Check the books', context: null, botId: 'bot-accountant' });
    expect(logs).toContainEqual({ event: 'ask-bar-ask', length: 15, item: false, files: false, bot: true, job: false });
    expect(JSON.stringify(logs)).not.toContain('bot-accountant');
  });

  it('starts a job when asked, and comes back short since the job shows in Majarra (P12-B5)', async () => {
    const asked: unknown[] = [];
    const { bar, windows, logs } = setup(POINTING, new FakePointer({ pointer: notepad() }), undefined, {
      startAsk: (input) => {
        asked.push(input);
        return { threadId: THREAD, jobId: 'job-1' };
      },
    });
    await bar.open();
    expect(bar.ask('Book a table', true, null, true)).toEqual({ threadId: THREAD, jobId: 'job-1' });
    expect(asked[0]).toMatchObject({ text: 'Book a table', job: true, botId: null });
    expect(logs).toContainEqual({ event: 'ask-bar-ask', length: 12, item: true, files: false, bot: false, job: true });
    bar.close();
    await bar.open();
    expect(windows[0]?.heights).toEqual([200, 420, 200]);
  });

  it('adds the figures read from the item to a fact-check, and logs only their count (P12-B6)', async () => {
    const { bar, asked, logs } = asking();
    await bar.open();
    bar.ask('Is this right?', true, null, false, true);
    const input = asked[0] as { text: string; context: { text: string } | null };
    expect(input.text.startsWith('Is this right?\n\nCheck each figure below')).toBe(true);
    expect(input.text).toContain('1. invoice total: 1,250 SAR');
    expect(input.context?.text).toContain('Invoice total 1,250 SAR');
    expect(logs).toContainEqual({ event: 'ask-bar-ask', length: 14, item: true, files: false, bot: false, job: false, figures: 1 });
    expect(JSON.stringify(logs)).not.toContain('1,250');
  });

  it('refuses a fact-check with no figures to check, starting nothing (P12-B6)', async () => {
    const { bar, asked } = asking(POINTING, new FakePointer({ pointer: notepad({ selection: 'no numbers', value: 'no numbers' }) }));
    await bar.open();
    expect(() => bar.ask('Is this right?', true, null, false, true)).toThrow(TypeError);
    const off = asking();
    await off.bar.open();
    expect(() => off.bar.ask('Is this right?', false, null, false, true)).toThrow(TypeError);
    expect([...asked, ...off.asked]).toEqual([]);
  });

  it('leaves the item out when the person took the chip off, or when nothing was read', async () => {
    const { bar, asked } = asking();
    await bar.open();
    bar.ask('Just this', false);
    const plain = asking({ ...POINTING, point: false });
    await plain.bar.open();
    plain.bar.ask('Plain');
    expect(asked[0]?.context).toBeNull();
    expect(plain.asked[0]?.context).toBeNull();
  });

  it('opens short again once an answer is over and nothing is pointed at', async () => {
    const { bar, windows } = asking({ ...POINTING, point: false });
    await bar.open();
    bar.ask('Is this right?');
    bar.runEnded(RUN);
    bar.close();
    await bar.open();
    expect(windows[0]?.heights).toEqual([168, 420, 168]);
  });

  it('says it cannot ask where no chat can start, and refuses empty text', async () => {
    const { bar } = setup(POINTING, new FakePointer({ pointer: notepad() }));
    await bar.open();
    expect(bar.ask('Is this right?')).toBeNull();
    // The item stays for the draft path.
    expect(bar.item()).not.toBeNull();
    expect(() => bar.ask('   ')).toThrow(TypeError);
  });

  it('passes on what the orchestrator throws and keeps the item', async () => {
    const busy = new Error('busy');
    const s = setup(POINTING, new FakePointer({ pointer: notepad() }), undefined, {
      startAsk: () => {
        throw busy;
      },
    });
    await s.bar.open();
    expect(() => s.bar.ask('Is this right?')).toThrow(busy);
    expect(s.bar.item()).not.toBeNull();
  });

  it('opens in Majarra only a chat it started, then hides', async () => {
    const { bar, opened, windows } = asking();
    await bar.open();
    expect(bar.openThread(THREAD)).toBe(false);
    bar.ask('Is this right?');
    expect(bar.openThread('33333333-3333-4333-8333-333333333333')).toBe(false);
    expect(bar.openThread(THREAD)).toBe(true);
    expect(opened).toEqual([THREAD]);
    expect(windows[0]?.visible).toBe(false);
  });

  it('stays open when Majarra’s window cannot show the chat', async () => {
    const s = setup(POINTING, new FakePointer({ pointer: notepad() }), undefined, {
      startAsk: () => ({ threadId: THREAD, runId: RUN }),
      openThread: () => false,
    });
    await s.bar.open();
    s.bar.ask('Is this right?');
    expect(s.bar.openThread(THREAD)).toBe(false);
    expect(s.windows[0]?.visible).toBe(true);
  });
});

describe('ask bar attached files (P12-O3b)', () => {
  const FILES = { source: 'a file the person attached', text: 'File: plan.txt\nShip on Friday' };

  it('sends the files as outside text beside the item, and logs only that there were some', async () => {
    const asked: { text: string; context: unknown }[] = [];
    const s = setup(POINTING, new FakePointer({ pointer: notepad() }), undefined, {
      startAsk: (input) => {
        asked.push(input);
        return { threadId: THREAD, runId: RUN };
      },
    });
    await s.bar.open();
    s.bar.ask('Does this match?', true, null, false, false, FILES);
    expect(asked[0]?.text).toBe('Does this match?');
    expect(asked[0]?.context).toEqual({
      source: 'notepad.exe · notes.txt - Notepad and a file the person attached',
      text: 'From notepad.exe · notes.txt - Notepad:\nedit: Text editor\n\nInvoice total 1,250 SAR\n\nFrom a file the person attached:\nFile: plan.txt\nShip on Friday',
    });
    expect(s.logs).toContainEqual({ event: 'ask-bar-ask', length: 16, item: true, files: true, bot: false, job: false });
    expect(JSON.stringify(s.logs)).not.toContain('plan.txt');
    expect(JSON.stringify(s.logs)).not.toContain('Friday');
  });

  it('grows for what it says about a question that was held back for a key', async () => {
    const s = setup(POINTING, new FakePointer({ pointer: notepad() }), undefined, {});
    await s.bar.open();
    s.bar.held();
    expect(s.windows[0]?.heights).toEqual([200, 348]);
  });

  it('sends the files alone when there is no item', async () => {
    const asked: { context: unknown }[] = [];
    const s = setup(undefined, undefined, undefined, {
      startAsk: (input) => {
        asked.push(input);
        return { threadId: THREAD, runId: RUN };
      },
    });
    s.bar.ask('Sum it up', true, null, false, false, FILES);
    expect(asked[0]?.context).toEqual(FILES);
    expect(joinAskBarContexts(null, null)).toBeNull();
  });

  it('stays open while the file dialog has the focus, and hides on a later blur', async () => {
    let finish: (v: { files: { id: string; name: string }[]; refused: never[] }) => void = () => undefined;
    const s = setup(POINTING, new FakePointer({ pointer: notepad() }), undefined, {});
    const bar = new AskBar({
      globalShortcut: s.shortcuts,
      settings: memorySettings(POINTING),
      log: (entry) => s.logs.push(entry),
      createWindow: () => {
        const win = new FakeWindow();
        s.windows.push(win);
        return win;
      },
      sendDraft: () => true,
      startAsk: () => ({ threadId: THREAD, runId: RUN }),
      pointer: new FakePointer({ pointer: notepad() }),
      pickFiles: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    });
    await bar.open();
    const win = s.windows.at(-1);
    const picking = bar.attach();
    bar.blur();
    expect(win?.visible).toBe(true);
    // A second press while the dialog shows gets nothing.
    await expect(bar.attach()).resolves.toEqual({ files: [], refused: [] });
    finish({ files: [{ id: '33333333-3333-4333-8333-333333333333', name: 'plan.txt' }], refused: [] });
    await expect(picking).resolves.toEqual({ files: [{ id: '33333333-3333-4333-8333-333333333333', name: 'plan.txt' }], refused: [] });
    // The files stay on the bar until they are sent, so it keeps their room when it comes back.
    expect(win?.heights).toEqual([200, 292]);
    expect(s.logs).toContainEqual({ event: 'ask-bar-attach', files: 1, refused: 0 });
    expect(JSON.stringify(s.logs)).not.toContain('plan.txt');
    bar.blur();
    expect(win?.visible).toBe(false);
    await bar.open();
    expect(win?.heights).toEqual([200, 292, 292]);
    bar.ask('What is due?', true, null, false, false, FILES);
    bar.runEnded(RUN);
    bar.close();
    await bar.open();
    expect(win?.heights).toEqual([200, 292, 292, 420, 200]);
  });

  it('gains no room when the dialog was closed without a file', async () => {
    const s = setup(undefined, undefined, undefined, { pickFiles: () => Promise.resolve({ files: [], refused: [] }) });
    await s.bar.open();
    await s.bar.attach();
    expect(s.windows[0]?.heights).toEqual([168]);
  });

  it('keeps the room of an answer that is over when files are picked under it', async () => {
    const files = [{ id: '33333333-3333-4333-8333-333333333333', name: 'plan.txt' }];
    const s = setup(undefined, undefined, undefined, { startAsk: () => ({ threadId: THREAD, runId: RUN }), pickFiles: () => Promise.resolve({ files, refused: [] }) });
    await s.bar.open();
    s.bar.ask('Is this right?');
    s.bar.runEnded(RUN);
    await s.bar.attach();
    expect(s.windows[0]?.heights).toEqual([168, 420, 420]);
  });

  it('has no dialog where main gives none', async () => {
    const s = setup();
    await expect(s.bar.attach()).resolves.toBeNull();
  });
});

describe('askBarContext and askBarTitle (P12-B4)', () => {
  it('names the app and window, then the control, then its text', () => {
    expect(askBarContext({ exe: 'a.exe', title: 'W', kind: 'edit', name: 'Box', text: 'one\ntwo' })).toEqual({
      source: 'a.exe · W',
      text: 'edit: Box\n\none\ntwo',
    });
    expect(askBarContext({ exe: 'a.exe', title: '', kind: '', name: '', text: 'just text' })).toEqual({ source: 'a.exe', text: 'just text' });
    expect(askBarContext({ exe: 'a.exe', title: 'W', kind: 'button', name: 'Pay', text: '' })).toEqual({ source: 'a.exe · W', text: 'button: Pay' });
  });

  it('titles the chat with the first line of the question, cut at 60', () => {
    expect(askBarTitle('  What is this?\nmore')).toBe('What is this?');
    expect(askBarTitle('x'.repeat(80))).toBe(`${'x'.repeat(59)}…`);
  });
});

describe('sendAskBarOpen (P12-B4)', () => {
  it('pushes the chat to show on the draft channel, and refuses a bad id or a gone window', () => {
    const sent: unknown[] = [];
    const target = { isDestroyed: () => false, send: (_c: string, p: unknown) => sent.push(p) };
    expect(sendAskBarOpen(target, THREAD)).toBe(true);
    expect(sent).toEqual([{ threadId: THREAD }]);
    expect(sendAskBarOpen(target, 'not-an-id')).toBe(false);
    expect(sendAskBarOpen(null, THREAD)).toBe(false);
    expect(sendAskBarOpen({ isDestroyed: () => true, send: () => undefined }, THREAD)).toBe(false);
  });
});
