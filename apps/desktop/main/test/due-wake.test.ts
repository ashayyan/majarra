import { describe, expect, it } from 'vitest';
import { DUE_WAKE_LATE_MS, DUE_WAKE_LEAD_MS, createDueWakeKeeper } from '../src/due-wake.js';
import type { PowerSaveBlockerLike } from '../src/wake-lock.js';

/** P5-B6: with keep working on, the PC is kept from suspending only while a routine is due soon. */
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

const MIN = 60_000;

function setup(start: { due: number | null; on?: boolean }) {
  const blocker = fakeBlocker();
  const state = { now: 1_000_000_000, due: start.due, on: start.on ?? true };
  const keeper = createDueWakeKeeper({
    blocker,
    enabled: () => state.on,
    nextDueAt: () => state.due,
    now: () => state.now,
  });
  return { blocker, state, keeper };
}

describe('createDueWakeKeeper (P5-B6)', () => {
  it('holds the PC awake from a few minutes before a routine is due, and lets go once nothing is due', () => {
    const { blocker, state, keeper } = setup({ due: null });
    state.due = state.now + 10 * MIN;
    expect(keeper.check()).toBe(false);
    expect(blocker.live.size).toBe(0);
    state.now = state.due - DUE_WAKE_LEAD_MS;
    expect(keeper.check()).toBe(true);
    expect(keeper.check()).toBe(true);
    expect(blocker.types).toEqual(['prevent-app-suspension']);
    expect(blocker.live.size).toBe(1);
    // The scheduler fired it and moved on to tomorrow.
    state.due = state.now + 24 * 60 * MIN;
    expect(keeper.check()).toBe(false);
    expect(blocker.live.size).toBe(0);
  });

  it('never keeps the screen on', () => {
    const { blocker, state, keeper } = setup({ due: null });
    state.due = state.now + MIN;
    keeper.check();
    expect(blocker.types).not.toContain('prevent-display-sleep');
  });

  it('does nothing while keep working is off, and lets go when it is turned off', () => {
    const { blocker, state, keeper } = setup({ due: 1_000_000_000 + MIN, on: false });
    expect(keeper.check()).toBe(false);
    expect(blocker.live.size).toBe(0);
    state.on = true;
    expect(keeper.check()).toBe(true);
    state.on = false;
    expect(keeper.check()).toBe(false);
    expect(blocker.live.size).toBe(0);
  });

  it('never holds for a time long past, so a stuck routine cannot keep the PC up', () => {
    const { blocker, state, keeper } = setup({ due: null });
    state.due = state.now - DUE_WAKE_LATE_MS + 1;
    expect(keeper.check()).toBe(true);
    state.now += 2;
    expect(keeper.check()).toBe(false);
    expect(blocker.live.size).toBe(0);
  });

  it('lets go on release and starts again on the next check', () => {
    const { blocker, keeper, state } = setup({ due: null });
    state.due = state.now + MIN;
    keeper.check();
    keeper.release();
    expect(blocker.live.size).toBe(0);
    keeper.check();
    expect(blocker.live.size).toBe(1);
  });

  it('never throws when the blocker or the store fail, and logs it', () => {
    const events: string[] = [];
    const keeper = createDueWakeKeeper({
      blocker: {
        start: () => {
          throw new Error('no');
        },
        stop: () => undefined,
        isStarted: () => false,
      },
      enabled: () => true,
      nextDueAt: () => 0,
      now: () => 0,
      log: (e) => events.push(e.event),
    });
    expect(keeper.check()).toBe(false);
    expect(events).toEqual(['due-wake-failed']);
    const broken = createDueWakeKeeper({
      blocker: fakeBlocker(),
      enabled: () => true,
      nextDueAt: () => {
        throw new Error('db closed');
      },
    });
    expect(broken.check()).toBe(false);
  });
});
