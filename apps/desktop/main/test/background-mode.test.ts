import type { BackgroundSettings, BackgroundSettingsView, LoginItemKind } from '@majarra/shared';
import { describe, expect, it, vi } from 'vitest';
import {
  createBackgroundMode,
  loginItemKind,
  loginItemSettings,
  startsInBackground,
  trayMenuItems,
  type BackgroundModeOptions,
  type TrayLike,
  type TrayMenuItem,
} from '../src/background-mode.js';
import type { Mark } from '../src/icon-art.js';
import { TRAY_WORDS } from '../src/tray-strings.js';

/** P5-B6: keep working when the window is closed, a tray icon, and starting with the computer. */

function fakeSettings(start: BackgroundSettings = { keepWorking: false, startAtLogin: false }, loginItem: LoginItemKind = 'windows') {
  let current = { ...start };
  return {
    get: (): BackgroundSettingsView => ({ ...current, loginItem }),
    set: (next: BackgroundSettings): BackgroundSettingsView => {
      current = { keepWorking: next.keepWorking, startAtLogin: next.keepWorking && loginItem !== 'none' && next.startAtLogin };
      return { ...current, loginItem };
    },
  };
}

function fakeTray(): TrayLike & { tooltip: string; menus: TrayMenuItem[][]; images: unknown[]; destroyed: boolean; clicks: Map<string, () => void> } {
  const tray = {
    tooltip: '',
    menus: [] as TrayMenuItem[][],
    images: [] as unknown[],
    destroyed: false,
    clicks: new Map<string, () => void>(),
    setToolTip: (text: string) => {
      tray.tooltip = text;
    },
    setImage: (image: unknown) => {
      tray.images.push(image);
    },
    setContextMenu: (menu: unknown) => {
      tray.menus.push(menu as TrayMenuItem[]);
    },
    on: (event: 'click' | 'double-click', fn: () => void) => {
      tray.clicks.set(event, fn);
    },
    destroy: () => {
      tray.destroyed = true;
    },
  };
  return tray;
}

function fakeWindow() {
  let onClose: ((e: { preventDefault(): void }) => void) | null = null;
  const win = {
    hidden: 0,
    on: (event: 'close', fn: (e: { preventDefault(): void }) => void) => {
      if (event === 'close') onClose = fn;
    },
    hide: () => {
      win.hidden += 1;
    },
    /** Closes the window as the X button does; true when the close went ahead. */
    close: (): boolean => {
      let prevented = false;
      onClose?.({ preventDefault: () => (prevented = true) });
      return !prevented;
    },
  };
  return win;
}

function setup(start?: BackgroundSettings, loginItem: LoginItemKind = 'windows', extra: Partial<BackgroundModeOptions> = {}) {
  const trays: ReturnType<typeof fakeTray>[] = [];
  let paused = false;
  const activity = vi.fn(() => ({ chats: 0, routines: 0, waiting: 0 }));
  const options = {
    settings: fakeSettings(start, loginItem),
    setLoginItem: vi.fn(),
    where: { kind: loginItem, execPath: 'C:\\Majarra\\Majarra.exe', defaultApp: false },
    trayImage: (mark: Mark) => mark,
    makeTray: () => {
      const tray = fakeTray();
      trays.push(tray);
      return tray;
    },
    buildMenu: (items: TrayMenuItem[]) => items,
    activity,
    routines: {
      paused: () => paused,
      pauseAll: vi.fn(() => {
        paused = true;
      }),
      resumeAll: vi.fn(() => {
        paused = false;
      }),
    },
    showWindow: vi.fn(),
    quit: vi.fn(),
    onFirstHide: vi.fn(),
    onChange: vi.fn(),
    log: vi.fn(),
    ...extra,
  } satisfies BackgroundModeOptions;
  const mode = createBackgroundMode(options);
  return { mode, options, trays, activity };
}

const labels = (items: readonly TrayMenuItem[]) => items.map((i) => (i.type === 'separator' ? '—' : i.label));
const click = (items: readonly TrayMenuItem[], label: string) => items.find((i) => i.label === label)?.click?.();

describe('loginItemKind, loginItemSettings and startsInBackground (P5-B6)', () => {
  it('says what each platform can do', () => {
    expect([loginItemKind('win32'), loginItemKind('darwin'), loginItemKind('linux')]).toEqual(['windows', 'mac', 'none']);
  });

  it('gives Windows a Run entry with the background argument, and the entry script when run from source', () => {
    expect(loginItemSettings(true, { kind: 'windows', execPath: 'C:\\M\\Majarra.exe', defaultApp: false })).toEqual({
      openAtLogin: true,
      path: 'C:\\M\\Majarra.exe',
      args: ['--background'],
    });
    // Turning it off must name the same entry, or Windows keeps the old one.
    expect(loginItemSettings(false, { kind: 'windows', execPath: 'C:\\M\\Majarra.exe', defaultApp: false })).toEqual({
      openAtLogin: false,
      path: 'C:\\M\\Majarra.exe',
      args: ['--background'],
    });
    expect(loginItemSettings(true, { kind: 'windows', execPath: 'C:\\e\\electron.exe', defaultApp: true, entry: 'C:\\src\\main.cjs' })).toEqual({
      openAtLogin: true,
      path: 'C:\\e\\electron.exe',
      args: ['C:\\src\\main.cjs', '--background'],
    });
    expect(loginItemSettings(true, { kind: 'mac', execPath: '/A/Majarra', defaultApp: false })).toEqual({ openAtLogin: true });
    expect(loginItemSettings(true, { kind: 'none', execPath: '/usr/bin/majarra', defaultApp: false })).toBeNull();
  });

  it('starts hidden only when started at sign-in with both switches on', () => {
    const on = { keepWorking: true, startAtLogin: true };
    const argv = ['Majarra.exe', '--background'];
    expect(startsInBackground({ settings: on, kind: 'windows', argv, openedAtLogin: () => false })).toBe(true);
    expect(startsInBackground({ settings: on, kind: 'windows', argv: ['Majarra.exe'], openedAtLogin: () => true })).toBe(false);
    expect(startsInBackground({ settings: { keepWorking: true, startAtLogin: false }, kind: 'windows', argv, openedAtLogin: () => false })).toBe(false);
    expect(startsInBackground({ settings: { keepWorking: false, startAtLogin: true }, kind: 'windows', argv, openedAtLogin: () => false })).toBe(false);
    expect(startsInBackground({ settings: on, kind: 'mac', argv: ['Majarra'], openedAtLogin: () => true })).toBe(true);
    expect(startsInBackground({ settings: on, kind: 'mac', argv: ['Majarra'], openedAtLogin: () => false })).toBe(false);
    const throws = () => {
      throw new Error('not on this macOS');
    };
    expect(startsInBackground({ settings: on, kind: 'mac', argv: ['Majarra'], openedAtLogin: throws })).toBe(false);
    expect(startsInBackground({ settings: on, kind: 'none', argv, openedAtLogin: () => true })).toBe(false);
  });
});

describe('closing the window (P5-B6)', () => {
  it('quits as before while keep working is off', () => {
    const { mode, trays } = setup();
    mode.start();
    const win = fakeWindow();
    mode.attachWindow(win);
    expect(win.close()).toBe(true);
    expect(win.hidden).toBe(0);
    expect(trays).toHaveLength(0);
  });

  it('hides the window instead while keep working is on, and says so once', () => {
    const { mode, options } = setup({ keepWorking: true, startAtLogin: false });
    mode.start();
    const win = fakeWindow();
    mode.attachWindow(win);
    expect(win.close()).toBe(false);
    expect(win.close()).toBe(false);
    expect(win.hidden).toBe(2);
    expect(options.onFirstHide).toHaveBeenCalledTimes(1);
    expect(options.quit).not.toHaveBeenCalled();
  });

  it('really closes once quitting started (tray Quit, the app menu, sign-out or shutdown)', () => {
    const { mode } = setup({ keepWorking: true, startAtLogin: false });
    mode.start();
    const win = fakeWindow();
    mode.attachWindow(win);
    mode.markQuitting();
    expect(mode.quitting).toBe(true);
    expect(win.close()).toBe(true);
    expect(win.hidden).toBe(0);
  });

  it('follows a change made while the window is open', () => {
    const { mode } = setup();
    mode.start();
    const win = fakeWindow();
    mode.attachWindow(win);
    mode.set({ keepWorking: true, startAtLogin: false });
    expect(win.close()).toBe(false);
    mode.set({ keepWorking: false, startAtLogin: false });
    expect(win.close()).toBe(true);
  });
});

describe('the tray icon (P5-B6)', () => {
  it('shows only while keep working is on', () => {
    const { mode, trays } = setup();
    mode.start();
    expect(trays).toHaveLength(0);
    mode.set({ keepWorking: true, startAtLogin: false });
    expect(trays).toHaveLength(1);
    expect(trays[0]?.tooltip).toBe(TRAY_WORDS.tooltip.rest);
    mode.set({ keepWorking: true, startAtLogin: false });
    expect(trays).toHaveLength(1);
    mode.set({ keepWorking: false, startAtLogin: false });
    expect(trays[0]?.destroyed).toBe(true);
    mode.dispose();
  });

  it('is there from the start when keep working was saved on', () => {
    const { mode, trays } = setup({ keepWorking: true, startAtLogin: true });
    mode.start();
    expect(trays).toHaveLength(1);
    mode.dispose();
    expect(trays[0]?.destroyed).toBe(true);
  });

  it('opens Majarra, shows what is running, pauses and resumes routines, and quits', () => {
    const { mode, options, trays, activity } = setup({ keepWorking: true, startAtLogin: false });
    mode.start();
    const tray = trays[0];
    if (!tray) throw new Error('no tray');
    let menu = tray.menus.at(-1) ?? [];
    expect(labels(menu)).toEqual(['Open Majarra', '—', 'Nothing is running now', '—', 'Pause all routines', '—', 'Quit Majarra']);
    expect(menu.find((i) => i.label === 'Nothing is running now')?.enabled).toBe(false);

    click(menu, 'Open Majarra');
    expect(options.showWindow).toHaveBeenCalledTimes(1);
    tray.clicks.get('click')?.();
    expect(options.showWindow).toHaveBeenCalledTimes(2);

    // Three busy threads, one of them a routine's.
    activity.mockReturnValue({ chats: 3, routines: 1, waiting: 0 });
    mode.refresh();
    menu = tray.menus.at(-1) ?? [];
    expect(labels(menu)).toContain('Chats running: 2');
    expect(labels(menu)).toContain('Routines running: 1');

    click(menu, 'Pause all routines');
    expect(options.routines.pauseAll).toHaveBeenCalledTimes(1);
    menu = tray.menus.at(-1) ?? [];
    expect(labels(menu)).toContain('Resume routines');
    click(menu, 'Resume routines');
    expect(options.routines.resumeAll).toHaveBeenCalledTimes(1);
    expect(labels(tray.menus.at(-1) ?? [])).toContain('Pause all routines');

    click(tray.menus.at(-1) ?? [], 'Quit Majarra');
    expect(mode.quitting).toBe(true);
    expect(options.quit).toHaveBeenCalledTimes(1);
  });

  it('changes its icon and its words with what goes on, and only then', () => {
    const { mode, options, trays, activity } = setup({ keepWorking: true, startAtLogin: false });
    mode.start();
    const tray = trays[0];
    if (!tray) throw new Error('no tray');
    expect(tray.images).toEqual(['rest']);
    mode.refresh();
    expect(tray.images).toEqual(['rest']);

    activity.mockReturnValue({ chats: 2, routines: 0, waiting: 0 });
    mode.refresh();
    expect(tray.images).toEqual(['rest', 'working']);
    expect(tray.tooltip).toBe('Majarra is working');

    // A question comes before the work around it.
    activity.mockReturnValue({ chats: 2, routines: 0, waiting: 1 });
    mode.refresh();
    expect(tray.images.at(-1)).toBe('needs-you');
    expect(tray.tooltip).toBe('Majarra needs you');
    const menu = tray.menus.at(-1) ?? [];
    expect(labels(menu)).toContain('Chats waiting for you: 1');
    click(menu, 'Chats waiting for you: 1');
    expect(options.showWindow).toHaveBeenCalledTimes(1);

    activity.mockReturnValue({ chats: 0, routines: 0, waiting: 0 });
    options.routines.pauseAll();
    mode.refresh();
    expect(tray.images.at(-1)).toBe('paused');
    expect(tray.tooltip).toBe('Majarra, routines are paused');
  });

  it('keeps its menu when the icon cannot change', () => {
    const { mode, trays } = setup({ keepWorking: true, startAtLogin: false }, 'windows', {
      trayImage: () => {
        throw new Error('no picture');
      },
    });
    mode.start();
    expect(labels(trays[0]?.menus.at(-1) ?? [])).toContain('Quit Majarra');
  });

  it('lists what runs, and offers to resume while paused', () => {
    const items = trayMenuItems(
      { chats: 3, routines: 0, waiting: 0, paused: true },
      { open: () => undefined, pause: () => undefined, resume: () => undefined, quit: () => undefined },
    );
    expect(labels(items)).toEqual(['Open Majarra', '—', 'Chats running: 3', '—', 'Resume routines', '—', 'Quit Majarra']);
  });

  it('never throws when the tray cannot be made, and logs it', () => {
    const { mode, options } = setup({ keepWorking: true, startAtLogin: false }, 'windows', {
      makeTray: () => {
        throw new Error('no tray here');
      },
    });
    expect(() => mode.start()).not.toThrow();
    expect(options.log).toHaveBeenCalledWith({ event: 'tray-failed' });
  });
});

describe('starting with the computer (P5-B6)', () => {
  it('adds and removes the startup entry only when the switch changes', () => {
    const { mode, options } = setup({ keepWorking: true, startAtLogin: false });
    mode.start();
    expect(options.setLoginItem).not.toHaveBeenCalled();
    mode.set({ keepWorking: true, startAtLogin: true });
    expect(options.setLoginItem).toHaveBeenLastCalledWith({ openAtLogin: true, path: 'C:\\Majarra\\Majarra.exe', args: ['--background'] });
    mode.set({ keepWorking: true, startAtLogin: true });
    expect(options.setLoginItem).toHaveBeenCalledTimes(1);
    // Keep working off takes the start at sign-in with it.
    expect(mode.set({ keepWorking: false, startAtLogin: true })).toEqual({ keepWorking: false, startAtLogin: false, loginItem: 'windows' });
    expect(options.setLoginItem).toHaveBeenLastCalledWith({ openAtLogin: false, path: 'C:\\Majarra\\Majarra.exe', args: ['--background'] });
    expect(options.setLoginItem).toHaveBeenCalledTimes(2);
    expect(options.onChange).toHaveBeenCalled();
  });

  it('never touches the startup entry at start, so a choice made in Windows stays', () => {
    const { mode, options } = setup({ keepWorking: true, startAtLogin: true });
    mode.start();
    expect(options.setLoginItem).not.toHaveBeenCalled();
  });

  it('makes no startup entry where the platform cannot', () => {
    const { mode, options } = setup({ keepWorking: true, startAtLogin: false }, 'none');
    mode.start();
    expect(mode.set({ keepWorking: true, startAtLogin: true }).startAtLogin).toBe(false);
    expect(options.setLoginItem).not.toHaveBeenCalled();
  });

  it('leaves the switch off when the system refuses the entry, and logs it', () => {
    const { mode, options } = setup({ keepWorking: true, startAtLogin: false }, 'windows', {
      setLoginItem: vi.fn(() => {
        throw new Error('denied');
      }),
    });
    mode.start();
    expect(mode.set({ keepWorking: true, startAtLogin: true })).toEqual({ keepWorking: true, startAtLogin: false, loginItem: 'windows' });
    expect(mode.get().startAtLogin).toBe(false);
    expect(options.log).toHaveBeenCalledWith({ event: 'login-item-failed' });
  });
});
