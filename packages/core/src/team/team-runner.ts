import { randomUUID } from 'node:crypto';
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import {
  CHAT_MODES,
  TEAM_PARALLEL_MAX,
  teamRoleSchema,
  type ChatMode,
  type EngineErrorCode,
  type ModelTeam,
  type ReplyWhy,
  type TEAM_RUN_STATUSES,
  type TeamLive,
  type TeamLiveState,
  type TeamRole,
  type ThreadSummary,
} from '@majarra/shared';
import { FALLBACK_CODES } from '../engines/engine-router.js';
import { REDO_NOTE, readSignal } from '../jobs/job-protocol.js';
import { BotBudgetReachedError } from '../ledger/bot-budget.js';
import { SpendingCapReachedError } from '../ledger/spending-caps.js';
import type { MachineStore } from '../machines/machine-store.js';
import { ThreadBusyError, type Orchestrator, type StartedRun } from '../orchestrator/orchestrator.js';
import { resolveApprovalLevel, resolveChatMode } from '../policy/approval-policy.js';
import { threadTaintedIn } from '../policy/policy-engine.js';
import { inSavepoint, type BotStore } from '../store/bots.js';
import type { ThreadStore } from '../store/threads.js';
import { helperTitle } from './delegate.js';
import type { ChatFamily } from './family.js';
import { lowerLevel } from './handoff.js';
import {
  GO_ON_BRIEF,
  aloneBrief,
  askBrief,
  askedBrief,
  objection,
  readAsk,
  readSendBack,
  roleBrief,
  withoutAsk,
  type EarlierAnswer,
  type ReviewNotes,
  type RoleBrief,
  type TeamCrew,
  type TeamTurn,
} from './role-brief.js';
import { allowedPick, pickProblem, planningRole, readingPick, type RolePick, type RoleProblemCode } from './team-check.js';
import type { TeamFigures } from './team-figures.js';
import { TeamRows, promptHash, type TeamRunRow } from './team-rows.js';

/**
 * A chat's team at work (orchestra, 2026-12-24). The chat's own run hands its words to the team;
 * every role answers in a chat of its own, through the orchestrator, so approvals, budgets, caps
 * and the audit log hold as for any chat.
 *
 * - Steps run in order. The roles of a step run at once, never more than TEAM_PARALLEL_MAX turns
 *   of one team at a time, and the next step starts when all of them have ended.
 * - A review may send work back; a role may ask the one sidekick; a role cut off by its engine
 *   goes on with its next backup, once.
 * - A role never has more access than the chat, and an engine works only as its terms row allows.
 * - What each role did is in the team's rows, so a run that was cut short goes on with the answers
 *   it has when the same words come again.
 */

export type TeamRunStatus = (typeof TEAM_RUN_STATUSES)[number];

export interface TeamOutcome {
  readonly status: TeamRunStatus;
  /** What the chat says: the team's answer, or why there is none. */
  readonly reply: string;
  /** The name of the role the team stopped at; null when it finished or was stopped as a whole. */
  readonly stoppedAt: string | null;
  /** With status 'error': what the role's engine said, when it said it. */
  readonly code?: EngineErrorCode;
}

/** BOT_GONE: the role works as a bot that was deleted. */
export class TeamRunnerError extends Error {
  constructor(
    readonly code: 'CHAT_NOT_FOUND' | 'BOT_GONE',
    readonly roleLabel: string | null = null,
  ) {
    super(`Team refused: ${code}`);
    this.name = 'TeamRunnerError';
  }
}

export interface TeamClock {
  readonly now: () => Date;
  /** Calls `fn` again and again until the answer is called. */
  readonly every: (ms: number, fn: () => void) => () => void;
}

const SYSTEM_CLOCK: TeamClock = {
  now: () => new Date(),
  every: (ms, fn) => {
    const timer = setInterval(fn, ms);
    return () => clearInterval(timer);
  },
};

export interface TeamRunnerOptions {
  readonly db: DatabaseSync;
  readonly orchestrator: Pick<Orchestrator, 'send' | 'cancelThread' | 'forgetThread' | 'pendingApprovals'>;
  readonly threads: Pick<ThreadStore, 'create' | 'summary' | 'isLive' | 'choice' | 'setChoice' | 'setRoleChoice' | 'setTeam' | 'addReply' | 'markUntrusted' | 'lastReply'>;
  readonly bots: Pick<BotStore, 'get'>;
  readonly family: ChatFamily;
  readonly machines: Pick<MachineStore, 'machineOf' | 'setForThread'>;
  readonly figures: Pick<TeamFigures, 'estimateRole' | 'taken' | 'runUsd'>;
  /** Whether a chat may be working with nobody there (GodMode.unattended). */
  readonly policy: { readonly unattended: (threadId: string) => boolean };
  /** Told each time a role or the team changes; a failure of its own changes nothing. */
  readonly onLive?: (live: TeamLive) => void;
  readonly clock?: TeamClock;
  readonly newId?: () => string;
}

interface PreparedSeat {
  readonly role: TeamRole;
  readonly position: number;
  readonly threadId: string;
}

/** A team run with its rows and chats, before any engine started. */
export interface PreparedRun {
  readonly id: string;
  readonly threadId: string;
  readonly team: ModelTeam;
  readonly seats: readonly PreparedSeat[];
  /** The chat's team run before this one. */
  readonly previous: TeamRunRow | null;
}

type EndStatus = 'done' | 'error' | 'cancelled' | 'budget' | 'cap';

/** How one turn, or a role's whole part, ended. */
interface End {
  readonly status: EndStatus;
  readonly reply: string;
  readonly code?: EngineErrorCode | null;
}

interface Seat extends PreparedSeat {
  pick: RolePick;
  /** Why it does not work on what the person picked. */
  why: ReplyWhy | null;
  /** A backup took over in the middle of an answer; that happens once. */
  moved: boolean;
  /** Working time in this run, without the time spent waiting for the person. */
  workedMs: number;
  /** Its answer, once its part is done. */
  answer: string | null;
  /** The person stopped it while others of its step went on: it does nothing more in this run. */
  stopped: boolean;
  notes: ReviewNotes[];
  sentBack: number;
}

interface Work {
  readonly id: string;
  readonly threadId: string;
  readonly crew: TeamCrew;
  readonly asks: number;
  readonly turn: TeamTurn;
  readonly signal: AbortSignal;
  /** The seats that work in this run, without the sidekick. */
  readonly seats: readonly Seat[];
  readonly sidekick: Seat | null;
  readonly slots: Slots;
  /** The question at the sidekick now; the next one waits for it. */
  sideLine: Promise<unknown>;
  asked: number;
}

/** How often a working role is looked at: its card, its minutes and what it spent. */
const TICK_MS = 500;

const ROLE_STATE: Readonly<Record<EndStatus, TeamLiveState>> = { done: 'done', error: 'failed', cancelled: 'stopped', budget: 'limit', cap: 'limit' };
const HELPER_STATE: Readonly<Record<string, TeamLiveState>> = { running: 'working', done: 'done', error: 'failed', cancelled: 'stopped', budget: 'limit' };
/** The runs the same words go on from. */
const GOES_ON: ReadonlySet<TeamRunStatus> = new Set(['interrupted', 'error', 'cancelled', 'cap']);
/** Which end counts when roles of one step ended differently. */
const WORST: readonly EndStatus[] = ['error', 'budget', 'cap'];

const REFUSED: Readonly<Record<RoleProblemCode | 'READS_ONLY', string>> = {
  ENGINE_NOT_UNATTENDED: 'its engine may only work while you are here',
  ENGINE_MODEL_NOT_ALLOWED: 'the terms of its engine do not allow this model',
  ENGINE_TERMS_NOT_CHECKED: 'Majarra does not know the terms of its engine',
  ENGINE_MODEL_NOT_SELECTABLE: 'its engine does not let Majarra pick the model',
  READS_ONLY: 'its engine cannot be kept to reading while it plans',
};
const FAILED: Readonly<Partial<Record<EngineErrorCode, string>>> = {
  AUTH_REQUIRED: 'Its engine is not signed in.',
  RATE_LIMITED: 'Its engine reached a limit.',
  NETWORK: 'Its engine could not be reached.',
  ENGINE_CRASHED: 'Its engine stopped by itself.',
};

class Slots {
  #free = TEAM_PARALLEL_MAX;
  readonly #line: (() => void)[] = [];

  async take(): Promise<void> {
    if (this.#free > 0) this.#free -= 1;
    else await new Promise<void>((go) => this.#line.push(go));
  }

  give(): void {
    const next = this.#line.shift();
    if (next === undefined) this.#free += 1;
    else next();
  }
}

const RUN_END_SQL = 'SELECT status, error_code AS code, stopped_by AS stoppedBy, engine, model FROM run WHERE id = ?';
const NEWEST_RUN_SQL = 'SELECT id, status, started_at AS startedAt FROM run WHERE thread_id = ? ORDER BY started_at DESC, rowid DESC LIMIT 1';
const HELPER_SQL = `SELECT d.title, d.status, r.engine, r.model FROM delegate_task d LEFT JOIN run r ON r.id = d.run_id
  WHERE d.child_thread_id = ?`;
const HELPERS_SHOWN = 50;
/** The message a chat's run answers; a note to a running reply carries that run's id. Nothing for a goal's run. */
const ASKED_SQL = `SELECT m.text FROM run r JOIN message m ON m.thread_id = r.thread_id AND m.role = 'user' AND m.run_id IS NULL AND m.created_at <= r.started_at
  WHERE r.id = ? AND NOT EXISTS (SELECT 1 FROM goal_run g WHERE g.run_id = r.id) ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1`;

interface RunEnd {
  readonly status: string;
  readonly code: string | null;
  readonly stoppedBy: string | null;
  readonly engine: string;
  readonly model: string | null;
}

export class TeamRunner {
  readonly #db: DatabaseSync;
  readonly #o: TeamRunnerOptions;
  readonly #clock: TeamClock;
  readonly #newId: () => string;
  readonly #rows: TeamRows;
  readonly #runEnd: StatementSync;
  readonly #newestRun: StatementSync;
  readonly #helper: StatementSync;
  /** Working time of each role at work, by its chat. */
  readonly #working = new Map<string, Seat>();
  /** The team runs at work, each with its stop and its end. */
  readonly #active = new Set<{ readonly threadId: string; readonly stop: AbortController; readonly ended: Promise<unknown> }>();

  constructor(options: TeamRunnerOptions) {
    this.#db = options.db;
    this.#o = options;
    this.#clock = options.clock ?? SYSTEM_CLOCK;
    this.#newId = options.newId ?? randomUUID;
    this.#rows = new TeamRows(options.db, this.#clock.now);
    this.#runEnd = options.db.prepare(RUN_END_SQL);
    this.#newestRun = options.db.prepare(NEWEST_RUN_SQL);
    this.#helper = options.db.prepare(HELPER_SQL);
  }

  /**
   * The rows and chats of a team run; no engine starts. A role keeps the chat it had in the chat's
   * last team run while its engine, model and bot are the same. Throws TeamRunnerError and writes nothing.
   */
  prepare(threadId: string, team: ModelTeam): PreparedRun {
    const { threads, bots, machines, figures } = this.#o;
    const chat = threads.summary(threadId);
    if (chat === null || !threads.isLive(threadId)) throw new TeamRunnerError('CHAT_NOT_FOUND');
    const previous = this.#rows.newestOn(threadId);
    const before = previous === null ? [] : this.#rolesOf(previous.id);
    const machine = machines.machineOf(threadId)?.id ?? null;
    return inSavepoint(this.#db, () => {
      const id = this.#newId();
      const seats = team.roles.map((role, position): PreparedSeat => {
        if (role.botId !== null && bots.get(role.botId) === null) throw new TeamRunnerError('BOT_GONE', role.label);
        const botId = role.botId ?? chat.botId;
        const kept = before.find((b) => b.role.id === role.id && b.role.engine === role.engine && b.role.model === role.model)?.row.threadId;
        const reused = kept !== undefined && threads.isLive(kept) && threads.summary(kept)?.botId === botId;
        const roleChat = reused ? kept : threads.create({ title: helperTitle(role.label, chat.title), ...(botId !== undefined && { botId }) }).id;
        machines.setForThread(roleChat, machine);
        return { role, position, threadId: roleChat };
      });
      this.#rows.startRun({ id, team, threadId });
      this.#rows.addRoles(
        id,
        seats.map((s) => ({ role: s.role, stage: s.role.stage, threadId: s.threadId, estimate: figures.estimateRole(s.role) })),
      );
      return { id, threadId, team, seats, previous };
    });
  }

  /** Runs a prepared team to its end. Never rejects. */
  run(prepared: PreparedRun, turn: TeamTurn, signal: AbortSignal): Promise<TeamOutcome> {
    const stop = new AbortController();
    const ended = this.#run(prepared, turn, AbortSignal.any([signal, stop.signal]));
    const active = { threadId: prepared.threadId, stop, ended };
    this.#active.add(active);
    return ended.finally(() => this.#active.delete(active));
  }

  /** Stops the team at work for a chat, whatever became of the chat's own run. Resolves once every role has ended; never rejects. */
  async stop(threadId: string): Promise<void> {
    const mine = [...this.#active].filter((a) => a.threadId === threadId);
    for (const { stop } of mine) stop.abort();
    await Promise.all(mine.map((a) => a.ended));
  }

  async #run(prepared: PreparedRun, turn: TeamTurn, signal: AbortSignal): Promise<TeamOutcome> {
    const stop = (): void => {
      for (const seat of prepared.seats) this.#stop(seat.threadId);
    };
    signal.addEventListener('abort', stop, { once: true });
    let outcome: TeamOutcome;
    try {
      outcome = await this.#work(this.#begin(prepared, turn, signal));
    } catch {
      outcome = signal.aborted
        ? { status: 'cancelled', reply: '', stoppedAt: null }
        : { status: 'error', reply: 'The team could not go on.', stoppedAt: null };
    } finally {
      signal.removeEventListener('abort', stop);
    }
    try {
      this.#rows.finishRun(prepared.id, outcome.status);
    } catch {
      // The store closed on quit: the next start marks the run as interrupted.
    }
    this.#emit(prepared.threadId);
    return outcome;
  }

  /** Team runs the app left working when it stopped end as interrupted. Called once at the start; gives how many. */
  recover(): number {
    return this.#rows.interrupt();
  }

  /** How a chat's team and helpers stand; the same from any chat that works for it. Null with neither. */
  live(threadId: string): TeamLive | null {
    const { family, threads } = this.#o;
    const top = family.topChat(threadId);
    const lastRun = this.#newestRun.get(top) as { id: string; startedAt: string } | undefined;
    const newest = this.#rows.newestOn(top);
    // A message the chat answered without its team came after it.
    const run = newest !== null && (newest.runId === null || newest.runId === lastRun?.id || newest.status === 'running') ? newest : null;
    const roles = run === null ? [] : this.#rolesOf(run.id);
    const since = run?.startedAt ?? lastRun?.startedAt ?? '';
    const idOf = new Map(roles.map(({ role }) => [role.label, role.id]));
    const working = [{ threadId: top, roleLabel: null }, ...roles.map(({ role, row }) => ({ threadId: row.threadId, roleLabel: role.label }))];
    const helpers = family
      .helpersUnder(working, since)
      .flatMap((m): TeamLive['helpers'] => {
        const row = this.#helper.get(m.threadId) as { title: string; status: string; engine: string | null; model: string | null } | undefined;
        if (row === undefined) return [];
        const state = row.status === 'running' && this.#waits(m.threadId) ? 'needs_you' : (HELPER_STATE[row.status] ?? 'stopped');
        const engine = row.engine ?? threads.choice(m.threadId)?.engine ?? '';
        return [{ threadId: m.threadId, roleId: (m.roleLabel !== null && idOf.get(m.roleLabel)) || null, title: row.title, state, used: { engine, model: row.model } }];
      })
      .slice(-HELPERS_SHOWN);
    if (run === null && helpers.length === 0) return null;
    const team = (run?.team ?? null) as Partial<ModelTeam> | null;
    return {
      teamRunId: run?.id ?? null,
      threadId: top,
      teamId: run?.teamId ?? null,
      teamName: team?.name ?? '',
      style: team?.style ?? 'work',
      status: run?.status ?? (helpers.some((h) => h.state === 'working' || h.state === 'needs_you') ? 'running' : 'done'),
      roles: roles.map(({ role, row }) => {
        const last = run === null ? undefined : this.#rows.turns(run.id, row.position).at(-1);
        const planned = { engine: role.engine, model: role.model };
        const atWork = this.#working.get(row.threadId);
        return {
          roleId: role.id,
          label: role.label,
          kind: role.kind,
          stage: role.stage,
          threadId: row.threadId,
          used: last === undefined ? planned : { engine: last.engine, model: last.model },
          planned,
          state: row.state,
          startedAt: last?.startedAt ?? null,
          seconds: atWork === undefined ? (row.seconds ?? 0) : atWork.workedMs / 1000,
        };
      }),
      helpers,
      sentBack: run?.sentBack ?? 0,
      asks: { used: run?.asksUsed ?? 0, max: team?.asks ?? 0 },
    };
  }

  /** The chat a team run worked for; null when it is unknown or worked for none. */
  chatOf(teamRunId: string): string | null {
    return this.#rows.run(teamRunId)?.threadId ?? null;
  }

  /** The chat of a team run and what it was asked there; null when it is unknown, or was a goal's. */
  askedIn(teamRunId: string): { threadId: string; text: string } | null {
    const run = this.#rows.run(teamRunId);
    if (run === null || run.threadId === null || run.runId === null) return null;
    const asked = this.#db.prepare(ASKED_SQL).get(run.runId) as { text: string } | undefined;
    return asked === undefined ? null : { threadId: run.threadId, text: asked.text };
  }

  /**
   * The person keeps one role's answer: it becomes the chat's own reply, the team is off, and the
   * chat goes on with the engine, model and backups that gave it. Null, with nothing written, when
   * the run, the role or its answer is not there. Throws ThreadChoiceError.
   */
  keep(teamRunId: string, roleId: string): ThreadSummary | null {
    const { threads } = this.#o;
    const run = this.#rows.run(teamRunId);
    const kept = this.#rolesOf(teamRunId).find(({ role }) => role.id === roleId);
    if (run === null || run.threadId === null || kept?.row.status !== 'done') return null;
    const { threadId } = run;
    const { role, row } = kept;
    const text = this.#answerIn(run, roleId);
    if (text === null || threads.summary(threadId) === null) return null;
    const last = this.#rows.turns(teamRunId, row.position).at(-1);
    const chain = [role, ...role.backups];
    const used = chain.find((p) => p.engine === last?.engine && (p.model === null || p.model === last.model)) ?? role;
    return inSavepoint(this.#db, () => {
      threads.setTeam(threadId, null);
      threads.setChoice(threadId, {
        engine: used.engine,
        model: used.model,
        effort: used === role ? role.effort : null,
        fallbacks: chain.filter((p) => p !== used).map(({ engine, model }) => ({ engine, model })),
      });
      threads.addReply(threadId, text);
      this.#rows.setKept(teamRunId, row.position);
      return threads.summary(threadId);
    });
  }

  // --- The run -------------------------------------------------------------------------------

  #begin(prepared: PreparedRun, turn: TeamTurn, signal: AbortSignal): Work {
    const { id, threadId, team, previous } = prepared;
    // A goal's step after a restart is the same step with a note about it.
    const asked = promptHash(turn.text.replace(`\n\n${REDO_NOTE}`, ''), turn.pictures);
    const goesOn = previous !== null && GOES_ON.has(previous.status) && previous.promptHash === asked ? previous : null;
    this.#rows.setPrompt(id, { runId: turn.runId, promptHash: asked, resumedFrom: goesOn?.id ?? null });
    const seats = prepared.seats.map((s): Seat => ({
      ...s,
      pick: { engine: s.role.engine, model: s.role.model, effort: s.role.effort, backups: s.role.backups, code: null },
      why: null,
      moved: false,
      workedMs: 0,
      answer: null,
      stopped: false,
      notes: [],
      sentBack: 0,
    }));
    const inOrder = seats.filter((s) => s.role.stage !== null).sort((a, b) => (a.role.stage ?? 0) - (b.role.stage ?? 0) || a.position - b.position);
    const helper = seats.find((s) => s.role.kind === 'sidekick');
    const leads = planningRole(team.roles);
    const lead = inOrder.find((s) => s.role === leads);
    const afterPlan = inOrder.filter((s) => s !== lead);
    const planned = turn.phase === 'step' && lead?.role.kind === 'planner' && afterPlan.length > 0;
    const crew = turn.phase === 'quick' && helper !== undefined ? [helper] : turn.phase === 'plan' && lead !== undefined ? [lead] : planned ? afterPlan : inOrder;
    // The plan it made is what this step works from.
    if (planned) this.#rows.setState(id, lead.position, 'done');
    if (goesOn !== null) this.#keep(id, goesOn, crew);
    const sidekick = turn.phase === 'plan' || turn.phase === 'quick' ? null : (helper ?? null);
    const why: ReplyWhy = turn.phase === 'quick' && helper !== undefined ? { code: 'short_message', detail: helper.role.label } : { code: 'team', detail: team.name };
    this.#db.prepare('UPDATE run SET why_json = ? WHERE id = ?').run(JSON.stringify(why), turn.runId);
    return {
      id,
      threadId,
      crew: { name: team.name, style: team.style, roles: [...crew, ...(sidekick === null ? [] : [sidekick])].map((s) => s.role) },
      asks: team.asks,
      turn,
      signal,
      seats: crew,
      sidekick,
      slots: new Slots(),
      sideLine: Promise.resolve(),
      asked: 0,
    };
  }

  /** What a run cut short had finished: a role keeps its answer while it is the same role and every step before it is kept. */
  #keep(id: string, previous: TeamRunRow, crew: readonly Seat[]): void {
    const before = new Map(this.#rolesOf(previous.id).map((r) => [r.role.id, r]));
    const same = (seat: Seat): boolean => JSON.stringify(before.get(seat.role.id)?.role) === JSON.stringify(seat.role);
    for (const step of stepsOf(crew)) {
      for (const seat of step) {
        if (before.get(seat.role.id)?.row.status !== 'done' || !same(seat)) continue;
        seat.answer = this.#answerIn(previous, seat.role.id);
        if (seat.answer !== null) this.#rows.finishRole(id, seat.position, { status: 'done', state: 'done', costUsd: null, listUsd: null, seconds: null, turns: 0 });
      }
      if (step.some((s) => s.answer === null)) break;
    }
    // It stopped while work that was sent back was being done again.
    for (const seat of crew) {
      if (before.get(seat.role.id)?.row.state !== 'sent_back') continue;
      const back = this.#sendBackOf(crew, seat, this.#answerIn(previous, seat.role.id) ?? '');
      for (const target of back?.targets ?? []) if (target.answer === null) target.notes.push({ from: seat.role.label, text: back?.notes ?? '' });
    }
  }

  /** A role's last answer in a team run, or in the runs that one went on from. */
  #answerIn(run: TeamRunRow, roleId: string): string | null {
    const visited = new Set<string>();
    for (let at: TeamRunRow | null = run; at !== null && !visited.has(at.id); at = at.resumedFrom === null ? null : this.#rows.run(at.resumedFrom)) {
      visited.add(at.id);
      const row = this.#rolesOf(at.id).find((r) => r.role.id === roleId)?.row;
      const last = row === undefined ? undefined : this.#rows.turns(at.id, row.position).at(-1);
      if (last !== undefined) return this.#o.threads.lastReply(last.runId);
    }
    return null;
  }

  async #work(work: Work): Promise<TeamOutcome> {
    const steps = stepsOf(work.seats);
    let at = 0;
    for (let step = steps[at]; step !== undefined; step = steps[at]) {
      const refused = this.#assign(work);
      if (refused !== null) return refused;
      this.#emit(work.threadId);
      const todo = step.filter((s) => s.answer === null && !s.stopped);
      const ends = await Promise.all(todo.map((seat) => this.#part(work, seat)));
      if (work.signal.aborted) return { status: 'cancelled', reply: '', stoppedAt: null };
      // A step of a goal that needs the person: their answer starts it again.
      const blocked = work.turn.phase === 'step' ? step.find((s) => s.answer !== null && readSignal(s.answer).kind === 'blocked') : undefined;
      if (blocked !== undefined) return { status: 'done', reply: blocked.answer ?? '', stoppedAt: blocked.role.label };
      const worst = WORST.find((status) => ends.some((e) => e.status === status));
      const index = ends.findIndex((e) => e.status === worst);
      const stopped = todo[index];
      if (worst !== undefined && stopped !== undefined) return this.#stoppedAt(work, stopped, ends[index] as End);
      const [only] = todo;
      if (only !== undefined && step.every((s) => s.answer === null)) return this.#stoppedAt(work, only, { status: 'cancelled', reply: '' });
      for (const seat of todo) seat.stopped = seat.answer === null;

      // Every answer of the step counts, also one kept from a run that was cut short.
      const backs = step.flatMap((seat) => {
        const back = seat.role.reviews === null || seat.answer === null ? null : this.#sendBackOf(work.seats, seat, seat.answer);
        return back === null ? [] : [{ seat, ...back }];
      });
      const over = backs.find((b) => b.seat.sentBack >= (b.seat.role.reviews?.sendBacks ?? 0));
      if (over !== undefined) {
        const reply = [joined(over.targets), objection({ from: over.seat.role.label, text: over.notes })].filter((t) => t !== '').join('\n\n');
        return { status: 'sent_back_limit', reply, stoppedAt: over.seat.role.label };
      }
      if (backs.length === 0) {
        at += 1;
        continue;
      }
      at = this.#sendBack(work, steps, at, backs);
    }
    return { status: 'done', reply: joined(steps.at(-1) ?? []), stoppedAt: null };
  }

  /** What each role still to work runs on, by the terms as they are now. A role with nothing to run on ends the team. */
  #assign(work: Work): TeamOutcome | null {
    const use = { unattended: work.turn.unattended === true || this.#o.policy.unattended(this.#o.family.topChat(work.threadId)) };
    for (const seat of [...work.seats, ...(work.sidekick === null ? [] : [work.sidekick])]) {
      if (seat.answer !== null || seat.stopped) continue;
      const from = work.turn.access === 'read' ? readingPick(seat.pick) : seat.pick;
      const pick = from === null ? null : allowedPick(from, use);
      if (from === null || pick === null) {
        const reason = REFUSED[from === null ? 'READS_ONLY' : (pickProblem(from, use) ?? 'ENGINE_TERMS_NOT_CHECKED')];
        const reply = `${seat.role.label} cannot work in this team now: ${reason}, and none of its backups can take over.`;
        return { status: 'refused', reply, stoppedAt: seat.role.label };
      }
      if (pick.code !== null) seat.why = { code: 'backup', detail: `${from.engine} ${pick.code}` };
      seat.pick = pick;
    }
    return null;
  }

  /** Who a review sends the work back to, and what to fix; null when it does not. */
  #sendBackOf(seats: readonly Seat[], reviewer: Seat, reply: string): { targets: readonly Seat[]; notes: string } | null {
    const stage = reviewer.role.stage ?? 0;
    const earlier = seats.filter((s) => (s.role.stage ?? 0) < stage && !s.stopped);
    const back = readSendBack(reply, earlier.map((s) => s.role.label));
    const last = stepsOf(earlier).at(-1);
    if (back === null || last === undefined) return null;
    const named = earlier.filter((s) => s.role.label === back.to);
    return { targets: named.length > 0 ? named : last, notes: back.notes };
  }

  /** The step the work goes back to: the roles sent back there, and every role after it up to this step, do their part again. */
  #sendBack(work: Work, steps: readonly (readonly Seat[])[], at: number, backs: readonly { seat: Seat; targets: readonly Seat[]; notes: string }[]): number {
    const targets = new Set(backs.flatMap((b) => b.targets));
    const first = steps.findIndex((step) => step.some((s) => targets.has(s)));
    const again = steps.slice(first, at + 1).flatMap((step, i) => step.filter((s) => (i === 0 ? targets.has(s) : !s.stopped)));
    for (const { seat, targets: to, notes } of backs) {
      seat.sentBack += 1;
      for (const target of to) target.notes.push({ from: seat.role.label, text: notes });
    }
    for (const seat of again) seat.answer = null;
    this.#rows.sendBack(work.id, again.map((s) => s.position), backs.map((b) => b.seat.position));
    this.#emit(work.threadId);
    return first;
  }

  #stoppedAt(work: Work, seat: Seat, end: End): TeamOutcome {
    const label = seat.role.label;
    const why: Readonly<Record<EndStatus, string>> = {
      done: '',
      error: `${label} could not finish its part. ${(end.code && FAILED[end.code]) || 'Its engine gave an error.'}`,
      budget: `A spending limit stopped ${label}.`,
      cap: `${label} reached the limit you set for it.`,
      cancelled: `${label} was stopped, so the team stopped.`,
    };
    const soFar = joined(stepsOf(work.seats).findLast((step) => step.some((s) => s.answer !== null)) ?? []);
    const reply = [why[end.status], ...(soFar === '' ? [] : ['What the team has so far:', soFar])].join('\n\n');
    return { status: end.status, reply, stoppedAt: label, ...(end.status === 'error' && end.code && { code: end.code }) };
  }

  // --- One role ------------------------------------------------------------------------------

  /** A role's part, with its questions to the sidekick. */
  async #part(work: Work, seat: Seat): Promise<End> {
    const stage = seat.role.stage ?? 0;
    const earlier = work.seats.flatMap((s): EarlierAnswer[] => ((s.role.stage ?? 0) < stage && s.answer !== null ? [{ role: s.role, text: s.answer }] : []));
    let brief = roleBrief({ role: seat.role, team: work.crew, turn: work.turn, earlier, notes: seat.notes });
    seat.notes = [];
    let alone = false;
    let end: End;
    for (;;) {
      end = await this.#answer(work, seat, brief);
      const question = end.status === 'done' && work.sidekick !== null ? readAsk(end.reply) : null;
      if (question === null) break;
      if (alone) {
        end = { ...end, reply: withoutAsk(end.reply) };
        break;
      }
      if (work.asked >= work.asks) {
        alone = true;
        brief = aloneBrief(`The team has asked ${work.sidekick?.role.label ?? 'the sidekick'} as often as it may.`);
        continue;
      }
      brief = await this.#ask(work, seat, question);
    }
    if (end.status === 'done') seat.answer = end.reply;
    this.#finish(work, seat, end.status);
    return end;
  }

  /** One question, in turn, in the sidekick's one chat. */
  async #ask(work: Work, seat: Seat, question: string): Promise<RoleBrief> {
    const { sidekick } = work;
    if (sidekick === null) return aloneBrief('This team has no sidekick.');
    work.asked += 1;
    this.#rows.addAsk(work.id);
    this.#setState(work, seat, 'asking');
    const answered = work.sideLine.then(async () => {
      const end = await this.#answer(work, sidekick, askBrief(sidekick.role, work.crew, seat.role, question));
      this.#finish(work, sidekick, end.status);
      return end;
    });
    work.sideLine = answered.catch(() => undefined);
    const end = await answered;
    return end.status === 'done' ? askedBrief(sidekick.role, end.reply) : aloneBrief(`${sidekick.role.label} could not answer.`);
  }

  #finish(work: Work, seat: Seat, status: EndStatus): void {
    this.#working.delete(seat.threadId);
    this.#rows.finishRole(work.id, seat.position, { status, state: ROLE_STATE[status], ...this.#o.figures.taken(this.#rows.turns(work.id, seat.position)) });
    this.#emit(work.threadId);
  }

  /** One answer, by a backup when the engine gives up in the middle of it. */
  async #answer(work: Work, seat: Seat, brief: RoleBrief): Promise<End> {
    const end = await this.#turn(work, seat, brief);
    if (end.status !== 'error' || !end.code || !FALLBACK_CODES.has(end.code) || seat.moved || work.signal.aborted) return end;
    const last = this.#rows.turns(work.id, seat.position).at(-1);
    const chain = [seat.pick, ...seat.pick.backups];
    const used = Math.max(0, chain.findIndex((p) => p.engine === last?.engine && (p.model === null || p.model === last.model)));
    const [next, ...backups] = chain.slice(used + 1);
    if (next === undefined) return end;
    seat.moved = true;
    seat.why = { code: 'backup', detail: `${chain[used]?.engine ?? seat.pick.engine} ${end.code}` };
    seat.pick = { engine: next.engine, model: next.model, effort: null, backups, code: null };
    return this.#turn(work, seat, GO_ON_BRIEF);
  }

  async #turn(work: Work, seat: Seat, brief: RoleBrief): Promise<End> {
    await work.slots.take();
    try {
      if (work.signal.aborted) return { status: 'cancelled', reply: '' };
      if (this.#over(work, seat)) return { status: 'cap', reply: '' };
      const started = await this.#send(work, seat, brief);
      return 'runId' in started ? await this.#follow(work, seat, started) : started;
    } finally {
      work.slots.give();
    }
  }

  async #send(work: Work, seat: Seat, brief: RoleBrief): Promise<StartedRun | End> {
    const { orchestrator, threads } = this.#o;
    const { turn } = work;
    for (;;) {
      if (work.signal.aborted) return { status: 'cancelled', reply: '' };
      try {
        const { engine, model, effort, backups } = seat.pick;
        if (!threads.setRoleChoice(seat.threadId, { mode: this.#mode(work, seat), engine, model, effort, fallbacks: backups })) return { status: 'error', reply: '' };
        orchestrator.forgetThread(seat.threadId);
        if (threadTaintedIn(this.#db, work.threadId)) threads.markUntrusted(seat.threadId);
        return orchestrator.send({
          threadId: seat.threadId,
          text: brief.text,
          ...(brief.context !== '' && { context: { source: `the team "${work.crew.name}"`, text: brief.context, brief: true } }),
          ...(turn.unattended === true && { unattended: true }),
          ...(turn.access === 'read' && { access: 'read' as const }),
          ...(brief.pictures !== undefined && { pictures: brief.pictures }),
        });
      } catch (error) {
        if (error instanceof BotBudgetReachedError || error instanceof SpendingCapReachedError) return { status: 'budget', reply: '' };
        if (!(error instanceof ThreadBusyError)) return { status: 'error', reply: '' };
        // The person is writing with this role in its own chat.
        await this.#tick();
      }
    }
  }

  /** Watches a role's run to its end, and what the person asked in that chat meanwhile. */
  async #follow(work: Work, seat: Seat, started: StartedRun): Promise<End> {
    this.#working.set(seat.threadId, seat);
    let limit = false;
    let waited = false;
    let seenAt = this.#clock.now().getTime();
    const look = (): void => {
      const now = this.#clock.now().getTime();
      const waits = this.#waits(seat.threadId);
      if (!waits) seat.workedMs += now - seenAt;
      seenAt = now;
      if (waits !== waited) this.#setState(work, seat, waits ? 'needs_you' : 'working');
      waited = waits;
      if (!limit && this.#over(work, seat)) {
        limit = true;
        this.#stop(seat.threadId);
      }
    };
    const cancelWatch = this.#clock.every(TICK_MS, look);
    const replies: string[] = [];
    let runId = started.runId;
    let end: RunEnd | undefined;
    try {
      this.#took(work, seat, runId);
      if (work.signal.aborted) this.#stop(seat.threadId);
      await started.done.catch(() => undefined);
      for (;;) {
        end = this.#runEnd.get(runId) as RunEnd | undefined;
        replies.push(this.#o.threads.lastReply(runId) ?? '');
        const newest = this.#newestRun.get(seat.threadId) as { id: string; status: string } | undefined;
        if (end?.status !== 'done' || newest === undefined || newest.id === runId) break;
        runId = newest.id;
        this.#took(work, seat, runId);
        while ((this.#runEnd.get(runId) as RunEnd | undefined)?.status === 'running') await this.#tick();
      }
      look();
    } finally {
      cancelWatch();
    }
    if (threadTaintedIn(this.#db, seat.threadId)) this.#o.threads.markUntrusted(work.threadId);
    // A review is what it said last; other work is all it wrote.
    const reply = (seat.role.reviews === null ? replies.filter((r) => r !== '').join('\n\n') : (replies.at(-1) ?? '')).trim();
    if (end?.status === 'done') return { status: 'done', reply };
    if (limit && !work.signal.aborted) return { status: 'cap', reply };
    if (end?.stoppedBy === 'budget' || end?.stoppedBy === 'cap') return { status: 'budget', reply };
    return end?.status === 'cancelled' ? { status: 'cancelled', reply } : { status: 'error', reply, code: (end?.code ?? null) as EngineErrorCode | null };
  }

  /** A run in a role's chat is that role's turn in this team run. */
  #took(work: Work, seat: Seat, runId: string): void {
    this.#rows.addTurn(work.id, seat.position, runId);
    if (seat.why !== null) this.#db.prepare('UPDATE run SET why_json = COALESCE(why_json, ?) WHERE id = ?').run(JSON.stringify(seat.why), runId);
    this.#emit(work.threadId);
  }

  /** Whether a role used up its minutes, or its cap with its helpers' spending. */
  #over(work: Work, seat: Seat): boolean {
    const { minutes, capUsd } = seat.role;
    if (minutes !== null && seat.workedMs >= minutes * 60_000) return true;
    return capUsd !== null && this.#rows.runsMade(work.id, seat.position).reduce((sum, id) => sum + this.#o.figures.runUsd(id), 0) >= capUsd;
  }

  /**
   * The level a role's chat asks at. As the chat's bot it is the chat's own; as another bot, the
   * lower of the two. Roles that only compare answers always ask.
   */
  #mode(work: Work, seat: Seat): ChatMode | null {
    const { threads, bots } = this.#o;
    if (work.crew.style === 'compare' && seat.role.stage === stepsOf(work.seats)[0]?.[0]?.role.stage) return 'ask_always';
    const chat = threads.summary(work.threadId);
    const own = seat.role.botId === null || seat.role.botId === chat?.botId ? null : bots.get(seat.role.botId);
    if (own === null) return chat?.mode ?? null;
    const chatBot = chat?.botId === undefined ? null : bots.get(chat.botId);
    const asking = chat?.mode !== undefined ? resolveChatMode(chat.mode) : chatBot === null ? 'ask_risky' : resolveApprovalLevel(chatBot.approvalLevel);
    const level = lowerLevel(asking, resolveApprovalLevel(own.approvalLevel));
    if (level === own.approvalLevel) return null;
    return (CHAT_MODES as readonly string[]).includes(level) ? (level as ChatMode) : 'ask_always';
  }

  // --- Small parts ---------------------------------------------------------------------------

  #rolesOf(teamRunId: string): { role: TeamRole; row: ReturnType<TeamRows['roles']>[number] }[] {
    return this.#rows.roles(teamRunId).flatMap((row) => {
      const role = teamRoleSchema.safeParse(row.role);
      return role.success ? [{ role: role.data, row }] : [];
    });
  }

  /** Stops a chat and the helpers it started. */
  #stop(threadId: string): void {
    this.#o.orchestrator.cancelThread(threadId);
    for (const m of this.#o.family.descendants(threadId, { handoffs: false })) this.#o.orchestrator.cancelThread(m.threadId);
  }

  /** Whether a chat, or a helper of it, waits for the person. */
  #waits(threadId: string): boolean {
    try {
      return this.#o.orchestrator.pendingApprovals(threadId, { family: true }).length > 0;
    } catch {
      return false;
    }
  }

  #setState(work: Work, seat: Seat, state: TeamLiveState): void {
    this.#rows.setState(work.id, seat.position, state);
    this.#emit(work.threadId);
  }

  #emit(threadId: string): void {
    if (this.#o.onLive === undefined) return;
    try {
      const live = this.live(threadId);
      if (live !== null) this.#o.onLive(live);
    } catch {
      // A closed window or store must not stop the team.
    }
  }

  #tick(): Promise<void> {
    return new Promise((resolve) => {
      const cancel = this.#clock.every(TICK_MS, () => {
        cancel();
        resolve();
      });
    });
  }
}

/** Seats by step, in order. */
function stepsOf(seats: readonly Seat[]): Seat[][] {
  const steps = new Map<number, Seat[]>();
  for (const seat of seats) {
    const stage = seat.role.stage ?? 0;
    steps.set(stage, [...(steps.get(stage) ?? []), seat]);
  }
  return [...steps].sort(([a], [b]) => a - b).map(([, step]) => step);
}

/** The answers of a step as one text: one as it is, several each under its role's name. */
function joined(step: readonly Seat[]): string {
  const answers = step.flatMap((s) => (s.answer === null ? [] : [{ label: s.role.label, text: s.answer }]));
  return answers.length === 1 ? (answers[0]?.text ?? '') : answers.map((a) => `## ${a.label}\n\n${a.text}`).join('\n\n');
}
