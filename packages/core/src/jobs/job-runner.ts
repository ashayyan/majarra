import type { DatabaseSync } from 'node:sqlite';
import { JOB_GOAL_MAX, type JobBlock } from '@majarra/shared';
import type { AuditRecord } from '../audit/audit-log.js';
import { BotBudgetReachedError } from '../ledger/bot-budget.js';
import { SpendingCapReachedError } from '../ledger/spending-caps.js';
import { ThreadBusyError, type Orchestrator, type RunOutcome } from '../orchestrator/orchestrator.js';
import type { EvidenceChecker } from './evidence.js';
import { itemPrompt, planPrompt, readSignal } from './job-protocol.js';
import { JobStore, type Job, type JobItem } from './job-store.js';

export interface JobRunnerOptions {
  readonly db: DatabaseSync;
  readonly orchestrator: Pick<Orchestrator, 'send' | 'cancelThread'>;
  readonly checker: EvidenceChecker;
  readonly store?: JobStore;
  /** Tries per item before the job asks the person (each failed try asks for a new approach). */
  readonly maxAttempts?: number;
  /** Planning turns before the job asks the person what done looks like. */
  readonly maxPlanAttempts?: number;
  /** Waits for a thread the person is using; after this many, the job asks instead. */
  readonly busyRetries?: number;
  readonly busyWaitMs?: number;
  readonly sleep?: (ms: number) => Promise<void>;
  /**
   * The audit log (P4-B3): each step of a job is recorded as kind `job_change`, as
   * "<goal>: <event>" (started, planned N steps, step N passed or failed, blocked (kind),
   * answered, done, failed, cancelled). Recording never stops the job.
   */
  readonly audit?: { record(entry: AuditRecord): boolean };
  /** Every change of a job's state, for the job view (P11-F1). Errors are swallowed. */
  readonly onChange?: (job: Job) => void;
}

export class JobGoalError extends Error {
  constructor() {
    super(`A goal is 1 to ${JOB_GOAL_MAX} characters`);
    this.name = 'JobGoalError';
  }
}

/** How much of the goal names a job in the audit log. */
const JOB_AUDIT_GOAL = 80;

type Turn = { readonly outcome: RunOutcome; readonly reply: string } | { readonly blocked: JobBlock };

/**
 * Goal mode (P11-B1): works a job to the end on its thread, one turn at a time through the
 * orchestrator, so every turn keeps the usual approvals, budgets, caps and audit.
 *
 * 1. Planning turn: the bot answers with a checklist; each item names the evidence that proves it.
 * 2. One turn per open item. Whatever the bot says, the runner runs the item's planned check
 *    itself; only a passing check marks the item done. A failed check is told to the bot with a
 *    request to try another way; after `maxAttempts` the job asks the person (kind `stuck`).
 * 3. A bot that needs the person (sign-in, payment, human check, decision) ends with a blocked
 *    block: the job stops at that item with one question (P11-B2) and goes on when answered.
 * 4. The budget cap is checked before every turn (kind `cap`). The state lives in the database,
 *    so `resume()` after a restart carries on where the job was.
 */
export class JobRunner {
  readonly #db: DatabaseSync;
  readonly #orchestrator: JobRunnerOptions['orchestrator'];
  readonly #checker: EvidenceChecker;
  readonly #store: JobStore;
  readonly #maxAttempts: number;
  readonly #maxPlanAttempts: number;
  readonly #busyRetries: number;
  readonly #busyWaitMs: number;
  readonly #sleep: (ms: number) => Promise<void>;
  readonly #onChange: JobRunnerOptions['onChange'];
  readonly #audit: JobRunnerOptions['audit'];
  readonly #loops = new Map<string, Promise<void>>();
  /** The running evidence check per job, stopped when the job is cancelled or the app quits. */
  readonly #checks = new Map<string, AbortController>();
  #suspended = false;

  constructor(options: JobRunnerOptions) {
    this.#db = options.db;
    this.#orchestrator = options.orchestrator;
    this.#checker = options.checker;
    this.#store = options.store ?? new JobStore(options.db);
    this.#maxAttempts = options.maxAttempts ?? 3;
    this.#maxPlanAttempts = options.maxPlanAttempts ?? 2;
    this.#busyRetries = options.busyRetries ?? 300;
    this.#busyWaitMs = options.busyWaitMs ?? 2_000;
    this.#sleep = options.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.#onChange = options.onChange;
    this.#audit = options.audit;
  }

  get store(): JobStore {
    return this.#store;
  }

  /** Starts a job on a thread (one unfinished job per thread: JobBusyError). */
  start(input: { readonly threadId: string; readonly goal: string; readonly budgetUsd?: number | null }): Job {
    const goal = input.goal.trim();
    if (goal.length === 0 || goal.length > JOB_GOAL_MAX) throw new JobGoalError();
    const job = this.#store.create({ threadId: input.threadId, goal, budgetUsd: input.budgetUsd ?? null });
    this.#record(job, 'started');
    this.#changed(job.id);
    this.#kick(job.id);
    return job;
  }

  /** Carries on every job that was planning or running (call once the app has started). */
  resume(): number {
    const jobs = this.#store.active();
    for (const job of jobs) this.#kick(job.id);
    return jobs.length;
  }

  /**
   * The person's answer to a blocked job; the next turn gets it. False when the job is not blocked.
   * A new budget (USD, or null for none) answers a `cap` block; without it the job asks again.
   */
  answer(jobId: string, text: string, options: { readonly budgetUsd?: number | null } = {}): boolean {
    if (this.#store.get(jobId)?.status !== 'blocked') return false;
    this.#store.answer(jobId, text, options);
    this.#record(jobId, 'answered');
    this.#changed(jobId);
    this.#kick(jobId);
    return true;
  }

  /** Stops a job and its running turn. */
  cancel(jobId: string): boolean {
    const job = this.#store.get(jobId);
    if (!job || !['planning', 'running', 'blocked'].includes(job.status)) return false;
    this.#store.finish(jobId, 'cancelled');
    this.#orchestrator.cancelThread(job.threadId);
    this.#checks.get(jobId)?.abort();
    this.#record(job, 'cancelled');
    this.#changed(jobId);
    return true;
  }

  /**
   * Kill switch (P1-B7): stops every unfinished job, blocked ones too, so no job starts a new turn
   * after the person stopped everything. Returns how many it stopped.
   */
  cancelAll(): number {
    let stopped = 0;
    for (const job of this.#store.unfinished()) if (this.cancel(job.id)) stopped += 1;
    return stopped;
  }

  /**
   * App quit: no job changes state from here on, so a turn the quit cancels does not cancel its
   * job. Jobs keep their last state in the database and resume() carries them on next start.
   */
  suspend(): void {
    this.#suspended = true;
    for (const check of this.#checks.values()) check.abort();
  }

  /** Settles once no job loop is running (tests, app quit). */
  async idle(): Promise<void> {
    while (this.#loops.size > 0) await Promise.all([...this.#loops.values()]);
  }

  #kick(jobId: string): void {
    if (this.#suspended || this.#loops.has(jobId)) return;
    const loop = this.#loop(jobId)
      .catch(() => {
        // The store failed (or closed on quit): the job keeps its last state and resume() retries it.
      })
      .finally(() => this.#loops.delete(jobId));
    this.#loops.set(jobId, loop);
  }

  async #loop(jobId: string): Promise<void> {
    for (;;) {
      if (this.#suspended) return;
      const job = this.#store.get(jobId);
      if (!job || (job.status !== 'planning' && job.status !== 'running')) return;
      if (job.budgetUsd !== null && job.spentUsd >= job.budgetUsd) {
        this.#block(job, { kind: 'cap', question: `This job has used its $${job.budgetUsd} budget. Should it keep going with a higher one?` });
        return;
      }
      if (job.status === 'planning') {
        await this.#plan(job);
        continue;
      }
      const item = job.items.find((i) => i.status === 'open');
      if (!item) {
        const end = job.items.every((i) => i.status === 'done') ? 'done' : 'failed';
        this.#store.finish(jobId, end);
        this.#record(job, end);
        this.#changed(jobId);
        return;
      }
      await this.#work(job, item);
    }
  }

  async #plan(job: Job): Promise<void> {
    const turn = await this.#turn(job, planPrompt(job.goal, this.#checker.checkNames(), { retry: job.planAttempts > 0, answer: job.answer }), null);
    if (!turn) return;
    if ('blocked' in turn) return this.#block(job, turn.blocked);
    if (turn.outcome === 'cancelled') return this.#stopped(job);
    const signal = readSignal(turn.reply);
    if (signal.kind === 'blocked') return this.#block(job, signal.block);
    if (signal.kind === 'plan') {
      this.#store.setPlan(job.id, signal.plan);
      this.#record(job, `planned ${signal.plan.length} ${signal.plan.length === 1 ? 'step' : 'steps'}`);
      this.#changed(job.id);
      return;
    }
    if (this.#store.countPlanAttempt(job.id) >= this.#maxPlanAttempts) {
      this.#block(job, { kind: 'stuck', question: 'I could not turn this goal into steps I can check. What does done look like?' });
    }
  }

  async #work(job: Job, item: JobItem): Promise<void> {
    const prompt = itemPrompt({
      goal: job.goal,
      title: item.title,
      evidence: item.evidence,
      position: item.position,
      total: job.items.length,
      failure: item.lastFailure,
      answer: job.answer,
    });
    const turn = await this.#turn(job, prompt, item.position);
    if (!turn) return;
    if ('blocked' in turn) return this.#block(job, { ...turn.blocked, position: item.position });
    if (turn.outcome === 'cancelled') return this.#stopped(job);
    const signal = turn.outcome === 'done' ? readSignal(turn.reply) : null;
    if (signal?.kind === 'blocked') return this.#block(job, { ...signal.block, position: item.position });
    // The evidence decides, whatever the bot said: a done step without the marker still counts.
    const controller = new AbortController();
    this.#checks.set(job.id, controller);
    let result;
    try {
      result = await this.#checker.check(item.evidence, { signal: controller.signal });
    } finally {
      this.#checks.delete(job.id);
    }
    // Cancelled or quitting while the check ran (a test run can take minutes): record nothing.
    if (this.#suspended || this.#store.get(job.id)?.status !== 'running') return;
    if (result.ok) {
      this.#store.itemPassed(job.id, item.position, result.detail);
      this.#record(job, `step ${item.position + 1} passed`);
      this.#changed(job.id);
      return;
    }
    const failure = turn.outcome === 'error' ? `the turn ended with an error, and ${result.detail}` : result.detail;
    const final = item.attempts + 1 >= this.#maxAttempts;
    this.#store.itemFailed(job.id, item.position, failure, final);
    this.#record(job, `step ${item.position + 1} failed`);
    if (final) {
      this.#block(job, {
        kind: 'stuck',
        question: `Step ${item.position + 1} ("${item.title.slice(0, 120)}") did not pass after ${this.#maxAttempts} tries: ${failure.slice(0, 200)}. How should I go on?`,
        position: item.position,
      });
      return;
    }
    this.#changed(job.id);
  }

  /** One turn on the job's thread; waits while the person is using the thread. */
  async #turn(job: Job, text: string, position: number | null): Promise<Turn | null> {
    for (let tries = 0; ; tries++) {
      let started;
      try {
        started = this.#orchestrator.send({ threadId: job.threadId, text });
      } catch (error) {
        if (error instanceof ThreadBusyError && tries < this.#busyRetries) {
          await this.#sleep(this.#busyWaitMs);
          if (this.#store.get(job.id)?.status !== job.status) return null;
          continue;
        }
        if (error instanceof ThreadBusyError) {
          return { blocked: { kind: 'decision', question: 'This thread stayed busy, so the job is waiting. Should it go on now?' } };
        }
        if (error instanceof BotBudgetReachedError || error instanceof SpendingCapReachedError) {
          return { blocked: { kind: 'cap', question: 'A spending limit stopped the job. Should it go on once the limit allows?' } };
        }
        throw error;
      }
      this.#store.linkRun(job.id, started.runId, position);
      if (job.answer !== null) this.#store.clearAnswer(job.id);
      const outcome = await started.done;
      if (this.#suspended) return null;
      const reply = (
        this.#db
          .prepare("SELECT text FROM message WHERE run_id = ? AND role = 'assistant' ORDER BY created_at, rowid")
          .all(started.runId) as { text: string }[]
      )
        .map((r) => r.text)
        .join('\n');
      return { outcome, reply };
    }
  }

  #block(job: Job, block: JobBlock): void {
    if (this.#store.get(job.id)?.status !== job.status) return;
    this.#store.block(job.id, block);
    this.#record(job, `blocked (${block.kind})`);
    this.#changed(job.id);
  }

  /** The person stopped the turn: the job stops with it. */
  #stopped(job: Job): void {
    if (this.#store.get(job.id)?.status !== job.status) return;
    this.#store.finish(job.id, 'cancelled');
    this.#record(job, 'cancelled');
    this.#changed(job.id);
  }

  /** One `job_change` audit entry: "<goal, cut>: <event>". Never throws. */
  #record(jobOrId: Job | string, event: string): void {
    if (!this.#audit) return;
    try {
      const job = typeof jobOrId === 'string' ? this.#store.get(jobOrId) : jobOrId;
      if (!job) return;
      const goal = job.goal.replace(/\s+/g, ' ').trim();
      const name = goal.length <= JOB_AUDIT_GOAL ? goal : `${goal.slice(0, JOB_AUDIT_GOAL - 1)}…`;
      this.#audit.record({ kind: 'job_change', threadId: job.threadId, summary: `${name}: ${event}` });
    } catch {
      // The audit log never stops a job.
    }
  }

  #changed(jobId: string): void {
    if (!this.#onChange) return;
    try {
      const job = this.#store.get(jobId);
      if (job) this.#onChange(job);
    } catch {
      // A listener's failure never stops the job.
    }
  }
}
