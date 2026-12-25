import { checkTeam, type ModelTeams, type Orchestrator, type TeamEngineDeps, type TeamRunner, type ThreadStore } from '@majarra/core';
import type { IpcRequest, OrchestraResponses, TeamLive, ThreadChangedPayload, ThreadSummary } from '@majarra/shared';
import { askBarTitle } from './ask-bar.js';
import type { AuditForIpc } from './handlers.js';
import { BusyError, NotFoundError } from './ipc-router.js';

/** How far apart two pushes of one chat's team are, at least. */
export const TEAM_PUSH_MS = 250;

export interface OrchestraDeps {
  readonly teams: Pick<ModelTeams, 'get'>;
  readonly runner: Pick<TeamRunner, 'live' | 'chatOf' | 'askedIn' | 'keep'>;
  readonly threads: Pick<ThreadStore, 'createFor' | 'setTeam'>;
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

  return {
    setTeam(threadId, teamId) {
      free(threadId);
      return changed(found(threads.setTeam(threadId, teamId)));
    },
    check(ask) {
      // The paste gate has read them, and let them through.
      if ('words' in ask) return { ok: true, problems: [] };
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
    run(teamId, goal) {
      const team = found(teams.get(teamId));
      return threads.createFor({ title: askBarTitle(goal), botId: team.botId }, (threadId) => {
        threads.setTeam(threadId, team.id);
        return { runId: orchestrator.send({ threadId, text: goal, presence: 'here' }).runId, threadIds: [threadId] };
      });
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
