import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { CHAT_MODES, POLICY_LEVELS, type ChatMode, type PolicyLevel } from '@majarra/shared';
import { BotBudgetReachedError } from '../ledger/bot-budget.js';
import { SpendingCapReachedError } from '../ledger/spending-caps.js';
import type { Orchestrator } from '../orchestrator/orchestrator.js';
import { resolveApprovalLevel, resolveChatMode } from '../policy/approval-policy.js';
import { botNameKey, type BotStore } from '../store/bots.js';
import type { ThreadStore } from '../store/threads.js';

/**
 * P12-H1: a bot hands a task to another bot with a structured brief.
 *
 * - The receiver works in a new chat of its own, with its own role, model and tools. Its chat
 *   starts at the lower of two approval levels: the asking chat's (its own mode, else its bot's)
 *   and the receiver's own. So it never gets more access than either side.
 * - The brief reaches the receiver quoted and marked as another bot's words, and its chat is
 *   untrusted from that message on (P12-B4), so a just_do_it receiver still asks for every
 *   risky step.
 * - The bot_handoff row ties the two chats, so both show the link. A handed chat never hands the
 *   task on again, a helper (P8-B5) never hands off, and a room's chat cannot hand off yet.
 * - It reads the same setting as bots bringing each other into a room (P12-H5): off, no handoff.
 * - Every turn goes through the orchestrator, so the receiver's budget, the spending caps and the
 *   audit log hold as usual. The asking bot does not wait for the answer.
 */

export const HANDOFF_TITLE_MAX = 80;
export const HANDOFF_GOAL_MAX = 4_000;
export const HANDOFF_DONE_MAX = 500;
export const HANDOFF_CONTEXT_MAX = 8_000;
export const HANDOFF_NAME_MAX = 80;
/** How many bot names the tool's description lists. */
export const HANDOFF_LISTED_MAX = 20;

export type HandoffErrorCode =
  | 'NO_THREAD'
  | 'IN_ROOM'
  | 'NESTED'
  | 'CHAINED'
  | 'OFF'
  | 'NO_BOT'
  | 'AMBIGUOUS'
  | 'SAME_BOT'
  | 'BAD_BRIEF'
  | 'BUDGET'
  | 'NOT_STARTED';

const MESSAGES: Readonly<Record<HandoffErrorCode, string>> = {
  NO_THREAD: 'Handing a task on works only from a chat.',
  IN_ROOM: "A room's chat cannot hand a task to another bot yet. Bring the bot in with an @mention instead.",
  NESTED: 'A helper cannot hand its part to another bot. Do the part yourself.',
  CHAINED: 'This task was handed to you, so you cannot hand it on again. Do it yourself, or tell the person what is missing.',
  OFF: 'The person turned off bots handing work to each other. Do the task yourself, or tell the person which bot could help.',
  NO_BOT: 'There is no bot with that name. Use one of the names this tool lists.',
  AMBIGUOUS: 'More than one bot has that name. Tell the person which bot could help instead.',
  SAME_BOT: 'That is you. Do the task yourself.',
  BAD_BRIEF: `Give a title of 1 to ${String(HANDOFF_TITLE_MAX)} characters on one line, a goal of 1 to ${String(HANDOFF_GOAL_MAX)}, and optionally doneWhen up to ${String(HANDOFF_DONE_MAX)} and context up to ${String(HANDOFF_CONTEXT_MAX)}.`,
  BUDGET: 'A spending limit stopped the other bot before it started. Tell the person.',
  NOT_STARTED: 'The other bot could not start. Tell the person.',
};

/** Written for the bot that called the tool. */
export class HandoffError extends Error {
  constructor(readonly code: HandoffErrorCode) {
    super(MESSAGES[code]);
    this.name = 'HandoffError';
  }
}

export interface HandoffBrief {
  readonly to: string;
  readonly title: string;
  readonly goal: string;
  readonly doneWhen?: string;
  readonly context?: string;
}

export interface HandoffResult {
  /** The receiver's new chat. */
  readonly threadId: string;
  readonly title: string;
  readonly botName: string;
  /** The level the receiver's chat starts at. */
  readonly level: PolicyLevel;
}

export interface HandoffOptions {
  readonly db: DatabaseSync;
  readonly threads: Pick<ThreadStore, 'create' | 'choice'>;
  readonly bots: Pick<BotStore, 'list' | 'get'>;
  readonly orchestrator: Pick<Orchestrator, 'send'>;
  /** The person's bot-to-bot setting (P12-H5). Absent: on. A failing source: off. */
  readonly botToBot?: () => boolean;
  readonly now?: () => Date;
  readonly newId?: () => string;
}

const oneLine = (value: string): boolean => !/\p{Cc}/u.test(value);

function text(value: unknown, max: number, optional: boolean): string | undefined {
  if (value === undefined && optional) return undefined;
  if (typeof value !== 'string') throw new HandoffError('BAD_BRIEF');
  const v = value.trim();
  if (v.length === 0 && optional) return undefined;
  if (v.length < 1 || v.length > max) throw new HandoffError('BAD_BRIEF');
  return v;
}

/** Trims and checks a brief, or throws BAD_BRIEF. */
export function readBrief(input: Readonly<Record<string, unknown>>): HandoffBrief {
  const to = text(input['to'], HANDOFF_NAME_MAX, false) ?? '';
  const title = text(input['title'], HANDOFF_TITLE_MAX, false) ?? '';
  const goal = text(input['goal'], HANDOFF_GOAL_MAX, false) ?? '';
  const doneWhen = text(input['doneWhen'], HANDOFF_DONE_MAX, true);
  const context = text(input['context'], HANDOFF_CONTEXT_MAX, true);
  // A title names a chat and a name names a bot: one line each.
  if (!oneLine(title) || !oneLine(to)) throw new HandoffError('BAD_BRIEF');
  return { to, title, goal, ...(doneWhen !== undefined && { doneWhen }), ...(context !== undefined && { context }) };
}

const RANK = (level: PolicyLevel): number => POLICY_LEVELS.indexOf(level);

/** The lower of two levels: the one that asks more. */
export function lowerLevel(a: PolicyLevel, b: PolicyLevel): PolicyLevel {
  return RANK(a) <= RANK(b) ? a : b;
}

/** The brief as the receiver reads it, quoted under the note (withUntrustedContext). */
export function briefText(brief: HandoffBrief): string {
  return [
    `Title: ${brief.title}`,
    `Goal: ${brief.goal}`,
    ...(brief.doneWhen !== undefined ? [`Done when: ${brief.doneWhen}`] : []),
    ...(brief.context !== undefined ? ['Notes:', brief.context] : []),
  ].join('\n');
}

export class Handoff {
  readonly #db: DatabaseSync;
  readonly #threads: HandoffOptions['threads'];
  readonly #bots: HandoffOptions['bots'];
  readonly #orchestrator: HandoffOptions['orchestrator'];
  readonly #botToBot: HandoffOptions['botToBot'];
  readonly #now: () => Date;
  readonly #newId: () => string;

  constructor(options: HandoffOptions) {
    this.#db = options.db;
    this.#threads = options.threads;
    this.#bots = options.bots;
    this.#orchestrator = options.orchestrator;
    this.#botToBot = options.botToBot;
    this.#now = options.now ?? (() => new Date());
    this.#newId = options.newId ?? randomUUID;
  }

  #on(): boolean {
    try {
      return this.#botToBot?.() ?? true;
    } catch {
      return false;
    }
  }

  /** True for a chat a handoff started. */
  isHanded(threadId: string): boolean {
    return this.#db.prepare('SELECT 1 FROM bot_handoff WHERE to_thread_id = ?').get(threadId) !== undefined;
  }

  /** Whether a thread may hand a task on. */
  check(threadId: string): HandoffErrorCode | null {
    const row = this.#db.prepare('SELECT room_id FROM thread WHERE id = ?').get(threadId) as { room_id: string | null } | undefined;
    if (row === undefined) return 'NO_THREAD';
    if (row.room_id !== null) return 'IN_ROOM';
    if (this.#db.prepare('SELECT 1 FROM delegate_task WHERE child_thread_id = ?').get(threadId) !== undefined) return 'NESTED';
    if (this.isHanded(threadId)) return 'CHAINED';
    if (!this.#on()) return 'OFF';
    return null;
  }

  /** The other live bots' names, for the tool's description. */
  names(threadId: string): string[] {
    const own = this.#botOf(threadId);
    return this.#bots
      .list()
      .filter((b) => b.id !== own)
      .map((b) => b.name)
      .slice(0, HANDOFF_LISTED_MAX);
  }

  #botOf(threadId: string): string | null {
    const row = this.#db.prepare('SELECT bot_id FROM thread WHERE id = ?').get(threadId) as { bot_id: string | null } | undefined;
    return row?.bot_id ?? null;
  }

  /** The asking chat's level, as the orchestrator would start its run (#levelFor, outside a room). */
  #askingLevel(threadId: string, botId: string | null): PolicyLevel {
    try {
      const chosen = this.#threads.choice(threadId)?.mode;
      if (chosen !== undefined) return resolveChatMode(chosen);
      const bot = botId === null ? null : this.#bots.get(botId);
      return bot ? resolveApprovalLevel(bot.approvalLevel) : 'ask_risky';
    } catch {
      return 'ask_always';
    }
  }

  run(input: { threadId: string; brief: HandoffBrief }): HandoffResult {
    const refused = this.check(input.threadId);
    if (refused !== null) throw new HandoffError(refused);
    const brief = readBrief({ ...input.brief });
    const parent = this.#db.prepare('SELECT title, bot_id FROM thread WHERE id = ?').get(input.threadId) as {
      title: string;
      bot_id: string | null;
    };
    // Live bot names are unique by this key, so more than one match means the store changed under us.
    const wanted = botNameKey(brief.to);
    const matches = this.#bots.list().filter((b) => botNameKey(b.name) === wanted);
    if (matches.length === 0) throw new HandoffError('NO_BOT');
    if (matches.length > 1) throw new HandoffError('AMBIGUOUS');
    const [to] = matches as [(typeof matches)[number]];
    if (to.id === parent.bot_id) throw new HandoffError('SAME_BOT');

    const asking = this.#askingLevel(input.threadId, parent.bot_id);
    const own = resolveApprovalLevel(to.approvalLevel);
    const level = lowerLevel(asking, own);
    // The receiver's own level needs no mode; a lower one is set as the chat's mode.
    const mode: ChatMode | undefined =
      level === own ? undefined : (CHAT_MODES as readonly string[]).includes(level) ? (level as ChatMode) : 'ask_always';

    const from = parent.bot_id === null ? null : this.#bots.get(parent.bot_id);
    const fromName = from?.name ?? 'your chat';
    const child = this.#threads.create({ title: brief.title, botId: to.id, ...(mode !== undefined && { mode }) });
    const at = this.#now().toISOString();
    this.#db
      .prepare('INSERT INTO bot_handoff (id, from_thread_id, to_thread_id, from_bot_id, to_bot_id, title, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(this.#newId(), input.threadId, child.id, parent.bot_id, to.id, brief.title, at);

    const ask =
      `${fromName} handed you a task from the chat "${parent.title}". ` +
      'Do the task its brief describes, with your own tools and approval rules, and answer here when it is done or when you need the person.';
    try {
      this.#orchestrator.send({
        threadId: child.id,
        text: ask,
        context: { source: `${fromName} (a handoff)`, text: briefText(brief), brief: true },
      });
    } catch (error) {
      // Nothing was written to the new chat: take it away again.
      this.#db.prepare('DELETE FROM thread WHERE id = ?').run(child.id);
      if (error instanceof BotBudgetReachedError || error instanceof SpendingCapReachedError) throw new HandoffError('BUDGET');
      throw new HandoffError('NOT_STARTED');
    }
    return { threadId: child.id, title: brief.title, botName: to.name, level };
  }
}
