/**
 * Model teams over the bridge. Checked and never throws, like the other settings calls: each call
 * answers ok with what main sent (read by teams/model.ts) or a code.
 */
import type { MajarraBridge } from '../bridge';
import { readEstimate, readRun, readTeam, type ModelTeamView, type TeamEstimateView, type TeamRoleView, type TeamRunView } from './model';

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

export const saveTeam = (bridge: MajarraBridge, input: { id: string | null; name: string; botId: string; roles: TeamRoleView[] }): Promise<TeamResult<ModelTeamView>> =>
  call(bridge, 'team.save', { ...(input.id !== null && { id: input.id }), name: input.name.trim(), botId: input.botId, roles: input.roles }, readTeam);

export const deleteTeam = (bridge: MajarraBridge, id: string): Promise<TeamResult<boolean>> =>
  call(bridge, 'team.delete', { id }, (d) => (isRecord(d) && typeof d.deleted === 'boolean' ? d.deleted : null));

export const estimateTeam = (bridge: MajarraBridge, roles: TeamRoleView[]): Promise<TeamResult<TeamEstimateView>> => call(bridge, 'team.estimate', { roles }, readEstimate);

export const runTeam = (bridge: MajarraBridge, teamId: string, goal: string): Promise<TeamResult<{ runId: string; threadIds: string[] }>> =>
  call(bridge, 'team.run', { teamId, goal: goal.trim() }, (d) =>
    isRecord(d) && typeof d.runId === 'string' && Array.isArray(d.threadIds) && d.threadIds.every((id) => typeof id === 'string')
      ? { runId: d.runId, threadIds: d.threadIds as string[] }
      : null,
  );

export const teamRuns = (bridge: MajarraBridge, teamId: string): Promise<TeamResult<TeamRunView[]>> =>
  call(bridge, 'team.runs', { teamId }, (d) => (isRecord(d) && Array.isArray(d.runs) ? d.runs.flatMap((r) => readRun(r) ?? []) : null));

export const exportTeamPack = (bridge: MajarraBridge, teamId: string): Promise<TeamResult<string>> =>
  call(bridge, 'team.exportPack', { teamId }, (d) => (isRecord(d) && typeof d.text === 'string' ? d.text : null));

export const importTeamPack = (bridge: MajarraBridge, text: string, botId: string): Promise<TeamResult<ModelTeamView>> =>
  call(bridge, 'team.importPack', { text, botId }, readTeam);
