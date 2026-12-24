import path from 'node:path';
import { BACKGROUND_ARG, type BackgroundSettings, type BackgroundSettingsView, type LoginItemKind } from '@majarra/shared';
import type { Mark } from './icon-art.js';
import { trayMark } from './tray-icon.js';
import { TRAY_WORDS } from './tray-strings.js';

/**
 * P5-B6: keep working in the background. Any computer the person owns and leaves on can be their
 * always-on computer: their own subscriptions, on their own machine.
 *
 * - Keep working off (the default): closing the window quits, exactly as before; no tray icon.
 * - Keep working on: closing the window hides it; a tray icon offers Open, what is running now,
 *   Pause all routines / Resume, and Quit. Quit (tray, app menu, sign-out, shutdown) really quits,
 *   so main's will-quit cleanup runs as always.
 * - Start with the computer: Windows gets a Run entry carrying BACKGROUND_ARG, so that start keeps
 *   the window hidden; macOS a login item (hidden when macOS says it opened Majarra at login);
 *   Linux none (Electron cannot add one; the Settings screen says so). The entry is written only
 *   when the person changes the switch, never at start, so a choice made in Windows' own startup
 *   apps list is not undone.
 *
 * Electron's pieces (Tray, Menu, app.setLoginItemSettings, the window) are injected, like
 * wake-lock.ts, so this runs in tests without Electron. Nothing here throws into main.
 */

export function loginItemKind(platform: string): LoginItemKind {
  if (platform === 'win32') return 'windows';
  if (platform === 'darwin') return 'mac';
  return 'none';
}

/** Where this copy of Majarra runs from, for the Windows startup entry. */
export interface AppLocation {
  readonly kind: LoginItemKind;
  readonly execPath: string;
  /** Started from source (electron .): the entry script must be passed too. */
  readonly defaultApp: boolean;
  readonly entry?: string | undefined;
}

export interface LoginItemSettingsLike {
  openAtLogin: boolean;
  path?: string;
  args?: string[];
}

/** What to hand app.setLoginItemSettings, or null where the platform has no startup entry. */
export function loginItemSettings(on: boolean, where: AppLocation): LoginItemSettingsLike | null {
  if (where.kind === 'mac') return { openAtLogin: on };
  if (where.kind !== 'windows') return null;
  const args = where.defaultApp && where.entry ? [path.win32.resolve(where.entry), BACKGROUND_ARG] : [BACKGROUND_ARG];
  return { openAtLogin: on, path: where.execPath, args };
}

/**
 * Whether this start keeps the window hidden: both switches on, and the computer started Majarra
 * at sign-in (Windows: the argument; macOS: the login item says so). Any other start shows it.
 */
export function startsInBackground(input: {
  settings: BackgroundSettings;
  kind: LoginItemKind;
  argv: readonly string[];
  openedAtLogin: () => boolean;
}): boolean {
  if (!input.settings.keepWorking || !input.settings.startAtLogin) return false;
  if (input.kind === 'windows') return input.argv.includes(BACKGROUND_ARG);
  if (input.kind === 'mac') {
    try {
      return input.openedAtLogin();
    } catch {
      return false;
    }
  }
  return false;
}

export interface TrayMenuItem {
  label?: string;
  type?: 'normal' | 'separator';
  enabled?: boolean;
  click?: () => void;
}

export interface TrayLike {
  setImage(image: unknown): void;
  setToolTip(text: string): void;
  setContextMenu(menu: unknown): void;
  on(event: 'click' | 'double-click', listener: () => void): void;
  destroy(): void;
}

export interface CloseEventLike {
  preventDefault(): void;
}

export interface WindowLike {
  on(event: 'close', listener: (event: CloseEventLike) => void): void;
  hide(): void;
}

export interface TrayState {
  readonly chats: number;
  readonly routines: number;
  /** Chats that cannot go on without the person. */
  readonly waiting: number;
  readonly paused: boolean;
}

/** The tray menu, top to bottom. Pure, so it is tested without Electron. */
export function trayMenuItems(
  state: TrayState,
  actions: { open(): void; pause(): void; resume(): void; quit(): void },
): TrayMenuItem[] {
  const running: TrayMenuItem[] =
    state.chats === 0 && state.routines === 0
      ? [{ label: TRAY_WORDS.nothingRunning, enabled: false }]
      : [
          ...(state.chats > 0 ? [{ label: TRAY_WORDS.chatsRunning(state.chats), enabled: false }] : []),
          ...(state.routines > 0 ? [{ label: TRAY_WORDS.routinesRunning(state.routines), enabled: false }] : []),
        ];
  return [
    { label: TRAY_WORDS.open, click: actions.open },
    ...(state.waiting > 0 ? [{ label: TRAY_WORDS.chatsWaiting(state.waiting), click: actions.open }] : []),
    { type: 'separator' },
    ...running,
    { type: 'separator' },
    state.paused ? { label: TRAY_WORDS.resumeRoutines, click: actions.resume } : { label: TRAY_WORDS.pauseRoutines, click: actions.pause },
    { type: 'separator' },
    { label: TRAY_WORDS.quit, click: actions.quit },
  ];
}

export interface BackgroundModeOptions {
  settings: { get(): BackgroundSettingsView; set(next: BackgroundSettings): BackgroundSettingsView };
  /** app.setLoginItemSettings. */
  setLoginItem: (settings: LoginItemSettingsLike) => void;
  where: AppLocation;
  /** new Tray(icon at rest). */
  makeTray: () => TrayLike;
  /** The picture of a mark, for Tray.setImage. */
  trayImage: (mark: Mark) => unknown;
  /** Menu.buildFromTemplate. */
  buildMenu: (items: TrayMenuItem[]) => unknown;
  /** Threads with a reply in progress (routine runs included), routine runs, and chats waiting for the person, now. */
  activity: () => { chats: number; routines: number; waiting: number };
  routines: { paused(): boolean; pauseAll(): unknown; resumeAll(): unknown };
  showWindow: () => void;
  /** app.quit. */
  quit: () => void;
  /** The window hid for the first time in this run (main shows one notification). */
  onFirstHide?: () => void;
  /** The settings changed (main re-checks the wake keeper). */
  onChange?: (view: BackgroundSettingsView) => void;
  log?: (entry: { event: string }) => void;
}

export interface BackgroundMode {
  get(): BackgroundSettingsView;
  /** Save, then add or remove the tray icon and the startup entry to match. Returns what is in effect. */
  set(next: BackgroundSettings): BackgroundSettingsView;
  /** Show the tray icon if keep working was saved on. Writes no startup entry. */
  start(): void;
  /** Hide this window on close while keep working is on and Majarra is not quitting. */
  attachWindow(win: WindowLike): void;
  /** Quitting started (before-quit, sign-out, shutdown): closing really closes from now on. */
  markQuitting(): void;
  readonly quitting: boolean;
  /** Bring the tray up to date: its icon, its words and its menu (what waits, what runs, paused or not). */
  refresh(): void;
  /** Remove the tray icon (will-quit). */
  dispose(): void;
}

export function createBackgroundMode(options: BackgroundModeOptions): BackgroundMode {
  let tray: TrayLike | null = null;
  let shown: Mark | null = null;
  let quitting = false;
  let hiddenOnce = false;
  const log = (event: string): void => options.log?.({ event });

  const quit = (): void => {
    quitting = true;
    options.quit();
  };

  const refresh = (): void => {
    if (!tray) return;
    try {
      let chats = 0;
      let routines = 0;
      let waiting = 0;
      try {
        const now = options.activity();
        routines = Math.max(0, now.routines);
        chats = Math.max(0, now.chats - routines);
        waiting = Math.max(0, now.waiting);
      } catch {
        // Counts are a nicety; the menu still works.
      }
      const state = { chats, routines, waiting, paused: options.routines.paused() };
      const mark = trayMark(state);
      if (mark !== shown) {
        try {
          tray.setImage(options.trayImage(mark));
          shown = mark;
        } catch {
          log('tray-failed');
        }
      }
      const items = trayMenuItems(state, {
        open: options.showWindow,
        pause: () => {
          options.routines.pauseAll();
          refresh();
        },
        resume: () => {
          options.routines.resumeAll();
          refresh();
        },
        quit,
      });
      tray.setToolTip(TRAY_WORDS.tooltip[mark]);
      tray.setContextMenu(options.buildMenu(items));
    } catch {
      log('tray-failed');
    }
  };

  const showTray = (on: boolean): void => {
    if (!on) {
      if (tray) {
        try {
          tray.destroy();
        } catch {
          log('tray-failed');
        }
      }
      tray = null;
      return;
    }
    if (tray) return;
    try {
      shown = null;
      tray = options.makeTray();
      tray.on('click', options.showWindow);
      refresh();
    } catch {
      tray = null;
      log('tray-failed');
    }
  };

  /** Returns false when the system refused the entry. */
  const writeLoginItem = (on: boolean): boolean => {
    const settings = loginItemSettings(on, options.where);
    if (!settings) return true;
    try {
      options.setLoginItem(settings);
      return true;
    } catch {
      log('login-item-failed');
      return false;
    }
  };

  return {
    get: () => options.settings.get(),
    set(next) {
      const before = options.settings.get();
      let view = options.settings.set(next);
      if (view.startAtLogin !== before.startAtLogin && !writeLoginItem(view.startAtLogin)) {
        view = options.settings.set({ keepWorking: view.keepWorking, startAtLogin: before.startAtLogin });
      }
      showTray(view.keepWorking);
      try {
        options.onChange?.(view);
      } catch {
        // A listener's failure is not the setting's.
      }
      return view;
    },
    start() {
      showTray(options.settings.get().keepWorking);
    },
    attachWindow(win) {
      win.on('close', (event) => {
        if (quitting || !options.settings.get().keepWorking) return;
        event.preventDefault();
        win.hide();
        if (!hiddenOnce) {
          hiddenOnce = true;
          try {
            options.onFirstHide?.();
          } catch {
            // Only a notification.
          }
        }
      });
    },
    markQuitting() {
      quitting = true;
    },
    get quitting() {
      return quitting;
    },
    refresh,
    dispose() {
      showTray(false);
    },
  };
}
