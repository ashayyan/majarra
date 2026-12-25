import { randomUUID } from 'node:crypto';
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import {
  CHAT_MODES,
  HELPERS_DEPTH_MAX,
  HELPERS_PARALLEL_DEFAULT,
  HELPERS_PARALLEL_MAX,
  HELPERS_PER_TASK_MAX,
  THREAD_TITLE_MAX,
  helperLimitsOf,
  type ChatMode,
  type HelperLimits,
  type PolicyLevel,
  type TeamEffort,
} from '@majarra/shared';
import { BotBudgetReachedError, RUN_COST_SQL, runCostFrom } from '../ledger/bot-budget.js';
import { SpendingCapReachedError } from '../ledger/spending-caps.js';
import { MachineStore } from '../machines/machine-store.js';
import { EngineNeedsYouError, type Orchestrator, type RunOutcome } from '../orchestrator/orchestrator.js';
import { resolveApprovalLevel, resolveChatMode } from '../policy/approval-policy.js';
import { botNameKey, type BotStore } from '../store/bots.js';
import type { ThreadStore } from '../store/threads.js';
import { ChatFamily } from './family.js';
import { lowerLevel } from './handoff.js';

/**
 * P8-B5: a bot hands separate parts of its work to helpers that run at the same time.
 *
 * Each part runs in a child thread of its own with the same bot as the thread that asked, so a
 * helper has that bot's role, model, tools and approval level and never more. A chat's own mode,
 * engine, model and effort go to its helpers too, and they run on its machine. Every helper turn goes through the orchestrator,
 * so approvals, the bot's daily budget, the spending caps and the audit log hold as usual.
 *
 * Agents (owner, 2026-12-19): no fixed cap of 6 any more. Each chat sets how many parts one call
 * may hand out (default 16, at most 50) and how many run at once (default 3, at most 8); a
 * helper's own call keeps its top chat's limits. A part can name another bot to do it; that
 * helper starts at the lower of the asking chat's level and that bot's own, like a handoff.
 *
 * - At most the chat's `parallel` helpers run at once; up to its `perTask` parts per call.
 * - An optional budget for the whole call (a paid API key): no part starts once the helpers,
 *   their own helpers included, reached it, and when they reach it mid-run every running helper
 *   is stopped. Without one, only the bot's budget, the spending caps and plan limits apply.
 * - A helper may split its part once more (HELPERS_DEPTH_MAX 2); a helper's helper never
 *   delegates. A room's chat cannot delegate (no single bot asked).
 * - Cancelling the call (the asking run was stopped) stops every helper.
 * - The result is structured: per part its status, its reply (cut to DELEGATE_REPLY_MAX) and cost.
 */

/** The default number of helpers at once; a chat may set up to HELPERS_PARALLEL_MAX. */
export const DELEGATE_PARALLEL = HELPERS_PARALLEL_DEFAULT;
/** The most parts any one call may hand out; a chat's own limit is usually lower. */
export const DELEGATE_TASKS_MAX = HELPERS_PER_TASK_MAX;
export const DELEGATE_TITLE_MAX = 80;
export const DELEGATE_PROMPT_MAX = 4_000;
export const DELEGATE_REPLY_MAX = 4_000;
/** The most one call may let its helpers spend together, in USD. */
export const DELEGATE_BUDGET_MAX = 20;
/** Longest bot name a part may give. */
export const DELEGATE_BOT_NAME_MAX = 80;

export type DelegateStatus = 'done' | 'error' | 'cancelled' | 'budget';

export interface DelegateTask {
  readonly title: string;
  readonly prompt: string;
  /** Agents (2026-12-19): another bot to do this part, by name; absent: the asking bot itself. */
  readonly bot?: string;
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
  /** Null when the call set no budget (a subscription's plan limits apply instead). */
  readonly budgetUsd: number | null;
}

export type DelegateErrorCode = 'NO_THREAD' | 'IN_ROOM' | 'NESTED' | 'BAD_TASKS' | 'BAD_BUDGET' | 'TOO_MANY' | 'NO_BOT';

const MESSAGES: Readonly<Record<Exclude<DelegateErrorCode, 'TOO_MANY'>, string>> = {
  NO_THREAD: 'Delegating works only from a chat.',
  IN_ROOM: "A room's chat cannot hand work to helpers yet. Ask in a bot's own chat.",
  NESTED: "A helper's helper cannot hand its part on to more helpers. Do the part yourself.",
  BAD_TASKS: `Give 1 to ${String(DELEGATE_TASKS_MAX)} parts, each with a title of 1 to ${String(DELEGATE_TITLE_MAX)} characters and a prompt of 1 to ${String(DELEGATE_PROMPT_MAX)}, and optionally a bot's name.`,
  BAD_BUDGET: `The budget is more than 0 and at most $${String(DELEGATE_BUDGET_MAX)}, or left out.`,
  NO_BOT: 'A part names a bot that does not exist (or more than one has that name). Use a name this tool lists, or leave bot out to do it as yourself.',
};

/** Written for the bot that called the tool. */
export class DelegateError extends Error {
  constructor(
    readonly code: DelegateErrorCode,
    /** For TOO_MANY: how many parts this chat allows in one call. */
    readonly limit?: number,
  ) {
    super(
      code === 'TOO_MANY'
        ? `This chat lets one call hand out at most ${String(limit ?? 0)} parts. Group the work into fewer parts, or do some yourself.`
        : MESSAGES[code],
    );
    this.name = 'DelegateError';
  }
}

export interface DelegatorOptions {
  readonly db: DatabaseSync;
  readonly threads: Pick<ThreadStore, 'create' | 'choice'>;
  readonly orchestrator: Pick<Orchestrator, 'send' | 'cancelThread' | 'whileBusy'>;
  /** Agents (2026-12-19): lets a part name another bot. Absent: every part is the asking bot's. */
  readonly bots?: Pick<BotStore, 'list' | 'get'>;
  /** A ceiling under the chat's own setting (tests); never above HELPERS_PARALLEL_MAX. */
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
    const { title, prompt, bot } = raw as Record<string, unknown>;
    if (typeof title !== 'string' || typeof prompt !== 'string') throw new DelegateError('BAD_TASKS');
    const t = title.trim();
    const p = prompt.trim();
    if (t.length < 1 || t.length > DELEGATE_TITLE_MAX || p.length < 1 || p.length > DELEGATE_PROMPT_MAX) throw new DelegateError('BAD_TASKS');
    // A title names a chat and a name names a bot: no line breaks or control characters.
    if (/\p{Cc}/u.test(t)) throw new DelegateError('BAD_TASKS');
    if (bot === undefined || bot === null) return { title: t, prompt: p };
    if (typeof bot !== 'string') throw new DelegateError('BAD_TASKS');
    const b = bot.trim();
    if (b.length === 0) return { title: t, prompt: p };
    if (b.length > DELEGATE_BOT_NAME_MAX || /\p{Cc}/u.test(b)) throw new DelegateError('BAD_TASKS');
    return { title: t, prompt: p, bot: b };
  });
}

/** A call's budget in USD, or null when it sets none. */
export function readBudget(input: unknown): number | null {
  if (input === undefined || input === null) return null;
  if (typeof input !== 'number' || !Number.isFinite(input) || input <= 0 || input > DELEGATE_BUDGET_MAX) throw new DelegateError('BAD_BUDGET');
  return input;
}

/** The run a helper's chat was started for. */
const HELPER_RUN_SQL = 'SELECT run_id AS run FROM delegate_task WHERE child_thread_id = ? AND run_id IS NOT NULL';

/** What a part's helper is: which bot, and the mode, engine, model and effort its chat starts with. */
interface HelperSeat {
  readonly botId: string | null;
  readonly mode?: ChatMode;
  readonly model?: string;
  readonly engine?: string;
  readonly effort?: TeamEffort;
}

export class Delegator {
  readonly #db: DatabaseSync;
  readonly #threads: DelegatorOptions['threads'];
  readonly #orchestrator: DelegatorOptions['orchestrator'];
  readonly #bots: DelegatorOptions['bots'];
  readonly #maxParallel: number;
  readonly #pollMs: number;
  readonly #now: () => Date;
  readonly #newId: () => string;
  readonly #runCost: StatementSync;
  readonly #family: ChatFamily;
  readonly #machines: MachineStore;

  constructor(options: DelegatorOptions) {
    this.#db = options.db;
    this.#threads = options.threads;
    this.#orchestrator = options.orchestrator;
    this.#bots = options.bots;
    this.#maxParallel = Math.max(1, Math.min(options.maxParallel ?? HELPERS_PARALLEL_MAX, HELPERS_PARALLEL_MAX));
    this.#pollMs = options.pollMs ?? 500;
    this.#now = options.now ?? (() => new Date());
    this.#newId = options.newId ?? randomUUID;
    this.#runCost = this.#db.prepare(RUN_COST_SQL);
    this.#family = new ChatFamily(this.#db);
    this.#machines = new MachineStore(this.#db, this.#now);
  }

  /** 0 for a person's chat or a team role's, 1 for its helper, 2 for a helper's helper. */
  depth(threadId: string): number {
    return this.#family.helperDepth(threadId);
  }

  /** The chat's helper limits; a helper's or a role's chat has its top chat's. */
  limits(threadId: string): HelperLimits {
    const top = this.#family.topChat(threadId);
    const row = this.#db.prepare('SELECT helpers_per_task AS per, helpers_parallel AS par FROM thread WHERE id = ?').get(top) as
      | { per: number | null; par: number | null }
      | undefined;
    return helperLimitsOf(row?.per, row?.par);
  }

  /** Sets a person's chat's helper limits; null goes back to the defaults. */
  setLimits(threadId: string, limits: HelperLimits | null): HelperLimits {
    const refused = this.check(threadId);
    if (refused === 'NO_THREAD' || refused === 'IN_ROOM') throw new DelegateError(refused);
    if (!this.#family.isTop(threadId)) throw new DelegateError('NESTED');
    const clean = limits === null ? null : helperLimitsOf(limits.perTask, limits.parallel);
    this.#db
      .prepare('UPDATE thread SET helpers_per_task = ?, helpers_parallel = ? WHERE id = ?')
      .run(clean?.perTask ?? null, clean?.parallel ?? null, threadId);
    return this.limits(threadId);
  }

  /**
   * Whether a thread may delegate: a chat that exists, is not a room's, and is not a helper's
   * helper (depth HELPERS_DEPTH_MAX).
   */
  check(threadId: string): DelegateErrorCode | null {
    const row = this.#db.prepare('SELECT room_id FROM thread WHERE id = ? AND deleted_at IS NULL').get(threadId) as { room_id: string | null } | undefined;
    if (row === undefined) return 'NO_THREAD';
    if (row.room_id !== null) return 'IN_ROOM';
    if (this.depth(threadId) >= HELPERS_DEPTH_MAX) return 'NESTED';
    return null;
  }

  /** The other bots a part may name, for the tool's description. */
  botNames(threadId: string): string[] {
    if (this.#bots === undefined) return [];
    const own = (this.#db.prepare('SELECT bot_id FROM thread WHERE id = ?').get(threadId) as { bot_id: string | null } | undefined)?.bot_id;
    try {
      return this.#bots
        .list()
        .filter((b) => b.id !== own)
        .map((b) => b.name)
        .slice(0, 20);
    } catch {
      return [];
    }
  }

  /** The asking chat's level, as the orchestrator would start its run (outside a room). */
  #askingLevel(threadId: string, botId: string | null): PolicyLevel {
    try {
      const chosen = this.#threads.choice(threadId)?.mode;
      if (chosen !== undefined) return resolveChatMode(chosen);
      const bot = botId === null || this.#bots === undefined ? null : this.#bots.get(botId);
      return bot ? resolveApprovalLevel(bot.approvalLevel) : 'ask_risky';
    } catch {
      return 'ask_always';
    }
  }

  /**
   * Who does each part. The asking bot keeps the chat's own mode, engine, model and effort. Another
   * bot named by the part starts at the lower of the asking chat's level and its own, so a helper never has
   * more access than the chat that asked.
   */
  #seats(threadId: string, parentBot: string | null, tasks: readonly DelegateTask[]): HelperSeat[] {
    const choice = this.#threads.choice(threadId) ?? {};
    const same: HelperSeat = {
      botId: parentBot,
      ...(choice.mode !== undefined && { mode: choice.mode }),
      ...(choice.model !== undefined && { model: choice.model }),
      ...(choice.engine !== undefined && { engine: choice.engine }),
      ...(choice.effort !== undefined && { effort: choice.effort }),
    };
    if (!tasks.some((t) => t.bot !== undefined)) return tasks.map(() => same);
    const live = this.#bots?.list() ?? [];
    const asking = this.#askingLevel(threadId, parentBot);
    return tasks.map((task) => {
      if (task.bot === undefined) return same;
      const key = botNameKey(task.bot);
      const matches = live.filter((b) => botNameKey(b.name) === key);
      if (matches.length !== 1) throw new DelegateError('NO_BOT');
      const [to] = matches as [(typeof matches)[number]];
      if (to.id === parentBot) return same;
      const own = resolveApprovalLevel(to.approvalLevel);
      const level = lowerLevel(asking, own);
      const mode: ChatMode | undefined =
        level === own ? undefined : (CHAT_MODES as readonly string[]).includes(level) ? (level as ChatMode) : 'ask_always';
      return { botId: to.id, ...(mode !== undefined && { mode }) };
    });
  }

  async run(input: { threadId: string; tasks: readonly DelegateTask[]; budgetUsd?: number | null; signal?: AbortSignal }): Promise<DelegateResult> {
    const refused = this.check(input.threadId);
    if (refused !== null) throw new DelegateError(refused);
    const tasks = readTasks(input.tasks);
    const budgetUsd = readBudget(input.budgetUsd);
    const limits = this.limits(input.threadId);
    if (tasks.length > limits.perTask) throw new DelegateError('TOO_MANY', limits.perTask);
    const parent = this.#db.prepare('SELECT title, bot_id FROM thread WHERE id = ?').get(input.threadId) as {
      title: string;
      bot_id: string | null;
    };
    const seats = this.#seats(input.threadId, parent.bot_id, tasks);
    const parallel = Math.min(limits.parallel, this.#maxParallel);

    const outcomes: (DelegateOutcome | undefined)[] = tasks.map(() => undefined);
    const started: Started[] = [];
    const running = new Set<Started>();
    let stop: 'budget' | 'cancelled' | null = null;

    const helperRun = this.#db.prepare(HELPER_RUN_SQL);
    const nestedCost = (threadId: string): number => {
      const own = helperRun.get(threadId) as { run: string } | undefined;
      return own === undefined ? 0 : runCostFrom(this.#runCost, own.run);
    };
    // A helper's cost includes its own helpers', so a split part stays inside the call's budget.
    const spent = (): number =>
      exact(
        started.reduce((sum, s) => {
          if (s.runId === null) return sum;
          const nested = this.#family.descendants(s.threadId, { handoffs: false }).reduce((n, m) => n + nestedCost(m.threadId), 0);
          return sum + runCostFrom(this.#runCost, s.runId) + nested;
        }, 0),
      );
    const over = (): boolean => budgetUsd !== null && spent() >= budgetUsd;
    const halt = (why: 'budget' | 'cancelled'): void => {
      if (stop !== null) return;
      stop = why;
      for (const s of running) this.#orchestrator.cancelThread(s.threadId);
    };
    const onAbort = (): void => halt('cancelled');
    if (input.signal?.aborted) halt('cancelled');
    input.signal?.addEventListener('abort', onAbort, { once: true });
    // The helpers work for the chat's own message, so they end with it, also before the engine's process is gone.
    const asking = this.#orchestrator.whileBusy(input.threadId);
    if (asking?.aborted) halt('cancelled');
    asking?.addEventListener('abort', onAbort, { once: true });
    const watch = setInterval(() => {
      if (running.size > 0 && over()) halt('budget');
    }, this.#pollMs);

    let next = 0;
    const worker = async (): Promise<void> => {
      for (;;) {
        const index = next++;
        const task = tasks[index];
        if (task === undefined) return;
        if (stop === null && over()) halt('budget');
        if (stop !== null) {
          outcomes[index] = { title: task.title, status: stop, reply: notStarted(stop), costUsd: 0, threadId: null };
          continue;
        }
        const seat = seats[index] ?? { botId: parent.bot_id };
        outcomes[index] = await this.#one(input.threadId, parent, seat, task, started, running, () => stop);
        if (over()) halt('budget');
      }
    };
    try {
      await Promise.all(Array.from({ length: Math.min(parallel, tasks.length) }, () => worker()));
    } finally {
      clearInterval(watch);
      input.signal?.removeEventListener('abort', onAbort);
      asking?.removeEventListener('abort', onAbort);
    }
    const done = outcomes.map((o, i) => o ?? { title: tasks[i]?.title ?? '', status: 'error' as const, reply: 'The part did not run.', costUsd: 0, threadId: null });
    return { tasks: done, spentUsd: spent(), budgetUsd };
  }

  async #one(
    parentId: string,
    parent: { title: string },
    seat: HelperSeat,
    task: DelegateTask,
    started: Started[],
    running: Set<Started>,
    stopped: () => 'budget' | 'cancelled' | null,
  ): Promise<DelegateOutcome> {
    const child = this.#threads.create({
      title: helperTitle(task.title, parent.title),
      ...(seat.botId !== null && { botId: seat.botId }),
      ...(seat.mode !== undefined && { mode: seat.mode }),
      ...(seat.model !== undefined && { model: seat.model }),
      ...(seat.engine !== undefined && { engine: seat.engine }),
      ...(seat.effort !== undefined && { effort: seat.effort }),
    });
    this.#machines.inheritMachine(parentId, child.id);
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
      if (error instanceof EngineNeedsYouError) return finish('error', 'This part could not start: nobody is at the computer now, and its plan needs somebody there. Do it yourself, or leave it for the person.');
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
