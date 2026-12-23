import { randomUUID } from 'node:crypto';
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import {
  PLAN_ENGINES,
  TEAMS_MAX,
  TEAM_ESTIMATE_DAYS,
  TEAM_PACK_FORMAT,
  TEAM_PACK_TEXT_MAX,
  TEAM_PACK_VERSION,
  oldTeamRoleSchema,
  teamPackSchema,
  teamRoleEstimateSchema,
  type ModelTeam,
  type OldTeamRole,
  type OldTeamRoleKind,
  type TeamEstimate,
  type TeamLiveState,
  type TeamPack,
  type TeamRoleEstimate,
  type TeamRoleRun,
  type TeamRun,
} from '@majarra/shared';
import { holdsSecret } from '../bots/bot-pack.js';
import { checkEngineUse } from '../engines/engine-policy.js';
import { RUN_COST_SQL, runCostFrom } from '../ledger/bot-budget.js';
import type { PriceBook } from '../ledger/price-book.js';
import { priceParts } from '../ledger/prices.js';
import type { BotStore } from '../store/bots.js';
import type { Pipeline, PipelineResult, PipelineRole, PipelineStepStatus } from './pipeline.js';

/**
 * Model teams (2026-12-17, the owner's ask): "the user can make his own orchestrator mode, like the
 * planner uses Opus and the reviewer another model, and each one the effort it uses, and it shows
 * the estimated run, how much it will cost."
 *
 * - A team is a name, the bot every role works as, and 2 to 5 roles in order. Each role picks an
 *   engine, a model, an effort and a cost cap. The team runs as a pipeline (P12-H4): plan, build,
 *   review, with the last role able to send the work back up to twice.
 * - Access: every role's chat belongs to the team's bot, so it has exactly that bot's tools and
 *   approval level; picking another engine or model never adds access. Engines the policy does not
 *   allow (terms not checked, a model outside its list) are refused when the team is saved.
 * - Estimates come only from the person's own finished runs of the same engine, model and effort
 *   in the last 30 days: a low to high range of cost and the usual time. With no runs it says so
 *   (runs 0, figures null) and never makes a number up. A plan account (Claude Code, Codex,
 *   Copilot) is covered by the plan; its figure is what the same tokens cost at API list prices.
 * - After a run each role's real cost, list value, time and turns are stored beside the estimate
 *   shown before it; the runs themselves carry their effort, so later estimates learn from them.
 * - Packs: a team without its bot or any key, checked for anything shaped like a secret both ways.
 */

export type ModelTeamErrorCode = 'NOT_FOUND' | 'BOT_GONE' | 'TEAMS_FULL' | 'ENGINE_NOT_ALLOWED' | 'PACK_INVALID' | 'PACK_SECRET';

export class ModelTeamError extends Error {
  constructor(readonly code: ModelTeamErrorCode) {
    super(`Model team: ${code}`);
    this.name = 'ModelTeamError';
  }
}

/** What each kind of role is told it does, in the words the bot reads. */
const ROLE_PART: Readonly<Record<OldTeamRoleKind, string>> = {
  planner: 'Turn the goal into a short, clear plan of steps for the next role. Do not do the work yourself.',
  builder: 'Do the work the plan asks for and give the whole result, not a summary.',
  reviewer: 'Check the work against the goal and the plan: what is wrong, missing or unsafe.',
  researcher: 'Find and check the facts the work needs, and say where each one comes from.',
  custom: 'Do the part your role name says, and hand on what the next role needs.',
};

const ROLE_NAMES: Readonly<Record<Exclude<OldTeamRoleKind, 'custom'>, string>> = {
  planner: 'Planner',
  builder: 'Builder',
  reviewer: 'Reviewer',
  researcher: 'Researcher',
};

/** Where a role stands on the team panel, from how its part of the pipeline stands. */
const ROLE_STATE: Readonly<Record<PipelineStepStatus, TeamLiveState>> = {
  not_started: 'waiting',
  done: 'done',
  error: 'failed',
  cancelled: 'stopped',
  budget: 'limit',
  cap: 'limit',
};

/** At most this many past runs are read for one estimate. */
const ESTIMATE_RUNS_MAX = 200;
/** Team runs listed for a team, newest first. */
export const TEAM_RUNS_LISTED = 10;

const isPlan = (engine: string): boolean => (PLAN_ENGINES as readonly string[]).includes(engine);
const cents = (usd: number): number => Math.round(usd * 1e6) / 1e6;

/** Low and high of a list: the whole spread for a few runs, the 20th to 80th percentile for more. */
export function spread(values: readonly number[]): { low: number; high: number } | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length < 5) return { low: sorted[0] as number, high: sorted.at(-1) as number };
  const at = (p: number): number => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))] as number;
  return { low: at(0.2), high: at(0.8) };
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? (sorted[mid] as number) : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
}

const NO_RUNS = (plan: boolean): TeamRoleEstimate => ({ runs: 0, plan, lowUsd: null, highUsd: null, listLowUsd: null, listHighUsd: null, seconds: null });

export interface ModelTeamsOptions {
  readonly db: DatabaseSync;
  readonly bots: Pick<BotStore, 'get'>;
  readonly pipeline: Pick<Pipeline, 'start'>;
  readonly book: Pick<PriceBook, 'lookup'>;
  readonly now?: () => Date;
  readonly newId?: () => string;
}

interface TeamRow {
  id: string;
  name: string;
  bot_id: string;
  roles_json: string;
  created_at: string;
  updated_at: string;
}

export class ModelTeams {
  readonly #db: DatabaseSync;
  readonly #bots: ModelTeamsOptions['bots'];
  readonly #pipeline: ModelTeamsOptions['pipeline'];
  readonly #book: ModelTeamsOptions['book'];
  readonly #now: () => Date;
  readonly #newId: () => string;
  #runCost: StatementSync | null = null;

  constructor(options: ModelTeamsOptions) {
    this.#db = options.db;
    this.#bots = options.bots;
    this.#pipeline = options.pipeline;
    this.#book = options.book;
    this.#now = options.now ?? (() => new Date());
    this.#newId = options.newId ?? randomUUID;
  }

  list(): ModelTeam[] {
    const rows = this.#db.prepare('SELECT * FROM model_team ORDER BY updated_at DESC, id').all() as unknown as TeamRow[];
    return rows.flatMap((r) => {
      const team = toTeam(r);
      return team === null ? [] : [team];
    });
  }

  get(id: string): ModelTeam | null {
    const row = this.#db.prepare('SELECT * FROM model_team WHERE id = ?').get(id) as TeamRow | undefined;
    return row === undefined ? null : toTeam(row);
  }

  /** Makes a team, or with an id changes that one. The bot must be live; every role's engine allowed. */
  save(input: { id?: string; name: string; botId: string; roles: readonly OldTeamRole[] }): ModelTeam {
    if (this.#bots.get(input.botId) === null) throw new ModelTeamError('BOT_GONE');
    const roles = input.roles.map((r) => oldTeamRoleSchema.parse(r));
    if (roles.some((r) => checkEngineUse(r.engine, { model: r.model }) !== null)) throw new ModelTeamError('ENGINE_NOT_ALLOWED');
    const at = this.#now().toISOString();
    const json = JSON.stringify(roles);
    if (input.id !== undefined) {
      const changed = this.#db
        .prepare('UPDATE model_team SET name = ?, bot_id = ?, roles_json = ?, updated_at = ? WHERE id = ?')
        .run(input.name, input.botId, json, at, input.id);
      if (Number(changed.changes) === 0) throw new ModelTeamError('NOT_FOUND');
      return this.get(input.id) as ModelTeam;
    }
    const count = (this.#db.prepare('SELECT COUNT(*) AS n FROM model_team').get() as { n: number }).n;
    if (count >= TEAMS_MAX) throw new ModelTeamError('TEAMS_FULL');
    const id = this.#newId();
    this.#db
      .prepare('INSERT INTO model_team (id, name, bot_id, roles_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, input.name, input.botId, json, at, at);
    return this.get(id) as ModelTeam;
  }

  delete(id: string): boolean {
    return Number(this.#db.prepare('DELETE FROM model_team WHERE id = ?').run(id).changes) > 0;
  }

  /** One role's estimate from the person's own finished runs of its engine, model and effort. */
  estimateRole(role: Pick<OldTeamRole, 'engine' | 'model' | 'effort'>): TeamRoleEstimate {
    const plan = isPlan(role.engine);
    const since = new Date(this.#now().getTime() - TEAM_ESTIMATE_DAYS * 86_400_000).toISOString();
    const runs = this.#db
      .prepare(
        `SELECT id, started_at, ended_at FROM run
         WHERE engine = ? AND model IS ? AND effort IS ? AND status = 'done' AND ended_at IS NOT NULL AND started_at >= ?
         ORDER BY started_at DESC LIMIT ${String(ESTIMATE_RUNS_MAX)}`,
      )
      .all(role.engine, role.model, role.effort, since) as { id: string; started_at: string; ended_at: string }[];
    if (runs.length === 0) return NO_RUNS(plan);
    const costs: number[] = [];
    const lists: number[] = [];
    const seconds: number[] = [];
    for (const run of runs) {
      const took = (Date.parse(run.ended_at) - Date.parse(run.started_at)) / 1000;
      if (Number.isFinite(took) && took >= 0) seconds.push(took);
      if (plan) {
        const list = this.#listUsd(run.id);
        if (list !== null) lists.push(list);
      } else if (this.#priced(run.id)) {
        costs.push(this.#cost(run.id));
      }
    }
    const cost = spread(costs);
    const list = spread(lists);
    const usual = median(seconds);
    return teamRoleEstimateSchema.parse({
      runs: runs.length,
      plan,
      lowUsd: cost === null ? null : cents(cost.low),
      highUsd: cost === null ? null : cents(cost.high),
      listLowUsd: list === null ? null : cents(list.low),
      listHighUsd: list === null ? null : cents(list.high),
      seconds: usual === null ? null : Math.round(usual),
    });
  }

  /** Per role and for the team; roles without runs are counted, never guessed. */
  estimate(roles: readonly Pick<OldTeamRole, 'engine' | 'model' | 'effort'>[]): TeamEstimate {
    const each = roles.map((r) => this.estimateRole(r));
    let lowUsd = 0;
    let highUsd = 0;
    let listLowUsd = 0;
    let listHighUsd = 0;
    let seconds = 0;
    let unknownRoles = 0;
    for (const e of each) {
      if (e.runs === 0) {
        unknownRoles++;
        continue;
      }
      lowUsd += e.lowUsd ?? 0;
      highUsd += e.highUsd ?? 0;
      listLowUsd += e.listLowUsd ?? 0;
      listHighUsd += e.listHighUsd ?? 0;
      seconds += e.seconds ?? 0;
    }
    return { roles: each, lowUsd: cents(lowUsd), highUsd: cents(highUsd), listLowUsd: cents(listLowUsd), listHighUsd: cents(listHighUsd), seconds, unknownRoles };
  }

  /**
   * Runs a saved team on a goal as a pipeline. Each role's estimate is stored first; when the
   * pipeline ends each role's real cost and time are stored beside it.
   */
  run(teamId: string, goal: string, signal?: AbortSignal): { runId: string; threadIds: readonly string[]; done: Promise<TeamRun> } {
    const team = this.get(teamId);
    if (team === null) throw new ModelTeamError('NOT_FOUND');
    if (this.#bots.get(team.botId) === null) throw new ModelTeamError('BOT_GONE');
    if (team.roles.some((r) => checkEngineUse(r.engine, { model: r.model }) !== null)) throw new ModelTeamError('ENGINE_NOT_ALLOWED');
    const estimates = team.roles.map((r) => this.estimateRole(r));
    const roles: PipelineRole[] = team.roles.map((r) => ({
      name: r.kind === 'custom' ? r.label : ROLE_NAMES[r.kind],
      part: ROLE_PART[r.kind],
      engine: r.engine,
      ...(r.model !== null && { model: r.model }),
      ...(r.effort !== null && { effort: r.effort }),
      ...(r.capUsd !== null && { capUsd: r.capUsd }),
    }));
    const runId = this.#newId();
    const setRole = this.#db.prepare("UPDATE model_team_role_run SET status = 'running', state = 'working' WHERE team_run_id = ? AND position = ? AND status = 'not_started'");
    let started: ReturnType<ModelTeamsOptions['pipeline']['start']>;
    // No transaction around this: the pipeline sends its first message (which writes) at once.
    this.#db.prepare("INSERT INTO model_team_run (id, team_id, status, started_at) VALUES (?, ?, 'running', ?)").run(runId, team.id, this.#now().toISOString());
    try {
      started = this.#pipeline.start({
        title: team.name,
        goal,
        botIds: team.roles.map(() => team.botId),
        roles,
        onRun: (step) => {
          try {
            setRole.run(runId, step);
          } catch {
            // Store gone (app quit): the run's own rows still record it.
          }
        },
        ...(signal !== undefined && { signal }),
      });
    } catch (error) {
      this.#db.prepare('DELETE FROM model_team_run WHERE id = ?').run(runId);
      throw error;
    }
    const insert = this.#db.prepare(
      "INSERT INTO model_team_role_run (team_run_id, position, stage, role_json, thread_id, estimate_json, status, state) VALUES (?, ?, ?, ?, ?, ?, 'not_started', 'waiting')",
    );
    team.roles.forEach((role, i) => {
      insert.run(runId, i, i, JSON.stringify(role), started.threadIds[i] as string, JSON.stringify(estimates[i]));
    });
    // The first run may have started before the rows were written: mark it now.
    this.#db.prepare("UPDATE model_team_role_run SET status = 'running', state = 'working' WHERE team_run_id = ? AND position = 0").run(runId);
    const done = started.done.then((result) => this.#finish(runId, result));
    return { runId, threadIds: started.threadIds, done };
  }

  /** The team's last runs, newest first, each role with its estimate and what it really took. */
  runs(teamId: string): TeamRun[] {
    const rows = this.#db
      .prepare(`SELECT * FROM model_team_run WHERE team_id = ? ORDER BY started_at DESC, rowid DESC LIMIT ${String(TEAM_RUNS_LISTED)}`)
      .all(teamId) as { id: string; team_id: string; status: TeamRun['status']; sent_back: number; started_at: string; ended_at: string | null }[];
    const roleRows = this.#db.prepare('SELECT * FROM model_team_role_run WHERE team_run_id = ? ORDER BY position');
    return rows.map((r) => ({
      id: r.id,
      teamId: r.team_id,
      status: r.status,
      startedAt: r.started_at,
      endedAt: r.ended_at,
      sentBack: r.sent_back,
      roles: (
        roleRows.all(r.id) as {
          role_json: string;
          thread_id: string;
          estimate_json: string;
          status: TeamRoleRun['status'];
          cost_usd: number | null;
          list_usd: number | null;
          seconds: number | null;
          turns: number;
        }[]
      ).flatMap((x): TeamRoleRun[] => {
        const role = oldTeamRoleSchema.safeParse(JSON.parse(x.role_json));
        const estimate = teamRoleEstimateSchema.safeParse(JSON.parse(x.estimate_json));
        if (!role.success || !estimate.success) return [];
        return [
          {
            kind: role.data.kind,
            label: role.data.label,
            engine: role.data.engine,
            model: role.data.model,
            effort: role.data.effort,
            capUsd: role.data.capUsd,
            threadId: x.thread_id,
            status: x.status,
            estimate: estimate.data,
            costUsd: x.cost_usd,
            listUsd: x.list_usd,
            seconds: x.seconds,
            turns: x.turns,
          },
        ];
      }),
    }));
  }

  /** A team as a pack: its name and roles; never its bot, a key or a budget. */
  exportPack(teamId: string): string {
    const team = this.get(teamId);
    if (team === null) throw new ModelTeamError('NOT_FOUND');
    const pack: TeamPack = { format: TEAM_PACK_FORMAT, version: TEAM_PACK_VERSION, name: team.name, roles: team.roles };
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
    const parsed = teamPackSchema.safeParse(raw);
    if (!parsed.success) throw new ModelTeamError('PACK_INVALID');
    return this.save({ name: parsed.data.name, botId, roles: parsed.data.roles });
  }

  #finish(runId: string, result: PipelineResult): TeamRun {
    try {
      const update = this.#db.prepare(
        'UPDATE model_team_role_run SET status = ?, state = ?, cost_usd = ?, list_usd = ?, seconds = ?, turns = ? WHERE team_run_id = ? AND position = ?',
      );
      result.steps.forEach((step, i) => {
        const runs = this.#db
          .prepare('SELECT id, engine, started_at, ended_at FROM run WHERE thread_id = ? ORDER BY started_at')
          .all(step.threadId) as { id: string; engine: string; started_at: string; ended_at: string | null }[];
        let cost = 0;
        let priced = false;
        let list = 0;
        let listed = false;
        let seconds = 0;
        let plan = false;
        for (const run of runs) {
          plan ||= isPlan(run.engine);
          if (this.#priced(run.id)) {
            priced = true;
            cost += this.#cost(run.id);
          }
          const l = this.#listUsd(run.id);
          if (l !== null) {
            listed = true;
            list += l;
          }
          if (run.ended_at !== null) seconds += Math.max(0, (Date.parse(run.ended_at) - Date.parse(run.started_at)) / 1000);
        }
        update.run(
          roleStatus(step.status),
          ROLE_STATE[step.status],
          !plan && priced ? cents(cost) : null,
          listed ? cents(list) : null,
          runs.length > 0 ? Math.round(seconds) : null,
          runs.length,
          runId,
          i,
        );
      });
      this.#db
        .prepare('UPDATE model_team_run SET status = ?, sent_back = ?, ended_at = ? WHERE id = ?')
        .run(result.status, result.sentBack, this.#now().toISOString(), runId);
    } catch {
      // Store gone (app quit): nothing left to record.
    }
    const team = this.#db.prepare('SELECT team_id FROM model_team_run WHERE id = ?').get(runId) as { team_id: string | null } | undefined;
    const found = team === undefined || team.team_id === null ? undefined : this.runs(team.team_id).find((r) => r.id === runId);
    return (
      found ?? { id: runId, teamId: team?.team_id ?? runId, status: result.status, startedAt: '', endedAt: null, sentBack: result.sentBack, roles: [] }
    );
  }

  #statement(): StatementSync {
    this.#runCost ??= this.#db.prepare(RUN_COST_SQL);
    return this.#runCost;
  }

  #cost(runId: string): number {
    return runCostFrom(this.#statement(), runId);
  }

  #priced(runId: string): boolean {
    return (this.#statement().all(runId) as { priced: number }[]).some((r) => r.priced > 0);
  }

  /** What a run's tokens cost at API list prices; null when none of its models is on the list. */
  #listUsd(runId: string): number | null {
    const rows = this.#db
      .prepare(
        `SELECT model, SUM(input_tokens) AS input, SUM(output_tokens) AS output, SUM(cache_read_tokens) AS cache_read,
                SUM(cache_write_tokens) AS cache_write
         FROM usage_event WHERE run_id = ? AND source != 'otel' GROUP BY model`,
      )
      .all(runId) as { model: string | null; input: number; output: number; cache_read: number; cache_write: number }[];
    let total = 0;
    let found = false;
    for (const r of rows) {
      const price = this.#book.lookup(r.model);
      if (price === null) continue;
      const p = priceParts(price.price, { inputTokens: r.input, outputTokens: r.output, cacheReadTokens: r.cache_read, cacheWriteTokens: r.cache_write });
      total += p.input + p.output + p.cacheRead + p.cacheWrite;
      found = true;
    }
    return found ? total : null;
  }
}

function roleStatus(status: PipelineStepStatus): TeamRoleRun['status'] {
  return status;
}

function toTeam(row: TeamRow): ModelTeam | null {
  let roles: unknown;
  try {
    roles = JSON.parse(row.roles_json);
  } catch {
    return null;
  }
  if (!Array.isArray(roles)) return null;
  const parsed = roles.map((r) => oldTeamRoleSchema.safeParse(r));
  if (parsed.some((p) => !p.success)) return null;
  return {
    id: row.id,
    name: row.name,
    botId: row.bot_id,
    roles: parsed.map((p) => p.data as OldTeamRole),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
