import type { Logger } from './log.js';

/**
 * System-wide kill switch chord (P1-B7): the same Ctrl+Shift+. as the in-app keymap (Cmd on
 * macOS), so it works whether or not a Majarra window has focus. Electron maps "." to the
 * period key's key code, so the chord follows the physical key on layouts that keep it there
 * (US, Arabic 101). Another app may already hold it; then only the in-app keymap and the
 * header button stop runs, and the failure is logged.
 */
export const KILL_SWITCH_ACCELERATOR = 'CommandOrControl+Shift+.';

/** The part of Electron's globalShortcut the kill switch uses. */
export interface GlobalShortcutLike {
  register(accelerator: string, callback: () => void): boolean;
  unregister(accelerator: string): void;
}

export type StopAll = () => Promise<{ stopped: number }>;

/** Stop-all for the hotkey and IPC: logs the count only and never rejects. */
export function createStopAll(orchestrator: { stopAll: StopAll }, log: Logger): StopAll {
  return async () => {
    try {
      const result = await orchestrator.stopAll();
      log({ event: 'kill-switch', stopped: result.stopped });
      return result;
    } catch {
      log({ event: 'kill-switch-failed' });
      return { stopped: 0 };
    }
  };
}

/**
 * Register the global kill switch hotkey. A chord that cannot be registered is logged, never
 * fatal. Returns the function that unregisters it (call on quit); that never throws either.
 */
export function registerKillSwitch(options: {
  globalShortcut: GlobalShortcutLike;
  stopAll: StopAll;
  log: Logger;
  accelerator?: string;
}): () => void {
  const { globalShortcut, stopAll, log } = options;
  const accelerator = options.accelerator ?? KILL_SWITCH_ACCELERATOR;
  let registered = false;
  try {
    registered = globalShortcut.register(accelerator, () => void stopAll());
  } catch {
    registered = false;
  }
  if (!registered) log({ event: 'kill-switch-hotkey-unavailable', accelerator });
  return () => {
    if (!registered) return;
    registered = false;
    try {
      globalShortcut.unregister(accelerator);
    } catch {
      // Quitting anyway.
    }
  };
}
