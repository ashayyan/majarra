/**
 * P12-C2: one computer-use task per screen at a time. A screen (Majarra's browser on the desktop,
 * later a virtual display per bot in the cloud) belongs to one chat while that chat uses it; a
 * second chat's step waits in line, first come first served, and is told how many are ahead if
 * the wait runs out. The screen frees itself after a minute with no step from its chat, so a
 * finished or forgotten chat never holds it. Owners are chat ids; nothing else is kept.
 */

export const SCREEN_IDLE_MS = 60_000;
export const SCREEN_WAIT_MS = 60_000;

export type ScreenTurn = { readonly ok: true } | { readonly ok: false; readonly ahead: number };

export interface ScreenQueueOptions {
  readonly idleMs?: number;
  readonly waitMs?: number;
  readonly setTimeout?: (fn: () => void, ms: number) => unknown;
  readonly clearTimeout?: (handle: unknown) => void;
}

interface Waiter {
  readonly owner: string;
  readonly grant: () => void;
}

export class ScreenQueue {
  readonly #idleMs: number;
  readonly #waitMs: number;
  readonly #setTimeout: (fn: () => void, ms: number) => unknown;
  readonly #clearTimeout: (handle: unknown) => void;
  #holder: string | null = null;
  /** Steps of the holder that are running now; the screen never frees while one is. */
  #inFlight = 0;
  #idle: unknown = null;
  readonly #waiters: Waiter[] = [];

  constructor(options: ScreenQueueOptions = {}) {
    this.#idleMs = options.idleMs ?? SCREEN_IDLE_MS;
    this.#waitMs = options.waitMs ?? SCREEN_WAIT_MS;
    this.#setTimeout = options.setTimeout ?? ((fn, ms) => setTimeout(fn, ms));
    this.#clearTimeout = options.clearTimeout ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  }

  /** The chat that has the screen, or null. */
  holder(): string | null {
    return this.#holder;
  }

  /** How many chats wait for the screen. */
  waiting(): number {
    return this.#waiters.length;
  }

  /**
   * Run one step on the screen for this chat: at once when the screen is free or already its own,
   * otherwise after the chats ahead of it, up to the wait limit. A step that ran keeps the screen
   * for this chat until it has been idle for the idle limit.
   */
  async run<T>(owner: string, step: () => Promise<T>, signal?: AbortSignal): Promise<{ ok: true; value: T } | { ok: false; ahead: number }> {
    const turn = await this.#turn(owner, signal);
    if (!turn.ok) return turn;
    this.#inFlight += 1;
    this.#stopIdle();
    try {
      return { ok: true, value: await step() };
    } finally {
      this.#inFlight -= 1;
      if (this.#inFlight === 0) this.#startIdle();
    }
  }

  /** Free the screen now, if this chat has it (its job ended, or the person stopped it). */
  release(owner: string): void {
    if (this.#holder !== owner || this.#inFlight > 0) return;
    this.#stopIdle();
    this.#next();
  }

  /**
   * P12-C3: hand the screen, with its page as it is, from one chat to another, ahead of anyone
   * waiting. Only the chat that has the screen can pass it, and never in the middle of a step.
   * The caller asks the person first. Returns false when nothing moved.
   */
  pass(from: string, to: string): boolean {
    if (from === to || this.#holder !== from || this.#inFlight > 0) return false;
    this.#stopIdle();
    this.#holder = to;
    // Steps of the new holder that were waiting go now.
    for (let i = this.#waiters.length - 1; i >= 0; i -= 1) {
      const same = this.#waiters[i];
      if (same !== undefined && same.owner === to) {
        this.#waiters.splice(i, 1);
        same.grant();
      }
    }
    // A chat that gets the screen and never steps on it must not keep it.
    this.#startIdle();
    return true;
  }

  #turn(owner: string, signal?: AbortSignal): Promise<ScreenTurn> {
    if (this.#holder === owner) return Promise.resolve({ ok: true });
    if (this.#holder === null && this.#waiters.length === 0) {
      this.#holder = owner;
      return Promise.resolve({ ok: true });
    }
    if (signal?.aborted) return Promise.resolve({ ok: false, ahead: this.#waiters.length });
    return new Promise<ScreenTurn>((resolve) => {
      let timer: unknown = null;
      const leave = (): void => {
        const at = this.#waiters.indexOf(waiter);
        if (at >= 0) this.#waiters.splice(at, 1);
        if (timer !== null) this.#clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        resolve({ ok: false, ahead: at >= 0 ? at : 0 });
      };
      const onAbort = (): void => leave();
      const waiter: Waiter = {
        owner,
        grant: () => {
          if (timer !== null) this.#clearTimeout(timer);
          signal?.removeEventListener('abort', onAbort);
          resolve({ ok: true });
        },
      };
      this.#waiters.push(waiter);
      timer = this.#setTimeout(leave, this.#waitMs);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  #next(): void {
    const waiter = this.#waiters.shift();
    this.#holder = waiter?.owner ?? null;
    waiter?.grant();
    // Other steps of the same chat that were in line go too: the screen is theirs now.
    for (let i = this.#waiters.length - 1; i >= 0; i -= 1) {
      const same = this.#waiters[i];
      if (same !== undefined && same.owner === this.#holder) {
        this.#waiters.splice(i, 1);
        same.grant();
      }
    }
    // A chat that got the screen and never steps on it must not keep it.
    if (waiter !== undefined && this.#inFlight === 0) this.#startIdle();
  }

  #startIdle(): void {
    this.#stopIdle();
    this.#idle = this.#setTimeout(() => {
      this.#idle = null;
      if (this.#inFlight === 0) this.#next();
    }, this.#idleMs);
  }

  #stopIdle(): void {
    if (this.#idle !== null) this.#clearTimeout(this.#idle);
    this.#idle = null;
  }
}
