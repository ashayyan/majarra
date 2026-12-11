/**
 * What the Codex engine keeps between turns and app restarts (P3-B1, ADR 0004): the Codex thread
 * id behind each Majarra thread, and the last plan / rate-limit snapshot the CLI reported.
 *
 * Never an account's e-mail, user id, workspace name or any token: the engine copies only the
 * fields below out of `account/read` and `account/rateLimits/*`.
 */

/** One rate-limit window as Codex reports it (percent of the window used). */
export interface CodexRateWindow {
  readonly usedPercent: number;
  readonly windowDurationMins: number | null;
  /** Unix seconds. */
  readonly resetsAt: number | null;
}

export interface CodexPlanSnapshot {
  /** `chatgpt`, `apiKey`…; null when signed out or not reported. */
  readonly accountType: string | null;
  /** `plus`, `pro`, `team`…; null when not reported. */
  readonly planType: string | null;
  /** Usually the 5-hour window. */
  readonly primary: CodexRateWindow | null;
  /** Usually the weekly window. */
  readonly secondary: CodexRateWindow | null;
  /** Which limit was hit, when one was (Codex's own tag). */
  readonly limitReached: string | null;
  /** Date.now() of the last update. */
  readonly updatedAt: number;
}

/** A Majarra thread's Codex thread. */
export interface CodexStoredThread {
  readonly codexThreadId: string;
  /** codexFingerprint(instructions) it was started with; absent when unknown (resumed as is). */
  readonly fingerprint?: string;
}

/**
 * Storage the engine takes. MemoryCodexState keeps it for the engine's lifetime; a SQLite-backed
 * store in main can implement the same interface so `thread/resume` works across app restarts.
 */
export interface CodexState {
  getThread(threadId: string): string | undefined;
  /** The stored thread with its fingerprint. Optional: stores without it resume every stored id. */
  getStoredThread?(threadId: string): CodexStoredThread | undefined;
  setThread(threadId: string, codexThreadId: string, fingerprint?: string): void;
  deleteThread(threadId: string): void;
  plan(): CodexPlanSnapshot | null;
  setPlan(plan: CodexPlanSnapshot): void;
}

export class MemoryCodexState implements CodexState {
  readonly #threads = new Map<string, CodexStoredThread>();
  #plan: CodexPlanSnapshot | null = null;

  getThread(threadId: string): string | undefined {
    return this.#threads.get(threadId)?.codexThreadId;
  }

  getStoredThread(threadId: string): CodexStoredThread | undefined {
    return this.#threads.get(threadId);
  }

  setThread(threadId: string, codexThreadId: string, fingerprint?: string): void {
    this.#threads.set(threadId, { codexThreadId, ...(fingerprint !== undefined && { fingerprint }) });
  }

  deleteThread(threadId: string): void {
    this.#threads.delete(threadId);
  }

  plan(): CodexPlanSnapshot | null {
    return this.#plan;
  }

  setPlan(plan: CodexPlanSnapshot): void {
    this.#plan = plan;
  }
}
