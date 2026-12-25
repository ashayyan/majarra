import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { TEAM_ASKS_DEFAULT, type TEAM_STYLES, type TeamLiveState, type TeamRoleRun, type TeamRun } from '@majarra/shared';
import type { EnginePicture } from '../engines/types.js';
import { inSavepoint } from '../store/bots.js';

/**
 * The rows of a model team (tables model_team, model_team_run, model_team_role_run and
 * model_team_turn, v60): the saved team, each time it ran, each role in that run and every run a
 * role made. A role's chat may be used again by a later team run, so what a role cost and how long
 * it took are read from its turns, never from its whole chat.
 */

/** The engine of a chat's own run while its team works. No vendor: it is never offered as an engine. */
export const TEAM_ENGINE_ID = 'team';

type TeamStyle = (typeof TEAM_STYLES)[number];

export interface TeamRow {
  readonly id: string;
  readonly name: string;
  readonly botId: string;
  /** As stored: roles saved before v60 keep their old shape until the team is saved again. */
  readonly roles: unknown;
  readonly style: TeamStyle;
  readonly quick: boolean;
  readonly asks: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface TeamRowDraft {
  readonly name: string;
  readonly botId: string;
  readonly roles: unknown;
  /** Left out, a new team gets the default and a saved one keeps what it has. */
  readonly style?: TeamStyle;
  readonly quick?: boolean;
  readonly asks?: number;
}

export interface TeamRunRow {
  readonly id: string;
  readonly teamId: string | null;
  /** The chat the team works for and its run there; null for a team run from the teams screen. */
  readonly threadId: string | null;
  readonly runId: string | null;
  /** The team as it ran. */
  readonly team: unknown;
  readonly promptHash: string | null;
  /** How often its roles asked the sidekick. */
  readonly asksUsed: number;
  readonly resumedFrom: string | null;
  readonly status: TeamRun['status'];
  readonly sentBack: number;
  readonly startedAt: string;
  readonly endedAt: string | null;
}

export interface TeamRoleRow {
  readonly position: number;
  readonly stage: number | null;
  readonly role: unknown;
  readonly threadId: string;
  readonly estimate: unknown;
  readonly status: TeamRoleRun['status'];
  readonly state: TeamLiveState;
  readonly costUsd: number | null;
  readonly listUsd: number | null;
  readonly seconds: number | null;
  readonly turns: number;
}

export interface TeamTurnRow {
  readonly runId: string;
  readonly engine: string;
  readonly model: string | null;
  readonly startedAt: string;
  readonly endedAt: string | null;
}

const RUN_COLUMNS = `id, team_id AS teamId, thread_id AS threadId, run_id AS runId, team_json AS team, prompt_hash AS promptHash,
  asks_used AS asksUsed, resumed_from AS resumedFrom, status, sent_back AS sentBack, started_at AS startedAt, ended_at AS endedAt`;
const NEWEST_ON_SQL = `SELECT ${RUN_COLUMNS} FROM model_team_run WHERE thread_id = ? ORDER BY started_at DESC LIMIT 1`;
const ROLES_SQL = `SELECT position, stage, role_json AS role, thread_id AS threadId, estimate_json AS estimate, status, state,
  cost_usd AS costUsd, list_usd AS listUsd, seconds, turns FROM model_team_role_run WHERE team_run_id = ? ORDER BY position`;
const TURNS_SQL = `SELECT r.id AS runId, r.engine, r.model, r.started_at AS startedAt, r.ended_at AS endedAt
  FROM model_team_turn t JOIN run r ON r.id = t.run_id WHERE t.team_run_id = ? AND t.position = ? ORDER BY r.started_at, r.rowid`;

/** The runs a role made in a team run, with those of the helpers they started. */
const RUNS_MADE_SQL = `WITH RECURSIVE made(id) AS (
  SELECT run_id FROM model_team_turn WHERE team_run_id = ? AND position = ?
  UNION SELECT d.run_id FROM made m JOIN delegate_task d ON d.parent_run_id = m.id WHERE d.run_id IS NOT NULL
) SELECT id FROM made`;

/** The queries a working team is read with, for the index test. */
export const TEAM_LIVE_SQL: readonly string[] = [NEWEST_ON_SQL, ROLES_SQL, TURNS_SQL];

const parsed = (json: string | null): unknown => {
  try {
    return json === null ? null : (JSON.parse(json) as unknown);
  } catch {
    return null;
  }
};

/** What a team run was asked, as a hash: enough to see that the same words came again, with the same pictures. */
export function promptHash(text: string, pictures: readonly EnginePicture[] = []): string {
  const sha = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex');
  return pictures.length === 0 ? sha(text) : sha([text, ...pictures.map((p) => sha(p.data))].map(sha).join());
}

export class TeamRows {
  readonly #db: DatabaseSync;
  readonly #now: () => Date;

  constructor(db: DatabaseSync, now: () => Date = () => new Date()) {
    this.#db = db;
    this.#now = now;
  }

  teams(): TeamRow[] {
    return (this.#db.prepare('SELECT * FROM model_team ORDER BY updated_at DESC, id').all() as unknown as RawTeam[]).map(toTeamRow);
  }

  team(id: string): TeamRow | null {
    const row = this.#db.prepare('SELECT * FROM model_team WHERE id = ?').get(id) as RawTeam | undefined;
    return row === undefined ? null : toTeamRow(row);
  }

  addTeam(id: string, draft: TeamRowDraft): void {
    const at = this.#now().toISOString();
    this.#db
      .prepare('INSERT INTO model_team (id, name, bot_id, roles_json, style, quick, asks, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, draft.name, draft.botId, JSON.stringify(draft.roles), draft.style ?? 'work', draft.quick === true ? 1 : 0, draft.asks ?? TEAM_ASKS_DEFAULT, at, at);
  }

  /** False when there is no such team. */
  changeTeam(id: string, draft: TeamRowDraft): boolean {
    const changed = this.#db
      .prepare(
        `UPDATE model_team SET name = ?, bot_id = ?, roles_json = ?, style = COALESCE(?, style), quick = COALESCE(?, quick),
           asks = COALESCE(?, asks), updated_at = ? WHERE id = ?`,
      )
      .run(
        draft.name,
        draft.botId,
        JSON.stringify(draft.roles),
        draft.style ?? null,
        draft.quick === undefined ? null : draft.quick ? 1 : 0,
        draft.asks ?? null,
        this.#now().toISOString(),
        id,
      );
    return Number(changed.changes) > 0;
  }

  /** Its runs stay, and the chats that had it on go back to their bot. False when there is no such team. */
  deleteTeam(id: string): boolean {
    return Number(this.#db.prepare('DELETE FROM model_team WHERE id = ?').run(id).changes) > 0;
  }

  /** A team run that starts now, with the team as it is and the words it was given (as a hash). */
  startRun(input: { id: string; team: TeamRow; prompt?: string; threadId?: string; resumedFrom?: string }): void {
    const { id: teamId, name, botId, style, quick, asks, roles } = input.team;
    this.#db
      .prepare(
        `INSERT INTO model_team_run (id, team_id, thread_id, team_json, prompt_hash, resumed_from, status, started_at)
         VALUES (?, ?, ?, ?, ?, ?, 'running', ?)`,
      )
      .run(
        input.id,
        teamId,
        input.threadId ?? null,
        JSON.stringify({ name, botId, style, quick, asks, roles }),
        input.prompt === undefined ? null : promptHash(input.prompt),
        input.resumedFrom ?? null,
        this.#now().toISOString(),
      );
  }

  /** The chat's run a team run answers, what it was given (promptHash) and the run it goes on from. */
  setPrompt(id: string, given: { runId: string; promptHash: string; resumedFrom: string | null }): void {
    this.#db.prepare('UPDATE model_team_run SET run_id = ?, prompt_hash = ?, resumed_from = ? WHERE id = ?').run(given.runId, given.promptHash, given.resumedFrom, id);
  }

  /** The person kept this role's answer. */
  setKept(id: string, position: number): void {
    this.#db.prepare('UPDATE model_team_run SET kept_position = ? WHERE id = ?').run(position, id);
  }

  addAsk(id: string): void {
    this.#db.prepare('UPDATE model_team_run SET asks_used = asks_used + 1 WHERE id = ?').run(id);
  }

  setState(teamRunId: string, position: number, state: TeamLiveState): void {
    this.#db.prepare('UPDATE model_team_role_run SET state = ? WHERE team_run_id = ? AND position = ?').run(state, teamRunId, position);
  }

  /** A review sent the work back: these roles are to do again, and it says which of them sent it. */
  sendBack(teamRunId: string, again: readonly number[], reviewers: readonly number[]): void {
    const redo = this.#db.prepare("UPDATE model_team_role_run SET status = 'not_started', state = ? WHERE team_run_id = ? AND position = ?");
    inSavepoint(this.#db, () => {
      for (const position of again) redo.run(reviewers.includes(position) ? 'sent_back' : 'waiting', teamRunId, position);
      this.#db.prepare('UPDATE model_team_run SET sent_back = sent_back + ? WHERE id = ?').run(reviewers.length, teamRunId);
    });
  }

  /** Every team run the app left working when it stopped, and its roles at work, end as interrupted. Gives how many runs. */
  interrupt(): number {
    return inSavepoint(this.#db, () => {
      this.#db.prepare("UPDATE model_team_role_run SET status = 'interrupted', state = 'stopped' WHERE status = 'running'").run();
      return Number(this.#db.prepare("UPDATE model_team_run SET status = 'interrupted', ended_at = ? WHERE status = 'running'").run(this.#now().toISOString()).changes);
    });
  }

  /** Takes back a run that never got its roles. */
  dropRun(id: string): void {
    this.#db.prepare('DELETE FROM model_team_run WHERE id = ?').run(id);
  }

  /** The roles of a run, in order, each with its own chat, all still waiting. */
  addRoles(teamRunId: string, roles: readonly { readonly role: unknown; readonly stage: number | null; readonly threadId: string; readonly estimate: unknown }[]): void {
    const insert = this.#db.prepare(
      "INSERT INTO model_team_role_run (team_run_id, position, stage, role_json, thread_id, estimate_json, status, state) VALUES (?, ?, ?, ?, ?, ?, 'not_started', 'waiting')",
    );
    inSavepoint(this.#db, () => {
      roles.forEach((r, position) => insert.run(teamRunId, position, r.stage, JSON.stringify(r.role), r.threadId, JSON.stringify(r.estimate)));
    });
  }

  /** A run the role made for this team run: the role is working. */
  addTurn(teamRunId: string, position: number, runId: string): void {
    inSavepoint(this.#db, () => {
      this.#db.prepare('INSERT INTO model_team_turn (run_id, team_run_id, position) VALUES (?, ?, ?)').run(runId, teamRunId, position);
      this.#db.prepare("UPDATE model_team_role_run SET status = 'running', state = 'working' WHERE team_run_id = ? AND position = ?").run(teamRunId, position);
    });
  }

  finishRole(
    teamRunId: string,
    position: number,
    end: Pick<TeamRoleRow, 'status' | 'state' | 'costUsd' | 'listUsd' | 'seconds' | 'turns'>,
  ): void {
    this.#db
      .prepare('UPDATE model_team_role_run SET status = ?, state = ?, cost_usd = ?, list_usd = ?, seconds = ?, turns = ? WHERE team_run_id = ? AND position = ?')
      .run(end.status, end.state, end.costUsd, end.listUsd, end.seconds, end.turns, teamRunId, position);
  }

  finishRun(id: string, status: TeamRun['status'], sentBack?: number): void {
    this.#db
      .prepare('UPDATE model_team_run SET status = ?, sent_back = COALESCE(?, sent_back), ended_at = ? WHERE id = ?')
      .run(status, sentBack ?? null, this.#now().toISOString(), id);
  }

  run(id: string): TeamRunRow | null {
    return this.#run(`SELECT ${RUN_COLUMNS} FROM model_team_run WHERE id = ?`, id);
  }

  /** The newest run of a team on a chat, working or not. */
  newestOn(threadId: string): TeamRunRow | null {
    return this.#run(NEWEST_ON_SQL, threadId);
  }

  /** A team's runs, newest first. */
  runsOf(teamId: string, limit: number): TeamRunRow[] {
    const rows = this.#db.prepare(`SELECT ${RUN_COLUMNS} FROM model_team_run WHERE team_id = ? ORDER BY started_at DESC, rowid DESC LIMIT ?`).all(teamId, limit);
    return (rows as unknown as RawRun[]).map((r) => ({ ...r, team: parsed(r.team) }));
  }

  roles(teamRunId: string): TeamRoleRow[] {
    return (this.#db.prepare(ROLES_SQL).all(teamRunId) as unknown as RawRole[]).map((r) => ({ ...r, role: parsed(r.role), estimate: parsed(r.estimate) }));
  }

  /** The runs a role made in this team run only, oldest first. */
  turns(teamRunId: string, position: number): TeamTurnRow[] {
    return this.#db.prepare(TURNS_SQL).all(teamRunId, position) as unknown as TeamTurnRow[];
  }

  /** Ids of the runs a role made in this team run and of its helpers' runs. */
  runsMade(teamRunId: string, position: number): string[] {
    return (this.#db.prepare(RUNS_MADE_SQL).all(teamRunId, position) as { id: string }[]).map((r) => r.id);
  }

  #run(sql: string, id: string): TeamRunRow | null {
    const row = this.#db.prepare(sql).get(id) as RawRun | undefined;
    return row === undefined ? null : { ...row, team: parsed(row.team) };
  }
}

type RawRun = Omit<TeamRunRow, 'team'> & { team: string | null };
type RawRole = Omit<TeamRoleRow, 'role' | 'estimate'> & { role: string; estimate: string };
interface RawTeam {
  id: string;
  name: string;
  bot_id: string;
  roles_json: string;
  style: TeamStyle;
  quick: number;
  asks: number;
  created_at: string;
  updated_at: string;
}

function toTeamRow(r: RawTeam): TeamRow {
  return {
    id: r.id,
    name: r.name,
    botId: r.bot_id,
    roles: parsed(r.roles_json),
    style: r.style,
    quick: r.quick === 1,
    asks: r.asks,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}
