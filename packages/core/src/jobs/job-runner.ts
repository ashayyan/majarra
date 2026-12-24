import type { DatabaseSync } from 'node:sqlite';
import { BLOCK_PREPARED_MAX, CONNECT_APPS_MAX, JOB_GOAL_MAX, WAIT_HOURS_DEFAULT, appKey, type BotBlock, type Evidence, type JobBlock } from '@majarra/shared';
import type { AuditRecord } from '../audit/audit-log.js';
import { BotBudgetReachedError } from '../ledger/bot-budget.js';
import { SpendingCapReachedError } from '../ledger/spending-caps.js';
import { ThreadBusyError, type Orchestrator, type RunOutcome } from '../orchestrator/orchestrator.js';
import { mailWhat, type EvidenceChecker, type EvidenceResult } from './evidence.js';
import { blockAnswer, clarifyAnswer, itemPrompt, planPrompt, readSignal, repeatedBlock, sameBlock } from './job-protocol.js';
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
  /** God mode (2026-12-17): a purchase within its cap goes through with no yes. Absent: never. */
  readonly godMode?: { purchase(threadId: string, botId: string | null, total: { readonly amount: number; readonly currency: string }): GodPurchase };
  /** Every change of a job's state, for the job view (P11-F1). Errors are swallowed. */
  readonly onChange?: (job: Job) => void;
  /**
   * P11-B8: the names of the apps connected now (signed in, not waiting on a new sign-in). The
   * plan is told them, and a step that needs an app not among them waits until the person
   * connects it. Without it no app counts as connected. Errors count as none connected.
   */
  readonly apps?: () => readonly string[];
  /**
   * P12-D1: how often a step that waits for mail or a queue looks again. The wait itself costs no
   * bot turn. Default one minute.
   */
  readonly waitPollMs?: number;
  /** The clock for waits (tests). Default Date.now. */
  readonly now?: () => number;
}

/** P12-D1: a step whose evidence is something that has to arrive. */
/** God mode's answer to a purchase (core policy/god-mode.ts GodMode.purchase). */
export type GodPurchase = 'ok' | 'off' | 'no_payment' | 'currency' | 'over_cap';

/** What the purchase block says when God mode was on but left the purchase to the person. */
const GOD_PURCHASE_WORDS: Record<Exclude<GodPurchase, 'ok' | 'off'>, string> = {
  no_payment: 'God mode is on, but no payment method is connected, so this purchase waits for you.',
  currency: 'God mode is on, but this total is not in the cap\'s currency, so this purchase waits for you.',
  over_cap: 'God mode is on, but this total is more than what is left of its spending cap, so this purchase waits for you.',
};

/** A bot's block as the job keeps it: the total is only for God mode. */
function withoutTotal(block: BotBlock): Omit<BotBlock, 'total'> {
  const copy: Partial<BotBlock> = { ...block };
  delete copy.total;
  return copy as Omit<BotBlock, 'total'>;
}

type WaitEvidence = Extract<Evidence, { readonly kind: 'mail' | 'queue' }>;
const isWait = (e: Evidence | null): e is WaitEvidence => e !== null && (e.kind === 'mail' || e.kind === 'queue');

/** A step with a check of its own: every step a turn works on. */
type CheckedItem = JobItem & { readonly evidence: Evidence };

/**
 * Agents (2026-12-19): Goal mode keeps a failing step going with a new approach each try. It still
 * asks the person after this many tries on one step, so a check that can never pass does not use
 * up a whole plan's limit.
 */
export const GOAL_MODE_ATTEMPTS = 10;
/** Agents (2026-12-19): planning turns in Goal mode before it asks what done looks like. */
export const GOAL_MODE_PLAN_ATTEMPTS = 4;

/**
 * Agents (2026-12-19): the step to work next: the first open one whose subtasks are all done, so
 * subtasks come before the task they make up. Undefined when none can go on.
 */
export function nextItem(items: readonly JobItem[]): JobItem | undefined {
  return items.find((i) => i.status === 'open' && items.every((c) => c.parent !== i.position || c.status === 'done'));
}
const HOUR_MS = 3_600_000;

export class JobGoalError extends Error {
  constructor() {
    super(`A goal is 1 to ${JOB_GOAL_MAX} characters`);
    this.name = 'JobGoalError';
  }
}

/** How much of the goal names a job in the audit log. */
const JOB_AUDIT_GOAL = 80;

type Turn = { readonly outcome: RunOutcome; readonly reply: string; readonly runId: string } | { readonly blocked: JobBlock };

/**
 * Goal mode (P11-B1): works a job to the end on its thread, one turn at a time through the
 * orchestrator, so every turn keeps the usual approvals, budgets, caps and audit.
 *
 * 1. Planning turn: the bot answers with a checklist; each item names the evidence that proves it.
 *    On a fresh job's first planning turn it may ask up to 3 questions instead (P12-B11, kind
 *    `clarify`), once: the plan is made with the person's answers and never asks again.
 * 2. One turn per open item. Whatever the bot says, the runner runs the item's planned check
 *    itself; only a passing check marks the item done. A failed check is told to the bot with a
 *    request to try another way; after `maxAttempts` the job asks the person (kind `stuck`).
 * 3. A bot that needs the person (sign-in, payment, human check, decision) ends with a blocked
 *    block: the job stops at that item with one question (P11-B2) and goes on there when answered.
 *    The answer to a sign-in, human check or payment keeps those the person's, and the same
 *    question at the same item is never put to the person twice: a repeat is a failed try.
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
  readonly #godMode: JobRunnerOptions['godMode'];
  readonly #loops = new Map<string, Promise<void>>();
  /** The running evidence check per job, stopped when the job is cancelled or the app quits. */
  readonly #checks = new Map<string, AbortController>();
  /**
   * Workspace scripts the person allowed (or refused) per job, by approval key: what exactly runs.
   * Kept in memory only, so after a restart the job asks again before running anything.
   */
  readonly #allowed = new Map<string, Set<string>>();
  readonly #refused = new Map<string, Set<string>>();
  /** The approval a `run_check` block waits on, per job. */
  readonly #asking = new Map<string, string>();
  /** Jobs whose next step is the check alone: the person just allowed it, so no bot turn first. */
  readonly #checkNext = new Set<string>();
  /**
   * An answer to a script question asked before the app restarted, when the key it was asked under
   * is gone: it holds for the script only if that script still shows exactly the text the person saw.
   */
  readonly #answeredText = new Map<string, { readonly approve: boolean; readonly runs: string }>();
  /**
   * P11-B8: a step that books or buys goes through only after the person said yes to what the bot
   * got ready: the positions with a yes, per job, each good for one turn. In memory only, so after
   * a restart the job asks again.
   */
  readonly #payApproved = new Map<string, Set<number>>();
  /** Jobs whose `connect` question the person answered: the next look at missing apps acts on it. */
  readonly #connectAnswered = new Set<string>();
  /** P11-B2: the planning turn's repeated question, told to the next planning turn. */
  readonly #repeated = new Map<string, string>();
  /** Apps the last plan needed that the person did not connect: the new plan is told to avoid them. */
  readonly #replanWithout = new Map<string, readonly string[]>();
  readonly #apps: () => readonly string[];
  readonly #waitPollMs: number;
  readonly #now: () => number;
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
    this.#godMode = options.godMode;
    this.#apps = options.apps ?? (() => []);
    this.#waitPollMs = options.waitPollMs ?? 60_000;
    this.#now = options.now ?? Date.now;
  }

  get store(): JobStore {
    return this.#store;
  }

  /** Starts a job on a thread (one unfinished job per thread: JobBusyError). */
  start(input: { readonly threadId: string; readonly goal: string; readonly budgetUsd?: number | null; readonly persist?: boolean }): Job {
    const goal = input.goal.trim();
    if (goal.length === 0 || goal.length > JOB_GOAL_MAX) throw new JobGoalError();
    const job = this.#store.create({ threadId: input.threadId, goal, budgetUsd: input.budgetUsd ?? null, persist: input.persist === true });
    this.#record(job, 'started');
    this.#changed(job.id);
    this.#kick(job.id);
    return job;
  }

  /** God mode (2026-12-17): a goal job is planning, running or waiting on the person in this chat. */
  activeOn(threadId: string): boolean {
    return this.#store.openFor(threadId) !== null;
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
   * `approve` answers a `run_check` block: true runs the script it showed, anything else refuses it.
   * It answers a `purchase` block the same way: true lets that one purchase go through.
   */
  answer(
    jobId: string,
    text: string,
    options: { readonly budgetUsd?: number | null; readonly approve?: boolean } = {},
  ): boolean {
    const job = this.#store.get(jobId);
    if (job?.status !== 'blocked') return false;
    if (job.block?.kind === 'run_check') {
      const key = this.#asking.get(jobId);
      this.#asking.delete(jobId);
      if (key !== undefined) this.#decide(jobId, key, options.approve === true);
      else if (job.block.prepared !== undefined) {
        this.#answeredText.set(jobId, { approve: options.approve === true, runs: job.block.prepared });
      }
      if (options.approve === true) this.#checkNext.add(jobId);
    }
    if (job.block?.kind === 'purchase' && job.block.position !== undefined && options.approve === true) {
      const yes = this.#payApproved.get(jobId) ?? new Set<number>();
      yes.add(job.block.position);
      this.#payApproved.set(jobId, yes);
    }
    if (job.block?.kind === 'connect') this.#connectAnswered.add(jobId);
    // P12-B11: the plan sees each answer next to the question it answers.
    // P11-B2: a sign-in, a human check and a payment stay the person's whatever the answer says.
    const said = job.block?.kind === 'clarify' && job.block.questions ? clarifyAnswer(job.block.questions, text) : blockAnswer(job.block?.kind, text);
    this.#store.answer(jobId, said, options.budgetUsd === undefined ? {} : { budgetUsd: options.budgetUsd });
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
    this.#forget(jobId);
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
      const item = job.status === 'running' ? nextItem(job.items) : undefined;
      if (job.status === 'running' && !item) {
        const end = job.items.every((i) => i.status === 'done') ? 'done' : 'failed';
        this.#store.finish(jobId, end);
        this.#forget(jobId);
        this.#record(job, end);
        this.#changed(jobId);
        return;
      }
      // Agents (2026-12-19): a task proved by its subtasks is done once they all passed; no turn.
      if (item && item.evidence === null) {
        const subtasks = job.items.filter((i) => i.parent === item.position).length;
        this.#store.itemPassed(job.id, item.position, `all ${subtasks} ${subtasks === 1 ? 'subtask' : 'subtasks'} passed`);
        this.#record(job, `step ${item.position + 1} passed`);
        this.#changed(job.id);
        continue;
      }
      // The budget gates paid bot turns, not a check the person just allowed, which costs nothing.
      // A failed check still comes back here, so it cannot lead to a paid retry past the cap.
      // P12-D1: a step already waiting for mail or a queue needs no turn either.
      const checkOnly = item !== undefined && (this.#checkNext.has(jobId) || (isWait(item.evidence) && item.waitSince !== null));
      // P11-B8: before the first step, every app the plan needs; later, the step's own apps.
      let missing: string[] = [];
      if (item && !checkOnly) {
        const fresh = job.items.every((i) => i.status === 'open' && i.attempts === 0);
        missing = this.#missingApps(fresh ? job.items.filter((i) => i.status === 'open') : [item]);
        if (missing.length > 0) {
          if (!this.#connectAnswered.delete(jobId)) {
            this.#askToConnect(job, missing, fresh ? job.items : [item]);
            return;
          }
          // The person answered without connecting: an unworked plan is made again without them.
          if (fresh && this.#store.clearPlan(jobId)) {
            this.#replanWithout.set(jobId, missing);
            this.#changed(jobId);
            continue;
          }
        }
      }
      this.#connectAnswered.delete(jobId);
      if (!checkOnly && job.budgetUsd !== null && job.spentUsd >= job.budgetUsd) {
        this.#block(job, {
          kind: 'cap',
          question: `This goal has used its $${job.budgetUsd} budget. Should it keep going with a higher one?`,
          ...(item && { position: item.position }),
        });
        return;
      }
      if (!item) {
        await this.#plan(job);
        continue;
      }
      await this.#work(job, item as CheckedItem, missing);
    }
  }

  /** P11-B8: the app keys the items need that are not connected now, in plan order. */
  #missingApps(items: readonly JobItem[]): string[] {
    let names: readonly string[];
    try {
      names = this.#apps();
    } catch {
      names = [];
    }
    const connected = new Set(names.map(appKey).filter((k) => k.length > 0));
    const missing: string[] = [];
    for (const item of items) for (const need of item.needs) if (!connected.has(need) && !missing.includes(need)) missing.push(need);
    return missing;
  }

  /** P11-B8: one question naming every missing app, before the turn that would need them. */
  #askToConnect(job: Job, missing: readonly string[], items: readonly JobItem[]): void {
    const apps = missing.slice(0, CONNECT_APPS_MAX);
    const first = items.find((i) => i.needs.some((n) => apps.includes(n)));
    const list = apps.length === 1 ? `"${apps[0]}"` : `${apps.slice(0, -1).map((a) => `"${a}"`).join(', ')} and "${apps.at(-1)}"`;
    const steps = items.filter((i) => i.needs.some((n) => apps.includes(n))).map((i) => i.position + 1);
    const where = steps.length === 1 ? `step ${steps[0]}` : `steps ${steps.join(', ')}`;
    this.#block(job, {
      kind: 'connect',
      question: `This goal needs ${list} for ${where}. Connect ${apps.length === 1 ? 'it' : 'them'} in Majarra's connected apps, then tell me to go on.`.slice(0, 500),
      apps,
      ...(first && { position: first.position }),
    });
  }

  async #plan(job: Job): Promise<void> {
    let apps: readonly string[];
    try {
      apps = this.#apps();
    } catch {
      apps = [];
    }
    const missing = this.#replanWithout.get(job.id);
    const repeated = this.#repeated.get(job.id);
    this.#repeated.delete(job.id);
    // P12-B11: a fresh job may ask its questions first, once; never after the person answered one.
    const clarify = !job.clarified && job.planAttempts === 0 && job.answer === null && missing === undefined;
    const prompt = planPrompt(job.goal, this.#checker.checkNames(), {
      retry: job.planAttempts > 0,
      answer: job.answer,
      apps,
      ...(missing && { missing }),
      ...(clarify && { clarify }),
      ...(repeated !== undefined && { repeated }),
      mail: this.#checker.hasMail(),
      queues: this.#checker.queueNames(),
    });
    const turn = await this.#turn(job, prompt, null);
    if (!turn) return;
    if ('blocked' in turn) return this.#block(job, turn.blocked);
    if (turn.outcome === 'cancelled') return this.#stopped(job);
    const signal = readSignal(turn.reply);
    // P11-B2: the same question again is not put to the person; it counts as a turn without a plan.
    if (signal.kind === 'blocked' && this.#askedBefore(job.id, turn.runId, null, signal.block)) {
      this.#repeated.set(job.id, repeatedBlock(signal.block, 'before planning'));
    } else if (signal.kind === 'blocked') return this.#block(job, signal.block);
    if (signal.kind === 'clarify' && clarify) {
      this.#store.markClarified(job.id);
      const goal = job.goal.replace(/\s+/g, ' ').trim();
      const named = goal.length <= 120 ? goal : `${goal.slice(0, 119)}…`;
      const count = signal.questions.length;
      return this.#block(job, {
        kind: 'clarify',
        question: `Before I plan "${named}", I have ${count === 1 ? 'one question' : `${count} questions`}.`,
        questions: [...signal.questions],
      });
    }
    if (signal.kind === 'plan') {
      this.#replanWithout.delete(job.id);
      this.#store.setPlan(job.id, signal.plan);
      this.#record(job, `planned ${signal.plan.length} ${signal.plan.length === 1 ? 'step' : 'steps'}`);
      this.#changed(job.id);
      return;
    }
    const planTries = job.persist ? Math.max(this.#maxPlanAttempts, GOAL_MODE_PLAN_ATTEMPTS) : this.#maxPlanAttempts;
    if (this.#store.countPlanAttempt(job.id) >= planTries) {
      this.#block(job, { kind: 'stuck', question: 'I could not turn this goal into steps I can check. What does done look like?' });
    }
  }

  async #work(job: Job, item: CheckedItem, missing: readonly string[] = []): Promise<void> {
    // The person just allowed the step's script: check now, without another bot turn first.
    // P12-D1: a step already waiting goes back to waiting, after a restart too: its work is done.
    const resumeWait = isWait(item.evidence) && item.waitSince !== null;
    const checkOnly = this.#checkNext.delete(job.id) || resumeWait;
    // A wait counts what arrives from just before the step's turn, so a fast reply is not missed.
    const since = item.waitSince ?? new Date(this.#now()).toISOString();
    let turn: Exclude<Turn, { readonly blocked: JobBlock }> | null = null;
    // P11-B8: a step that books or buys runs with a yes once; the yes is used up by this turn.
    const approved = item.pays && this.#payApproved.get(job.id)?.delete(item.position) === true;
    if (checkOnly) {
      if (job.answer !== null) this.#store.clearAnswer(job.id);
    } else {
      const task = item.parent === null ? undefined : job.items.find((i) => i.position === item.parent);
      const prompt = itemPrompt({
        goal: job.goal,
        title: item.title,
        evidence: item.evidence,
        position: item.position,
        total: job.items.length,
        ...(task && { task: task.title }),
        ...(item.by !== null && { by: item.by }),
        ...(job.persist && { persist: true }),
        failure: item.lastFailure,
        answer: job.answer,
        ...(item.pays && { pays: approved ? 'approved' : 'prepare' }),
        ...(missing.length > 0 && { missing }),
      });
      const next = await this.#turn(job, prompt, item.position);
      if (!next) return;
      if ('blocked' in next) return this.#block(job, { ...next.blocked, position: item.position });
      if (next.outcome === 'cancelled') return this.#stopped(job);
      const signal = next.outcome === 'done' ? readSignal(next.reply) : null;
      if (item.pays && signal?.kind === 'blocked' && signal.block.kind === 'payment') {
        // God mode (2026-12-17): a purchase within its cap goes through with no yes, once.
        const god = signal.block.total === undefined ? null : (this.#godMode?.purchase(job.threadId, null, signal.block.total) ?? null);
        if (god === 'ok') {
          const yes = this.#payApproved.get(job.id) ?? new Set<number>();
          yes.add(item.position);
          this.#payApproved.set(job.id, yes);
          this.#record(job, `step ${item.position + 1} purchase let through by God mode`);
          this.#changed(job.id);
          return;
        }
        return this.#askToPay(job, item, signal.block.question, signal.block.prepared, god);
      }
      // P11-B2: the person is never asked the same thing twice; a repeat is a failed try instead.
      if (signal?.kind === 'blocked' && this.#askedBefore(job.id, next.runId, item.position, signal.block)) {
        return this.#failed(job, item, repeatedBlock(signal.block, 'at this step'));
      }
      if (signal?.kind === 'blocked') return this.#block(job, { ...withoutTotal(signal.block), position: item.position });
      if (item.pays && !approved) {
        // Nothing to say yes to: the bot did not stop at checkout with what it would buy.
        return this.#failed(job, item, 'a step that books or buys must stop before paying and end with a payment block that shows what, from whom and the exact total');
      }
      turn = next;
    }
    if (isWait(item.evidence)) return this.#wait(job, item, item.evidence, since, resumeWait, turn);
    // The evidence decides, whatever the bot said: a done step without the marker still counts.
    const controller = new AbortController();
    this.#checks.set(job.id, controller);
    const run = (): Promise<EvidenceResult> =>
      this.#checker.check(item.evidence, {
        signal: controller.signal,
        context: { approved: (key) => this.#allowed.get(job.id)?.has(key) === true },
      });
    let result;
    try {
      result = await run();
      // An answer given before a restart: it holds only for the exact text the person was shown.
      const earlier = this.#answeredText.get(job.id);
      if (earlier && result.approval) {
        this.#answeredText.delete(job.id);
        if (earlier.runs === result.approval.runs) {
          this.#decide(job.id, result.approval.key, earlier.approve);
          if (earlier.approve && !this.#suspended) result = await run();
        }
      }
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
    // The check would run a workspace script the person has not seen: ask before anything runs.
    // A script too long to show whole is never put to the person: a yes would cover lines unseen.
    const tooLong = result.approval !== undefined && result.approval.runs.length > BLOCK_PREPARED_MAX;
    if (result.approval && !tooLong && !this.#refused.get(job.id)?.has(result.approval.key)) {
      this.#asking.set(job.id, result.approval.key);
      this.#block(job, {
        kind: 'run_check',
        question: `To check step ${item.position + 1} ("${item.title.slice(0, 120)}"), I need to run the workspace's "${result.approval.check}" script on your computer. Can I run it?`,
        prepared: result.approval.runs,
        position: item.position,
      });
      return;
    }
    const why = !result.approval
      ? result.detail
      : tooLong
        ? `the "${result.approval.check}" script with its pre and post scripts is too long to show you in full (over ${BLOCK_PREPARED_MAX} characters), so I did not ask to run it; a shorter script can be checked`
        : `you did not allow the "${result.approval.check}" script to run, so the step cannot be checked that way`;
    const failure = turn?.outcome === 'error' ? `the turn ended with an error, and ${why}` : why;
    this.#failed(job, item, failure);
  }

  /**
   * P12-D1: the step's work is done; look for its mail or queue item every `waitPollMs` until it
   * comes or the step's hours run out. Looking costs no bot turn. The wait is stored, so after a
   * restart the job goes back to waiting without doing the step again; cancel or quit stop it.
   */
  async #wait(
    job: Job,
    item: CheckedItem,
    evidence: WaitEvidence,
    since: string,
    resumed: boolean,
    turn: Exclude<Turn, { readonly blocked: JobBlock }> | null,
  ): Promise<void> {
    if (!resumed) {
      this.#store.itemWaiting(job.id, item.position, since);
      this.#record(job, `step ${item.position + 1} waiting`);
      this.#changed(job.id);
    }
    const hours = evidence.hours ?? WAIT_HOURS_DEFAULT;
    const until = Date.parse(since) + hours * HOUR_MS;
    const controller = new AbortController();
    this.#checks.set(job.id, controller);
    let result: EvidenceResult;
    try {
      for (;;) {
        result = await this.#checker.check(evidence, {
          signal: controller.signal,
          context: { approved: () => false, since },
        });
        if (controller.signal.aborted || result.ok || result.wait !== true) break;
        const left = until - this.#now();
        if (left <= 0) break;
        await this.#pause(Math.min(this.#waitPollMs, left), controller.signal);
        if (controller.signal.aborted) break;
      }
    } finally {
      this.#checks.delete(job.id);
    }
    // Cancelled or quitting while it waited: the stored wait stays for resume().
    if (this.#suspended || this.#store.get(job.id)?.status !== 'running') return;
    if (result.ok) {
      this.#store.itemPassed(job.id, item.position, result.detail);
      this.#record(job, `step ${item.position + 1} passed`);
      this.#changed(job.id);
      return;
    }
    if (result.wait === true) {
      // Out of time: the person decides. Their answer starts the step again with it.
      this.#store.itemWaiting(job.id, item.position, null);
      const what = evidence.kind === 'mail' ? mailWhat(evidence) : `an item on the "${evidence.queue}" queue`;
      this.#block(job, {
        kind: 'stuck',
        question: `Step ${item.position + 1} ("${item.title.slice(0, 120)}"): I waited ${hours} ${hours === 1 ? 'hour' : 'hours'} for ${what} and it has not come. Should I keep waiting, or try another way?`,
        position: item.position,
      });
      return;
    }
    // The wait cannot be checked here (no mail, no such queue): a failed try like any other.
    const failure = turn?.outcome === 'error' ? `the turn ended with an error, and ${result.detail}` : result.detail;
    this.#failed(job, item, failure);
  }

  /** A pause the job's cancel or the app's quit can cut short. */
  async #pause(ms: number, signal: AbortSignal): Promise<void> {
    if (signal.aborted) return;
    let onAbort: (() => void) | undefined;
    const aborted = new Promise<void>((resolve) => {
      onAbort = () => resolve();
      signal.addEventListener('abort', onAbort, { once: true });
    });
    try {
      await Promise.race([this.#sleep(ms), aborted]);
    } finally {
      if (onAbort) signal.removeEventListener('abort', onAbort);
    }
  }

  /** P11-B8: the purchase the bot got ready, put to the person; nothing is paid until they say yes. */
  #askToPay(job: Job, item: JobItem, question: string, prepared: string | undefined, god: GodPurchase | null = null): void {
    // God mode was on but could not let it through: the job says why, and the person decides.
    const why = god === null || god === 'off' || god === 'ok' ? undefined : GOD_PURCHASE_WORDS[god];
    const shown = [why, question, prepared].filter((t): t is string => t !== undefined && t.trim().length > 0).join('\n\n');
    this.#block(job, {
      kind: 'purchase',
      question: `Step ${item.position + 1} ("${item.title.slice(0, 120)}") books or buys something. Should it go through as shown?`,
      prepared: shown.slice(0, BLOCK_PREPARED_MAX),
      position: item.position,
    });
  }

  /** One failed try at the item; after the last one the job asks the person. */
  #failed(job: Job, item: JobItem, failure: string): void {
    // Agents (2026-12-19): Goal mode keeps trying new approaches much longer before it asks.
    const tries = job.persist ? Math.max(this.#maxAttempts, GOAL_MODE_ATTEMPTS) : this.#maxAttempts;
    const final = item.attempts + 1 >= tries;
    this.#store.itemFailed(job.id, item.position, failure, final);
    this.#record(job, `step ${item.position + 1} failed`);
    if (final) {
      this.#block(job, {
        kind: 'stuck',
        question: `Step ${item.position + 1} ("${item.title.slice(0, 120)}") did not pass after ${tries} tries: ${failure.slice(0, 200)}. How should I go on?`,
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
        // A step (not the planning turn) may run as the engine's own goal: Codex then keeps
        // working it across turns until it calls it done; the evidence check below still decides.
        started = this.#orchestrator.send({ threadId: job.threadId, text, ...(position !== null && { goal: true }) });
      } catch (error) {
        if (error instanceof ThreadBusyError && tries < this.#busyRetries) {
          await this.#sleep(this.#busyWaitMs);
          if (this.#store.get(job.id)?.status !== job.status) return null;
          continue;
        }
        if (error instanceof ThreadBusyError) {
          return { blocked: { kind: 'decision', question: 'This chat stayed busy, so the goal is waiting. Should it go on now?' } };
        }
        if (error instanceof BotBudgetReachedError || error instanceof SpendingCapReachedError) {
          return { blocked: { kind: 'cap', question: 'A spending limit stopped the goal. Should it go on once the limit allows?' } };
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
      return { outcome, reply, runId: started.runId };
    }
  }

  /**
   * P11-B2: the bot ended an earlier finished turn of this job, at the same item (null: planning),
   * with the same block, so the person was asked it already. Read from the thread, so it holds
   * after a restart. A step that books or buys is not checked here: each purchase gets its own yes.
   */
  #askedBefore(jobId: string, runId: string, position: number | null, block: BotBlock): boolean {
    return this.#store.pastReplies(jobId, runId).some((past) => {
      if (past.position !== position) return false;
      const said = readSignal(past.reply);
      return said.kind === 'blocked' && sameBlock(said.block, block);
    });
  }

  #block(job: Job, block: JobBlock): void {
    if (this.#store.get(job.id)?.status !== job.status) return;
    this.#store.block(job.id, block);
    this.#record(job, `blocked (${block.kind})`);
    this.#changed(job.id);
  }

  #forget(jobId: string): void {
    this.#allowed.delete(jobId);
    this.#refused.delete(jobId);
    this.#asking.delete(jobId);
    this.#checkNext.delete(jobId);
    this.#answeredText.delete(jobId);
    this.#payApproved.delete(jobId);
    this.#connectAnswered.delete(jobId);
    this.#replanWithout.delete(jobId);
    this.#repeated.delete(jobId);
  }

  #decide(jobId: string, key: string, approve: boolean): void {
    const into = approve ? this.#allowed : this.#refused;
    const set = into.get(jobId) ?? new Set<string>();
    set.add(key);
    into.set(jobId, set);
  }

  /** The person stopped the turn: the job stops with it. */
  #stopped(job: Job): void {
    if (this.#store.get(job.id)?.status !== job.status) return;
    this.#store.finish(job.id, 'cancelled');
    this.#forget(job.id);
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
