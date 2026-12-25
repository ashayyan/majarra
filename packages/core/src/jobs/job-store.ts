import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { ThreadNotFoundError } from '../store/threads.js';
import { RUN_COST_SQL, runCostDetail } from '../ledger/bot-budget.js';
import { ChatFamily } from '../team/family.js';
import type { ApprovedPurchase } from '../policy/pay-pass.js';
import { readObjection, type ReviewNotes } from '../team/role-brief.js';
import type { TeamRunRow } from '../team/team-rows.js';
import { APP_KEY, JOB_ITEMS_MAX, JOB_HELPERS_MAX, PARKED_KINDS, STEP_APPS_MAX, type JobHelperStatus, evidenceSchema, jobBlockSchema, type Evidence, type JobBlock, type JobPlan, type ParkedKind } from '@majarra/shared';
import { STEP_SKIPPED } from './job-order.js';

export type JobStatus = 'planning' | 'running' | 'blocked' | 'done' | 'failed' | 'cancelled';
export type JobItemStatus = 'open' | 'done' | 'failed';

/** God mode (2026-12-24): what a step waits for the person with. */
export interface ParkedStep {
  readonly kind: ParkedKind;
  readonly text: string;
  /** The parked step it waits with, by position: it opens again by itself once that one is settled. */
  readonly with?: number;
  /** The purchase a yes to it lets through. */
  readonly purchase?: ApprovedPurchase;
}

export interface JobItem {
  readonly position: number;
  readonly title: string;
  /** Null for a task proved by its subtasks (agents, 2026-12-19). */
  readonly evidence: Evidence | null;
  readonly status: JobItemStatus;
  readonly attempts: number;
  readonly lastFailure: string | null;
  /** What the check found when it passed. */
  readonly proof: string | null;
  /** P11-B8: the connected apps the step needs, as app keys. */
  readonly needs: readonly string[];
  /** P11-B8: the step books or buys something. */
  readonly pays: boolean;
  /** P12-D1: when the step started waiting for mail or a queue, or null when it is not waiting. */
  readonly waitSince: string | null;
  /** Agents (2026-12-19): the task this step is a subtask of, by position; null for a top-level task. */
  readonly parent: number | null;
  /** Agents (2026-12-19): planned for the bot itself or for helpers; null when the plan did not say. */
  readonly by: 'self' | 'helpers' | null;
  /** God mode (2026-12-24): the earlier steps it needs done first, by position; absent for none. */
  readonly after?: readonly number[];
  /** God mode (2026-12-24): it waits for the person while the others go on; absent otherwise. */
  readonly parked?: ParkedStep;
  /** The person's answer to this step, until its next turn has it. */
  readonly answer?: string;
}

export interface Job {
  readonly id: string;
  readonly threadId: string;
  readonly goal: string;
  readonly status: JobStatus;
  readonly budgetUsd: number | null;
  readonly planAttempts: number;
  /** P12-B11: the job already asked its questions before planning; it never asks them again. */
  readonly clarified: boolean;
  /** Agents (2026-12-19): Goal mode: a failing step keeps getting new tries instead of asking. */
  readonly persist: boolean;
  /** How often one step is tried before the job asks: absent for the usual number, 0 for no limit. */
  readonly tries?: number;
  readonly block: JobBlock | null;
  readonly answer: string | null;
  readonly items: readonly JobItem[];
  /** USD reported by the job's runs so far (runs that report no money add nothing). */
  readonly spentUsd: number;
  /** P11-F4: part of spentUsd is an OTel estimate (a run with no priced result), so it shows as approximate. */
  readonly spentEstimated: boolean;
  /** P11-F4: tokens and working time across the job's runs. */
  readonly usage: JobUsage;
  /** P11-B11: the helpers the job's runs handed parts to, oldest first (the latest JOB_HELPERS_MAX); their spend and usage count in the job's. */
  readonly helpers: readonly JobHelper[];
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** P11-B11: one part a job's run handed to a helper with the `delegate` tool. */
export interface JobHelper {
  readonly title: string;
  readonly status: JobHelperStatus;
  /** The helper's own chat. */
  readonly threadId: string;
  readonly costUsd: number;
  /** Agents (2026-12-19): the step whose turn started it (a helper's helper: its helper's step); null for planning. */
  readonly step: number | null;
  /** Agents (2026-12-19): 1 for the job's bot's helper, 2 for a helper's own helper. */
  readonly depth: number;
}

/**
 * The turns a job made: its own runs, and where a team worked on one, the runs of the team's roles
 * in its place (the team's own run only waits for them, so counting both would count the time twice).
 */
const JOB_RUNS_SQL = `SELECT COALESCE(t.run_id, g.run_id) AS run, g.run_id AS own, g.position AS step
  FROM goal_run g LEFT JOIN model_team_run m ON m.run_id = g.run_id LEFT JOIN model_team_turn t ON t.team_run_id = m.id
  WHERE g.job_id = ?`;
/** The helpers a turn handed parts to. */
const RUN_HELPERS_SQL = 'SELECT child_thread_id AS id FROM delegate_task WHERE parent_run_id = ?';
const HELPER_ROWS_SQL = `SELECT d.title, d.status, d.child_thread_id, d.run_id FROM json_each(?) j JOIN delegate_task d ON d.child_thread_id = j.value
  ORDER BY d.created_at, d.rowid`;

/** P11-F4: what a job's runs used, each run counted once. */
export interface JobUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  /** Milliseconds the runs spent working; a run still going counts up to now. */
  readonly workMs: number;
  readonly runs: number;
}

/** Tokens per kind of usage row; a run counts its result (or api) rows, else its OTel rows. */
const RUN_TOKENS_SQL = `SELECT CASE source WHEN 'otel' THEN 'otel' ELSE 'result' END AS kind,
    COUNT(*) AS rows_seen, COALESCE(SUM(input_tokens), 0) AS input, COALESCE(SUM(output_tokens), 0) AS output
  FROM usage_event WHERE run_id = ? GROUP BY kind`;

export class JobBusyError extends Error {
  constructor() {
    super('This thread already has an unfinished job');
    this.name = 'JobBusyError';
  }
}

interface JobRow {
  id: string;
  thread_id: string;
  goal: string;
  status: JobStatus;
  budget_usd: number | null;
  plan_attempts: number;
  clarified: number;
  persist: number;
  tries: number | null;
  block_json: string | null;
  answer: string | null;
  created_at: string;
  updated_at: string;
}

interface ItemRow {
  position: number;
  title: string;
  evidence_json: string;
  status: JobItemStatus;
  attempts: number;
  last_failure: string | null;
  proof_json: string | null;
  needs_json: string;
  pays: number;
  wait_since: string | null;
  parent: number | null;
  by_who: 'self' | 'helpers' | null;
  after_json: string;
  parked_json: string | null;
  answer: string | null;
}

const PARKED_TEXT_MAX = 300;
const ITEM_ANSWER_MAX = 2000;

/** A stored needs list, kept only when every entry is still an app key. */
const readNeeds = (text: string): string[] => {
  const value = parseJson(text);
  if (!Array.isArray(value)) return [];
  const keys = value.filter((v): v is string => typeof v === 'string' && APP_KEY.test(v));
  return [...new Set(keys)].slice(0, STEP_APPS_MAX);
};

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

const readAfter = (text: string): number[] => {
  const value = parseJson(text);
  return Array.isArray(value) ? value.filter((v): v is number => Number.isInteger(v) && v >= 0 && v < JOB_ITEMS_MAX) : [];
};

const readParked = (text: string | null): ParkedStep | undefined => {
  const value = text === null ? null : (parseJson(text) as Partial<ParkedStep> | null);
  if (value === null || typeof value !== 'object' || typeof value.text !== 'string') return undefined;
  const kind = PARKED_KINDS.find((k) => k === value.kind);
  if (kind === undefined) return undefined;
  const { amount, currency, seller } = value.purchase ?? {};
  const purchase = typeof amount === 'number' && typeof currency === 'string' && typeof seller === 'string' ? { amount, currency, seller } : undefined;
  return { kind, text: value.text, ...(Number.isInteger(value.with) && { with: value.with as number }), ...(purchase && { purchase }) };
};

/** Jobs and their checklists (migration 16). Every write stamps updated_at. */
export class JobStore {
  readonly #db: DatabaseSync;
  readonly #now: () => Date;
  readonly #newId: () => string;
  readonly #family: ChatFamily;

  constructor(db: DatabaseSync, options: { readonly now?: () => Date; readonly newId?: () => string } = {}) {
    this.#db = db;
    this.#now = options.now ?? (() => new Date());
    this.#newId = options.newId ?? randomUUID;
    this.#family = new ChatFamily(db);
  }

  #stamp(): string {
    return this.#now().toISOString();
  }

  create(input: { readonly threadId: string; readonly goal: string; readonly budgetUsd?: number | null; readonly persist?: boolean; readonly tries?: number }): Job {
    const id = this.#newId();
    const at = this.#stamp();
    try {
      const made = this.#db
        .prepare(
          `INSERT INTO goal_job (id, thread_id, goal, status, budget_usd, persist, tries, created_at, updated_at)
           SELECT ?, id, ?, 'planning', ?, ?, ?, ?, ? FROM thread WHERE id = ? AND deleted_at IS NULL`,
        )
        .run(id, input.goal, input.budgetUsd ?? null, input.persist === true ? 1 : 0, input.tries ?? null, at, at, input.threadId);
      if (Number(made.changes) === 0) throw new ThreadNotFoundError();
    } catch (error) {
      if (error instanceof Error && /UNIQUE constraint failed: goal_job\.thread_id/.test(error.message)) throw new JobBusyError();
      throw error;
    }
    return this.get(id) as Job;
  }

  get(id: string): Job | null {
    const row = this.#db.prepare('SELECT * FROM goal_job WHERE id = ?').get(id) as JobRow | undefined;
    return row ? this.#toJob(row) : null;
  }

  /** Jobs the runner should keep working (after a restart, too). */
  active(): Job[] {
    const rows = this.#db
      .prepare("SELECT * FROM goal_job WHERE status IN ('planning', 'running') ORDER BY created_at, rowid")
      .all() as unknown as JobRow[];
    return rows.map((r) => this.#toJob(r));
  }

  /** The thread's unfinished job, if any. */
  openFor(threadId: string): Job | null {
    const row = this.#db
      .prepare("SELECT * FROM goal_job WHERE thread_id = ? AND status IN ('planning', 'running', 'blocked')")
      .get(threadId) as JobRow | undefined;
    return row ? this.#toJob(row) : null;
  }

  /** The thread's newest job, finished or not (the job view shows the last one). */
  latestFor(threadId: string): Job | null {
    const row = this.#db
      .prepare('SELECT * FROM goal_job WHERE thread_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1')
      .get(threadId) as JobRow | undefined;
    return row ? this.#toJob(row) : null;
  }

  /** Every unfinished job, blocked ones included (the kill switch stops them all). */
  unfinished(): Job[] {
    const rows = this.#db
      .prepare("SELECT * FROM goal_job WHERE status IN ('planning', 'running', 'blocked') ORDER BY created_at, rowid")
      .all() as unknown as JobRow[];
    return rows.map((r) => this.#toJob(r));
  }

  setPlan(id: string, plan: JobPlan): void {
    const at = this.#stamp();
    this.#db.exec('BEGIN');
    try {
      this.#db.prepare('DELETE FROM goal_item WHERE job_id = ?').run(id);
      const insert = this.#db.prepare(
        `INSERT INTO goal_item (job_id, position, title, evidence_json, needs_json, pays, parent, by_who, after_json, status, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)`,
      );
      plan.forEach((item, position) =>
        insert.run(
          id,
          position,
          item.title,
          // A task proved by its subtasks keeps no evidence of its own.
          JSON.stringify(item.evidence ?? null),
          JSON.stringify([...new Set(item.needs ?? [])]),
          item.pays === true ? 1 : 0,
          item.parent ?? null,
          item.by ?? null,
          JSON.stringify([...new Set(item.after ?? [])]),
          at,
        ),
      );
      this.#db.prepare("UPDATE goal_job SET status = 'running', updated_at = ? WHERE id = ?").run(at, id);
      this.#db.exec('COMMIT');
    } catch (error) {
      this.#db.exec('ROLLBACK');
      throw error;
    }
  }

  /**
   * P11-B8: drops the checklist so the next turn plans again (the apps it needed stayed missing).
   * Only an unworked plan is dropped: no item has been tried yet.
   */
  clearPlan(id: string): boolean {
    const at = this.#stamp();
    this.#db.exec('BEGIN');
    try {
      const tried = this.#db.prepare("SELECT 1 FROM goal_item WHERE job_id = ? AND (attempts > 0 OR status <> 'open') LIMIT 1").get(id);
      if (tried) {
        this.#db.exec('ROLLBACK');
        return false;
      }
      this.#db.prepare('DELETE FROM goal_item WHERE job_id = ?').run(id);
      this.#db.prepare("UPDATE goal_job SET status = 'planning', plan_attempts = 0, updated_at = ? WHERE id = ? AND status = 'running'").run(at, id);
      this.#db.exec('COMMIT');
      return true;
    } catch (error) {
      this.#db.exec('ROLLBACK');
      throw error;
    }
  }

  /** P12-B11: the job asked its questions before planning; from now on it only plans. */
  markClarified(id: string): void {
    this.#db.prepare('UPDATE goal_job SET clarified = 1, updated_at = ? WHERE id = ?').run(this.#stamp(), id);
  }

  countPlanAttempt(id: string): number {
    this.#db.prepare('UPDATE goal_job SET plan_attempts = plan_attempts + 1, updated_at = ? WHERE id = ?').run(this.#stamp(), id);
    return this.get(id)?.planAttempts ?? 0;
  }

  /** How the team that got a turn ended; null when no team did. */
  teamEnd(runId: string): TeamRunRow['status'] | null {
    return (this.#db.prepare('SELECT status FROM model_team_run WHERE run_id = ? LIMIT 1').get(runId) as Pick<TeamRunRow, 'status'> | undefined)?.status ?? null;
  }

  /**
   * The engine whose plan had no room when a run ended with RATE_LIMITED: the run's own, or that of
   * the last role that a limit stopped when a team got the turn.
   */
  limitedEngine(runId: string): string | null {
    const role = this.#db
      .prepare(
        `SELECT r.engine FROM model_team_run m JOIN model_team_role_run p ON p.team_run_id = m.id AND p.status = 'error'
           JOIN model_team_turn t ON t.team_run_id = p.team_run_id AND t.position = p.position JOIN run r ON r.id = t.run_id
         WHERE m.run_id = ? AND r.error_code = 'RATE_LIMITED' ORDER BY r.rowid DESC LIMIT 1`,
      )
      .get(runId) as { engine: string } | undefined;
    const own = this.#db.prepare("SELECT engine FROM run WHERE id = ? AND error_code = 'RATE_LIMITED'").get(runId) as { engine: string } | undefined;
    return own === undefined ? null : (role ?? own).engine;
  }

  /** What a run said, as one text. */
  replyOf(runId: string): string {
    const rows = this.#db.prepare("SELECT text FROM message WHERE run_id = ? AND role = 'assistant' ORDER BY created_at, rowid").all(runId) as { text: string }[];
    return rows.map((r) => r.text).join('\n');
  }

  /** What a team's reviewer still asked for when the last turn on a step ended without its yes; null otherwise. */
  objectionAt(id: string, position: number): ReviewNotes | null {
    const last = this.#db
      .prepare('SELECT g.run_id AS id FROM goal_run g JOIN run r ON r.id = g.run_id WHERE g.job_id = ? AND g.position = ? ORDER BY r.rowid DESC LIMIT 1')
      .get(id, position) as { id: string } | undefined;
    return last !== undefined && this.teamEnd(last.id) === 'sent_back_limit' ? readObjection(this.replyOf(last.id)) : null;
  }

  linkRun(id: string, runId: string, position: number | null): void {
    this.#db.prepare('INSERT OR IGNORE INTO goal_run (run_id, job_id, position) VALUES (?, ?, ?)').run(runId, id, position);
  }

  /**
   * P11-B2: what the bot said on the job's finished turns other than `exceptRunId`, oldest first,
   * each with its item (null for planning). Read from the thread's own messages, so after a restart
   * too the job knows what it already asked the person.
   */
  pastReplies(id: string, exceptRunId: string): { readonly position: number | null; readonly reply: string }[] {
    const runs = this.#db
      .prepare(
        `SELECT g.run_id, g.position FROM goal_run g JOIN run r ON r.id = g.run_id
         WHERE g.job_id = ? AND g.run_id <> ? AND r.status = 'done' ORDER BY r.started_at, r.rowid`,
      )
      .all(id, exceptRunId) as { run_id: string; position: number | null }[];
    return runs.map((r) => ({ position: r.position, reply: this.replyOf(r.run_id) }));
  }

  /** P12-D1: mark the step as waiting from `at`, or clear the wait with null. */
  itemWaiting(id: string, position: number, at: string | null): void {
    this.#db.prepare('UPDATE goal_item SET wait_since = ?, updated_at = ? WHERE job_id = ? AND position = ?').run(at, this.#stamp(), id, position);
  }

  itemPassed(id: string, position: number, proof: string): void {
    this.#db
      .prepare("UPDATE goal_item SET status = 'done', attempts = attempts + 1, last_failure = NULL, proof_json = ?, wait_since = NULL, answer = NULL, updated_at = ? WHERE job_id = ? AND position = ?")
      .run(JSON.stringify({ detail: proof }), this.#stamp(), id, position);
    this.#openWith(id, position);
  }

  /** The step waits for the person; the others go on. */
  itemParked(id: string, position: number, parked: ParkedStep): void {
    const json = JSON.stringify({ ...parked, text: parked.text.replace(/\p{Cc}+/gu, ' ').slice(0, PARKED_TEXT_MAX) });
    this.#db
      .prepare("UPDATE goal_item SET parked_json = ?, wait_since = NULL, answer = NULL, updated_at = ? WHERE job_id = ? AND position = ? AND status = 'open'")
      .run(json, this.#stamp(), id, position);
  }

  /** The step goes on, with the person's words when they said something, and all its tries. */
  itemOpened(id: string, position: number, answer: string | null): void {
    this.#db
      .prepare("UPDATE goal_item SET status = 'open', parked_json = NULL, attempts = 0, wait_since = NULL, answer = ?, updated_at = ? WHERE job_id = ? AND position = ?")
      .run(answer === null ? null : answer.slice(0, ITEM_ANSWER_MAX), this.#stamp(), id, position);
  }

  /** The person left the step out: it is closed and not counted as done. */
  itemSkipped(id: string, position: number): void {
    this.#db
      .prepare("UPDATE goal_item SET status = 'failed', last_failure = ?, parked_json = NULL, wait_since = NULL, answer = NULL, updated_at = ? WHERE job_id = ? AND position = ?")
      .run(STEP_SKIPPED, this.#stamp(), id, position);
    this.#openWith(id, position);
  }

  /** The person's words for the step's next turn. */
  keepItemAnswer(id: string, position: number, answer: string): void {
    this.#db.prepare('UPDATE goal_item SET answer = ? WHERE job_id = ? AND position = ?').run(answer.slice(0, ITEM_ANSWER_MAX), id, position);
  }

  /** This answer was given to a turn on the step and is not repeated on the next one; words that came since stay. */
  clearItemAnswer(id: string, position: number, given: string): void {
    this.#db.prepare('UPDATE goal_item SET answer = NULL WHERE job_id = ? AND position = ? AND answer = ?').run(id, position, given);
  }

  /** A turn worked on the step before this one. */
  workedBefore(id: string, position: number): boolean {
    return this.#db.prepare('SELECT 1 FROM goal_run WHERE job_id = ? AND position = ? LIMIT 1').get(id, position) !== undefined;
  }

  /** The job goes back to work from a block that needs no words of the person. */
  unblock(id: string): void {
    this.#db
      .prepare(
        `UPDATE goal_job SET status = CASE WHEN EXISTS (SELECT 1 FROM goal_item WHERE job_id = goal_job.id) THEN 'running' ELSE 'planning' END, block_json = NULL, updated_at = ?
         WHERE id = ? AND status = 'blocked'`,
      )
      .run(this.#stamp(), id);
  }

  /** The steps that waited with a parked one go on once it is settled. */
  #openWith(id: string, position: number): void {
    this.#db
      .prepare("UPDATE goal_item SET parked_json = NULL, attempts = 0, updated_at = ? WHERE job_id = ? AND status = 'open' AND json_extract(parked_json, '$.with') = ?")
      .run(this.#stamp(), id, position);
  }

  /** One more failed attempt; returns the item's attempt count. */
  itemFailed(id: string, position: number, failure: string, final: boolean): number {
    this.#db
      .prepare(
        `UPDATE goal_item SET attempts = attempts + 1, last_failure = ?, status = CASE WHEN ? THEN 'failed' ELSE status END, wait_since = NULL, updated_at = ?
         WHERE job_id = ? AND position = ?`,
      )
      .run(failure.slice(0, 500), final ? 1 : 0, this.#stamp(), id, position);
    return this.get(id)?.items.find((i) => i.position === position)?.attempts ?? 0;
  }

  /** An answer that no turn was given yet stays: `answer` adds it to the next one. */
  block(id: string, block: JobBlock): void {
    this.#db
      .prepare("UPDATE goal_job SET status = 'blocked', block_json = ?, updated_at = ? WHERE id = ?")
      .run(JSON.stringify(jobBlockSchema.parse(block)), this.#stamp(), id);
  }

  /**
   * The person's reply to a block: the job goes back to work, a failed item gets a fresh try. An
   * earlier answer is there only when the job was stopped before a turn used it; it goes along.
   */
  answer(id: string, text: string, options: { readonly budgetUsd?: number | null } = {}): void {
    const at = this.#stamp();
    this.#db.exec('BEGIN');
    try {
      const job = this.get(id);
      const position = job?.block?.position;
      if (position !== undefined) {
        this.#db
          .prepare("UPDATE goal_item SET status = 'open', attempts = 0, updated_at = ? WHERE job_id = ? AND position = ? AND status = 'failed'")
          .run(at, id, position);
      }
      const next = job && job.items.length > 0 ? 'running' : 'planning';
      if (options.budgetUsd !== undefined && job?.status === 'blocked') {
        this.#db.prepare('UPDATE goal_job SET budget_usd = ? WHERE id = ?').run(options.budgetUsd, id);
      }
      this.#db
        .prepare("UPDATE goal_job SET status = ?, block_json = NULL, answer = ?, plan_attempts = 0, updated_at = ? WHERE id = ? AND status = 'blocked'")
        .run(next, (job?.answer ? `${text}\n(Before that, the person answered: ${job.answer})` : text).slice(0, 4000), at, id);
      this.#db.exec('COMMIT');
    } catch (error) {
      this.#db.exec('ROLLBACK');
      throw error;
    }
  }

  /** The answer was given to a turn; it is not repeated on the next one. */
  clearAnswer(id: string): void {
    this.#db.prepare('UPDATE goal_job SET answer = NULL WHERE id = ?').run(id);
  }

  /** The turn that was given the answer did not happen. */
  keepAnswer(id: string, answer: string): void {
    this.#db.prepare('UPDATE goal_job SET answer = ? WHERE id = ?').run(answer, id);
  }

  finish(id: string, status: 'done' | 'failed' | 'cancelled'): void {
    this.#db.prepare('UPDATE goal_job SET status = ?, updated_at = ? WHERE id = ?').run(status, this.#stamp(), id);
  }

  #toJob(row: JobRow): Job {
    const items = (
      this.#db
        .prepare(
          'SELECT position, title, evidence_json, status, attempts, last_failure, proof_json, needs_json, pays, wait_since, parent, by_who, after_json, parked_json, answer FROM goal_item WHERE job_id = ? ORDER BY position',
        )
        .all(row.id) as unknown as ItemRow[]
    ).flatMap((r): JobItem[] => {
      const stored = parseJson(r.evidence_json);
      const evidence = stored === null ? ({ success: true, data: null } as const) : evidenceSchema.safeParse(stored);
      if (!evidence.success) return [];
      const proof = r.proof_json === null ? null : (parseJson(r.proof_json) as { detail?: unknown } | null);
      const after = readAfter(r.after_json);
      const parked = readParked(r.parked_json);
      return [
        {
          position: r.position,
          title: r.title,
          evidence: evidence.data,
          status: r.status,
          attempts: r.attempts,
          lastFailure: r.last_failure,
          proof: typeof proof?.detail === 'string' ? proof.detail : null,
          needs: readNeeds(r.needs_json),
          pays: r.pays === 1,
          waitSince: r.wait_since,
          parent: r.parent,
          by: r.by_who,
          ...(after.length > 0 && { after }),
          ...(parked && { parked }),
          ...(r.answer !== null && { answer: r.answer }),
        },
      ];
    });
    const block = row.block_json === null ? null : jobBlockSchema.safeParse(parseJson(row.block_json));
    // Each run counted once, like the budgets: its result cost, else its OTel cost (P2-B5).
    const runCost = this.#db.prepare(RUN_COST_SQL);
    const turns = this.#db.prepare(JOB_RUNS_SQL).all(row.id) as { run: string; own: string; step: number | null }[];
    // P11-B11: the helpers' runs are the job's work too, so their spend and usage count.
    const stepOf = this.#helperSteps(turns);
    const helperRows = this.#db.prepare(HELPER_ROWS_SQL).all(JSON.stringify([...stepOf.keys()])) as {
      title: string;
      status: JobHelper['status'];
      child_thread_id: string;
      run_id: string | null;
    }[];
    const helpers: JobHelper[] = helperRows.map((h) => ({
      title: h.title,
      status: h.status,
      threadId: h.child_thread_id,
      costUsd: h.run_id === null ? 0 : runCostDetail(runCost, h.run_id).cost,
      step: stepOf.get(h.child_thread_id) ?? null,
      depth: this.#family.helperDepth(h.child_thread_id),
    }));
    const runIds = [...new Set([...turns.map((t) => t.run), ...helperRows.flatMap((h) => (h.run_id === null ? [] : [h.run_id]))])];
    const spent = { usd: 0, estimated: false };
    for (const runId of runIds) {
      const cost = runCostDetail(runCost, runId);
      spent.usd = (Math.round(spent.usd * 1e9) + Math.round(cost.cost * 1e9)) / 1e9;
      spent.estimated ||= cost.estimated;
    }
    const usage = this.#usage(runIds);
    return {
      id: row.id,
      threadId: row.thread_id,
      goal: row.goal,
      status: row.status,
      budgetUsd: row.budget_usd,
      planAttempts: row.plan_attempts,
      clarified: row.clarified === 1,
      persist: row.persist === 1,
      ...(row.tries !== null && { tries: row.tries }),
      block: block?.success ? block.data : null,
      answer: row.answer,
      items,
      spentUsd: spent.usd,
      spentEstimated: spent.estimated,
      usage,
      helpers: helpers.slice(-JOB_HELPERS_MAX),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  /** Every helper the turns started, their own helpers included → the step it works on (null for planning). */
  #helperSteps(turns: readonly { readonly run: string; readonly own: string; readonly step: number | null }[]): Map<string, number | null> {
    const started = this.#db.prepare(RUN_HELPERS_SQL);
    const steps = new Map<string, number | null>();
    for (const { run, own, step } of turns) {
      for (const runId of new Set([own, run])) {
        for (const { id } of started.all(runId) as { id: string }[]) {
          for (const chat of [id, ...this.#family.descendants(id, { handoffs: false }).map((m) => m.threadId)]) steps.set(chat, step);
        }
      }
    }
    return steps;
  }

  /** P11-F4: tokens (result rows, else OTel rows, like the cost) and working time of the runs. */
  #usage(runIds: readonly string[]): JobUsage {
    const tokens = this.#db.prepare(RUN_TOKENS_SQL);
    const times = this.#db.prepare('SELECT started_at, ended_at FROM run WHERE id = ?');
    const now = this.#now().getTime();
    let inputTokens = 0;
    let outputTokens = 0;
    let workMs = 0;
    let runs = 0;
    for (const runId of runIds) {
      const rows = tokens.all(runId) as { kind: 'result' | 'otel'; rows_seen: number; input: number; output: number }[];
      const pick = rows.find((r) => r.kind === 'result' && r.rows_seen > 0) ?? rows.find((r) => r.kind === 'otel' && r.rows_seen > 0);
      inputTokens += pick?.input ?? 0;
      outputTokens += pick?.output ?? 0;
      const time = times.get(runId) as { started_at: string; ended_at: string | null } | undefined;
      if (!time) continue;
      runs += 1;
      const start = Date.parse(time.started_at);
      const end = time.ended_at === null ? now : Date.parse(time.ended_at);
      if (Number.isFinite(start) && Number.isFinite(end) && end > start) workMs += end - start;
    }
    return { inputTokens, outputTokens, workMs, runs };
  }
}
