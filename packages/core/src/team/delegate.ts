import { randomUUID } from 'node:crypto';
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { THREAD_TITLE_MAX } from '@majarra/shared';
import { BotBudgetReachedError, RUN_COST_SQL, runCostFrom } from '../ledger/bot-budget.js';
import { SpendingCapReachedError } from '../ledger/spending-caps.js';
import type { Orchestrator, RunOutcome } from '../orchestrator/orchestrator.js';
import type { ThreadStore } from '../store/threads.js';

/**
 * P8-B5: a bot hands separate parts of its work to helpers that run at the same time.
 *
 * Each part runs in a child thread of its own with the same bot as the thread that asked, so a
 * helper has that bot's role, model, tools and approval level and never more. A plain chat's
 * helpers keep the chat's own mode and model. Every helper turn goes through the orchestrator,
 * so approvals, the bot's daily budget, the spending caps and the audit log hold as usual.
 *
 * - At most `maxParallel` (3) helpers run at once; up to DELEGATE_TASKS_MAX parts per call.
 * - One budget for the whole call: no part starts once the helpers together reached it, and
 *   when their spending reaches it mid-run every running helper is stopped.
 * - A helper never delegates again, and a room's chat cannot delegate (no single bot asked).
 * - Cancelling the call (the asking run was stopped) stops every helper.
 * - The result is structured: per part its status, its reply (cut to DELEGATE_REPLY_MAX) and cost.
 */

export const DELEGATE_PARALLEL = 3;
export const DELEGATE_TASKS_MAX = 6;
export const DELEGATE_TITLE_MAX = 80;
export const DELEGATE_PROMPT_MAX = 4_000;
export const DELEGATE_REPLY_MAX = 4_000;
/** The most one call may let its helpers spend together, in USD. */
export const DELEGATE_BUDGET_MAX = 20;

export type DelegateStatus = 'done' | 'error' | 'cancelled' | 'budget';

export interface DelegateTask {
  readonly title: string;
  readonly prompt: string;
}

export interface DelegateOutcome {
  readonly title: string;
  readonly status: DelegateStatus;
  /** The helper's answer, or why it has none. */
  readonly reply: string;
  readonly costUsd: number;
  /** The helper's own chat, or null when the part never started. */
  readonly threadId: string | null;
}

export interface DelegateResult {
  readonly tasks: readonly DelegateOutcome[];
  readonly spentUsd: number;
  readonly budgetUsd: number;
}

export type DelegateErrorCode = 'NO_THREAD' | 'IN_ROOM' | 'NESTED' | 'BAD_TASKS' | 'BAD_BUDGET';

const MESSAGES: Readonly<Record<DelegateErrorCode, string>> = {
  NO_THREAD: 'Delegating works only from a chat.',
  IN_ROOM: "A room's chat cannot hand work to helpers yet. Ask in a bot's own chat.",
  NESTED: 'A helper cannot hand its part on to more helpers. Do the part yourself.',
  BAD_TASKS: `Give 1 to ${String(DELEGATE_TASKS_MAX)} parts, each with a title of 1 to ${String(DELEGATE_TITLE_MAX)} characters and a prompt of 1 to ${String(DELEGATE_PROMPT_MAX)}.`,
  BAD_BUDGET: `The budget is more than 0 and at most $${String(DELEGATE_BUDGET_MAX)}.`,
};

/** Written for the bot that called the tool. */
export class DelegateError extends Error {
  constructor(readonly code: DelegateErrorCode) {
    super(MESSAGES[code]);
    this.name = 'DelegateError';
  }
}

export interface DelegatorOptions {
  readonly db: DatabaseSync;
  readonly threads: Pick<ThreadStore, 'create' | 'choice'>;
  readonly orchestrator: Pick<Orchestrator, 'send' | 'cancelThread'>;
  readonly maxParallel?: number;
  /** How often the shared budget is checked while helpers run. */
  readonly pollMs?: number;
  readonly now?: () => Date;
  readonly newId?: () => string;
}

interface Started {
  readonly threadId: string;
  runId: string | null;
}

const exact = (usd: number): number => Math.round(usd * 1e9) / 1e9;

/** Trims and checks the parts, or throws BAD_TASKS. */
export function readTasks(input: unknown): DelegateTask[] {
  if (!Array.isArray(input) || input.length < 1 || input.length > DELEGATE_TASKS_MAX) throw new DelegateError('BAD_TASKS');
  return input.map((raw: unknown) => {
    if (typeof raw !== 'object' || raw === null) throw new DelegateError('BAD_TASKS');
    const { title, prompt } = raw as Record<string, unknown>;
    if (typeof title !== 'string' || typeof prompt !== 'string') throw new DelegateError('BAD_TASKS');
    const t = title.trim();
    const p = prompt.trim();
    if (t.length < 1 || t.length > DELEGATE_TITLE_MAX || p.length < 1 || p.length > DELEGATE_PROMPT_MAX) throw new DelegateError('BAD_TASKS');
    // A title names a chat: no line breaks or control characters.
    if (/\p{Cc}/u.test(t)) throw new DelegateError('BAD_TASKS');
    return { title: t, prompt: p };
  });
}

export function readBudget(input: unknown): number {
  if (typeof input !== 'number' || !Number.isFinite(input) || input <= 0 || input > DELEGATE_BUDGET_MAX) throw new DelegateError('BAD_BUDGET');
  return input;
}

export class Delegator {
  readonly #db: DatabaseSync;
  readonly #threads: DelegatorOptions['threads'];
  readonly #orchestrator: DelegatorOptions['orchestrator'];
  readonly #maxParallel: number;
  readonly #pollMs: number;
  readonly #now: () => Date;
  readonly #newId: () => string;
  readonly #runCost: StatementSync;

  constructor(options: DelegatorOptions) {
    this.#db = options.db;
    this.#threads = options.threads;
    this.#orchestrator = options.orchestrator;
    this.#maxParallel = Math.max(1, Math.min(options.maxParallel ?? DELEGATE_PARALLEL, DELEGATE_PARALLEL));
    this.#pollMs = options.pollMs ?? 500;
    this.#now = options.now ?? (() => new Date());
    this.#newId = options.newId ?? randomUUID;
    this.#runCost = this.#db.prepare(RUN_COST_SQL);
  }

  /** True for a helper's own chat. */
  isHelper(threadId: string): boolean {
    return this.#db.prepare('SELECT 1 FROM delegate_task WHERE child_thread_id = ?').get(threadId) !== undefined;
  }

  /** Whether a thread may delegate: a chat that exists, is not a room's and is not a helper's. */
  check(threadId: string): DelegateErrorCode | null {
    const row = this.#db.prepare('SELECT room_id FROM thread WHERE id = ?').get(threadId) as { room_id: string | null } | undefined;
    if (row === undefined) return 'NO_THREAD';
    if (row.room_id !== null) return 'IN_ROOM';
    if (this.isHelper(threadId)) return 'NESTED';
    return null;
  }

  async run(input: { threadId: string; tasks: readonly DelegateTask[]; budgetUsd: number; signal?: AbortSignal }): Promise<DelegateResult> {
    const refused = this.check(input.threadId);
    if (refused !== null) throw new DelegateError(refused);
    const tasks = readTasks(input.tasks);
    const budgetUsd = readBudget(input.budgetUsd);
    const parent = this.#db.prepare('SELECT title, bot_id FROM thread WHERE id = ?').get(input.threadId) as {
      title: string;
      bot_id: string | null;
    };
    const choice = this.#threads.choice(input.threadId) ?? {};

    const outcomes: (DelegateOutcome | undefined)[] = tasks.map(() => undefined);
    const started: Started[] = [];
    const running = new Set<Started>();
    let stop: 'budget' | 'cancelled' | null = null;

    const spent = (): number =>
      exact(started.reduce((sum, s) => sum + (s.runId === null ? 0 : runCostFrom(this.#runCost, s.runId)), 0));
    const halt = (why: 'budget' | 'cancelled'): void => {
      if (stop !== null) return;
      stop = why;
      for (const s of running) this.#orchestrator.cancelThread(s.threadId);
    };
    const onAbort = (): void => halt('cancelled');
    if (input.signal?.aborted) halt('cancelled');
    input.signal?.addEventListener('abort', onAbort, { once: true });
    const watch = setInterval(() => {
      if (running.size > 0 && spent() >= budgetUsd) halt('budget');
    }, this.#pollMs);

    let next = 0;
    const worker = async (): Promise<void> => {
      for (;;) {
        const index = next++;
        const task = tasks[index];
        if (task === undefined) return;
        if (stop === null && spent() >= budgetUsd) halt('budget');
        if (stop !== null) {
          outcomes[index] = { title: task.title, status: stop, reply: notStarted(stop), costUsd: 0, threadId: null };
          continue;
        }
        outcomes[index] = await this.#one(input.threadId, parent, choice, task, started, running, () => stop);
        if (spent() >= budgetUsd) halt('budget');
      }
    };
    try {
      await Promise.all(Array.from({ length: Math.min(this.#maxParallel, tasks.length) }, () => worker()));
    } finally {
      clearInterval(watch);
      input.signal?.removeEventListener('abort', onAbort);
    }
    const done = outcomes.map((o, i) => o ?? { title: tasks[i]?.title ?? '', status: 'error' as const, reply: 'The part did not run.', costUsd: 0, threadId: null });
    return { tasks: done, spentUsd: spent(), budgetUsd };
  }

  async #one(
    parentId: string,
    parent: { title: string; bot_id: string | null },
    choice: NonNullable<ReturnType<ThreadStore['choice']>>,
    task: DelegateTask,
    started: Started[],
    running: Set<Started>,
    stopped: () => 'budget' | 'cancelled' | null,
  ): Promise<DelegateOutcome> {
    const child = this.#threads.create({
      title: helperTitle(task.title, parent.title),
      ...(parent.bot_id !== null && { botId: parent.bot_id }),
      ...(choice.mode !== undefined && { mode: choice.mode }),
      ...(choice.model !== undefined && { model: choice.model }),
    });
    const id = this.#newId();
    const at = this.#now().toISOString();
    // P11-B11: the run that asked is the parent chat's run still going (a chat runs one turn at a time).
    const asking = this.#db
      .prepare("SELECT id FROM run WHERE thread_id = ? AND status = 'running' ORDER BY started_at DESC, rowid DESC LIMIT 1")
      .get(parentId) as { id: string } | undefined;
    this.#db
      .prepare(
        "INSERT INTO delegate_task (id, parent_thread_id, child_thread_id, run_id, parent_run_id, title, status, created_at, updated_at) VALUES (?, ?, ?, NULL, ?, ?, 'running', ?, ?)",
      )
      .run(id, parentId, child.id, asking?.id ?? null, task.title, at, at);
    const entry: Started = { threadId: child.id, runId: null };
    started.push(entry);
    const finish = (status: DelegateStatus, reply: string): DelegateOutcome => {
      running.delete(entry);
      this.#db
        .prepare('UPDATE delegate_task SET status = ?, updated_at = ? WHERE id = ?')
        .run(status, this.#now().toISOString(), id);
      const costUsd = entry.runId === null ? 0 : runCostFrom(this.#runCost, entry.runId);
      return { title: task.title, status, reply, costUsd, threadId: child.id };
    };

    let run;
    try {
      run = this.#orchestrator.send({ threadId: child.id, text: task.prompt });
    } catch (error) {
      if (error instanceof BotBudgetReachedError || error instanceof SpendingCapReachedError) {
        return finish('budget', 'A spending limit stopped this part before it started.');
      }
      return finish('error', 'This part could not start.');
    }
    entry.runId = run.runId;
    running.add(entry);
    this.#db.prepare('UPDATE delegate_task SET run_id = ? WHERE id = ?').run(run.runId, id);
    // A stop that came while this part was starting reaches it too.
    if (stopped() !== null) this.#orchestrator.cancelThread(child.id);
    let outcome: RunOutcome;
    try {
      outcome = await run.done;
    } catch {
      outcome = 'error';
    }
    const reply = this.#reply(run.runId);
    const stopRow = this.#db.prepare('SELECT stopped_by FROM run WHERE id = ?').get(run.runId) as { stopped_by: string | null } | undefined;
    if (stopRow?.stopped_by === 'budget' || stopRow?.stopped_by === 'cap') return finish('budget', reply || 'A spending limit stopped this part.');
    if (outcome === 'done') return finish('done', reply);
    if (outcome === 'cancelled') {
      const why = stopped();
      if (why === 'budget') return finish('budget', reply || 'The helpers reached their budget, so this part was stopped.');
      return finish('cancelled', reply || 'This part was stopped.');
    }
    return finish('error', reply || 'This part failed.');
  }

  #reply(runId: string): string {
    const text = (
      this.#db
        .prepare("SELECT text FROM message WHERE run_id = ? AND role = 'assistant' ORDER BY created_at, rowid")
        .all(runId) as { text: string }[]
    )
      .map((r) => r.text)
      .join('\n')
      .trim();
    return text.length > DELEGATE_REPLY_MAX ? `${text.slice(0, DELEGATE_REPLY_MAX)}…` : text;
  }
}

function notStarted(why: 'budget' | 'cancelled'): string {
  return why === 'budget' ? 'Not started: the helpers reached their budget.' : 'Not started: the work was stopped.';
}

/** "<part> (for <chat>)", cut to fit a thread title. */
export function helperTitle(task: string, parent: string): string {
  const full = `${task} (for ${parent})`;
  return full.length <= THREAD_TITLE_MAX ? full : `${full.slice(0, THREAD_TITLE_MAX - 2)}…)`;
}
