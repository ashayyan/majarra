import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { parseEngineEvent, personWords, replyWords, type PlanUnit } from '@majarra/shared';
import type { EngineAdapter, EngineRunRequest } from '../engines/types.js';
import { patternRedactor, type Redactor } from '../secrets/redact.js';

/** Default daily spend cap for all background jobs together, in USD (P1.5-B6). */
export const BACKGROUND_DAILY_CAP_USD = 0.05;
/** Default most jobs waiting at once; one more drops the oldest. */
export const BACKGROUND_MAX_QUEUED = 8;
/** Default longest a job may run before it is aborted. */
export const BACKGROUND_JOB_TIMEOUT_MS = 60_000;
/** Charged against the cap for a job whose engine reported no cost, so the cap still holds. */
const UNKNOWN_COST_USD = 0.002;

/** Most words in a generated thread title. */
export const TITLE_MAX_WORDS = 6;
const TITLE_MAX_CHARS = 80;
/** Most characters of each side of the first exchange handed to the title model. */
const TITLE_EXCERPT_CHARS = 1_500;
/** Most characters of model output kept; a title is far shorter. */
const MAX_OUTPUT_CHARS = 2_000;
/** Most characters of a summary job's output kept (P2-B4); the budgeter cuts it to its own cap. */
const MAX_SUMMARY_OUTPUT_CHARS = 12_000;
/** Most characters of a review's output kept (P8-B2): a few short proposals and one skill. */
const MAX_REVIEW_OUTPUT_CHARS = 8_000;

export type BackgroundJobKind = 'title' | 'summary' | 'compact' | 'review' | 'ask';

/**
 * A thread's running summary as a background job (P2-B4). The queue asks for a plan after a
 * run's `result: completed` and queues a job only when one is returned; the job sends the
 * request to the cheap engine and hands the reply back. The source owns what is folded, the
 * exact index and the stored row; the queue owns when, the cap and the ledger.
 */
export interface SummaryJobSource<P> {
  /**
   * Null when the thread needs no summary now. Called after the run's rows are written. With
   * `botId` (a room member's run, P2-B2) the summary is that member's own. With `force` the
   * person asked for it: null only when there is nothing older than the last exchange to fold.
   */
  prepareSummary(threadId: string, botId?: string, options?: { readonly force?: true }): P | null;
  summaryRequest(plan: P): { readonly prompt: string; readonly instructions: string };
  /** Store the summary; false when nothing was written (empty reply, stale plan). */
  applySummary(plan: P, output: string): boolean;
}

/**
 * The learning review as a background job (P8-B2): after a completed run, the source may plan a
 * look back at it; the cheap engine proposes what is worth keeping, and the source stores the
 * proposals for the person to approve. Nothing is kept without that approval.
 */
export interface ReviewJobSource<P> {
  /** Null when this run needs no review (learning off, a tainted chat, a tiny exchange). */
  prepareReview(info: { readonly threadId: string; readonly runId: string }): P | null;
  reviewRequest(plan: P): { readonly prompt: string; readonly instructions: string };
  /** Store the proposals; the count stored (0 when the reply proposed nothing usable). */
  applyReview(plan: P, output: string): number;
}

/** What the queue logs: codes only, never prompts, engine text, titles or account details. */
export interface BackgroundLogEntry {
  readonly event: 'background-job-skipped' | 'background-job-failed';
  readonly kind: BackgroundJobKind;
  readonly reason: string;
}

/** What the orchestrator needs from a background queue. */
export interface BackgroundScheduler {
  /** A reply started. Jobs wait until every returned release has been called. */
  foreground(): () => void;
  /** A run ended with `result: completed` and its rows are written. `botId`: a room member's run (P2-B2). */
  runCompleted(info: { readonly threadId: string; readonly runId: string; readonly botId?: string }): void;
  /** The person asked to sum the chat up. Absent: this queue writes no summaries. */
  compact?(threadId: string): 'started' | 'nothing' | 'unavailable';
  /** App quit: abort the running job, drop the rest and refuse new ones. */
  closeAll(): Promise<void>;
  /**
   * Kill switch (P1-B7): abort the running job, drop the queued ones and end the engine's
   * processes, but stay open, so later completed runs still queue jobs.
   */
  stopAll(): Promise<void>;
}

export interface BackgroundQueueOptions {
  db: DatabaseSync;
  /**
   * The cheapest configured engine, used for every job (Claude: a one-shot small-model process
   * with no tools and no MCP, never the thread's warm session). Null turns the queue off.
   */
  engine: EngineAdapter | null;
  /** Model name for the ledger, e.g. 'haiku'. */
  model?: string | null;
  /** Spend cap per local day for background jobs, USD. Default BACKGROUND_DAILY_CAP_USD. */
  dailyCapUsd?: number;
  maxQueued?: number;
  jobTimeoutMs?: number;
  now?: () => Date;
  newId?: () => string;
  /** A thread got a generated title (stored already). Errors are swallowed. */
  onThreadTitle?: (update: { readonly threadId: string; readonly title: string }) => void;
  log?: (entry: BackgroundLogEntry) => void;
  /** A job's usage row was written (P1-B5): the ledger rolls today up. Errors are swallowed. */
  onUsage?: () => void;
  /** Running summaries (P2-B4, the context budgeter). Absent: no summary jobs. */
  summaries?: SummaryJobSource<unknown>;
  /** A summary the person asked for ended, stored or not. Errors are swallowed. */
  onCompactEnd?: (threadId: string) => void;
  /** The learning review (P8-B2). Absent: no review jobs. */
  reviews?: ReviewJobSource<unknown>;
  /**
   * Masks secrets (P4-B3) in every job's prompt before the small model sees it (titles quote
   * the first exchange, summaries the folded history). Default: token shapes only.
   */
  redactor?: Redactor;
}

type Job =
  | {
      readonly key: string;
      readonly kind: 'title';
      readonly threadId: string;
      /** The thread's title when the job was queued; a title changed since is left alone. */
      readonly expectedTitle: string;
    }
  | {
      readonly key: string;
      readonly kind: 'summary';
      readonly threadId: string;
      readonly plan: unknown;
    }
  | {
      /** A summary the person asked for: planned when it starts, so it covers what came meanwhile. */
      readonly key: string;
      readonly kind: 'compact';
      readonly threadId: string;
    }
  | {
      readonly key: string;
      readonly kind: 'review';
      readonly threadId: string;
      readonly plan: unknown;
    };

/** One job's request to the engine, and what to do with its text. */
interface JobSpec {
  readonly prompt: string;
  readonly instructions: string;
  readonly maxOutputChars: number;
  /** Called with the model's text after `result: completed`. Throws JobFailed to log a reason. */
  readonly finish: (text: string) => void;
}

interface Running {
  readonly job: Job;
  readonly controller: AbortController;
  readonly done: Promise<void>;
}

class JobFailed extends Error {
  constructor(readonly reason: string) {
    super(reason);
  }
}

/**
 * Small-model work off the critical path (PLAN §3a.1): one job at a time, started only when no
 * reply is in flight, on its own engine, with usage in the ledger as purpose=background under a
 * daily cap. A job never surfaces to the user when it fails; it is logged by code and dropped.
 */
export class BackgroundQueue implements BackgroundScheduler {
  readonly #db: DatabaseSync;
  readonly #engine: EngineAdapter | null;
  readonly #model: string | null;
  readonly #dailyCapUsd: number;
  readonly #maxQueued: number;
  readonly #jobTimeoutMs: number;
  readonly #now: () => Date;
  readonly #newId: () => string;
  readonly #onThreadTitle: BackgroundQueueOptions['onThreadTitle'];
  readonly #log: (entry: BackgroundLogEntry) => void;
  readonly #onUsage: (() => void) | undefined;
  readonly #summaries: SummaryJobSource<unknown> | undefined;
  readonly #reviews: ReviewJobSource<unknown> | undefined;
  readonly #onCompactEnd: BackgroundQueueOptions['onCompactEnd'];
  readonly #redactor: Redactor;
  readonly #queue: Job[] = [];
  #foreground = 0;
  #running: Running | null = null;
  #closed = false;
  /** P12-B10: asks in flight, stopped with the queue. */
  readonly #asks = new Set<AbortController>();
  /** Jobs that were running when the kill switch fired: their abort is not a failure to log. */
  readonly #stopped = new WeakSet<AbortController>();

  constructor(options: BackgroundQueueOptions) {
    this.#db = options.db;
    this.#engine = options.engine;
    this.#model = options.model ?? null;
    this.#dailyCapUsd = options.dailyCapUsd ?? BACKGROUND_DAILY_CAP_USD;
    this.#maxQueued = Math.max(1, options.maxQueued ?? BACKGROUND_MAX_QUEUED);
    this.#jobTimeoutMs = options.jobTimeoutMs ?? BACKGROUND_JOB_TIMEOUT_MS;
    this.#now = options.now ?? (() => new Date());
    this.#newId = options.newId ?? (() => randomUUID());
    this.#onThreadTitle = options.onThreadTitle;
    this.#onUsage = options.onUsage;
    this.#summaries = options.summaries;
    this.#reviews = options.reviews;
    this.#onCompactEnd = options.onCompactEnd;
    this.#redactor = options.redactor ?? patternRedactor;
    const log = options.log;
    this.#log = (entry) => {
      try {
        log?.(entry);
      } catch {
        // Logging must never break the queue.
      }
    };
  }

  /** Jobs waiting to start (not counting the running one). */
  get pending(): number {
    return this.#queue.length;
  }

  foreground(): () => void {
    this.#foreground += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.#foreground -= 1;
      this.#pump();
    };
  }

  runCompleted(info: { readonly threadId: string; readonly runId: string; readonly botId?: string }): void {
    try {
      const row = this.#db
        .prepare("SELECT COUNT(*) AS n FROM run WHERE thread_id = ? AND status = 'done'")
        .get(info.threadId) as { n: number } | undefined;
      // Only the thread's first completed run earns a title.
      if (row?.n === 1) this.enqueueTitle(info.threadId);
    } catch {
      // Store gone (quit): nothing to queue.
    }
    this.#enqueueSummary(info.threadId, info.botId);
    this.#enqueueReview(info.threadId, info.runId);
  }

  /** Queue the learning review of a completed run (P8-B2); a newer run's review replaces it. */
  #enqueueReview(threadId: string, runId: string): void {
    const source = this.#reviews;
    if (this.#closed || this.#engine === null || source === undefined) return;
    let plan: unknown;
    try {
      plan = source.prepareReview({ threadId, runId });
    } catch {
      this.#log({ event: 'background-job-failed', kind: 'review', reason: 'plan' });
      return;
    }
    if (plan === null) return;
    this.#enqueue({ key: `review:${threadId}`, kind: 'review', threadId, plan });
  }

  /** Queue the thread's running summary when the budgeter says its history passed the trigger. */
  #enqueueSummary(threadId: string, botId?: string): void {
    const source = this.#summaries;
    if (this.#closed || this.#engine === null || source === undefined) return;
    let plan: unknown;
    try {
      plan = source.prepareSummary(threadId, botId);
    } catch {
      this.#log({ event: 'background-job-failed', kind: 'summary', reason: 'plan' });
      return;
    }
    if (plan === null) return;
    const key = botId === undefined ? `summary:${threadId}` : `summary:${threadId}:${botId}`;
    this.#enqueue({ key, kind: 'summary', threadId, plan });
  }

  /**
   * The person asked to sum the chat up now, whatever its length, so that its next run starts over
   * from the summary (thread.compact_next). `nothing`: only the last exchange is not summed up yet
   * and the chat already starts, or started, over from the rest.
   */
  compact(threadId: string): 'started' | 'nothing' | 'unavailable' {
    const source = this.#summaries;
    if (this.#closed || this.#engine === null || source === undefined) return 'unavailable';
    if (this.compacting(threadId)) return 'started';
    try {
      if (source.prepareSummary(threadId, undefined, { force: true }) === null) {
        if (!this.#summaryUnused(threadId)) return 'nothing';
        this.#startOverNext(threadId);
        return 'started';
      }
    } catch {
      this.#log({ event: 'background-job-failed', kind: 'compact', reason: 'plan' });
      return 'unavailable';
    }
    return this.#enqueue({ key: `compact:${threadId}`, kind: 'compact', threadId }) ? 'started' : 'unavailable';
  }

  /** Whether a summary the person asked for is waiting or being written. */
  compacting(threadId: string): boolean {
    return [...this.#queue, ...(this.#running ? [this.#running.job] : [])].some((j) => j.kind === 'compact' && j.threadId === threadId);
  }

  /** The chat has a summary, and its engine's session goes back to before it was written. */
  #summaryUnused(threadId: string): boolean {
    return (
      this.#db
        .prepare(
          `SELECT 1 FROM thread t JOIN thread_summary s ON s.thread_id = t.id AND s.scope_key = ''
           LEFT JOIN thread_context c ON c.thread_id = t.id
           WHERE t.id = ? AND t.compact_next = 0 AND (c.compacted_at IS NULL OR c.compacted_at < s.updated_at)`,
        )
        .get(threadId) !== undefined
    );
  }

  #startOverNext(threadId: string): void {
    this.#db.prepare('UPDATE thread SET compact_next = 1 WHERE id = ?').run(threadId);
  }

  /** A job left the queue for good, done or not. */
  #ended(job: Job): void {
    if (job.kind !== 'compact') return;
    try {
      this.#onCompactEnd?.(job.threadId);
    } catch {
      // A closed window must not break the queue.
    }
  }

  /**
   * Queue a title for the thread, replacing any title job already waiting for it. False when
   * the queue is off, closed, over today's cap, or the thread is unknown, deleted or named by the person.
   */
  enqueueTitle(threadId: string): boolean {
    if (this.#closed || this.#engine === null) return false;
    const row = this.#db.prepare('SELECT title FROM thread WHERE id = ? AND titled_by_person = 0 AND deleted_at IS NULL').get(threadId) as
      | { title: string }
      | undefined;
    if (!row) return false;
    return this.#enqueue({ key: `title:${threadId}`, kind: 'title', threadId, expectedTitle: row.title });
  }

  /** Queue a job, replacing one with the same key; false (logged) when over today's cap. */
  #enqueue(job: Job): boolean {
    if (this.#overCap()) {
      this.#log({ event: 'background-job-skipped', kind: job.kind, reason: 'daily-cap' });
      return false;
    }
    const same = this.#queue.findIndex((j) => j.key === job.key);
    if (same !== -1) this.#queue.splice(same, 1);
    this.#queue.push(job);
    for (const dropped of this.#queue.splice(0, this.#queue.length - this.#maxQueued)) this.#ended(dropped);
    this.#pump();
    return true;
  }

  /** Resolves once no job is running and none can start now (tests, shutdown). */
  async idle(): Promise<void> {
    while (this.#running) await this.#running.done;
  }

  async closeAll(): Promise<void> {
    this.#closed = true;
    this.#queue.length = 0;
    const running = this.#running;
    running?.controller.abort();
    for (const ask of this.#asks) ask.abort();
    await Promise.all([running?.done, this.#engine?.closeAll?.().catch(() => undefined)]);
  }

  async stopAll(): Promise<void> {
    for (const dropped of this.#queue.splice(0)) this.#ended(dropped);
    const running = this.#running;
    if (running) {
      this.#stopped.add(running.controller);
      running.controller.abort();
    }
    let closing: Promise<void> | undefined;
    try {
      closing = this.#engine?.closeAll?.().catch(() => undefined);
    } catch {
      // An engine that fails to close has nothing left to wait for.
    }
    await Promise.all([running?.done, closing]);
  }

  #pump(): void {
    while (!this.#closed && this.#running === null && this.#foreground === 0) {
      const job = this.#queue.shift();
      if (!job) return;
      if (this.#overCap()) {
        this.#log({ event: 'background-job-skipped', kind: job.kind, reason: 'daily-cap' });
        this.#ended(job);
        continue;
      }
      const controller = new AbortController();
      const done = this.#execute(job, controller.signal)
        .catch((error: unknown) => {
          if (this.#closed || this.#stopped.has(controller)) return;
          const reason = error instanceof JobFailed ? error.reason : 'exception';
          this.#log({ event: 'background-job-failed', kind: job.kind, reason });
        })
        .finally(() => {
          this.#running = null;
          if (!this.#closed) this.#ended(job);
          this.#pump();
        });
      this.#running = { job, controller, done };
    }
  }

  /** Background spend so far today (local day), at least the cap: no more jobs today. */
  #overCap(): boolean {
    try {
      const now = this.#now();
      const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      const row = this.#db
        .prepare(
          `SELECT COALESCE(SUM(COALESCE(cost_usd, ?)), 0) AS spent FROM usage_event
           WHERE purpose = 'background' AND created_at >= ? AND created_at < ?`,
        )
        .get(UNKNOWN_COST_USD, start.toISOString(), end.toISOString()) as { spent: number };
      return row.spent >= this.#dailyCapUsd;
    } catch {
      // No ledger to check against: spend nothing.
      return true;
    }
  }

  /** The title job: the first exchange in, a cleaned title out, written only if the title is unchanged. */
  #titleSpec(job: Extract<Job, { kind: 'title' }>): JobSpec {
    const exchange = this.#firstExchange(job.threadId);
    if (!exchange) throw new JobFailed('no-text');
    return {
      prompt: titlePrompt(exchange.user, exchange.assistant),
      instructions: TITLE_INSTRUCTIONS,
      maxOutputChars: MAX_OUTPUT_CHARS,
      finish: (text) => {
        const title = cleanTitle(text);
        if (title === '') throw new JobFailed('empty');
        const changed = this.#db
          .prepare('UPDATE thread SET title = ? WHERE id = ? AND title = ? AND titled_by_person = 0 AND deleted_at IS NULL')
          .run(title, job.threadId, job.expectedTitle);
        if (Number(changed.changes) === 0) return;
        try {
          this.#onThreadTitle?.({ threadId: job.threadId, title });
        } catch {
          // A closed window must not fail the job.
        }
      },
    };
  }

  /** The summary job (P2-B4): the budgeter's request in, its stored summary out. */
  #summarySpec(plan: unknown): JobSpec {
    const source = this.#summaries;
    if (source === undefined) throw new JobFailed('no-source');
    const request = source.summaryRequest(plan);
    return {
      prompt: request.prompt,
      instructions: request.instructions,
      maxOutputChars: MAX_SUMMARY_OUTPUT_CHARS,
      finish: (text) => {
        if (!source.applySummary(plan, text)) throw new JobFailed('not-stored');
      },
    };
  }

  /** The summary the person asked for; null when an earlier job folded everything there was to fold. */
  #compactSpec(threadId: string): JobSpec | null {
    const plan = this.#summaries?.prepareSummary(threadId, undefined, { force: true }) ?? null;
    if (plan === null) {
      this.#startOverNext(threadId);
      return null;
    }
    const spec = this.#summarySpec(plan);
    return {
      ...spec,
      finish: (text) => {
        spec.finish(text);
        this.#startOverNext(threadId);
      },
    };
  }

  /** The review job (P8-B2): the source's request in, proposals stored for approval out. */
  #reviewSpec(job: Extract<Job, { kind: 'review' }>): JobSpec {
    const source = this.#reviews;
    if (source === undefined) throw new JobFailed('no-source');
    const request = source.reviewRequest(job.plan);
    return {
      prompt: request.prompt,
      instructions: request.instructions,
      maxOutputChars: MAX_REVIEW_OUTPUT_CHARS,
      // Proposing nothing is a normal outcome, not a failure.
      finish: (text) => {
        source.applyReview(job.plan, text);
      },
    };
  }

  #specFor(job: Job): JobSpec | null {
    if (job.kind === 'title') return this.#titleSpec(job);
    if (job.kind === 'summary') return this.#summarySpec(job.plan);
    if (job.kind === 'compact') return this.#compactSpec(job.threadId);
    return this.#reviewSpec(job);
  }

  async #execute(job: Job, signal: AbortSignal): Promise<void> {
    if (this.#engine === null) return;
    const spec = this.#specFor(job);
    if (spec === null) return;
    const text = await this.#oneShot(spec, signal);
    if (text === null) return;
    spec.finish(text);
  }

  /**
   * P12-B10: one small-model answer the person is waiting for (a bot drafted from their words). It
   * runs now, not after queued jobs, on the same engine, with its usage in the ledger as background
   * work; the daily cap still applies. Null when there is no engine, the cap is reached, or the
   * engine fails, times out or is stopped: the caller then does without.
   */
  async ask(request: { prompt: string; instructions: string; maxOutputChars: number }, signal?: AbortSignal): Promise<string | null> {
    if (this.#engine === null || this.#closed || this.#overCap()) return null;
    const controller = new AbortController();
    const stop = () => controller.abort();
    signal?.addEventListener('abort', stop, { once: true });
    this.#asks.add(controller);
    try {
      return await this.#oneShot({ ...request, finish: () => undefined }, controller.signal);
    } catch (error: unknown) {
      this.#log({ event: 'background-job-failed', kind: 'ask', reason: error instanceof JobFailed ? error.reason : 'exception' });
      return null;
    } finally {
      signal?.removeEventListener('abort', stop);
      this.#asks.delete(controller);
    }
  }

  /** The engine's text for one spec, or null once the queue closed. Throws JobFailed. */
  async #oneShot(spec: JobSpec, signal: AbortSignal): Promise<string | null> {
    const engine = this.#engine;
    if (engine === null) return null;
    const jobId = this.#newId();
    const request: EngineRunRequest = {
      runId: jobId,
      // Its own one-shot session: never the thread's warm process or its prompt cache.
      threadId: `background-${jobId}`,
      prompt: this.#redactor.text(spec.prompt),
      instructions: spec.instructions,
    };

    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), this.#jobTimeoutMs);
    const jobSignal = AbortSignal.any([signal, timeout.signal]);
    let text = '';
    let status: 'completed' | 'cancelled' | null = null;
    let expectedSeq = 0;
    try {
      for await (const raw of engine.start(request, jobSignal)) {
        const parsed = parseEngineEvent(raw);
        if (!parsed.ok || parsed.event.runId !== jobId || parsed.event.seq !== expectedSeq) {
          throw new JobFailed('INVALID_OUTPUT');
        }
        expectedSeq += 1;
        const event = parsed.event;
        if (event.type === 'text_delta') {
          if (text.length < spec.maxOutputChars) text += event.text.slice(0, spec.maxOutputChars - text.length);
        } else if (event.type === 'usage') {
          this.#recordUsage(event);
        } else if (event.type === 'result') {
          status = event.status;
          break;
        } else if (event.type === 'error') {
          throw new JobFailed(event.code);
        } else {
          // Background jobs have no tools; anything else is a misbehaving engine.
          throw new JobFailed('INVALID_OUTPUT');
        }
      }
    } finally {
      clearTimeout(timer);
    }
    if (this.#closed) return null;
    if (status === null) throw new JobFailed('no-result');
    if (status === 'cancelled') throw new JobFailed(timeout.signal.aborted ? 'timeout' : 'cancelled');
    return text;
  }

  #recordUsage(event: {
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens?: number | undefined;
    cacheWriteTokens?: number | undefined;
    costUsd?: number | undefined;
    costEstimated?: true | undefined;
    planUnits?: { unit: PlanUnit; amount: number } | undefined;
  }): void {
    if (this.#closed || this.#engine === null) return;
    this.#db
      .prepare(
        `INSERT INTO usage_event (id, run_id, bot_id, engine, model, source, input_tokens, output_tokens,
           cache_read_tokens, cache_write_tokens, cost_usd, created_at, purpose, cost_estimated, plan_unit, plan_units)
         VALUES (?, NULL, NULL, ?, ?, 'result', ?, ?, ?, ?, ?, ?, 'background', ?, ?, ?)`,
      )
      .run(
        this.#newId(),
        this.#engine.id,
        this.#model,
        event.inputTokens,
        event.outputTokens,
        event.cacheReadTokens ?? 0,
        event.cacheWriteTokens ?? 0,
        event.costUsd ?? null,
        this.#now().toISOString(),
        event.costUsd !== undefined && event.costEstimated === true ? 1 : 0,
        event.planUnits?.unit ?? null,
        event.planUnits?.amount ?? null,
      );
    try {
      this.#onUsage?.();
    } catch {
      // The ledger's rollup must never fail the job.
    }
  }

  /** The thread's first user message and the first reply, or null when either is missing. */
  #firstExchange(threadId: string): { user: string; assistant: string } | null {
    const first = (role: 'user' | 'assistant'): string | undefined =>
      (
        this.#db
          .prepare(
            "SELECT text FROM message WHERE thread_id = ? AND role = ? AND text != '' ORDER BY created_at, rowid LIMIT 1",
          )
          .get(threadId, role) as { text: string } | undefined
      )?.text;
    const user = first('user');
    const assistant = first('assistant');
    const asked = user === undefined ? null : personWords(user);
    return asked === null || assistant === undefined ? null : { user: asked, assistant: replyWords(assistant) };
  }
}

const cut = (text: string, max: number): string => Array.from(text).slice(0, max).join('');

const TITLE_INSTRUCTIONS =
  "You write titles for chat threads. Reply with the title only, in the language of the user's message: " +
  `at most ${TITLE_MAX_WORDS} words, plain text on one line, no quotes, no markdown, no final punctuation. ` +
  'Do not answer or continue the conversation.';

function titlePrompt(user: string, assistant: string): string {
  return (
    'Write a title for this conversation.\n\n' +
    `User: ${cut(user, TITLE_EXCERPT_CHARS)}\n\n` +
    `Assistant: ${cut(assistant, TITLE_EXCERPT_CHARS)}`
  );
}

const EDGE_PUNCTUATION = /^[\s.,;:!?\u2026\-\u2013\u2014'\u2018\u2019]+|[\s.,;:!?\u2026\-\u2013\u2014'\u2018\u2019]+$/gu;

/** Model output → a plain one-line title of at most TITLE_MAX_WORDS words; '' when nothing is left. */
export function cleanTitle(output: string): string {
  const line = output
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l !== '');
  if (line === undefined) return '';
  const plain = line
    .replace(/[*_`#>"\u201C\u201D\u00AB\u00BB[\]]/g, ' ')
    .replace(/^\s*title\s*[:\uFF1A]\s*/i, '')
    .replace(EDGE_PUNCTUATION, '');
  const words = plain.split(/\s+/).filter((w) => w !== '');
  return cut(words.slice(0, TITLE_MAX_WORDS).join(' '), TITLE_MAX_CHARS).replace(EDGE_PUNCTUATION, '');
}
