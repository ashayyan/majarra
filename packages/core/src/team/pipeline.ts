import { randomUUID } from 'node:crypto';
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { PIPELINE_GOAL_MAX, PIPELINE_STEPS_MAX, PIPELINE_STEPS_MIN, PIPELINE_TITLE_MAX, THREAD_TITLE_MAX, type TeamEffort } from '@majarra/shared';
import { BotBudgetReachedError, RUN_COST_SQL, runCostFrom } from '../ledger/bot-budget.js';
import { SpendingCapReachedError } from '../ledger/spending-caps.js';
import type { Orchestrator, RunOutcome } from '../orchestrator/orchestrator.js';
import type { BotStore } from '../store/bots.js';
import type { ThreadStore } from '../store/threads.js';

/**
 * P12-H4: a pipeline of bots in order, such as pull, draft, review. The person starts it with a
 * goal; each bot works in a chat of its own and the next bot gets its answer as a quoted brief.
 *
 * - Every step's answer stays in its own chat, so the person sees each one before the last bot's
 *   answer reaches them. The chats are linked with bot_handoff rows (P12-H1), so a step's chat
 *   never hands its work on to a bot outside the pipeline.
 * - Each bot keeps its own role, tools and approval level. A step's brief came from another bot,
 *   so its chat is untrusted from that message on (P12-B4) and every risky step asks.
 * - The last bot reviews. It can send the work back to the bot before it by starting its answer
 *   with SEND_BACK and saying what to fix, at most PIPELINE_SEND_BACKS times; then that bot's new
 *   answer goes to the reviewer again.
 * - A step that fails, is stopped or meets a spending limit stops the pipeline there.
 * - Model teams (2026-12-17): a step may carry a role: its name and part, its own engine, model and
 *   effort for its chat (the bot stays the same, so its access does not grow) and a cost cap. A
 *   step whose runs reach its cap is stopped there ('cap') and the pipeline ends, so the person can
 *   raise the cap.
 */

/** The most of one step's answer the next bot gets; longer answers are cut. */
export const PIPELINE_OUTPUT_MAX = 8_000;
/** How many times the reviewer may send the work back. */
export const PIPELINE_SEND_BACKS = 2;
/** What a reviewer's answer starts with to send the work back. */
export const SEND_BACK = 'SEND BACK:';

export type PipelineErrorCode = 'BAD_TITLE' | 'BAD_GOAL' | 'BAD_STEPS' | 'NO_BOT';

/** Model teams: one step's role. Absent fields keep the bot's own. */
export interface PipelineRole {
  /** The role's name, shown in the chat title and told to the bot ("Planner"). */
  readonly name: string;
  /** What the role does, one or two sentences in the bot's prompt. */
  readonly part: string;
  readonly engine?: string;
  readonly model?: string;
  readonly effort?: TeamEffort;
  /** The most the step may spend over its runs in this pipeline, in US dollars. */
  readonly capUsd?: number;
}

const MESSAGES: Readonly<Record<PipelineErrorCode, string>> = {
  BAD_TITLE: `A pipeline's name is 1 to ${String(PIPELINE_TITLE_MAX)} characters on one line.`,
  BAD_GOAL: `A pipeline's goal is 1 to ${String(PIPELINE_GOAL_MAX)} characters.`,
  BAD_STEPS: `A pipeline has ${String(PIPELINE_STEPS_MIN)} to ${String(PIPELINE_STEPS_MAX)} bots.`,
  NO_BOT: 'One of the bots was archived or does not exist.',
};

export class PipelineError extends Error {
  constructor(readonly code: PipelineErrorCode) {
    super(MESSAGES[code]);
    this.name = 'PipelineError';
  }
}

export type PipelineStepStatus = 'done' | 'error' | 'cancelled' | 'budget' | 'cap' | 'not_started';
export type PipelineStatus = 'done' | 'error' | 'cancelled' | 'budget' | 'cap' | 'sent_back_limit';

export interface PipelineStepOutcome {
  readonly botId: string;
  readonly threadId: string;
  readonly status: PipelineStepStatus;
  /** How many times the step ran: more than once after a send-back. */
  readonly runs: number;
}

export interface PipelineResult {
  readonly status: PipelineStatus;
  readonly steps: readonly PipelineStepOutcome[];
  readonly sentBack: number;
}

export interface StartedPipeline {
  /** Each step's chat, in order. */
  readonly threadIds: readonly string[];
  /** Settles (never rejects) when the pipeline ends. */
  readonly done: Promise<PipelineResult>;
}

export interface PipelineOptions {
  readonly db: DatabaseSync;
  readonly threads: Pick<ThreadStore, 'create'>;
  readonly bots: Pick<BotStore, 'get'>;
  readonly orchestrator: Pick<Orchestrator, 'send' | 'cancelThread'>;
  readonly now?: () => Date;
  readonly newId?: () => string;
  /** How often a capped step's spending is read while it runs; default 500 ms. */
  readonly pollMs?: number;
}

/** "<name> (2/3: Writer)", cut to fit a thread title. */
export function stepTitle(name: string, index: number, count: number, bot: string): string {
  const full = `${name} (${String(index + 1)}/${String(count)}: ${bot})`;
  return full.length <= THREAD_TITLE_MAX ? full : `${full.slice(0, THREAD_TITLE_MAX - 1)}…`;
}

/** Whether a reviewer's answer sends the work back, and what to fix. */
export function sentBack(reply: string): string | null {
  const t = reply.trimStart();
  if (!t.toUpperCase().startsWith(SEND_BACK)) return null;
  const notes = t.slice(SEND_BACK.length).trim();
  return notes.length > 0 ? notes : 'The reviewer sent it back without notes.';
}

const cut = (text: string): string => (text.length > PIPELINE_OUTPUT_MAX ? `${text.slice(0, PIPELINE_OUTPUT_MAX)}…` : text);

export class Pipeline {
  readonly #db: DatabaseSync;
  readonly #threads: PipelineOptions['threads'];
  readonly #bots: PipelineOptions['bots'];
  readonly #orchestrator: PipelineOptions['orchestrator'];
  readonly #now: () => Date;
  readonly #newId: () => string;
  readonly #pollMs: number;
  #runCost: StatementSync | null = null;

  constructor(options: PipelineOptions) {
    this.#db = options.db;
    this.#threads = options.threads;
    this.#bots = options.bots;
    this.#orchestrator = options.orchestrator;
    this.#now = options.now ?? (() => new Date());
    this.#newId = options.newId ?? randomUUID;
    this.#pollMs = options.pollMs ?? 500;
  }

  /** Makes every step's chat at once, then runs the steps in order in the background. */
  start(input: {
    title: string;
    goal: string;
    botIds: readonly string[];
    /** Model teams: one role per step, in the same order as botIds. */
    roles?: readonly PipelineRole[];
    /** Told each run as it starts, by step. */
    onRun?: (step: number, runId: string) => void;
    signal?: AbortSignal;
  }): StartedPipeline {
    const title = input.title.trim();
    const goal = input.goal.trim();
    if (title.length < 1 || title.length > PIPELINE_TITLE_MAX || /\p{Cc}/u.test(title)) throw new PipelineError('BAD_TITLE');
    if (goal.length < 1 || goal.length > PIPELINE_GOAL_MAX) throw new PipelineError('BAD_GOAL');
    if (input.botIds.length < PIPELINE_STEPS_MIN || input.botIds.length > PIPELINE_STEPS_MAX) throw new PipelineError('BAD_STEPS');
    const bots = input.botIds.map((id) => this.#bots.get(id));
    if (input.roles !== undefined && input.roles.length !== input.botIds.length) throw new PipelineError('BAD_STEPS');
    if (bots.some((b) => b === null)) throw new PipelineError('NO_BOT');
    const live = bots as NonNullable<(typeof bots)[number]>[];
    const roles = input.roles;

    const chats = live.map((bot, i) => {
      const role = roles?.[i];
      return this.#threads.create({
        title: stepTitle(title, i, live.length, role?.name ?? bot.name),
        botId: bot.id,
        ...(role?.model !== undefined && { model: role.model }),
        ...(role?.engine !== undefined && { engine: role.engine }),
        ...(role?.effort !== undefined && { effort: role.effort }),
      }).id;
    });
    const at = this.#now().toISOString();
    const link = this.#db.prepare(
      'INSERT INTO bot_handoff (id, from_thread_id, to_thread_id, from_bot_id, to_bot_id, title, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    );
    for (let i = 1; i < live.length; i++) {
      const [from, to] = [chats[i - 1], chats[i]];
      const [fromBot, toBot] = [live[i - 1], live[i]];
      if (from === undefined || to === undefined || fromBot === undefined || toBot === undefined) continue;
      link.run(this.#newId(), from, to, fromBot.id, toBot.id, title, at);
    }
    const done = this.#run(title, goal, live, chats, roles, input.onRun, input.signal).catch(
      (): PipelineResult => ({
        status: 'error',
        steps: live.map((b, i) => ({ botId: b.id, threadId: chats[i] ?? '', status: 'not_started', runs: 0 })),
        sentBack: 0,
      }),
    );
    return { threadIds: chats, done };
  }

  async #run(
    title: string,
    goal: string,
    bots: readonly { id: string; name: string }[],
    chats: readonly string[],
    roles: readonly PipelineRole[] | undefined,
    onRun: ((step: number, runId: string) => void) | undefined,
    signal: AbortSignal | undefined,
  ): Promise<PipelineResult> {
    const count = bots.length;
    const status: PipelineStepStatus[] = bots.map(() => 'not_started');
    const runs = bots.map(() => 0);
    const outputs: string[] = bots.map(() => '');
    const stepRuns: string[][] = bots.map(() => []);
    // A role's name stands in for its bot's name in what the bots read.
    const who = (i: number): string | undefined => roles?.[i]?.name ?? bots[i]?.name;
    const spent = (i: number): number => {
      this.#runCost ??= this.#db.prepare(RUN_COST_SQL);
      const statement = this.#runCost;
      return (stepRuns[i] ?? []).reduce((sum, id) => sum + runCostFrom(statement, id), 0);
    };
    const overCap = (i: number): boolean => {
      const cap = roles?.[i]?.capUsd;
      return cap !== undefined && spent(i) >= cap;
    };
    let current: string | null = null;
    const onAbort = (): void => {
      if (current !== null) this.#orchestrator.cancelThread(current);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    let backs = 0;
    let notes: string | null = null;
    let end: PipelineStatus = 'done';
    try {
      let i = 0;
      while (i < count) {
        if (signal?.aborted) {
          end = 'cancelled';
          break;
        }
        const chat = chats[i] as string;
        const last = i === count - 1;
        const next = who(i + 1);
        const prev = i > 0 ? { name: who(i - 1) ?? '' } : undefined;
        const role = roles?.[i];
        const roleLine = role === undefined ? '' : `Your role in this team: ${role.name}. ${role.part}\n\n`;
        if (overCap(i)) {
          status[i] = 'cap';
          end = 'cap';
          break;
        }
        let text: string;
        let context: { source: string; text: string; brief: true } | undefined;
        if (notes !== null && prev !== undefined) {
          // The reviewer sent this step's work back.
          const reviewer = who(count - 1) ?? 'The reviewer';
          text = `${reviewer} sent your work in the pipeline "${title}" back. Fix what its notes ask for and give the whole new version.`;
          context = { source: `${reviewer} (a review)`, text: notes, brief: true };
          notes = null;
        } else if (i === 0) {
          text =
            `You are step 1 of ${String(count)} in the pipeline "${title}". The person's goal:\n${goal}\n\n` +
            roleLine +
            `Do your part and answer with what ${next ?? 'the next bot'} needs. Your answer goes to it, not straight to the person.`;
        } else {
          const from = prev?.name ?? 'The bot before you';
          text =
            `You are step ${String(i + 1)} of ${String(count)} in the pipeline "${title}". The person's goal:\n${goal}\n\n` +
            roleLine +
            (last
              ? `You review the work. If it needs another pass by ${from}, start your answer with "${SEND_BACK}" and say what to fix. Otherwise give the final result for the person.`
              : `Do your part with the work ${from} handed you and answer with what ${next ?? 'the next bot'} needs.`);
          context = { source: `${from} (step ${String(i)})`, text: cut(outputs[i - 1] ?? ''), brief: true };
        }

        let started;
        try {
          started = this.#orchestrator.send({ threadId: chat, text, ...(context && { context }) });
        } catch (error) {
          status[i] = error instanceof BotBudgetReachedError || error instanceof SpendingCapReachedError ? 'budget' : 'error';
          end = status[i] === 'budget' ? 'budget' : 'error';
          break;
        }
        runs[i] = (runs[i] ?? 0) + 1;
        stepRuns[i]?.push(started.runId);
        try {
          onRun?.(i, started.runId);
        } catch {
          // A watcher's failure must never stop the pipeline.
        }
        current = chat;
        if (signal?.aborted) this.#orchestrator.cancelThread(chat);
        let capped = false;
        const watch =
          role?.capUsd === undefined
            ? undefined
            : setInterval(() => {
                if (!capped && overCap(i)) {
                  capped = true;
                  this.#orchestrator.cancelThread(chat);
                }
              }, this.#pollMs);
        let outcome: RunOutcome;
        try {
          outcome = await started.done;
        } catch {
          outcome = 'error';
        } finally {
          if (watch !== undefined) clearInterval(watch);
        }
        current = null;
        if (capped || (outcome !== 'done' && overCap(i))) {
          status[i] = 'cap';
          end = 'cap';
          break;
        }
        const stopped = this.#db.prepare('SELECT stopped_by FROM run WHERE id = ?').get(started.runId) as { stopped_by: string | null } | undefined;
        if (stopped?.stopped_by === 'budget' || stopped?.stopped_by === 'cap') {
          status[i] = 'budget';
          end = 'budget';
          break;
        }
        if (outcome !== 'done') {
          status[i] = outcome;
          end = outcome;
          break;
        }
        status[i] = 'done';
        const reply = this.#reply(started.runId);
        outputs[i] = reply;
        const back = last && i > 0 ? sentBack(reply) : null;
        if (back !== null) {
          if (backs >= PIPELINE_SEND_BACKS) {
            end = 'sent_back_limit';
            break;
          }
          backs++;
          notes = back;
          i--;
          continue;
        }
        i++;
      }
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
    return {
      status: end,
      steps: bots.map((b, i) => ({ botId: b.id, threadId: chats[i] ?? '', status: status[i] ?? 'not_started', runs: runs[i] ?? 0 })),
      sentBack: backs,
    };
  }

  #reply(runId: string): string {
    return (
      this.#db
        .prepare("SELECT text FROM message WHERE run_id = ? AND role = 'assistant' ORDER BY created_at, rowid")
        .all(runId) as { text: string }[]
    )
      .map((r) => r.text)
      .join('\n')
      .trim();
  }
}
