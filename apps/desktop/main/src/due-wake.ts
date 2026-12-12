import type { PowerSaveBlockerLike } from './wake-lock.js';

/** Hold the PC awake from this long before a routine's next time. */
export const DUE_WAKE_LEAD_MS = 5 * 60_000;
/** ...until this long after it (the scheduler's grace), so a time stuck in the past never keeps it up. */
export const DUE_WAKE_LATE_MS = 2 * 60_000;

export interface DueWakeKeeper {
  /** Hold or let go for the next due time now. Returns whether it holds. Never throws. */
  check(): boolean;
  /** Let go (quit, or keep working turned off). */
  release(): void;
}

/**
 * P5-B6: with keep working on, keep the PC from suspending while a routine is due within the next
 * few minutes, so an idle PC does not sleep through it, and let go when nothing is due. Only
 * 'prevent-app-suspension': the screen still sleeps. While a routine's run is active the scheduler's
 * own wake lock (createRoutineWakeLock) holds instead. A PC already asleep is not woken: it cannot
 * be, without an OS task scheduler. Main calls check on a short timer and after routine changes.
 */
export function createDueWakeKeeper(deps: {
  blocker: PowerSaveBlockerLike;
  /** Keep working is on. */
  enabled: () => boolean;
  /** The earliest next time of an enabled routine (ms), or null. */
  nextDueAt: () => number | null;
  now?: () => number;
  log?: (entry: { event: string }) => void;
}): DueWakeKeeper {
  const now = deps.now ?? (() => Date.now());
  let id: number | null = null;
  const release = (): void => {
    if (id === null) return;
    try {
      if (deps.blocker.isStarted(id)) deps.blocker.stop(id);
    } catch {
      deps.log?.({ event: 'due-wake-failed' });
    }
    id = null;
  };
  const wanted = (): boolean => {
    try {
      if (!deps.enabled()) return false;
      const due = deps.nextDueAt();
      if (due === null) return false;
      const at = now();
      return due - at <= DUE_WAKE_LEAD_MS && at - due <= DUE_WAKE_LATE_MS;
    } catch {
      return false;
    }
  };
  return {
    check() {
      if (!wanted()) {
        release();
        return false;
      }
      try {
        if (id !== null && deps.blocker.isStarted(id)) return true;
        id = deps.blocker.start('prevent-app-suspension');
        return true;
      } catch {
        id = null;
        deps.log?.({ event: 'due-wake-failed' });
        return false;
      }
    },
    release,
  };
}
