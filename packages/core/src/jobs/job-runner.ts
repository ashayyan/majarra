import type { DatabaseSync } from 'node:sqlite';
import { BLOCK_PREPARED_MAX, BLOCK_QUESTION_MAX, CONNECT_APPS_MAX, JOB_GOAL_MAX, JOB_TRIES_MAX, WAIT_HOURS_DEFAULT, appKey, isSkipped, replyWords, type BotBlock, type Evidence, type GodModeSessionView, type JobBlock, type JobTries } from '@majarra/shared';
import type { GodJudgement } from '../policy/god-mode.js';
import type { AuditRecord } from '../audit/audit-log.js';
import { BotBudgetReachedError } from '../ledger/bot-budget.js';
import { SpendingCapReachedError } from '../ledger/spending-caps.js';
import { EngineNeedsYouError, ThreadBusyError, type Orchestrator, type RunOutcome } from '../orchestrator/orchestrator.js';
import type { GodAnswer } from '../policy/god-store.js';
import type { ApprovedPurchase } from '../policy/pay-pass.js';
import { mailWhat, type EvidenceChecker, type EvidenceResult } from './evidence.js';
import { JobGod, purchaseWaits, type GodPurchase, type JobGodMode, type JobGodReport } from './god-job.js';
import { isParked, nextItem, parkedBlock } from './job-order.js';
import { PAY_NOT_SHOWN, askedAgain, askedAlone, blockAnswer, clarifyAnswer, goalGodNote, itemPrompt, nobodyThere, planPrompt, readSignal, repeatedQuestion, sameBlock } from './job-protocol.js';
import { JobStore, type Job, type JobItem, type ParkedStep } from './job-store.js';

export type { GodPurchase } from './god-job.js';
export { nextItem } from './job-order.js';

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
  /**
   * God mode (2026-12-17): a purchase within its cap goes through with no yes. While it covers the
   * chat (2026-12-24), nothing is asked: a step that needs the person is parked, the others go on,
   * and the job asks once only parked steps are left. Absent: never.
   */
  readonly godMode?: JobGodMode;
  /** Where a covered goal writes what is done, what the bot chose and what waits. */
  readonly godReport?: JobGodReport;
  /** When the plan of an engine has room again (epoch ms); null when it is not known. */
  readonly limitReset?: (engine: string) => number | null;
  /** The name of a secret the chat's bot asked for that is not saved, once (SecretEnvTools.takeMissing). */
  readonly missingSecret?: (threadId: string) => string | null;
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

/** P12-D1: a step whose evidence is something that has to arrive. */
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

/** Tries on one step after which the job rests before the next, a minute longer each time. */
const REST_AFTER = 10;
const REST_MINUTES_MAX = 10;
/** Failed tries after which a step the plan did not tie waits with the parked step before it. */
const TRIES_BEHIND_PARKED = 3;
const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
/** The wait for an engine's plan when nobody knows when it has room again. */
const LIMIT_WAIT_MS = HOUR_MS;
const LIMIT_WAIT_MAX_MS = 24 * HOUR_MS;

export class JobGoalError extends Error {
  constructor() {
    super(`A goal is 1 to ${JOB_GOAL_MAX} characters`);
    this.name = 'JobGoalError';
  }
}

export class JobTriesError extends Error {
  constructor() {
    super(`Tries are 1 to ${JOB_TRIES_MAX}, or no limit`);
    this.name = 'JobTriesError';
  }
}

/** How much of the goal names a job in the audit log. */
const JOB_AUDIT_GOAL = 80;

/** A turn on the thread. `limited`: the engine whose plan had no room for it, else null. */
type Turn = { readonly outcome: RunOutcome; readonly reply: string; readonly runId: string; readonly limited: string | null } | NoTurn;
/** The turn was not done: what to ask the person. `refused`: why a team may not work now, which in God mode parks only its step. */
type NoTurn = { readonly blocked: JobBlock; readonly refused?: string };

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
 *    question at the same item is not put to the person again: the item's check decides first, as
 *    what the person did may be all it needed, then a repeat is a failed try, and a second one asks
 *    the person how to go on.
 * 4. The budget cap is checked before every turn (kind `cap`). The state lives in the database,
 *    so `resume()` after a restart carries on where the job was.
 * 5. In God mode (2026-12-24) nobody is asked: a step that needs the person is parked and the work
 *    goes round it. The person can answer each parked step while the others run; once only parked
 *    steps are left the job says so (kind `parked`), and when God mode ends before the goal is done
 *    it asks how to go on (kind `god_over`). A choice is the bot's, and goes in the report.
 */
export class JobRunner {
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
  readonly #god: JobGod;
  readonly #limitReset: JobRunnerOptions['limitReset'];
  readonly #missingSecret: JobRunnerOptions['missingSecret'];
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
   * got ready: the positions with a yes, per job, each good for one turn, with the purchase that
   * God mode's cap had kept. In memory only, so after a restart the job asks again.
   */
  readonly #payApproved = new Map<string, Map<number, ApprovedPurchase | null>>();
  /** Jobs whose `connect` question the person answered: the next look at missing apps acts on it. */
  readonly #connectAnswered = new Set<string>();
  /** P11-B2: the planning turn's repeated question, told to the next planning turn. */
  readonly #repeated = new Map<string, string>();
  /** Apps the last plan needed that the person did not connect: the new plan is told to avoid them. */
  readonly #replanWithout = new Map<string, readonly string[]>();
  /** Jobs the person let go on without God mode once it was over. */
  readonly #withoutGod = new Set<string>();
  /** Steps this process gave a turn, per job; another that has one was cut off by a restart. */
  readonly #worked = new Map<string, Set<number>>();
  /** Steps the person answered, per job, with how often the bot asked the same again since. */
  readonly #answeredSteps = new Map<string, Map<number, number>>();
  /** Steps the person left out while they were at work, per job: closed once their turn is over. */
  readonly #leaveOut = new Map<string, Set<number>>();
  /** When each waiting step was last looked at, per job. */
  readonly #looked = new Map<string, Map<number, number>>();
  /** Jobs that got an answer while their loop was ending. */
  readonly #again = new Set<string>();
  readonly #apps: () => readonly string[];
  readonly #waitPollMs: number;
  readonly #now: () => number;
  #suspended = false;

  constructor(options: JobRunnerOptions) {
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
    this.#god = new JobGod({ db: options.db, godMode: options.godMode, report: options.godReport });
    this.#limitReset = options.limitReset;
    this.#missingSecret = options.missingSecret;
    this.#apps = options.apps ?? (() => []);
    this.#waitPollMs = options.waitPollMs ?? 60_000;
    this.#now = options.now ?? Date.now;
  }

  get store(): JobStore {
    return this.#store;
  }

  /**
   * Starts a job on a thread (one unfinished job per thread: JobBusyError). `tries` is how often one
   * step is tried before the job asks, or before the step is parked: by default 3, and 10 in Goal
   * mode and in God mode.
   */
  start(input: { readonly threadId: string; readonly goal: string; readonly budgetUsd?: number | null; readonly persist?: boolean; readonly tries?: JobTries }): Job {
    const goal = input.goal.trim();
    if (goal.length === 0 || goal.length > JOB_GOAL_MAX) throw new JobGoalError();
    const { tries } = input;
    if (typeof tries === 'number' && (!Number.isInteger(tries) || tries < 1 || tries > JOB_TRIES_MAX)) throw new JobTriesError();
    const job = this.#store.create({
      threadId: input.threadId,
      goal,
      budgetUsd: input.budgetUsd ?? null,
      persist: input.persist === true,
      ...(tries !== undefined && { tries: tries === 'no_limit' ? 0 : tries }),
    });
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
   * `position` answers one parked step while the others go on; without it, an answer to a `parked`
   * block reaches every parked step, and `approve` counts only when there is one.
   */
  answer(
    jobId: string,
    text: string,
    options: { readonly budgetUsd?: number | null; readonly approve?: boolean; readonly position?: number } = {},
  ): boolean {
    const job = this.#store.get(jobId);
    if (job === null) return false;
    if (options.position !== undefined || job.block?.kind === 'parked') return this.#answerParked(job, text, options);
    if (job.status !== 'blocked') return false;
    if (job.block?.kind === 'run_check') {
      const key = this.#asking.get(jobId);
      this.#asking.delete(jobId);
      if (key !== undefined) this.#decide(jobId, key, options.approve === true);
      else if (job.block.prepared !== undefined) {
        this.#answeredText.set(jobId, { approve: options.approve === true, runs: job.block.prepared });
      }
      if (options.approve === true) this.#checkNext.add(jobId);
    }
    if (job.block?.kind === 'purchase' && job.block.position !== undefined && options.approve === true) this.#mayPay(jobId, job.block.position);
    if (job.block?.kind === 'god_over') this.#withoutGod.add(jobId);
    if (job.block?.kind === 'connect') this.#connectAnswered.add(jobId);
    if (job.block?.position !== undefined) this.#answered(jobId, job.block.position);
    // P12-B11: the plan sees each answer next to the question it answers.
    // P11-B2: a sign-in, a human check and a payment stay the person's whatever the answer says.
    const said = job.block?.kind === 'clarify' && job.block.questions ? clarifyAnswer(job.block.questions, text) : blockAnswer(job.block?.kind, text);
    this.#store.answer(jobId, said, options.budgetUsd === undefined ? {} : { budgetUsd: options.budgetUsd });
    this.#record(jobId, 'answered');
    this.#changed(jobId);
    this.#kick(jobId);
    return true;
  }

  #answerParked(job: Job, text: string, options: { readonly approve?: boolean; readonly position?: number }): boolean {
    if (!['planning', 'running', 'blocked'].includes(job.status)) return false;
    const parked = job.items.filter((i) => isParked(i) && (options.position === undefined ? i.parked?.with === undefined : i.position === options.position));
    if (parked.length === 0) return false;
    const approve = options.approve === true && parked.length === 1;
    for (const item of parked) {
      for (const entry of this.#god.waiting(job, item.position)) this.#god.answer(entry.id, approve ? 'allow' : 'text', text);
      if (approve && item.parked?.kind === 'payment') this.#mayPay(job.id, item.position, item.parked.purchase);
      const words = approve ? [entryWords('allow', item.parked?.text ?? '', undefined, false), text].join('\n') : blockAnswer(item.parked?.kind, text);
      this.#open(job, item, [item.answer, words].filter((t) => t !== undefined).join('\n'));
    }
    this.#record(job, 'answered');
    this.#goOn(job);
    return true;
  }

  /**
   * The person's answer to one entry of God mode's report: allow it once, they did it, leave it out,
   * or words. The step it belongs to goes on once nothing of it waits any more. False when the entry
   * was answered before, or there is none.
   */
  answerEntry(entryId: string, answer: GodAnswer, text?: string): boolean {
    const place = this.#god.placeOf(entryId);
    if (place === null || !this.#god.answer(entryId, answer, text)) return false;
    const job = this.#store.unfinished().find((j) => place.chats.includes(j.threadId));
    const item = job?.items.find((i) => i.position === place.position);
    if (job === undefined || item === undefined || isSkipped(item)) return true;
    // It passed without what waited: only a yes to that gives it another turn.
    if (item.status === 'done' && answer !== 'allow') return true;
    const atWork = item.status === 'open' && !isParked(item);
    const said = [item.answer, entryWords(answer, place.text, text, atWork)].filter((t) => t !== undefined).join('\n');
    // The step may hold another payment that waits beside the purchase itself.
    if (answer === 'allow' && place.kind === 'payment') this.#mayPay(job.id, item.position, item.parked?.text === place.text ? item.parked.purchase : undefined);
    if (this.#god.waiting(job, item.position).length > 0) {
      this.#store.keepItemAnswer(job.id, item.position, said);
      return true;
    }
    const words = answer === 'allow' ? said : blockAnswer(place.kind, said);
    if (atWork) {
      // Its turn goes on without it; at its end the step goes on with these words, or is left out.
      this.#store.keepItemAnswer(job.id, item.position, words);
      if (answer === 'skip' && item.answer === undefined) add(this.#leaveOut, job.id, item.position);
      return true;
    }
    if (answer === 'skip' && item.answer === undefined) this.#leave(job, item);
    else this.#open(job, item, words);
    this.#goOn(job);
    return true;
  }

  /**
   * Looks again at the jobs that wait: call it when God mode was turned on, or an app was connected.
   * Returns how many go on.
   */
  recheck(): number {
    let going = 0;
    for (const job of this.#store.unfinished()) {
      if (job.status !== 'blocked') continue;
      const again = job.block?.kind === 'god_over' ? this.#god.session(job.threadId) !== null : job.block?.kind === 'parked' && this.#openConnected(job);
      if (!again) continue;
      this.#store.unblock(job.id);
      this.#changed(job.id);
      this.#kick(job.id);
      going += 1;
    }
    return going;
  }

  /** Steps parked for an app go on once it is connected. True when one does. */
  #openConnected(job: Job): boolean {
    const now = job.items.filter((i) => isParked(i) && i.parked?.kind === 'connect' && i.parked.with === undefined && this.#missingApps([i]).length === 0);
    for (const item of now) {
      for (const entry of this.#god.waiting(job, item.position)) this.#god.answer(entry.id, 'done');
      this.#store.itemOpened(job.id, item.position, null);
    }
    return now.length > 0;
  }

  #open(job: Job, item: JobItem, words: string): void {
    this.#store.itemOpened(job.id, item.position, words);
    this.#leaveOut.get(job.id)?.delete(item.position);
    this.#answered(job.id, item.position);
  }

  #answered(jobId: string, position: number, asked = 0): void {
    this.#answeredSteps.set(jobId, (this.#answeredSteps.get(jobId) ?? new Map<number, number>()).set(position, asked));
  }

  #leave(job: Job, item: JobItem): void {
    this.#store.itemSkipped(job.id, item.position);
    this.#record(job, `step ${item.position + 1} left out`);
  }

  /**
   * The person answered the step while it was at work, and nothing of it waits any more: it goes on
   * with their words, or is left out, in place of waiting for them. False when they did not.
   */
  #answeredMeanwhile(job: Job, item: JobItem): boolean {
    if (this.#store.get(job.id)?.status !== job.status || this.#god.waiting(job, item.position).length > 0) return false;
    const words = this.#wordsFor(job.id, item.position);
    if (words === undefined) return false;
    if (this.#leaveOut.get(job.id)?.delete(item.position) === true) this.#leave(job, item);
    else this.#open(job, item, words);
    this.#changed(job.id);
    return true;
  }

  /** The person left the step out while it was at work: it is closed now. */
  #leftOut(job: Job, item: JobItem): boolean {
    return this.#leaveOut.get(job.id)?.has(item.position) === true && this.#answeredMeanwhile(job, item);
  }

  /** The person's words for the step's next turn, as they are now. */
  #wordsFor(jobId: string, position: number): string | undefined {
    return this.#store.get(jobId)?.items.find((i) => i.position === position)?.answer;
  }

  /** What a turn was given and did not use goes to the step's next one, ahead of what the person said since. */
  #giveBack(job: Job, item: JobItem, answer: string | null, given: string | undefined): void {
    if (answer === null) return;
    const since = this.#wordsFor(job.id, item.position);
    this.#store.keepItemAnswer(job.id, item.position, since === undefined || since === given ? answer : `${answer}\n${since}`);
  }

  /** An answer opened a step: a job that waited for just that goes on. */
  #goOn(job: Job): void {
    if (job.block?.kind === 'parked') this.#store.unblock(job.id);
    this.#changed(job.id);
    this.#kick(job.id);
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
    if (this.#suspended) return;
    if (this.#loops.has(jobId)) {
      this.#again.add(jobId);
      return;
    }
    const loop = this.#loop(jobId)
      .catch(() => {
        // The store failed (or closed on quit): the job keeps its last state and resume() retries it.
      })
      .finally(() => {
        this.#loops.delete(jobId);
        if (this.#again.delete(jobId)) this.#kick(jobId);
      });
    this.#loops.set(jobId, loop);
  }

  async #loop(jobId: string): Promise<void> {
    for (;;) {
      if (this.#suspended) return;
      const job = this.#store.get(jobId);
      if (!job || (job.status !== 'planning' && job.status !== 'running')) return;
      const session = this.#god.session(job.threadId);
      if (session) {
        this.#withoutGod.delete(jobId);
        if (this.#openConnected(job)) continue;
      }
      const item = job.status === 'running' ? nextItem(job.items, session !== null, this.#looked.get(jobId)) : undefined;
      if (job.status === 'running' && !item) {
        if (job.items.some(isParked)) return this.#block(job, parkedBlock(job.items));
        const end = job.items.every((i) => i.status === 'done' || isSkipped(i)) && job.items.some((i) => i.status === 'done') ? 'done' : 'failed';
        this.#store.finish(jobId, end);
        this.#forget(jobId);
        this.#record(job, end);
        this.#changed(jobId);
        return;
      }
      // Agents (2026-12-19): a task proved by its subtasks is done once they all passed; no turn.
      if (item && item.evidence === null) {
        const parts = job.items.filter((i) => i.parent === item.position);
        const left = parts.filter(isSkipped).length;
        const passed = parts.length - left;
        if (passed === 0) this.#store.itemSkipped(job.id, item.position);
        else this.#passed(job, item, `${left === 0 ? 'all ' : ''}${passed} ${passed === 1 ? 'subtask' : 'subtasks'} passed${left === 0 ? '' : `, ${left} left out`}`, session);
        continue;
      }
      const over = session === null && !this.#withoutGod.has(jobId) ? this.#god.over(job) : null;
      if (over) return this.#block(job, over);
      // The budget gates paid bot turns, not a check the person just allowed, which costs nothing.
      // A failed check still comes back here, so it cannot lead to a paid retry past the cap.
      // P12-D1: a step already waiting for mail or a queue needs no turn either.
      const checkOnly = item !== undefined && (this.#checkNext.has(jobId) || (isWait(item.evidence) && item.waitSince !== null));
      // P11-B8: before the first step, every app the plan needs; later, the step's own apps.
      let missing: string[] = [];
      if (item && !checkOnly) {
        const fresh = job.items.every((i) => i.status === 'open' && i.attempts === 0);
        missing = this.#missingApps(fresh && !session ? job.items.filter((i) => i.status === 'open') : [item]);
        // God mode: the step gets one try without the app before it waits for it.
        if (missing.length > 0 && !session) {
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
        await this.#plan(job, session);
        continue;
      }
      await this.#work(job, item as CheckedItem, missing, session);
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

  async #plan(job: Job, session: GodModeSessionView | null): Promise<void> {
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
    const clarify = session === null && !job.clarified && job.planAttempts === 0 && job.answer === null && missing === undefined;
    const prompt = planPrompt(job.goal, this.#checker.checkNames(), {
      retry: job.planAttempts > 0,
      answer: job.answer,
      apps,
      ...(missing && { missing }),
      ...(clarify && { clarify }),
      ...(repeated !== undefined && { repeated }),
      mail: this.#checker.hasMail(),
      queues: this.#checker.queueNames(),
      ...(session && { god: goalGodNote(session) }),
    });
    const turn = await this.#turn(job, prompt, null, session !== null);
    if (!turn) return;
    if ('blocked' in turn) return this.#block(job, turn.blocked);
    if (turn.outcome === 'cancelled') return this.#stopped(job);
    if (turn.limited !== null && (session || job.persist)) {
      if (job.answer !== null) this.#store.keepAnswer(job.id, job.answer);
      return this.#waitForRoom(job, turn.limited);
    }
    if (session) this.#god.chose(session, job, null, turn.runId);
    const signal = readSignal(turn.reply);
    // God mode: a question before the plan is the bot's to answer.
    if (session && signal.kind === 'blocked') this.#repeated.set(job.id, `${nobodyThere(signal.block.question)}. What the person has to do is a step of the plan`);
    else if (signal.kind === 'blocked' && this.#askedBefore(job.id, turn.runId, null, signal.block)) {
      // P11-B2: the same question again is not put to the person; it counts as a turn without a plan.
      this.#repeated.set(job.id, repeatedQuestion(signal.block.question, 'before planning'));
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
    const planTries = job.persist || session ? Math.max(this.#maxPlanAttempts, GOAL_MODE_PLAN_ATTEMPTS) : this.#maxPlanAttempts;
    if (this.#store.countPlanAttempt(job.id) >= planTries) {
      this.#block(job, { kind: 'stuck', question: 'I could not turn this goal into steps I can check. What does done look like?' });
    }
  }

  async #work(job: Job, item: CheckedItem, missing: readonly string[], began: GodModeSessionView | null): Promise<void> {
    let session = began;
    // The person just allowed the step's script: check now, without another bot turn first.
    // P12-D1: a step already waiting goes back to waiting, after a restart too: its work is done.
    const resumeWait = isWait(item.evidence) && item.waitSince !== null;
    const checkOnly = this.#checkNext.delete(job.id) || resumeWait;
    // A wait counts what arrives from just before the step's turn, so a fast reply is not missed.
    const since = item.waitSince ?? new Date(this.#now()).toISOString();
    let turn: Exclude<Turn, { readonly blocked: JobBlock }> | null = null;
    /** What the bot asks for again although the person answered it. */
    let again: BotBlock | null = null;
    if (checkOnly) {
      if (job.answer !== null) this.#store.clearAnswer(job.id);
    } else {
      // A purchase that was cut off may have gone through: it is not made again before the person looked.
      const unsure = session ? this.#god.waiting(job, item.position).find((e) => e.kind === 'payment') : undefined;
      if (unsure) return this.#park(job, item, unsure);
      if (item.attempts >= REST_AFTER && !(await this.#rest(job, Math.min(REST_MINUTES_MAX, item.attempts - REST_AFTER + 1) * MINUTE_MS))) return;
      if (this.#leftOut(job, item)) return;
      // P11-B8: a step that books or buys runs with a yes once; the yes is used up by this turn.
      const purchase = this.#payApproved.get(job.id)?.get(item.position);
      const approved = purchase !== undefined;
      this.#payApproved.get(job.id)?.delete(item.position);
      if (purchase) this.#god.approved(job.threadId, purchase);
      const redo = session !== null && this.#worked.get(job.id)?.has(item.position) !== true && this.#store.workedBefore(job.id, item.position);
      add(this.#worked, job.id, item.position);
      const given = this.#wordsFor(job.id, item.position);
      const answer = [given, job.answer].filter((t) => t !== undefined && t !== null).join('\n') || null;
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
        answer,
        ...((item.pays || approved) && { pays: approved ? 'approved' : 'prepare' }),
        ...(missing.length > 0 && { missing }),
        ...(session && { god: goalGodNote(session) }),
        ...(redo && { redo }),
      });
      const next = await this.#turn(job, prompt, { position: item.position, given }, session !== null);
      if (!next) return;
      if ('blocked' in next) {
        if (next.refused !== undefined && session) {
          // What it was given is an answer to an earlier question, not to this one.
          if (given !== undefined) this.#store.clearItemAnswer(job.id, item.position, given);
          this.#park(job, item, { kind: 'decision', text: next.refused }, session);
        } else this.#block(job, { ...next.blocked, position: item.position });
        return this.#giveBack(job, item, answer, given);
      }
      if (next.outcome === 'cancelled') return this.#stopped(job);
      if (next.limited !== null && (session || job.persist)) {
        // The turn did not happen: what it was given is there for the next one.
        this.#giveBack(job, item, answer, given);
        if (approved) this.#mayPay(job.id, item.position, purchase ?? undefined);
        return this.#waitForRoom(job, next.limited);
      }
      const signal = next.outcome === 'done' ? readSignal(next.reply) : null;
      // God mode can end, or be turned on, while the bot works.
      session = this.#god.session(job.threadId);
      if (session) this.#god.chose(session, job, item.position, next.runId);
      if (signal?.kind === 'blocked' && this.#answeredMeanwhile(job, item)) return;
      if (signal?.kind === 'blocked') {
        const { block } = signal;
        const before = this.#askedBefore(job.id, next.runId, item.position, block);
        if (before && (session === null || this.#answeredSteps.get(job.id)?.has(item.position) === true)) again = block;
        else if (session) return this.#blockedUnderCover(job, item, session, block, before);
        else if (item.pays && block.kind === 'payment') return this.#purchase(job, item, block, null);
        else return this.#block(job, { ...withoutTotal(block), position: item.position });
      } else if (item.pays && !approved && !session) {
        // Nothing to say yes to: the bot did not stop at checkout with what it would buy.
        return this.#failed(job, item, PAY_NOT_SHOWN);
      }
      turn = next;
    }
    if (isWait(item.evidence) && again === null) return this.#wait(job, item, item.evidence, since, resumeWait, turn, session);
    // The evidence decides, whatever the bot said: a done step without the marker still counts.
    const controller = new AbortController();
    this.#checks.set(job.id, controller);
    const run = (): Promise<EvidenceResult> =>
      this.#checker.check(item.evidence, {
        signal: controller.signal,
        threadId: job.threadId,
        context: { approved: (key) => this.#allowed.get(job.id)?.has(key) === true, ...(isWait(item.evidence) && { since }) },
      });
    let judged: GodJudgement | null = null;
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
      // God mode: its judge reads the script in place of the person.
      if (session && result.approval) {
        judged = await this.#god.judge(job, item, result.approval, controller.signal);
        if (judged.action === 'allow' && !this.#suspended) {
          this.#decide(job.id, result.approval.key, true);
          result = await run();
        }
      }
    } finally {
      this.#checks.delete(job.id);
    }
    // Cancelled or quitting while the check ran (a test run can take minutes): record nothing.
    if (this.#suspended || this.#store.get(job.id)?.status !== 'running') return;
    if (result.ok) return this.#passed(job, item, result.detail, session ?? began);
    if (judged !== null && judged.action !== 'off' && judged.action !== 'allow') {
      return this.#failed(job, item, `the "${result.approval?.check ?? ''}" script did not run: ${judged.note.replace(/\.$/, '')}`, session, missing);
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
    if (again) return this.#stillAsks(job, item, again, session, missing);
    const why = !result.approval
      ? result.detail
      : tooLong
        ? `the "${result.approval.check}" script with its pre and post scripts is too long to show you in full (over ${BLOCK_PREPARED_MAX} characters), so I did not ask to run it; a shorter script can be checked`
        : `you did not allow the "${result.approval.check}" script to run, so the step cannot be checked that way`;
    const failure = turn?.outcome === 'error' ? `the turn ended with an error, and ${why}` : why;
    this.#failed(job, item, failure, session, missing);
  }

  /** God mode: the bot stopped at something only the person can do, or asked them to choose. */
  #blockedUnderCover(job: Job, item: CheckedItem, session: GodModeSessionView, block: BotBlock, before: boolean): void {
    if (block.kind === 'payment') return this.#purchase(job, item, block, session);
    // A choice is the bot's to make: only when it asks again does it wait for the person.
    if (block.kind === 'decision' && !before) return this.#failed(job, item, askedAlone(block.question), session);
    // The browser may have written it down already, with the page to open.
    const [waiting] = this.#god.waiting(job, item.position);
    if (waiting) return this.#park(job, item, waiting);
    this.#park(job, item, { kind: block.kind, text: block.question }, session, block.prepared);
  }

  /**
   * The bot asks for what the person answered at this step, and the step's check does not pass: one
   * more try is told so, and after that the person has to look at it again.
   */
  #stillAsks(job: Job, item: CheckedItem, block: BotBlock, session: GodModeSessionView | null, missing: readonly string[]): void {
    if (block.kind === 'payment' && (session || item.pays)) return this.#purchase(job, item, block, session);
    const asked = (this.#answeredSteps.get(job.id)?.get(item.position) ?? 0) + 1;
    this.#answered(job.id, item.position, asked);
    this.#failed(job, item, askedAgain(block), session, missing, asked > 1 ? block : null);
  }

  /** The bot stands before a purchase: God mode's cap lets it through with no yes, once, or it waits for the person. */
  #purchase(job: Job, item: JobItem, block: BotBlock, session: GodModeSessionView | null): void {
    const said = this.#god.purchase(job.threadId, block.total);
    if (said === 'ok') return this.#letPay(job, item);
    if (session) this.#park(job, item, purchaseWaits(block.question, said, block.total), session, block.prepared);
    else this.#askToPay(job, item, block.question, block.prepared, said);
  }

  #mayPay(jobId: string, position: number, purchase?: ApprovedPurchase): void {
    this.#payApproved.set(jobId, (this.#payApproved.get(jobId) ?? new Map<number, ApprovedPurchase | null>()).set(position, purchase ?? null));
  }

  /** God mode counted the purchase: the next turn makes it, once. */
  #letPay(job: Job, item: JobItem): void {
    this.#mayPay(job.id, item.position);
    this.#record(job, `step ${item.position + 1} purchase let through by God mode`);
    this.#changed(job.id);
  }

  /** The step waits for the person and the others go on. With `session` it also goes in the report. */
  #park(job: Job, item: JobItem, parked: ParkedStep, session: GodModeSessionView | null = null, why?: string, about?: string): void {
    if (this.#store.get(job.id)?.status !== job.status || this.#answeredMeanwhile(job, item)) return;
    const { kind, text, with: beside, purchase } = parked;
    const said = this.#wordsFor(job.id, item.position);
    this.#store.itemParked(job.id, item.position, { kind, text, ...(beside !== undefined && { with: beside }), ...(purchase && { purchase }) });
    if (said !== undefined) this.#store.keepItemAnswer(job.id, item.position, said);
    if (session) this.#god.parked(session, job, item, parked, { why, about });
    this.#record(job, `step ${item.position + 1} waits (${kind})`);
    this.#changed(job.id);
  }

  #passed(job: Job, item: JobItem, found: string, session: GodModeSessionView | null): void {
    const open = this.#store.objectionAt(job.id, item.position);
    const proof = open === null ? found : `${found}. ${open.from} still asks for: ${oneLine(open.text)}`;
    this.#store.itemPassed(job.id, item.position, proof);
    // A yes it did not need is not kept for a later turn.
    this.#payApproved.get(job.id)?.delete(item.position);
    if (session) this.#god.done(session, job, item, proof);
    this.#record(job, `step ${item.position + 1} passed`);
    this.#changed(job.id);
  }

  /** The engine's plan has no room: the job waits until it has, and no try is used up. */
  async #waitForRoom(job: Job, engine: string): Promise<void> {
    let reset: number | null = null;
    try {
      reset = this.#limitReset?.(engine) ?? null;
    } catch {
      // Not known.
    }
    this.#record(job, 'waits for the usage limit');
    await this.#rest(job, reset === null ? LIMIT_WAIT_MS : Math.min(LIMIT_WAIT_MAX_MS, Math.max(MINUTE_MS, reset - this.#now())));
  }

  /** A rest that Stop and quitting cut short. False when the job does not go on. */
  async #rest(job: Job, ms: number): Promise<boolean> {
    const controller = new AbortController();
    this.#checks.set(job.id, controller);
    try {
      await this.#pause(ms, controller.signal);
    } finally {
      this.#checks.delete(job.id);
    }
    return !this.#suspended && this.#store.get(job.id)?.status === job.status;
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
    session: GodModeSessionView | null,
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
    const looked = this.#looked.get(job.id) ?? new Map<number, number>();
    this.#looked.set(job.id, looked);
    let result: EvidenceResult;
    try {
      for (;;) {
        const last = looked.get(item.position);
        if (last !== undefined && last >= Date.parse(since)) await this.#pause(Math.min(last + this.#waitPollMs, until) - this.#now(), controller.signal);
        // Cancelled or quitting while it waited: the stored wait stays for resume().
        if (controller.signal.aborted) return;
        result = await this.#checker.check(evidence, {
          signal: controller.signal,
          context: { approved: () => false, since },
        });
        looked.set(item.position, this.#now());
        if (result.ok || result.wait !== true || this.#now() >= until) break;
        if (this.#leftOut(job, item)) return;
        // God mode: another step can go on meanwhile, so this one is looked at again after it.
        if (session && nextItem(this.#store.get(job.id)?.items ?? [], true, looked)?.position !== item.position) return;
      }
    } finally {
      this.#checks.delete(job.id);
    }
    if (this.#suspended || this.#store.get(job.id)?.status !== 'running') return;
    if (result.ok) return this.#passed(job, item, result.detail, session);
    if (result.wait === true) {
      // Out of time: the person decides. Their answer starts the step again with it.
      this.#store.itemWaiting(job.id, item.position, null);
      const what = evidence.kind === 'mail' ? mailWhat(evidence) : `an item on the "${evidence.queue}" queue`;
      if (session) return this.#park(job, item, { kind: 'stuck', text: `It waited ${hours} ${hours === 1 ? 'hour' : 'hours'} for ${what}, and that has not come` }, session);
      this.#block(job, {
        kind: 'stuck',
        question: `Step ${item.position + 1} ("${item.title.slice(0, 120)}"): I waited ${hours} ${hours === 1 ? 'hour' : 'hours'} for ${what} and it has not come. Should I keep waiting, or try another way?`,
        position: item.position,
      });
      return;
    }
    // The wait cannot be checked here (no mail, no such queue): a failed try like any other.
    const failure = turn?.outcome === 'error' ? `the turn ended with an error, and ${result.detail}` : result.detail;
    this.#failed(job, item, failure, session);
  }

  /** A pause the job's cancel or the app's quit can cut short. */
  async #pause(ms: number, signal: AbortSignal): Promise<void> {
    if (signal.aborted || ms <= 0) return;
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
  #askToPay(job: Job, item: JobItem, question: string, prepared: string | undefined, god: GodPurchase | 'no_total'): void {
    // God mode was on but could not let it through: the job says why, and the person decides.
    const why = god === 'no_total' || god === 'off' || god === 'ok' ? undefined : GOD_PURCHASE_WORDS[god];
    const shown = [why, question, prepared].filter((t): t is string => t !== undefined && t.trim().length > 0).join('\n\n');
    this.#block(job, {
      kind: 'purchase',
      question: `Step ${item.position + 1} ("${item.title.slice(0, 120)}") books or buys something. Should it go through as shown?`,
      prepared: shown.slice(0, BLOCK_PREPARED_MAX),
      position: item.position,
    });
  }

  /**
   * One failed try at the item; after the last one the job asks the person. In God mode the step is
   * parked instead, and at once when something of it already waits for them. `needs`: what the bot
   * cannot go on without, so no more tries.
   */
  #failed(job: Job, item: JobItem, failure: string, session: GodModeSessionView | null = null, missing: readonly string[] = [], needs: BotBlock | null = null): void {
    if (this.#leftOut(job, item)) return;
    if (session) {
      const [waiting] = this.#god.waiting(job, item.position);
      if (waiting) return this.#park(job, item, waiting);
      if (missing.length > 0) {
        const names = missing.map((m) => `"${m}"`).join(', ');
        return this.#park(job, item, { kind: 'connect', text: `It needs ${names}, and ${missing.length === 1 ? 'that is' : 'those are'} not connected` }, session, failure, missing.join(', '));
      }
    } else {
      const secret = this.#missingSecret?.(job.threadId) ?? null;
      if (secret !== null) {
        const question = `Step ${item.position + 1} ("${item.title.slice(0, 120)}") needs a secret saved as "${secret}". Save it in Majarra, not in the chat, then tell me to go on.`;
        return this.#block(job, { kind: 'secret', question, position: item.position });
      }
    }
    // Agents (2026-12-19): Goal mode keeps trying new approaches much longer before it asks.
    const usual = job.persist || session ? Math.max(this.#maxAttempts, GOAL_MODE_ATTEMPTS) : this.#maxAttempts;
    const tries = job.tries === 0 ? Infinity : (job.tries ?? usual);
    const count = item.attempts + 1;
    const final = count >= tries || needs !== null;
    const after = `${count} ${count === 1 ? 'try' : 'tries'}`;
    this.#store.itemFailed(job.id, item.position, failure, final && !session);
    this.#record(job, `step ${item.position + 1} failed`);
    if (session) {
      const first = item.after === undefined && count >= TRIES_BEHIND_PARKED ? job.items.find((i) => isParked(i) && i.parked?.with === undefined && i.position < item.position) : undefined;
      if (needs) return this.#park(job, item, { kind: needs.kind, text: needs.question }, session, failure);
      if (first?.parked) return this.#park(job, item, { kind: first.parked.kind, text: `It waits with step ${first.position + 1}`, with: first.position });
      if (final) return this.#park(job, item, { kind: 'stuck', text: `It did not pass after ${after}: ${failure}` }, session);
    } else if (final) {
      this.#block(job, {
        kind: 'stuck',
        question: `Step ${item.position + 1} ("${item.title.slice(0, 120)}") did not pass after ${after}: ${failure.slice(0, 300)}. How should I go on?`,
        position: item.position,
      });
      return;
    }
    this.#changed(job.id);
  }

  /**
   * One turn on the job's thread, for a step with the person's words `text` holds, or for the plan;
   * waits while the person is using the thread, with `patient` for as long as it takes.
   */
  async #turn(job: Job, text: string, step: { readonly position: number; readonly given: string | undefined } | null, patient: boolean): Promise<Turn | null> {
    for (let tries = 0; ; tries++) {
      let started;
      try {
        // A step (not the planning turn) may run as the engine's own goal: Codex then keeps
        // working it across turns until it calls it done; the evidence check below still decides.
        started = this.#orchestrator.send({ threadId: job.threadId, text, ...(step !== null && { goal: true }) });
      } catch (error) {
        if (error instanceof ThreadBusyError && (patient || tries < this.#busyRetries)) {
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
        if (error instanceof EngineNeedsYouError) return { blocked: { kind: 'decision', question: `${NEEDS_YOU} Should it go on now?` }, refused: NEEDS_YOU };
        throw error;
      }
      this.#store.linkRun(job.id, started.runId, step?.position ?? null);
      if (job.answer !== null) this.#store.clearAnswer(job.id);
      if (step?.given !== undefined) this.#store.clearItemAnswer(job.id, step.position, step.given);
      const outcome = await started.done;
      if (this.#suspended) return null;
      const reply = this.#store.replyOf(started.runId);
      const team = this.#store.teamEnd(started.runId);
      if (team === 'budget' || team === 'cap' || team === 'refused') return teamStopped(team, reply);
      return { outcome, reply, runId: started.runId, limited: outcome === 'error' ? this.#store.limitedEngine(started.runId) : null };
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
    this.#withoutGod.delete(jobId);
    this.#worked.delete(jobId);
    this.#answeredSteps.delete(jobId);
    this.#leaveOut.delete(jobId);
    this.#looked.delete(jobId);
  }

  #decide(jobId: string, key: string, approve: boolean): void {
    add(approve ? this.#allowed : this.#refused, jobId, key);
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

function add<T>(map: Map<string, Set<T>>, jobId: string, value: T): void {
  const set = map.get(jobId) ?? new Set<T>();
  set.add(value);
  map.set(jobId, set);
}

/** A reviewer's words on one line, without the blocks meant for the goal. */
const oneLine = (text: string): string => replyWords(text).replace(/\s+/g, ' ').trim().slice(0, 300);

/** A team that a limit or an engine's terms stopped did not do its turn: the person decides. The first paragraph of its reply says why. */
function teamStopped(end: 'budget' | 'cap' | 'refused', reply: string): NoTurn {
  const why = (reply.trim().split(/\n\s*\n/)[0] || 'The team did not start.').slice(0, BLOCK_QUESTION_MAX - 60);
  return end === 'refused'
    ? { blocked: { kind: 'decision', question: `${why} Change the team, then tell me to go on.` }, refused: why }
    : { blocked: { kind: 'cap', question: `${why} Should the goal go on?` } };
}

/** What stands in the report when nobody is there for an engine whose terms want somebody. */
const NEEDS_YOU = "This plan needs you at the computer, and none of the chat's backups may work alone.";

/** The person's answer to an entry of the report, as the step's next turn reads it. `atWork`: the turn that asked may have done it meanwhile. */
function entryWords(answer: GodAnswer, what: string, text: string | undefined, atWork: boolean): string {
  if (answer === 'allow') return `Yes, once: ${what}. ${atWork ? 'If that has not gone through yet, do' : 'Do'} exactly that step again.`;
  if (answer === 'done') return `I did this myself: ${what}. Check that it went through and go on from there.`;
  if (answer === 'skip') return `Leave this out: ${what}. Do the rest of the step without it.`;
  return text ?? '';
}
