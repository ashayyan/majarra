import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  PIPELINE_STEPS_MAX,
  PIPELINE_STEPS_MIN,
  TEAMS_MAX,
  TEAM_PACK_FORMAT,
  TEAM_PACK_TEXT_MAX,
  TEAM_PACK_VERSION,
  readTeamPack,
  readTeamRoles,
  teamDraftSchema,
  teamRoleEstimateSchema,
  type ModelTeam,
  type TeamDraft,
  type TeamEstimate,
  type TeamLiveState,
  type TeamPack,
  type TeamRole,
  type TeamRun,
} from '@majarra/shared';
import { holdsSecret } from '../bots/bot-pack.js';
import type { PriceBook } from '../ledger/price-book.js';
import type { BotStore } from '../store/bots.js';
import { PipelineError, type Pipeline, type PipelineResult, type PipelineRole, type PipelineStepStatus } from './pipeline.js';
import { rolePart } from './role-brief.js';
import { pickProblem } from './team-check.js';
import { TeamFigures } from './team-figures.js';
import { TeamRows, type TeamRow } from './team-rows.js';

/**
 * The teams the person designed (2026-12-17, orchestra 2026-12-24): saved, estimated, shared as
 * packs, and what their last runs took.
 *
 * - Engines the policy does not allow (terms not checked, a model outside its list) are refused
 *   when the team is saved, a backup too.
 * - After a run each role's real cost, list value, time and turns are stored beside the estimate
 *   shown before it, from the runs it made for this team run only; the runs themselves carry their
 *   effort, so later estimates learn from them.
 * - Packs: a team without a bot or any key, checked for anything shaped like a secret both ways.
 */

export type ModelTeamErrorCode = 'NOT_FOUND' | 'BOT_GONE' | 'TEAMS_FULL' | 'ENGINE_NOT_ALLOWED' | 'PACK_INVALID' | 'PACK_SECRET';

export class ModelTeamError extends Error {
  constructor(
    readonly code: ModelTeamErrorCode,
    /** The name of the role it is about. */
    readonly role?: string,
  ) {
    super(`Model team: ${code}${role === undefined ? '' : ` (${role})`}`);
    this.name = 'ModelTeamError';
  }
}

/** Where a role stands on the team panel, from how its part of the pipeline stands. */
const ROLE_STATE: Readonly<Record<PipelineStepStatus, TeamLiveState>> = {
  not_started: 'waiting',
  done: 'done',
  error: 'failed',
  cancelled: 'stopped',
  budget: 'limit',
  cap: 'limit',
};

/** Team runs listed for a team, newest first. */
export const TEAM_RUNS_LISTED = 10;

export interface ModelTeamsOptions {
  readonly db: DatabaseSync;
  readonly bots: Pick<BotStore, 'get'>;
  /** What `run` works with; without it there is nothing to run a team on its own, only in a chat. */
  readonly pipeline?: Pick<Pipeline, 'start'>;
  readonly book: Pick<PriceBook, 'lookup'>;
  readonly now?: () => Date;
  readonly newId?: () => string;
}

export class ModelTeams {
  readonly #bots: ModelTeamsOptions['bots'];
  readonly #pipeline: Pick<Pipeline, 'start'> | null;
  readonly #newId: () => string;
  readonly #rows: TeamRows;
  readonly #figures: TeamFigures;

  constructor(options: ModelTeamsOptions) {
    const now = options.now ?? (() => new Date());
    this.#bots = options.bots;
    this.#pipeline = options.pipeline ?? null;
    this.#newId = options.newId ?? randomUUID;
    this.#rows = new TeamRows(options.db, now);
    this.#figures = new TeamFigures({ db: options.db, book: options.book, now });
  }

  list(): ModelTeam[] {
    return this.#rows.teams().flatMap((r) => {
      const team = toTeam(r);
      return team === null ? [] : [team];
    });
  }

  get(id: string): ModelTeam | null {
    const row = this.#rows.team(id);
    return row === null ? null : toTeam(row);
  }

  /** Makes a team, or with an id changes that one. Every bot it names must be live; every engine and model allowed. */
  save(input: TeamDraft): ModelTeam {
    const { id, ...draft } = teamDraftSchema.parse(input);
    this.#check(draft);
    if (id !== undefined) {
      if (!this.#rows.changeTeam(id, draft)) throw new ModelTeamError('NOT_FOUND');
      return this.get(id) as ModelTeam;
    }
    if (this.#rows.teams().length >= TEAMS_MAX) throw new ModelTeamError('TEAMS_FULL');
    const made = this.#newId();
    this.#rows.addTeam(made, draft);
    return this.get(made) as ModelTeam;
  }

  delete(id: string): boolean {
    return this.#rows.deleteTeam(id);
  }

  /** Per role and for the team, from the person's own past runs only. */
  estimate(roles: readonly Pick<TeamRole, 'engine' | 'model' | 'effort'>[]): TeamEstimate {
    return this.#figures.estimate(roles);
  }

  /**
   * Runs a saved team on a goal as a pipeline. Each role's estimate is stored first; when the
   * pipeline ends each role's real cost and time are stored beside it. A pipeline is one role after
   * the other: a team with more to it throws PipelineError.
   */
  run(teamId: string, goal: string, signal?: AbortSignal): { runId: string; threadIds: readonly string[]; done: Promise<TeamRun> } {
    const row = this.#rows.team(teamId);
    const team = row === null ? null : toTeam(row);
    if (row === null || team === null) throw new ModelTeamError('NOT_FOUND');
    this.#check(team);
    if (this.#pipeline === null || !isLine(team)) throw new PipelineError('BAD_STEPS');
    const line = [...team.roles].sort((a, b) => (a.stage ?? 0) - (b.stage ?? 0));
    const estimates = line.map((r) => this.#figures.estimateRole(r));
    const roles: PipelineRole[] = line.map((r) => ({
      name: r.label,
      part: rolePart(r),
      engine: r.engine,
      ...(r.model !== null && { model: r.model }),
      ...(r.effort !== null && { effort: r.effort }),
      ...(r.capUsd !== null && { capUsd: r.capUsd }),
    }));
    const runId = this.#newId();
    // The first run starts before its role has a row: it waits here until the roles are written.
    let early: { step: number; run: string }[] | null = [];
    let started: ReturnType<Pipeline['start']>;
    // No transaction around this: the pipeline sends its first message (which writes) at once.
    this.#rows.startRun({ id: runId, team: row, prompt: goal });
    try {
      started = this.#pipeline.start({
        title: team.name,
        goal,
        botIds: line.map((r) => r.botId ?? team.botId),
        roles,
        onRun: (step, run) => {
          if (early !== null) {
            early.push({ step, run });
            return;
          }
          try {
            this.#rows.addTurn(runId, step, run);
          } catch {
            // Store gone (app quit): the run's own rows still record it.
          }
        },
        ...(signal !== undefined && { signal }),
      });
    } catch (error) {
      this.#rows.dropRun(runId);
      throw error;
    }
    this.#rows.addRoles(
      runId,
      line.map((role, i) => ({ role, stage: i, threadId: started.threadIds[i] as string, estimate: estimates[i] })),
    );
    for (const { step, run } of early) this.#rows.addTurn(runId, step, run);
    early = null;
    const done = started.done.then((result) => this.#finish(runId, result));
    return { runId, threadIds: started.threadIds, done };
  }

  /** The team's last runs, newest first, each role with its estimate and what it really took. */
  runs(teamId: string): TeamRun[] {
    return this.#rows.runsOf(teamId, TEAM_RUNS_LISTED).map((r) => {
      const rows = this.#rows.roles(r.id);
      const roles = readTeamRoles(rows.map((x) => x.role)) ?? [];
      return {
        id: r.id,
        teamId,
        status: r.status,
        startedAt: r.startedAt,
        endedAt: r.endedAt,
        sentBack: r.sentBack,
        roles: rows.flatMap((x, i) => {
          const role = roles[i];
          const estimate = teamRoleEstimateSchema.safeParse(x.estimate);
          if (role === undefined || !estimate.success) return [];
          const { id, kind, label, engine, model, effort, capUsd } = role;
          const { stage, threadId, status, costUsd, listUsd, seconds, turns } = x;
          return [{ roleId: id, kind, label, engine, model, effort, stage, capUsd, threadId, status, estimate: estimate.data, costUsd, listUsd, seconds, turns }];
        }),
      };
    });
  }

  /** A team as a pack: its design only; never a bot or a key. */
  exportPack(teamId: string): string {
    const team = this.get(teamId);
    if (team === null) throw new ModelTeamError('NOT_FOUND');
    const { name, style, quick, asks } = team;
    const pack: TeamPack = { format: TEAM_PACK_FORMAT, version: TEAM_PACK_VERSION, name, style, quick, asks, roles: team.roles.map((r) => ({ ...r, botId: null })) };
    if (holdsSecret(pack)) throw new ModelTeamError('PACK_SECRET');
    return JSON.stringify(pack, null, 2);
  }

  /** Reads a pack and saves it as a new team working as the bot the person picked. */
  importPack(text: string, botId: string): ModelTeam {
    if (text.length > TEAM_PACK_TEXT_MAX) throw new ModelTeamError('PACK_INVALID');
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      throw new ModelTeamError('PACK_INVALID');
    }
    if (holdsSecret(raw)) throw new ModelTeamError('PACK_SECRET');
    const pack = readTeamPack(raw);
    if (pack === null) throw new ModelTeamError('PACK_INVALID');
    const { name, style, quick, asks, roles } = pack;
    return this.save({ name, style, quick, asks, roles, botId });
  }

  /** Throws for a bot that is gone and for a role whose engine or model, or a backup's, may not run. */
  #check(team: Pick<ModelTeam, 'botId' | 'roles'>): void {
    if (this.#bots.get(team.botId) === null) throw new ModelTeamError('BOT_GONE');
    for (const role of team.roles) {
      if (role.botId !== null && this.#bots.get(role.botId) === null) throw new ModelTeamError('BOT_GONE', role.label);
      if ([role, ...role.backups].some((pick) => pickProblem(pick, { unattended: false }) !== null)) throw new ModelTeamError('ENGINE_NOT_ALLOWED', role.label);
    }
  }

  #finish(runId: string, result: PipelineResult): TeamRun {
    try {
      result.steps.forEach((step, i) => {
        this.#rows.finishRole(runId, i, { status: step.status, state: ROLE_STATE[step.status], ...this.#figures.taken(this.#rows.turns(runId, i)) });
      });
      this.#rows.finishRun(runId, result.status, result.sentBack);
    } catch {
      // Store gone (app quit): nothing left to record.
    }
    const teamId = this.#rows.run(runId)?.teamId ?? null;
    const found = teamId === null ? undefined : this.runs(teamId).find((r) => r.id === runId);
    return (
      found ?? { id: runId, teamId: teamId ?? runId, status: result.status, startedAt: '', endedAt: null, sentBack: result.sentBack, roles: [] }
    );
  }
}

/** True for a team a pipeline can run as it was designed: one role after the other, nothing more. */
function isLine(team: ModelTeam): boolean {
  const stages = new Set(team.roles.map((r) => r.stage));
  return (
    team.style === 'work' &&
    team.roles.length >= PIPELINE_STEPS_MIN &&
    team.roles.length <= PIPELINE_STEPS_MAX &&
    stages.size === team.roles.length &&
    !stages.has(null) &&
    team.roles.every((r) => r.backups.length === 0 && r.minutes === null)
  );
}

/** A stored team as the app works with it; null when a role cannot be read. */
export function toTeam(row: TeamRow): ModelTeam | null {
  const roles = readTeamRoles(row.roles);
  return roles === null ? null : { ...row, roles };
}
