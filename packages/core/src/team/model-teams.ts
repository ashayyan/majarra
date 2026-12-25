import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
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
  type TeamPack,
  type TeamRole,
  type TeamRun,
} from '@majarra/shared';
import { holdsSecret } from '../bots/bot-pack.js';
import type { PriceBook } from '../ledger/price-book.js';
import type { BotStore } from '../store/bots.js';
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

/** Team runs listed for a team, newest first. */
export const TEAM_RUNS_LISTED = 10;

export interface ModelTeamsOptions {
  readonly db: DatabaseSync;
  readonly bots: Pick<BotStore, 'get'>;
  readonly book: Pick<PriceBook, 'lookup'>;
  readonly now?: () => Date;
  readonly newId?: () => string;
}

export class ModelTeams {
  readonly #bots: ModelTeamsOptions['bots'];
  readonly #newId: () => string;
  readonly #rows: TeamRows;
  readonly #figures: TeamFigures;

  constructor(options: ModelTeamsOptions) {
    const now = options.now ?? (() => new Date());
    this.#bots = options.bots;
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

}

/** A stored team as the app works with it; null when a role cannot be read. */
export function toTeam(row: TeamRow): ModelTeam | null {
  const roles = readTeamRoles(row.roles);
  return roles === null ? null : { ...row, roles };
}
