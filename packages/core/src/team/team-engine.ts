import type { DatabaseSync } from 'node:sqlite';
import type { EngineErrorCode, EngineEvent, EngineEventBody, ModelTeam } from '@majarra/shared';
import { isShortTurn } from '../engines/light-router.js';
import { CANCEL_DEADLINE_MS, EngineInputError, type EngineAdapter, type EngineRunRequest } from '../engines/types.js';
import { toTeam } from './model-teams.js';
import type { TeamTurn } from './role-brief.js';
import { TEAM_ENGINE_ID, TeamRows } from './team-rows.js';
import { TeamRunnerError, type TeamOutcome, type TeamRunner } from './team-runner.js';

/** Characters per text event, well under the event schema's cap. */
const TEXT_MAX = 16_000;
/** How long a stopped team may take to close its roles before the chat's stop is answered without it. */
const STOP_WAIT_MS = CANCEL_DEADLINE_MS / 2;

const STOPPED: TeamOutcome = { status: 'cancelled', reply: '', stoppedAt: null };
/** Ends that did not finish the work: the chat's run ends in an error, with the reason as its reply. */
const NOT_FINISHED: Readonly<Partial<Record<TeamOutcome['status'], EngineErrorCode>>> = { error: 'UNKNOWN', budget: 'TEAM_LIMIT', cap: 'TEAM_LIMIT', refused: 'TEAM_REFUSED' };

export interface TeamEngineDeps {
  readonly db: DatabaseSync;
  /** The team a chat works with now (chatTeams). */
  readonly teamFor: (threadId: string) => ModelTeam | null;
  /** Asked at each turn: the runner sends through the orchestrator, which is built on this engine. */
  readonly runner: () => Pick<TeamRunner, 'prepare' | 'run'>;
}

/** The team a chat works with, read from the store each time; null without one, and always in a room. */
export function chatTeams(db: DatabaseSync): TeamEngineDeps['teamFor'] {
  const teamId = db.prepare('SELECT team_id AS id FROM thread WHERE id = ? AND room_id IS NULL');
  const rows = new TeamRows(db);
  return (threadId) => {
    const { id } = (teamId.get(threadId) as { id: string | null } | undefined) ?? { id: null };
    const row = id === null ? null : rows.team(id);
    return row === null ? null : toTeam(row);
  };
}

/**
 * The engine of a chat whose team is on: its turn is the team's work and its reply the team's
 * answer. The roles run in chats of their own, so this run has no tools, no usage and no terms row;
 * every other turn goes to the engine it is for.
 */
export function withTeams(engine: EngineAdapter, deps: TeamEngineDeps): EngineAdapter {
  const goalTurn = deps.db.prepare('SELECT position FROM goal_run WHERE run_id = ?');
  const live = new Set<string>();

  /** A goal's planning is the planner's, its steps are the others'; a quick question is the sidekick's. */
  const phaseOf = (request: EngineRunRequest, team: ModelTeam): TeamTurn['phase'] => {
    const goal = goalTurn.get(request.runId) as { position: number | null } | undefined;
    if (goal !== undefined) return goal.position === null ? 'plan' : 'step';
    if (request.access === 'read') return 'plan';
    const quick = team.quick && team.roles.some((r) => r.kind === 'sidekick') && request.unattended !== true && request.pictures === undefined;
    return quick && isShortTurn(request.prompt) ? 'quick' : 'chat';
  };

  const answer = async (request: EngineRunRequest, signal: AbortSignal): Promise<TeamOutcome> => {
    const team = deps.teamFor(request.threadId);
    if (team === null) return { status: 'error', reply: 'The team of this chat is gone. Send your message again and the bot of this chat answers.', stoppedAt: null };
    const runner = deps.runner();
    let prepared: ReturnType<TeamRunner['prepare']>;
    try {
      prepared = runner.prepare(request.threadId, team);
    } catch (error) {
      if (!(error instanceof TeamRunnerError) || error.roleLabel === null) throw error;
      return { status: 'error', reply: `${error.roleLabel} works as a bot that was deleted. Pick another bot for it in the team.`, stoppedAt: error.roleLabel };
    }
    const turn: TeamTurn = {
      runId: request.runId,
      text: request.prompt,
      history: request.history ?? [],
      phase: phaseOf(request, team),
      ...(request.access === 'read' && { access: 'read' }),
      ...(request.unattended === true && { unattended: true }),
      ...(request.alone === true && { alone: true }),
      ...(request.pictures !== undefined && { pictures: request.pictures }),
    };
    return runner.run(prepared, turn, signal);
  };

  async function* start(request: EngineRunRequest, signal: AbortSignal): AsyncGenerator<EngineEvent> {
    const { runId } = request;
    let seq = 0;
    const event = (body: EngineEventBody): EngineEvent => ({ ...body, runId, seq: seq++ }) as EngineEvent;
    live.add(runId);
    try {
      // A goal's turn is written down right after the send that starts it.
      await Promise.resolve();
      const { status, reply, code } = signal.aborted ? STOPPED : await stoppedInTime(answer(request, signal), signal);
      for (let i = 0; i < reply.length; i += TEXT_MAX) yield event({ type: 'text_delta', text: reply.slice(i, i + TEXT_MAX) });
      const failed = NOT_FINISHED[status];
      if (failed !== undefined) yield event({ type: 'error', code: code ?? failed, message: 'The team could not finish', retryable: true });
      else yield event({ type: 'result', status: status === 'cancelled' ? 'cancelled' : 'completed' });
    } finally {
      live.delete(runId);
    }
  }

  const wrapped: EngineAdapter = {
    id: engine.id,
    detect: () => engine.detect(),
    start: (request, signal) => (request.engine === TEAM_ENGINE_ID ? start(request, signal) : engine.start(request, signal)),
    send: (runId, input) =>
      live.has(runId) ? Promise.reject(new EngineInputError('UNSUPPORTED', 'A team takes the next message once it has answered')) : engine.send(runId, input),
    engineIdFor: (id) => (id === TEAM_ENGINE_ID ? id : (engine.engineIdFor?.(id) ?? engine.id)),
  };
  if (engine.closeAll) wrapped.closeAll = () => (engine.closeAll as () => Promise<void>)();
  if (engine.prewarm)
    wrapped.prewarm = (request) => (request.engine === TEAM_ENGINE_ID ? Promise.resolve(false) : (engine.prewarm as NonNullable<EngineAdapter['prewarm']>)(request));
  if (engine.forgetThread) wrapped.forgetThread = (threadId) => (engine.forgetThread as NonNullable<EngineAdapter['forgetThread']>)(threadId);
  return wrapped;
}

/** The team's end, or a stop when it was stopped and its roles take longer than STOP_WAIT_MS to close. */
async function stoppedInTime(outcome: Promise<TeamOutcome>, signal: AbortSignal): Promise<TeamOutcome> {
  let timer: NodeJS.Timeout | undefined;
  let onAbort: () => void = () => undefined;
  const late = new Promise<TeamOutcome>((resolve) => {
    onAbort = () => {
      timer = setTimeout(() => resolve(STOPPED), STOP_WAIT_MS);
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
  try {
    return await Promise.race([outcome, late]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', onAbort);
  }
}
