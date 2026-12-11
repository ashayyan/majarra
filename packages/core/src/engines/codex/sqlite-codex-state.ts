import type { DatabaseSync } from 'node:sqlite';
import type { CodexPlanSnapshot, CodexRateWindow, CodexState, CodexStoredThread } from './codex-state.js';

/**
 * CodexState in the app database (migration 15), so `thread/resume` works after a restart.
 * A thread id that no longer exists is ignored on write (the thread was deleted mid-turn); a
 * stored plan that fails to parse reads as none.
 */
export class SqliteCodexState implements CodexState {
  readonly #db: DatabaseSync;
  readonly #now: () => Date;

  constructor(db: DatabaseSync, options: { readonly now?: () => Date } = {}) {
    this.#db = db;
    this.#now = options.now ?? (() => new Date());
  }

  getThread(threadId: string): string | undefined {
    return this.getStoredThread(threadId)?.codexThreadId;
  }

  getStoredThread(threadId: string): CodexStoredThread | undefined {
    const row = this.#db
      .prepare('SELECT codex_thread_id, fingerprint FROM codex_thread WHERE thread_id = ?')
      .get(threadId) as { codex_thread_id: string; fingerprint: string | null } | undefined;
    if (!row) return undefined;
    return { codexThreadId: row.codex_thread_id, ...(row.fingerprint !== null && { fingerprint: row.fingerprint }) };
  }

  setThread(threadId: string, codexThreadId: string, fingerprint?: string): void {
    this.#db
      .prepare(
        `INSERT INTO codex_thread (thread_id, codex_thread_id, fingerprint, updated_at)
         SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM thread WHERE id = ?)
         ON CONFLICT(thread_id) DO UPDATE SET codex_thread_id = excluded.codex_thread_id,
           fingerprint = excluded.fingerprint, updated_at = excluded.updated_at`,
      )
      .run(threadId, codexThreadId, fingerprint ?? null, this.#now().toISOString(), threadId);
  }

  deleteThread(threadId: string): void {
    this.#db.prepare('DELETE FROM codex_thread WHERE thread_id = ?').run(threadId);
  }

  plan(): CodexPlanSnapshot | null {
    const row = this.#db.prepare('SELECT plan_json FROM codex_plan WHERE id = 1').get() as { plan_json: string } | undefined;
    if (!row) return null;
    try {
      return parsePlan(JSON.parse(row.plan_json));
    } catch {
      return null;
    }
  }

  setPlan(plan: CodexPlanSnapshot): void {
    // Copy only the snapshot's own fields, whatever else the object carries.
    const stored: CodexPlanSnapshot = {
      accountType: plan.accountType,
      planType: plan.planType,
      primary: plan.primary && window(plan.primary),
      secondary: plan.secondary && window(plan.secondary),
      limitReached: plan.limitReached,
      updatedAt: plan.updatedAt,
    };
    this.#db
      .prepare(
        `INSERT INTO codex_plan (id, plan_json, updated_at) VALUES (1, ?, ?)
         ON CONFLICT(id) DO UPDATE SET plan_json = excluded.plan_json, updated_at = excluded.updated_at`,
      )
      .run(JSON.stringify(stored), this.#now().toISOString());
  }
}

const window = (w: CodexRateWindow): CodexRateWindow => ({
  usedPercent: w.usedPercent,
  windowDurationMins: w.windowDurationMins,
  resetsAt: w.resetsAt,
});

const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function parseWindow(v: unknown): CodexRateWindow | null {
  if (typeof v !== 'object' || v === null) return null;
  const r = v as Record<string, unknown>;
  const used = num(r['usedPercent']);
  if (used === null) return null;
  return { usedPercent: used, windowDurationMins: num(r['windowDurationMins']), resetsAt: num(r['resetsAt']) };
}

function parsePlan(v: unknown): CodexPlanSnapshot | null {
  if (typeof v !== 'object' || v === null) return null;
  const r = v as Record<string, unknown>;
  const updatedAt = num(r['updatedAt']);
  if (updatedAt === null) return null;
  return {
    accountType: str(r['accountType']),
    planType: str(r['planType']),
    primary: parseWindow(r['primary']),
    secondary: parseWindow(r['secondary']),
    limitReached: str(r['limitReached']),
    updatedAt,
  };
}
