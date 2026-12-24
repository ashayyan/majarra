import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { PLAN_TEXT_MAX, type PlanView } from '@majarra/shared';
import { inSavepoint } from './bots.js';

/** PLAN_CONFLICT: the plan is no longer the chat's draft. PLAN_MODE_ON: the chat only plans now, so no goal starts in it. */
export class PlanError extends Error {
  constructor(readonly code: 'PLAN_CONFLICT' | 'PLAN_MODE_ON') {
    super(code);
    this.name = 'PlanError';
  }
}

export interface PlanStoreOptions {
  now?: () => Date;
  newId?: () => string;
}

const CUT_NOTE = '\n\n[This plan was longer than 31,000 characters. The rest was left out.]';

/** The reply as a plan: a longer one is cut between letters and says so. */
function planText(reply: string): string {
  if (reply.length <= PLAN_TEXT_MAX) return reply;
  return `${reply.slice(0, PLAN_TEXT_MAX - CUT_NOTE.length).replace(/[\uD800-\uDBFF]$/, '')}${CUT_NOTE}`;
}

const COLUMNS = 'id, text, status, created_at AS createdAt';

/** Plan mode and the plans of a chat (thread.plan_mode and thread_plan, v63). A chat has one draft at most. */
export class PlanStore {
  readonly #db: DatabaseSync;
  readonly #now: () => Date;
  readonly #newId: () => string;

  constructor(db: DatabaseSync, options: PlanStoreOptions = {}) {
    this.#db = db;
    this.#now = options.now ?? (() => new Date());
    this.#newId = options.newId ?? (() => randomUUID());
  }

  modeOn(threadId: string): boolean {
    const row = this.#db.prepare('SELECT plan_mode AS mode FROM thread WHERE id = ?').get(threadId) as { mode: number } | undefined;
    return row?.mode === 1;
  }

  setMode(threadId: string, on: boolean): void {
    this.#db.prepare('UPDATE thread SET plan_mode = ? WHERE id = ?').run(on ? 1 : 0, threadId);
  }

  /** The chat's newest plan, decided or not. */
  get(threadId: string): PlanView | null {
    const row = this.#db.prepare(`SELECT ${COLUMNS} FROM thread_plan WHERE thread_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1`).get(threadId);
    return row === undefined ? null : ({ ...row } as unknown as PlanView);
  }

  /** The plan that waits for the person, or null. */
  waiting(threadId: string): PlanView | null {
    const plan = this.get(threadId);
    return plan?.status === 'draft' ? plan : null;
  }

  /** A run wrote a plan: it takes the place of the draft before it. */
  draft(threadId: string, runId: string | null, text: string): PlanView {
    const id = this.#newId();
    const at = this.#now().toISOString();
    inSavepoint(this.#db, () => {
      this.#db.prepare("UPDATE thread_plan SET status = 'dismissed', decided_at = ? WHERE thread_id = ? AND status = 'draft'").run(at, threadId);
      this.#db
        .prepare("INSERT INTO thread_plan (id, thread_id, run_id, text, status, created_at) VALUES (?, ?, ?, ?, 'draft', ?)")
        .run(id, threadId, runId, planText(text), at);
    });
    return this.#read(id);
  }

  /** The person's own words for the draft. */
  save(planId: string, text: string): PlanView {
    return this.#change("text = ? WHERE id = ? AND status = 'draft'", text, planId);
  }

  decide(planId: string, status: 'approved' | 'dismissed'): PlanView {
    return this.#change("status = ?, decided_at = ? WHERE id = ? AND status = 'draft'", status, this.#now().toISOString(), planId);
  }

  /** The approved plan could not be sent: it waits again. */
  reopen(planId: string): PlanView {
    return this.#change("status = 'draft', decided_at = NULL WHERE id = ? AND status = 'approved'", planId);
  }

  #change(set: string, ...values: string[]): PlanView {
    if (Number(this.#db.prepare(`UPDATE thread_plan SET ${set}`).run(...values).changes) === 0) throw new PlanError('PLAN_CONFLICT');
    return this.#read(values.at(-1) as string);
  }

  #read(id: string): PlanView {
    return { ...this.#db.prepare(`SELECT ${COLUMNS} FROM thread_plan WHERE id = ?`).get(id) } as unknown as PlanView;
  }
}
