import type { WakeLock } from '@majarra/core';

/** The slice of Electron's powerSaveBlocker this module needs, so it can be tested without Electron. */
export interface PowerSaveBlockerLike {
  start(type: 'prevent-app-suspension' | 'prevent-display-sleep'): number;
  stop(id: number): void;
  isStarted(id: number): boolean;
}

/**
 * P5-B1: keep the PC from suspending while a routine's run is active, and only then. The
 * scheduler calls acquire when its first active run starts and release when its last one ends.
 * 'prevent-app-suspension' keeps the system awake but lets the screen sleep. A PC that is already
 * asleep (or off, or with the app closed) cannot fire a routine: there is no OS task scheduler
 * yet; missed times are caught up per routine (catchUp) when the app runs again.
 * Never throws: a failing blocker must not stop a routine.
 */
export function createRoutineWakeLock(blocker: PowerSaveBlockerLike, log?: (entry: { event: string }) => void): WakeLock {
  let id: number | null = null;
  return {
    acquire() {
      try {
        if (id !== null && blocker.isStarted(id)) return;
        id = blocker.start('prevent-app-suspension');
      } catch {
        id = null;
        log?.({ event: 'routine-wake-lock-failed' });
      }
    },
    release() {
      if (id === null) return;
      try {
        if (blocker.isStarted(id)) blocker.stop(id);
      } catch {
        log?.({ event: 'routine-wake-lock-failed' });
      }
      id = null;
    },
  };
}
