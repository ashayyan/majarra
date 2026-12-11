import type { SchedulerTimers } from '../../src/routines/scheduler.js';

/**
 * A wall clock plus timers on it, for the scheduler tests. `advance` runs time forward and fires
 * each timer at its own time, in order, like an awake PC. `sleep` moves the clock without firing
 * anything (a PC asleep, or the app closed), then fires what is overdue at the new time, late,
 * as Node does on wake.
 */
export class FakeClock implements SchedulerTimers {
  #t: number;
  #seq = 0;
  readonly #timers = new Map<number, { at: number; fn: () => void }>();

  constructor(start: string) {
    this.#t = Date.parse(start);
  }

  readonly now = (): Date => new Date(this.#t);

  get ms(): number {
    return this.#t;
  }

  set(fn: () => void, ms: number): unknown {
    const id = ++this.#seq;
    this.#timers.set(id, { at: this.#t + Math.max(0, ms), fn });
    return id;
  }

  clear(handle: unknown): void {
    this.#timers.delete(handle as number);
  }

  get pending(): number {
    return this.#timers.size;
  }

  advance(ms: number): void {
    const target = this.#t + ms;
    for (;;) {
      const next = [...this.#timers.entries()].filter(([, t]) => t.at <= target).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
      if (!next) break;
      this.#timers.delete(next[0]);
      this.#t = Math.max(this.#t, next[1].at);
      next[1].fn();
    }
    this.#t = target;
  }

  /** Asleep for `ms`: nothing fires meanwhile; overdue timers fire on wake, late. */
  sleep(ms: number): void {
    this.#t += ms;
    this.advance(0);
  }

  /** Set the wall clock without firing anything (the app was closed). */
  jumpTo(iso: string): void {
    this.#t = Date.parse(iso);
  }
}
