/**
 * Model teams over the bridge. Checked and never throws, like the other settings calls: each call
 * answers ok with what main sent (read by teams/model.ts) or a code.
 */
import type { MajarraBridge } from '../bridge';
import { createThread } from '../chat/api';
import type { TeamDraft as TeamPayload } from '../featureRequests';
import { startJob } from '../jobs/api';
import { readLive, type TeamLiveView } from './live';
import { readEstimate, readRun, readTeam, type ModelTeamView, type TeamDraft, type TeamEstimateView, type TeamRoleView, type TeamRunView } from './model';

export type TeamResult<T> = { ok: true; value: T } | { ok: false; code: string };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

async function call<T>(bridge: MajarraBridge, channel: Parameters<MajarraBridge['invoke']>[0], payload: unknown, read: (data: unknown) => T | null): Promise<TeamResult<T>> {
  if (!bridge.channels.includes(channel)) return { ok: false, code: 'NOT_IMPLEMENTED' };
  let reply: unknown;
  try {
    reply = await bridge.invoke(channel, payload as never);
  } catch {
    return { ok: false, code: 'UNAVAILABLE' };
  }
  if (!isRecord(reply) || typeof reply.ok !== 'boolean') return { ok: false, code: 'BAD_RESPONSE' };
  if (!reply.ok) return { ok: false, code: isRecord(reply.error) && typeof reply.error.code === 'string' ? reply.error.code : 'BAD_RESPONSE' };
  const value = read(reply.data);
  return value === null ? { ok: false, code: 'BAD_RESPONSE' } : { ok: true, value };
}

export const listTeams = (bridge: MajarraBridge): Promise<TeamResult<ModelTeamView[]>> =>
  call(bridge, 'team.list', {}, (d) => (isRecord(d) && Array.isArray(d.teams) ? d.teams.flatMap((t) => readTeam(t) ?? []) : null));

/** The draft as main takes it. Short messages can only go to a sidekick there is. */
const payloadOf = ({ id, name, botId, style, quick, asks }: TeamDraft, roles: TeamRoleView[]): TeamPayload => ({
  ...(id !== null && { id }),
  name: name.trim(),
  botId,
  style,
  quick: quick && roles.some((r) => r.kind === 'sidekick'),
  asks,
  roles,
});

export const saveTeam = (bridge: MajarraBridge, draft: TeamDraft, roles: TeamRoleView[]): Promise<TeamResult<ModelTeamView>> => call(bridge, 'team.save', payloadOf(draft, roles), readTeam);

export const ROLE_PROBLEM_CODES = ['ENGINE_MODEL_NOT_ALLOWED', 'ENGINE_NOT_UNATTENDED', 'ENGINE_TERMS_NOT_CHECKED', 'ENGINE_MODEL_NOT_SELECTABLE'] as const;
export type RoleProblemCode = (typeof ROLE_PROBLEM_CODES)[number];

/** A role that may not work as it is picked, and which of its backups may. */
export interface RoleRefusal {
  roleId: string;
  code: RoleProblemCode;
  backup: number | null;
}

function readRefusals(d: unknown): RoleRefusal[] | null {
  if (!isRecord(d) || !Array.isArray(d.problems)) return null;
  const out: RoleRefusal[] = [];
  for (const p of d.problems as unknown[]) {
    const code = isRecord(p) ? ROLE_PROBLEM_CODES.find((c) => c === p.code) : undefined;
    if (!isRecord(p) || !code || typeof p.roleId !== 'string' || (p.backup !== null && p.backup !== 0 && p.backup !== 1)) return null;
    out.push({ roleId: p.roleId, code, backup: p.backup });
  }
  return out;
}

/** Which roles of a draft may not work; `unattended`: with nobody there. A draft with no name yet is checked all the same. */
export const checkDraft = (bridge: MajarraBridge, draft: TeamDraft, roles: TeamRoleView[], unattended: boolean): Promise<TeamResult<RoleRefusal[]>> =>
  call(bridge, 'team.check', { draft: payloadOf(draft.name.trim() === '' ? { ...draft, name: '-' } : draft, roles), unattended }, readRefusals);

export const checkTeam = (bridge: MajarraBridge, teamId: string, unattended: boolean): Promise<TeamResult<RoleRefusal[]>> => call(bridge, 'team.check', { teamId, unattended }, readRefusals);

export const deleteTeam = (bridge: MajarraBridge, id: string): Promise<TeamResult<boolean>> =>
  call(bridge, 'team.delete', { id }, (d) => (isRecord(d) && typeof d.deleted === 'boolean' ? d.deleted : null));

export const estimateTeam = (bridge: MajarraBridge, roles: TeamRoleView[]): Promise<TeamResult<TeamEstimateView>> => call(bridge, 'team.estimate', { roles }, readEstimate);

export const runTeam = (bridge: MajarraBridge, teamId: string, goal: string, secretOk?: true): Promise<TeamResult<{ runId: string; threadIds: string[] }>> =>
  call(bridge, 'team.run', { teamId, goal: goal.trim(), ...(secretOk && { secretOk }) }, (d) =>
    isRecord(d) && typeof d.runId === 'string' && Array.isArray(d.threadIds) && d.threadIds.every((id) => typeof id === 'string')
      ? { runId: d.runId, threadIds: d.threadIds as string[] }
      : null,
  );

/** A new chat of the team's bot with the team turned on, nothing sent yet. */
export async function openTeamChat(bridge: MajarraBridge, { id, name, botId }: Pick<ModelTeamView, 'id' | 'name' | 'botId'>, title = name): Promise<TeamResult<string>> {
  const made = await createThread(bridge, title, botId);
  if (!made.ok) return made;
  const set = await setChatTeam(bridge, made.threadId, id);
  return set.ok ? { ok: true, value: made.threadId } : set;
}

/** The team works on a goal until it is reached, in a chat of its own; answers with that chat. */
export async function startTeamGoal(bridge: MajarraBridge, team: ModelTeamView, goal: string, secretOk?: true): Promise<TeamResult<string>> {
  const chat = await openTeamChat(bridge, team, goal);
  if (!chat.ok) return chat;
  const started = await startJob(bridge, { threadId: chat.value, goal: goal.trim(), persist: true, ...(secretOk && { secretOk }) });
  return started.ok ? chat : started;
}

export const teamRuns = (bridge: MajarraBridge, teamId: string): Promise<TeamResult<TeamRunView[]>> =>
  call(bridge, 'team.runs', { teamId }, (d) => (isRecord(d) && Array.isArray(d.runs) ? d.runs.flatMap((r) => readRun(r) ?? []) : null));

/** Turns a team on for a chat, or off with null; answers with the team the chat has now. */
export const setChatTeam = (bridge: MajarraBridge, threadId: string, teamId: string | null): Promise<TeamResult<{ teamId: string | null }>> =>
  call(bridge, 'thread.setTeam', { threadId, teamId }, (d) => (isRecord(d) && d.id === threadId ? { teamId: typeof d.teamId === 'string' ? d.teamId : null } : null));

export const getTeamLive = (bridge: MajarraBridge, threadId: string): Promise<TeamResult<{ live: TeamLiveView | null }>> =>
  call(bridge, 'team.live', { threadId }, (d) => {
    if (!isRecord(d)) return null;
    if (d.live === null) return { live: null };
    const live = readLive(d.live);
    return live === null ? null : { live };
  });

/** "Go on": a new run for the steps an unfinished one left. */
export const continueTeam = (bridge: MajarraBridge, teamRunId: string): Promise<TeamResult<true>> => call(bridge, 'team.continue', { teamRunId }, (d) => (isRecord(d) && typeof d.runId === 'string' ? true : null));

/** "Keep this one": the chat goes on with that answer and its model. */
export const keepAnswer = (bridge: MajarraBridge, teamRunId: string, roleId: string): Promise<TeamResult<true>> =>
  call(bridge, 'team.keep', { teamRunId, roleId }, (d) => (isRecord(d) && typeof d.id === 'string' ? true : null));

export const exportTeamPack = (bridge: MajarraBridge, teamId: string): Promise<TeamResult<string>> =>
  call(bridge, 'team.exportPack', { teamId }, (d) => (isRecord(d) && typeof d.text === 'string' ? d.text : null));

export const importTeamPack = (bridge: MajarraBridge, text: string, botId: string): Promise<TeamResult<ModelTeamView>> =>
  call(bridge, 'team.importPack', { text, botId }, readTeam);
