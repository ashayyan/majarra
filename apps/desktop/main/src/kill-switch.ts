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

/** What can work on its own in the app. Goals stop first, so none starts another turn once the runs are stopped. */
export interface StopParts {
  readonly jobs?: { cancelAll(): number } | undefined;
  /** God mode, side questions, the ask bar, Slack, Telegram: each only has to let go. */
  readonly ends?: readonly (() => void)[];
  /** Every bot's control of the PC. */
  readonly pc?: { stop(): void } | undefined;
  /** Every terminal and what it started; answers within one second. */
  readonly terminals?: { killAll(): Promise<unknown> } | undefined;
  /** The bots' browser pages; the kill switch forgets them, so nothing goes back to them. */
  readonly browsers?: (() => Promise<unknown>) | undefined;
  readonly orchestrator?: { stopAll: StopAll } | undefined;
}

/** Stops every part, whatever becomes of the others, and counts the goals and replies that ended. */
export function stopParts({ jobs, ends = [], pc, terminals, browsers, orchestrator }: StopParts): { stopAll: StopAll } {
  return {
    async stopAll() {
      let stopped = 0;
      const steps = [() => (stopped += jobs?.cancelAll() ?? 0), ...ends, () => pc?.stop()];
      for (const step of steps) {
        try {
          step();
        } catch {
          // The others still stop.
        }
      }
      const rest = [terminals?.killAll(), browsers?.()].map((ending) => ending?.catch(() => undefined));
      try {
        stopped += (await orchestrator?.stopAll())?.stopped ?? 0;
      } finally {
        await Promise.all(rest);
      }
      return { stopped };
    },
  };
}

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
