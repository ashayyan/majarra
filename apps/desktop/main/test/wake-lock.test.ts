import { describe, expect, it, vi } from 'vitest';
import { createRoutineWakeLock, type PowerSaveBlockerLike } from '../src/wake-lock.js';

/** P5-B1: the PC is kept from suspending only while a routine run is active. */
function fakeBlocker(): PowerSaveBlockerLike & { live: Set<number>; types: string[] } {
  let n = 0;
  const live = new Set<number>();
  const types: string[] = [];
  return {
    live,
    types,
    start: (type) => {
      types.push(type);
      n += 1;
      live.add(n);
      return n;
    },
    stop: (id) => {
      live.delete(id);
    },
    isStarted: (id) => live.has(id),
  };
}

describe('createRoutineWakeLock (P5-B1)', () => {
  it('starts prevent-app-suspension once on acquire and stops it on release', () => {
    const blocker = fakeBlocker();
    const lock = createRoutineWakeLock(blocker);
    lock.acquire();
    lock.acquire();
    expect(blocker.types).toEqual(['prevent-app-suspension']);
    expect(blocker.live.size).toBe(1);
    lock.release();
    expect(blocker.live.size).toBe(0);
    lock.release();
    lock.acquire();
    expect(blocker.live.size).toBe(1);
  });

  it('never throws when the blocker fails, and logs it', () => {
    const log = vi.fn();
    const lock = createRoutineWakeLock(
      {
        start: () => {
          throw new Error('no power service');
        },
        stop: () => undefined,
        isStarted: () => false,
      },
      log,
    );
    expect(() => lock.acquire()).not.toThrow();
    expect(() => lock.release()).not.toThrow();
    expect(log).toHaveBeenCalledWith({ event: 'routine-wake-lock-failed' });
  });
});
