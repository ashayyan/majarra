import { checkTeam, type BotStore, type ModelTeams, type Orchestrator, type TeamEngineDeps, type TeamRunner, type ThreadStore } from '@majarra/core';
import {
  TEAM_ASKS_DEFAULT,
  TEAM_NAME_MAX,
  TEAM_ROLE_LABEL_MAX,
  TEAM_SEND_BACKS_DEFAULT,
  type IpcRequest,
  type ModelTeam,
  type OrchestraResponses,
  type TeamLive,
  type TeamRole,
  type ThreadChangedPayload,
  type ThreadSummary,
} from '@majarra/shared';
import { askBarTitle } from './ask-bar.js';
import type { AuditForIpc } from './handlers.js';
import { BusyError, NotFoundError } from './ipc-router.js';

/** How far apart two pushes of one chat's team are, at least. */
export const TEAM_PUSH_MS = 250;

export interface OrchestraDeps {
  readonly teams: Pick<ModelTeams, 'get' | 'list' | 'save'>;
  readonly runner: Pick<TeamRunner, 'live' | 'chatOf' | 'askedIn' | 'keep'>;
  readonly threads: Pick<ThreadStore, 'create' | 'setTeam' | 'dropUnused'>;
  readonly bots: Pick<BotStore, 'get'>;
  readonly orchestrator: Pick<Orchestrator, 'send' | 'forgetThread'>;
  /** A reply is being made in the chat, or a goal is open there. */
  readonly busy: (threadId: string) => boolean;
  readonly onChanged: (change: ThreadChangedPayload) => void;
}

/** A chat's team for the window. Errors are the stores' and the orchestrator's own, or NotFoundError and BusyError. */
export interface OrchestraForIpc {
  setTeam(threadId: string, teamId: string | null): ThreadSummary;
  check(ask: IpcRequest<'team.check'>): OrchestraResponses['team.check'];
  live(threadId: string): TeamLive | null;
  /** Sends what a team run was asked again: the team goes on from the answers it has. */
  goOn(teamRunId: string): { runId: string };
  keep(teamRunId: string, roleId: string): ThreadSummary;
  /** A new chat with the team on, and the goal sent there. */
  run(teamId: string, goal: string): { runId: string; threadIds: string[] };
  /** Bots one after the other, the last one reviewing: a team of theirs with that name, made when there is none. */
  runBots(ask: { readonly title: string; readonly goal: string; readonly botIds: readonly string[] }): { threadIds: string[] };
}

export function createOrchestra(deps: OrchestraDeps): OrchestraForIpc {
  const { teams, runner, threads, orchestrator } = deps;
  const found = <T>(value: T | null): T => {
    if (value === null) throw new NotFoundError();
    return value;
  };
  const free = (threadId: string): void => {
    if (deps.busy(threadId)) throw new BusyError();
  };
  /** The chat works on something else from its next message. */
  const changed = (summary: ThreadSummary): ThreadSummary => {
    orchestrator.forgetThread(summary.id);
    deps.onChanged({ threadId: summary.id, what: 'list' });
    return summary;
  };

  const run = (team: ModelTeam, goal: string): { runId: string; threadIds: string[] } => {
    const chat = threads.create({ title: askBarTitle(goal), botId: team.botId });
    try {
      threads.setTeam(chat.id, team.id);
      const { runId } = orchestrator.send({ threadId: chat.id, text: goal, presence: 'here' });
      return { runId, threadIds: [chat.id] };
    } catch (error) {
      threads.dropUnused(chat.id);
      throw error;
    }
  };

  /** The bots as roles: each with its own engine, model and backups, one step after the other. */
  const rolesOf = (botIds: readonly string[]): TeamRole[] => {
    const taken = new Set<string>();
    return botIds.map((botId, stage) => {
      const bot = found(deps.bots.get(botId));
      let label = bot.name.slice(0, TEAM_ROLE_LABEL_MAX);
      for (let n = 2; taken.has(label.toLowerCase()); n += 1) label = `${bot.name.slice(0, TEAM_ROLE_LABEL_MAX - 3)} ${String(n)}`;
      taken.add(label.toLowerCase());
      const last = stage === botIds.length - 1;
      return {
        id: `r${String(stage + 1)}`,
        kind: last ? 'reviewer' : 'builder',
        label,
        part: null,
        botId,
        engine: bot.engine as TeamRole['engine'],
        model: bot.model,
        effort: null,
        stage,
        reviews: last ? { sendBacks: TEAM_SEND_BACKS_DEFAULT } : null,
        backups: bot.fallbacks,
        capUsd: null,
        minutes: null,
      };
    });
  };

  return {
    setTeam(threadId, teamId) {
      free(threadId);
      return changed(found(threads.setTeam(threadId, teamId)));
    },
    check(ask) {
      const { roles } = 'draft' in ask ? ask.draft : found(teams.get(ask.teamId));
      const problems = checkTeam(roles, { unattended: ask.unattended });
      return { ok: problems.every((p) => p.backup !== null), problems };
    },
    live: (threadId) => runner.live(threadId),
    goOn(teamRunId) {
      const { threadId, text } = found(runner.askedIn(teamRunId));
      free(threadId);
      return { runId: orchestrator.send({ threadId, text, presence: 'here' }).runId };
    },
    keep(teamRunId, roleId) {
      free(found(runner.chatOf(teamRunId)));
      return changed(found(runner.keep(teamRunId, roleId)));
    },
    run: (teamId, goal) => run(found(teams.get(teamId)), goal),
    runBots({ title, goal, botIds }) {
      const name = title.slice(0, TEAM_NAME_MAX).trim();
      const same = teams.list().find((t) => t.name === name && t.roles.length === botIds.length && botIds.every((id, i) => t.roles.find((r) => r.stage === i)?.botId === id));
      const team = same ?? teams.save({ name, style: 'work', quick: false, asks: TEAM_ASKS_DEFAULT, roles: rolesOf(botIds), botId: botIds[0] as string });
      return { threadIds: run(team, goal).threadIds };
    },
  };
}

/** The runner the team engine works with: each team that starts is in the audit log, by its name and never with what it was asked. */
export function auditedRunner(runner: Pick<TeamRunner, 'prepare' | 'run'>, audit: Pick<AuditForIpc, 'record'>): ReturnType<TeamEngineDeps['runner']> {
  return {
    prepare: (threadId, team) => runner.prepare(threadId, team),
    run: (prepared, turn, signal) => {
      audit.record({ kind: 'job_change', runId: turn.runId, summary: `team started: ${prepared.team.name} (${String(prepared.seats.length)} roles)` });
      return runner.run(prepared, turn, signal);
    },
  };
}

/** Pushes how a chat's team stands: at once, then at most every TEAM_PUSH_MS, and always what came last. */
export function pacedTeamPush(push: (live: TeamLive) => void, everyMs: number = TEAM_PUSH_MS): (live: TeamLive) => void {
  const waiting = new Map<string, TeamLive | null>();
  const send = (live: TeamLive): void => {
    waiting.set(live.threadId, null);
    push(live);
    setTimeout(() => {
      const next = waiting.get(live.threadId);
      waiting.delete(live.threadId);
      if (next) send(next);
    }, everyMs).unref();
  };
  return (live) => {
    if (waiting.has(live.threadId)) waiting.set(live.threadId, live);
    else send(live);
  };
}
