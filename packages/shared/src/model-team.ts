import { z } from 'zod';
import { AVAILABLE_BOT_ENGINES, botFallbacksSchema, fallbackRepeatsMain, isBotModelId, type BotEngine } from './bot.js';
import { secretOk } from './paste.js';
import { PIPELINE_GOAL_MAX } from './pipeline.js';

/**
 * Model teams (2026-12-17, owner's ask): the person makes an orchestrator mode of their own. A team
 * is a row per role (Planner, Builder, Reviewer, Researcher, or a name of their own); each row picks
 * the engine, the model, how hard it thinks (effort) and a cost cap. Before a run Majarra shows an
 * estimate per role and for the team from the person's own past runs; the team runs as a pipeline
 * (P12-H4) and every role works as the team's bot, so no role has more access than that bot.
 */

export const OLD_TEAM_ROLE_KINDS = Object.freeze(['planner', 'builder', 'reviewer', 'researcher', 'custom'] as const);
export type OldTeamRoleKind = (typeof OLD_TEAM_ROLE_KINDS)[number];

/** How hard a role thinks, in Majarra's words; each engine's own setting is in ENGINE_EFFORT. */
export const TEAM_EFFORTS = Object.freeze(['low', 'medium', 'high', 'max'] as const);
export type TeamEffort = (typeof TEAM_EFFORTS)[number];

export const OLD_TEAM_ROLES_MIN = 2;
export const OLD_TEAM_ROLES_MAX = 5;
export const TEAM_NAME_MAX = 60;
export const TEAM_ROLE_LABEL_MAX = 40;
export const TEAM_CAP_MAX_USD = 100;
export const TEAM_GOAL_MAX = PIPELINE_GOAL_MAX;
export const TEAMS_MAX = 50;
/** Past runs an estimate reads: the last 30 days. */
export const TEAM_ESTIMATE_DAYS = 30;
export const TEAM_PACK_FORMAT = 'majarra.team-pack';
export const TEAM_PACK_VERSION = 1;
export const TEAM_PACK_TEXT_MAX = 20_000;

/**
 * Each engine's real effort setting, and the value each Majarra level becomes. An engine that is
 * not here has no setting, and the team builder hides effort for it.
 * - claude: Claude Code's `--effort` flag (low, medium, high, xhigh, max).
 * - codex: the app-server's `effort` on `turn/start` (Codex's reasoning effort: minimal to xhigh).
 * - openai, gemini, xai: the chat API's `reasoning_effort` (low, medium, high; no higher level).
 */
export const ENGINE_EFFORT: Readonly<Partial<Record<BotEngine, Readonly<Partial<Record<TeamEffort, string>>>>>> = Object.freeze({
  claude: { low: 'low', medium: 'medium', high: 'high', max: 'max' },
  codex: { low: 'low', medium: 'medium', high: 'high', max: 'xhigh' },
  openai: { low: 'low', medium: 'medium', high: 'high' },
  gemini: { low: 'low', medium: 'medium', high: 'high' },
  xai: { low: 'low', medium: 'medium', high: 'high' },
});

/** The levels an engine offers, in order; empty when it has no effort setting. */
export function effortLevels(engine: string): readonly TeamEffort[] {
  const map = ENGINE_EFFORT[engine as BotEngine];
  return map === undefined ? [] : TEAM_EFFORTS.filter((e) => map[e] !== undefined);
}

/** The engine's own value for a level, or null when the engine has no such setting or level. */
export function engineEffort(engine: string, effort: string | null | undefined): string | null {
  if (effort === null || effort === undefined) return null;
  return ENGINE_EFFORT[engine as BotEngine]?.[effort as TeamEffort] ?? null;
}

// eslint-disable-next-line no-control-regex
const ONE_LINE = /^[^\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]*$/;

export const oldTeamRoleSchema = z
  .strictObject({
    kind: z.enum(OLD_TEAM_ROLE_KINDS),
    /** A name of the person's own for a custom role; '' for the named kinds. */
    label: z.string().trim().max(TEAM_ROLE_LABEL_MAX).regex(ONE_LINE),
    engine: z.enum(AVAILABLE_BOT_ENGINES),
    /** null: the engine's default model. */
    model: z.string().refine(isBotModelId, { message: 'Not a model name' }).nullable(),
    /** null: the engine's own default effort. */
    effort: z.enum(TEAM_EFFORTS).nullable(),
    /** The most this role may spend in one run, in US dollars; null: no cap of its own. */
    capUsd: z.number().finite().positive().max(TEAM_CAP_MAX_USD).nullable(),
  })
  .refine((r) => r.kind !== 'custom' || r.label.length > 0, { message: 'A custom role needs a name', path: ['label'] })
  .refine((r) => r.effort === null || engineEffort(r.engine, r.effort) !== null, { message: 'This engine has no such effort', path: ['effort'] });
export type OldTeamRole = z.infer<typeof oldTeamRoleSchema>;

const teamName = z.string().trim().min(1).max(TEAM_NAME_MAX).regex(ONE_LINE);
const teamRoles = z.array(oldTeamRoleSchema).min(OLD_TEAM_ROLES_MIN).max(OLD_TEAM_ROLES_MAX);

export const modelTeamSchema = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  /** Every role works as this bot, with its tools and approval level. */
  botId: z.uuid(),
  roles: z.array(oldTeamRoleSchema),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ModelTeam = z.infer<typeof modelTeamSchema>;

/** One role's estimate from the person's own runs of that engine, model and effort in 30 days. */
export const teamRoleEstimateSchema = z.strictObject({
  /** Finished runs the estimate read; 0 means "no runs yet" and every figure below is null. */
  runs: z.number().int().min(0),
  /** A plan account (Claude Code, Codex, Copilot): the plan covers it. */
  plan: z.boolean(),
  /** What the role would cost, low to high; null on a plan account or without priced runs. */
  lowUsd: z.number().min(0).nullable(),
  highUsd: z.number().min(0).nullable(),
  /** On a plan account: the same work at the API list prices, low to high; null when unpriced. */
  listLowUsd: z.number().min(0).nullable(),
  listHighUsd: z.number().min(0).nullable(),
  /** The usual time one run takes, in seconds; null without runs. */
  seconds: z.number().min(0).nullable(),
});
export type TeamRoleEstimate = z.infer<typeof teamRoleEstimateSchema>;

export const teamEstimateSchema = z.strictObject({
  roles: z.array(teamRoleEstimateSchema),
  /** Sums over the roles that have figures; roles without runs are counted in `unknownRoles`. */
  lowUsd: z.number().min(0),
  highUsd: z.number().min(0),
  listLowUsd: z.number().min(0),
  listHighUsd: z.number().min(0),
  seconds: z.number().min(0),
  unknownRoles: z.number().int().min(0),
});
export type TeamEstimate = z.infer<typeof teamEstimateSchema>;

/** Why a team call was refused (a gone team or bot answers NOT_FOUND). */
export const TEAM_ERROR_CODES = Object.freeze(['TEAMS_FULL', 'ENGINE_NOT_ALLOWED', 'PACK_INVALID', 'PACK_SECRET'] as const);
export type TeamErrorCode = (typeof TEAM_ERROR_CODES)[number];

export const TEAM_RUN_STATUSES = Object.freeze(['running', 'done', 'error', 'cancelled', 'budget', 'cap', 'sent_back_limit', 'interrupted', 'refused'] as const);
export const TEAM_ROLE_RUN_STATUSES = Object.freeze(['not_started', 'running', 'done', 'error', 'cancelled', 'budget', 'cap', 'interrupted'] as const);

/** One role in one team run: what was estimated before and what it really took. */
export const teamRoleRunSchema = z.strictObject({
  kind: z.enum(OLD_TEAM_ROLE_KINDS),
  label: z.string(),
  engine: z.string(),
  model: z.string().nullable(),
  effort: z.enum(TEAM_EFFORTS).nullable(),
  threadId: z.uuid(),
  status: z.enum(TEAM_ROLE_RUN_STATUSES),
  capUsd: z.number().nullable(),
  estimate: teamRoleEstimateSchema,
  /** Real cost (null on a plan account or unpriced), list-price value, seconds and turns. */
  costUsd: z.number().min(0).nullable(),
  listUsd: z.number().min(0).nullable(),
  seconds: z.number().min(0).nullable(),
  turns: z.number().int().min(0),
});
export type TeamRoleRun = z.infer<typeof teamRoleRunSchema>;

export const teamRunSchema = z.strictObject({
  id: z.uuid(),
  teamId: z.uuid(),
  status: z.enum(TEAM_RUN_STATUSES),
  startedAt: z.string(),
  endedAt: z.string().nullable(),
  sentBack: z.number().int().min(0),
  roles: z.array(teamRoleRunSchema),
});
export type TeamRun = z.infer<typeof teamRunSchema>;

export const teamPackSchema = z.strictObject({
  format: z.literal(TEAM_PACK_FORMAT),
  version: z.literal(TEAM_PACK_VERSION),
  name: teamName,
  roles: teamRoles,
});
export type TeamPack = z.infer<typeof teamPackSchema>;

export const modelTeamRequestSchemas = {
  'team.list': z.strictObject({}),
  'team.save': z.strictObject({ id: z.uuid().optional(), name: teamName, botId: z.uuid(), roles: teamRoles }),
  'team.delete': z.strictObject({ id: z.uuid() }),
  'team.estimate': z.strictObject({ roles: teamRoles }),
  'team.run': z.strictObject({ teamId: z.uuid(), goal: z.string().trim().min(1).max(TEAM_GOAL_MAX), secretOk }),
  'team.runs': z.strictObject({ teamId: z.uuid() }),
  'team.exportPack': z.strictObject({ teamId: z.uuid() }),
  'team.importPack': z.strictObject({ text: z.string().min(1).max(TEAM_PACK_TEXT_MAX), botId: z.uuid() }),
} as const;

export const modelTeamResponseSchemas = {
  'team.list': z.strictObject({ teams: z.array(modelTeamSchema) }),
  'team.save': modelTeamSchema,
  'team.delete': z.strictObject({ deleted: z.boolean() }),
  'team.estimate': teamEstimateSchema,
  'team.run': z.strictObject({ runId: z.uuid(), threadIds: z.array(z.uuid()).min(1).max(13) }),
  'team.runs': z.strictObject({ runs: z.array(teamRunSchema) }),
  'team.exportPack': z.strictObject({ text: z.string() }),
  'team.importPack': modelTeamSchema,
} as const;

export type ModelTeamResponses = { [K in keyof typeof modelTeamResponseSchemas]: z.output<(typeof modelTeamResponseSchemas)[K]> };

/** A team as the person designs it (orchestra). `oldTeamRoleSchema` above only reads what was saved before. */
export const TEAM_ROLE_KINDS = Object.freeze(['planner', 'builder', 'executor', 'reviewer', 'researcher', 'merger', 'sidekick', 'custom'] as const);
export type TeamRoleKind = (typeof TEAM_ROLE_KINDS)[number];
export const TEAM_STYLES = Object.freeze(['work', 'compare'] as const);
export const TEAM_ROLES_MIN = 1;
export const TEAM_ROLES_MAX = 12;
export const TEAM_PARALLEL_MAX = 4;
export const TEAM_PART_MAX = 500;
export const TEAM_MINUTES_MAX = 240;
export const TEAM_SEND_BACKS_MAX = 5;
export const TEAM_SEND_BACKS_DEFAULT = 2;
export const TEAM_ASKS_MAX = 30;
export const TEAM_ASKS_DEFAULT = 10;

export const teamRoleKind = z.enum(TEAM_ROLE_KINDS);
export const teamRoleId = z.string().regex(/^[a-z0-9]{1,12}$/);
export const teamRoleSchema = z
  .strictObject({
    id: teamRoleId,
    kind: teamRoleKind,
    label: z.string().trim().min(1).max(TEAM_ROLE_LABEL_MAX).regex(ONE_LINE),
    /** What it does, in the person's words; null: what its kind says. */
    part: z.string().trim().min(1).max(TEAM_PART_MAX).nullable(),
    /** null: the chat's own bot. */
    botId: z.uuid().nullable(),
    engine: z.enum(AVAILABLE_BOT_ENGINES),
    model: z.string().refine(isBotModelId, { message: 'Not a model name' }).nullable(),
    effort: z.enum(TEAM_EFFORTS).nullable(),
    /** The step it works in; the same number is side by side; null only for the sidekick. */
    stage: z.number().int().min(0).max(TEAM_ROLES_MAX - 1).nullable(),
    reviews: z.strictObject({ sendBacks: z.number().int().min(1).max(TEAM_SEND_BACKS_MAX) }).nullable(),
    backups: botFallbacksSchema,
    capUsd: z.number().finite().positive().max(TEAM_CAP_MAX_USD).nullable(),
    minutes: z.number().int().min(1).max(TEAM_MINUTES_MAX).nullable(),
  })
  .refine((r) => (r.kind === 'sidekick') === (r.stage === null), { message: 'Only the sidekick has no step', path: ['stage'] })
  .refine((r) => r.effort === null || engineEffort(r.engine, r.effort) !== null, { message: 'This engine has no such effort', path: ['effort'] })
  .refine((r) => !fallbackRepeatsMain(r, r.backups), { message: 'A backup repeats the main pick', path: ['backups'] });
export type TeamRole = z.output<typeof teamRoleSchema>;

export const teamDraftSchema = z
  .strictObject({
    id: z.uuid().optional(),
    name: teamName,
    botId: z.uuid(),
    style: z.enum(TEAM_STYLES),
    /** A short message goes to the sidekick alone. */
    quick: z.boolean(),
    asks: z.number().int().min(1).max(TEAM_ASKS_MAX),
    roles: z.array(teamRoleSchema).min(TEAM_ROLES_MIN).max(TEAM_ROLES_MAX),
  })
  .superRefine((team, ctx) => {
    const bad = (message: string, index?: number): void => ctx.addIssue({ code: 'custom', path: index === undefined ? ['roles'] : ['roles', index], message });
    const stages = team.roles.flatMap((r) => (r.stage === null ? [] : [r.stage]));
    if (stages.length === 0) bad('A team needs a step');
    if (Math.max(-1, ...stages) + 1 !== new Set(stages).size) bad('Steps run from 0 with no gap');
    const sidekicks = team.roles.filter((r) => r.kind === 'sidekick').length;
    if (sidekicks > 1) bad('One sidekick at most');
    if (team.quick && sidekicks === 0) bad('Quick answers need a sidekick');
    const ids = new Set<string>();
    const labels = new Set<string>();
    team.roles.forEach((r, i) => {
      if (r.reviews !== null && r.stage === 0) bad('Nothing comes before this review', i);
      if (ids.has(r.id) || labels.has(r.label.toLowerCase())) bad('Two roles share a name', i);
      ids.add(r.id);
      labels.add(r.label.toLowerCase());
    });
  });
export type TeamDraft = z.output<typeof teamDraftSchema>;
