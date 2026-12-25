import type { DatabaseSync } from 'node:sqlite';
import { TEAM_ENGINE_ID } from '../team/team-rows.js';

/**
 * Trophies and the season pass (2026-12-17): the facts each trophy and challenge is earned by,
 * read from records the app already keeps. Every reading is a count or a set of times between
 * `from` (inclusive) and `to` (exclusive), as ISO times; never a name, a message or a cost
 * shown to anyone. Spending alone counts for nothing anywhere here.
 *
 * Two tables from work landing alongside (accounts and handover, model teams) are read only when
 * they exist, so these readings work before and after those migrations.
 */

export interface Window {
  readonly from: string;
  readonly to: string;
}

/** All time. */
export const EVER: Window = { from: '', to: '9999' };

const DAY_MS = 86_400_000;
/** A clean month: this many days between the first and last on-time run, with none missed. */
export const CLEAN_MONTH_DAYS = 30;
/** ...and at least this many on-time runs in it, so a month of silence is not a clean month. */
export const CLEAN_MONTH_RUNS = 4;

/** The tool a skill is loaded with, whatever server prefix the engine gave it. */
const SKILL_USE = `substr(tool, -11) = 'skills__use'`;

/** A chat with a team on has a run of its own that only waits for the roles: it is no engine. */
const notTeam = (run: string): string => `${run}.engine <> '${TEAM_ENGINE_ID}'`;

/** A routine's firing is the runs in its own chat; those of the helpers and roles that worked for it are part of it. */
const ownFiring = (run: string): string =>
  `NOT EXISTS (SELECT 1 FROM delegate_task d WHERE d.child_thread_id = ${run}.thread_id)
   AND NOT EXISTS (SELECT 1 FROM model_team_role_run m WHERE m.thread_id = ${run}.thread_id)`;

export class Evidence {
  readonly #db: DatabaseSync;
  readonly #tables = new Map<string, boolean>();

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  #has(table: string): boolean {
    let known = this.#tables.get(table);
    if (known === undefined) {
      known = this.#db.prepare(`SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = ?`).get(table) !== undefined;
      this.#tables.set(table, known);
    }
    return known;
  }

  #count(sql: string, ...params: Array<string | number>): number {
    const row = this.#db.prepare(sql).get(...params) as { n: number | bigint | null } | undefined;
    return Number(row?.n ?? 0);
  }

  jobsDone(w: Window): number {
    return this.#count(`SELECT COUNT(*) AS n FROM goal_job WHERE status = 'done' AND updated_at >= ? AND updated_at < ?`, w.from, w.to);
  }

  /** Jobs finished at or under the budget the person set: what the job's runs cost, a team's roles included, summed. */
  jobsUnderBudget(w: Window): number {
    return this.#count(
      `SELECT COUNT(*) AS n FROM goal_job j
       WHERE j.status = 'done' AND j.budget_usd IS NOT NULL AND j.updated_at >= ? AND j.updated_at < ?
         AND (SELECT COALESCE(SUM(u.cost_usd), 0) FROM usage_event u WHERE u.run_id IN (
                SELECT g.run_id FROM goal_run g WHERE g.job_id = j.id
                UNION SELECT t.run_id FROM goal_run g JOIN model_team_run m ON m.run_id = g.run_id
                  JOIN model_team_turn t ON t.team_run_id = m.id WHERE g.job_id = j.id)) <= j.budget_usd`,
      w.from,
      w.to,
    );
  }

  jobStepsDone(w: Window): number {
    return this.#count(`SELECT COUNT(*) AS n FROM goal_item WHERE status = 'done' AND updated_at >= ? AND updated_at < ?`, w.from, w.to);
  }

  /**
   * A job handed between two accounts with no step lost: it finished, every checklist step is
   * done, and its work ran on two accounts (a recorded account switch, or two engines' plans).
   */
  jobsAcrossAccounts(w: Window): number {
    const switched = this.#has('account_switch') ? `OR EXISTS (SELECT 1 FROM account_switch s WHERE s.thread_id = j.thread_id)` : '';
    return this.#count(
      `SELECT COUNT(*) AS n FROM goal_job j
       WHERE j.status = 'done' AND j.updated_at >= ? AND j.updated_at < ?
         AND EXISTS (SELECT 1 FROM goal_item i WHERE i.job_id = j.id)
         AND NOT EXISTS (SELECT 1 FROM goal_item i WHERE i.job_id = j.id AND i.status <> 'done')
         AND ((SELECT COUNT(DISTINCT r.engine) FROM goal_run g JOIN run r ON r.id = g.run_id WHERE g.job_id = j.id AND ${notTeam('r')}) >= 2 ${switched})`,
      w.from,
      w.to,
    );
  }

  /**
   * Two different models answered in one piece of work: a room chat, a hand-off between bots,
   * or a model team's run that finished.
   */
  modelTeams(w: Window): number {
    const pair = (r: string) => `${r}.engine || '/' || COALESCE(${r}.model, '')`;
    const rooms = this.#count(
      `SELECT COUNT(*) AS n FROM (
         SELECT r.thread_id FROM run r JOIN thread t ON t.id = r.thread_id
         WHERE t.room_id IS NOT NULL AND r.status = 'done' AND r.started_at >= ? AND r.started_at < ?
         GROUP BY r.thread_id HAVING COUNT(DISTINCT ${pair('r')}) >= 2)`,
      w.from,
      w.to,
    );
    const handoffs = this.#count(
      `SELECT COUNT(*) AS n FROM bot_handoff h WHERE h.created_at >= ? AND h.created_at < ? AND EXISTS (
         SELECT 1 FROM run a JOIN run b ON b.thread_id = h.to_thread_id
         WHERE a.thread_id = h.from_thread_id AND a.status = 'done' AND b.status = 'done' AND ${notTeam('a')} AND ${notTeam('b')} AND ${pair('a')} <> ${pair('b')})`,
      w.from,
      w.to,
    );
    const teams = this.#has('model_team_run')
      ? this.#count(`SELECT COUNT(*) AS n FROM model_team_run WHERE status = 'done' AND started_at >= ? AND started_at < ?`, w.from, w.to)
      : 0;
    return rooms + handoffs + teams;
  }

  /** Routine runs that started at their scheduled time (not caught up late) and finished. */
  routinesOnTime(w: Window, withSkill = false): number {
    return this.#count(
      `SELECT COUNT(*) AS n FROM routine_run rr JOIN run r ON r.id = rr.run_id ${withSkill ? 'JOIN routine ro ON ro.id = rr.routine_id' : ''}
       WHERE rr.trigger = 'schedule' AND r.status = 'done' AND ${ownFiring('r')} AND rr.created_at >= ? AND rr.created_at < ?
       ${withSkill ? `AND substr(ltrim(ro.prompt), 1, 1) = '/'` : ''}`,
      w.from,
      w.to,
    );
  }

  routinesOnEvent(w: Window): number {
    return this.#count(
      `SELECT COUNT(*) AS n FROM routine_run rr JOIN run r ON r.id = rr.run_id
       WHERE rr.trigger = 'event' AND r.status = 'done' AND ${ownFiring('r')} AND rr.created_at >= ? AND rr.created_at < ?`,
      w.from,
      w.to,
    );
  }

  routinesMade(w: Window): number {
    return this.#count(`SELECT COUNT(*) AS n FROM routine WHERE created_at >= ? AND created_at < ?`, w.from, w.to);
  }

  /**
   * Whether there was ever a month with no missed routine: 30 days or more between the first and
   * the last of at least four on-time runs, with no time missed, refused, caught up late or failed
   * in between. A miss never takes an earned trophy back; it only starts the next month.
   */
  cleanRoutineMonth(): boolean {
    const onTime = (
      this.#db
        .prepare(`SELECT rr.created_at AS at FROM routine_run rr JOIN run r ON r.id = rr.run_id WHERE rr.trigger = 'schedule' AND r.status = 'done' AND ${ownFiring('r')}`)
        .all() as Array<{ at: string }>
    ).map((r) => Date.parse(r.at));
    if (onTime.length < CLEAN_MONTH_RUNS) return false;
    const misses = [
      ...(
        this.#db
          .prepare(
            `SELECT rr.created_at AS at FROM routine_run rr JOIN run r ON r.id = rr.run_id
             WHERE ${ownFiring('r')} AND (rr.trigger = 'catch_up' OR (rr.trigger = 'schedule' AND r.status = 'error'))
             UNION ALL SELECT at FROM trophy_note WHERE kind = 'routine_missed'`,
          )
          .all() as Array<{ at: string }>
      ).map((r) => Date.parse(r.at)),
    ]
      .filter(Number.isFinite)
      .sort((a, b) => a - b);
    const runs = onTime.filter(Number.isFinite).sort((a, b) => a - b);
    // Split the on-time runs at each miss; any stretch long enough with enough runs is a month.
    let stretch: number[] = [];
    let m = 0;
    const done = (s: number[]) => s.length >= CLEAN_MONTH_RUNS && (s.at(-1) ?? 0) - (s[0] ?? 0) >= CLEAN_MONTH_DAYS * DAY_MS;
    for (const at of runs) {
      let broke = false;
      while (m < misses.length && (misses[m] ?? 0) <= at) {
        m += 1;
        broke = true;
      }
      if (broke) {
        if (done(stretch)) return true;
        stretch = [];
      }
      stretch.push(at);
    }
    return done(stretch);
  }

  skillsKept(w: Window): number {
    return this.#count(
      `SELECT COUNT(*) AS n FROM learn_proposal WHERE kind = 'skill' AND status = 'kept' AND decided_at >= ? AND decided_at < ?`,
      w.from,
      w.to,
    );
  }

  memoriesKept(w: Window): number {
    return this.#count(
      `SELECT COUNT(*) AS n FROM learn_proposal WHERE kind = 'memory' AND status = 'kept' AND decided_at >= ? AND decided_at < ?`,
      w.from,
      w.to,
    );
  }

  /** Times a bot loaded one of the person's skills and the step finished. */
  skillsUsed(w: Window): number {
    return this.#count(`SELECT COUNT(*) AS n FROM tool_run WHERE ${SKILL_USE} AND status = 'done' AND created_at >= ? AND created_at < ?`, w.from, w.to);
  }

  /** A skill recorded from the person's own steps was saved, and later a bot used a skill. */
  recordedAndReplayed(w: Window): boolean {
    const first = this.#db
      .prepare(`SELECT MIN(at) AS at FROM trophy_note WHERE kind = 'recorded_skill_saved' AND at >= ? AND at < ?`)
      .get(w.from, w.to) as { at: string | null } | undefined;
    if (!first?.at) return false;
    return this.#count(`SELECT COUNT(*) AS n FROM tool_run WHERE ${SKILL_USE} AND status = 'done' AND created_at >= ? AND created_at < ?`, first.at, w.to) > 0;
  }

  /** Tokens read from a cache instead of sent again. */
  cacheSaved(w: Window): number {
    const events = this.#count(`SELECT SUM(cache_read_tokens) AS n FROM usage_event WHERE created_at >= ? AND created_at < ?`, w.from, w.to);
    if (w !== EVER) return events;
    // Old events may be folded into the daily totals; take whichever knows more.
    return Math.max(events, this.#count(`SELECT SUM(cache_read_tokens) AS n FROM usage_daily`));
  }

  handoffs(w: Window): number {
    return this.#count(`SELECT COUNT(*) AS n FROM bot_handoff WHERE created_at >= ? AND created_at < ?`, w.from, w.to);
  }

  delegatesDone(w: Window): number {
    return this.#count(`SELECT COUNT(*) AS n FROM delegate_task WHERE status = 'done' AND updated_at >= ? AND updated_at < ?`, w.from, w.to);
  }

  enginesUsed(w: Window): number {
    return this.#count(`SELECT COUNT(DISTINCT r.engine) AS n FROM run r WHERE r.status = 'done' AND ${notTeam('r')} AND r.started_at >= ? AND r.started_at < ?`, w.from, w.to);
  }

  botsTalkedTo(w: Window): number {
    return this.#count(
      `SELECT COUNT(DISTINCT bot_id) AS n FROM run WHERE status = 'done' AND bot_id IS NOT NULL AND started_at >= ? AND started_at < ?`,
      w.from,
      w.to,
    );
  }

  meetingsKept(w: Window): number {
    return this.#count(`SELECT COUNT(*) AS n FROM meeting WHERE recorded_at >= ? AND recorded_at < ?`, w.from, w.to);
  }

  /** Risky steps the person decided on, whichever way. */
  approvalsDecided(w: Window): number {
    return this.#count(`SELECT COUNT(*) AS n FROM approval WHERE decided_at >= ? AND decided_at < ?`, w.from, w.to);
  }

  appsConnected(w: Window): number {
    return this.#count(`SELECT COUNT(*) AS n FROM connection WHERE status = 'connected' AND created_at >= ? AND created_at < ?`, w.from, w.to);
  }
}
