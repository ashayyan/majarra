import { z } from 'zod';
import { TEAM_ROLES_MAX, TEAM_RUN_STATUSES, TEAM_STYLES, teamDraftSchema, teamRoleId, teamRoleKind } from './model-team.js';
import type { ThreadSummary } from './thread.js';

export const TEAM_ROLE_PROBLEMS = ['ENGINE_MODEL_NOT_ALLOWED', 'ENGINE_NOT_UNATTENDED', 'ENGINE_TERMS_NOT_CHECKED', 'ENGINE_MODEL_NOT_SELECTABLE'] as const;
export const teamRoleProblemSchema = z.strictObject({
  roleId: teamRoleId,
  code: z.enum(TEAM_ROLE_PROBLEMS),
  /** The index of the first backup that may take the role; null when none may. */
  backup: z.number().int().min(0).max(1).nullable(),
});
export type TeamRoleProblem = z.output<typeof teamRoleProblemSchema>;

export const TEAM_LIVE_STATES = ['waiting', 'working', 'needs_you', 'asking', 'done', 'sent_back', 'stopped', 'limit', 'failed'] as const;
export type TeamLiveState = (typeof TEAM_LIVE_STATES)[number];
const used = z.strictObject({ engine: z.string().max(64), model: z.string().max(100).nullable() });
export const teamLiveRoleSchema = z.strictObject({
  roleId: teamRoleId,
  label: z.string().max(60),
  kind: teamRoleKind,
  stage: z.number().int().min(0).max(TEAM_ROLES_MAX - 1).nullable(),
  threadId: z.uuid().nullable(),
  /** What it runs on now, and what the person chose. They differ after a backup took over. */
  used,
  planned: used,
  state: z.enum(TEAM_LIVE_STATES),
  startedAt: z.iso.datetime().nullable(),
  seconds: z.number().min(0),
});
export const teamLiveHelperSchema = z.strictObject({
  threadId: z.uuid(),
  /** The role whose chat started it; null for a helper of the chat itself. */
  roleId: teamRoleId.nullable(),
  title: z.string().max(80),
  state: z.enum(TEAM_LIVE_STATES),
  used,
});
export const teamLiveSchema = z.strictObject({
  /** The team run; null when the chat has helpers and no team. */
  teamRunId: z.uuid().nullable(),
  threadId: z.uuid(),
  teamId: z.uuid().nullable(),
  teamName: z.string().max(60),
  style: z.enum(TEAM_STYLES),
  status: z.enum(TEAM_RUN_STATUSES),
  roles: z.array(teamLiveRoleSchema).max(TEAM_ROLES_MAX),
  helpers: z.array(teamLiveHelperSchema).max(50),
  sentBack: z.number().int().min(0),
  asks: z.strictObject({ used: z.number().int().min(0), max: z.number().int().min(0) }),
});
export type TeamLive = z.output<typeof teamLiveSchema>;

/** The names and parts of a whole team, as it began and as it is, fit in this. */
export const TEAM_WORDS_MAX = 50_000;

export const orchestraRequestSchemas = {
  // The team a chat works with; null turns it off.
  'thread.setTeam': z.strictObject({ threadId: z.uuid(), teamId: z.uuid().nullable() }),
  'team.check': z.union([
    z.strictObject({ teamId: z.uuid(), unattended: z.boolean() }),
    z.strictObject({ draft: teamDraftSchema, unattended: z.boolean() }),
    // The words of a draft that is not saved: refused with SECRET_IN_TEXT when they hold a key.
    z.strictObject({ words: z.string().max(TEAM_WORDS_MAX) }),
  ]),
  'team.live': z.strictObject({ threadId: z.uuid() }),
  'team.continue': z.strictObject({ teamRunId: z.uuid() }),
  'team.keep': z.strictObject({ teamRunId: z.uuid(), roleId: teamRoleId }),
} as const;

export interface OrchestraResponses {
  'thread.setTeam': ThreadSummary;
  'team.check': { ok: boolean; problems: TeamRoleProblem[] };
  'team.live': { live: TeamLive | null };
  /** The new run on the team's chat. */
  'team.continue': { runId: string };
  'team.keep': ThreadSummary;
}
export type OrchestraChannel = keyof typeof orchestraRequestSchemas;

/** Why a reply was not simply the chat's own model: shown as a small mark on the reply. */
export const REPLY_WHY_CODES = ['backup', 'plan_full', 'short_message', 'room_match', 'team'] as const;
export const replyWhySchema = z.strictObject({ code: z.enum(REPLY_WHY_CODES), detail: z.string().max(300) });
export type ReplyWhy = z.output<typeof replyWhySchema>;

export type TeamUpdatedParseResult = { ok: true; payload: TeamLive } | { ok: false; issues: { path: string; code: string }[] };
export function parseTeamUpdatedPayload(payload: unknown): TeamUpdatedParseResult {
  const r = teamLiveSchema.safeParse(payload);
  return r.success ? { ok: true, payload: r.data } : { ok: false, issues: r.error.issues.map((i) => ({ path: i.path.join('.'), code: i.code })) };
}
