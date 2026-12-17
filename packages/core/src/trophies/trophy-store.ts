import type { DatabaseSync } from 'node:sqlite';
import {
  rewardKind,
  SEASON_REWARD_IDS,
  TROPHY_IDS,
  type Equipped,
  type SeasonRewardId,
  type TrophyEquipRequest,
  type TrophyId,
  type TrophyState,
  type TrophyView,
} from '@majarra/shared';
import { CHALLENGES, seasonAt, TRACK, TROPHIES } from './catalog.js';
import { Evidence } from './evidence.js';

/** What the main process tells the store about a routine's firing (RoutineScheduler's onFired). */
export interface RoutineFiringNote {
  readonly trigger: 'schedule' | 'catch_up' | 'manual' | 'event';
  readonly status: string;
}

/** Notes kept at most; the oldest go first. */
export const TROPHY_NOTES_MAX = 5_000;

export class TrophyError extends Error {
  constructor(readonly code: 'NOT_OWNED' | 'WRONG_KIND' | 'BOT_NOT_FOUND') {
    super(code);
    this.name = 'TrophyError';
  }
}

const isTrophyId = (v: string): v is TrophyId => (TROPHY_IDS as readonly string[]).includes(v);
const isRewardId = (v: string): v is SeasonRewardId => (SEASON_REWARD_IDS as readonly string[]).includes(v);

/**
 * Trophies and the season pass (owner, 2026-12-17). `state()` reads the records, lights what was
 * newly earned, and returns everything; what is lit stays lit. Only results count: a finished
 * job, a routine on time, a skill kept, tokens a cache saved. Nothing is bought, nothing is
 * random, and nothing leaves this PC.
 */
export class TrophyStore {
  readonly #db: DatabaseSync;
  readonly #evidence: Evidence;
  readonly #now: () => Date;

  constructor(db: DatabaseSync, options: { now?: () => Date } = {}) {
    this.#db = db;
    this.#evidence = new Evidence(db);
    this.#now = options.now ?? (() => new Date());
  }

  /** A routine's scheduled time that was missed or refused starts the next clean month. */
  noteRoutineFiring(firing: RoutineFiringNote): void {
    if (firing.trigger === 'manual') return;
    if (firing.status !== 'missed' && firing.status !== 'refused') return;
    this.#note('routine_missed');
  }

  /** A skill recorded from the person's own steps was saved (the first half of record and replay). */
  noteRecordedSkillSaved(): void {
    this.#note('recorded_skill_saved');
  }

  #note(kind: 'routine_missed' | 'recorded_skill_saved'): void {
    this.#db.prepare(`INSERT INTO trophy_note (kind, at) VALUES (?, ?)`).run(kind, this.#now().toISOString());
    this.#db
      .prepare(`DELETE FROM trophy_note WHERE id <= (SELECT id FROM trophy_note ORDER BY id DESC LIMIT 1 OFFSET ?)`)
      .run(TROPHY_NOTES_MAX);
  }

  /** Mark trophies seen, so their star-burst shows once. Returns how many were newly seen. */
  markSeen(ids: readonly TrophyId[]): number {
    const at = this.#now().toISOString();
    const stmt = this.#db.prepare(`UPDATE trophy_earned SET seen_at = ? WHERE id = ? AND seen_at IS NULL`);
    let seen = 0;
    for (const id of new Set(ids)) seen += Number(stmt.run(at, id).changes);
    return seen;
  }

  /** Wear an owned reward, or take one off. A skin or a badge belongs to one live bot. */
  equip(request: TrophyEquipRequest): Equipped {
    const slot = request.kind === 'theme' ? 'theme' : `${request.kind}:${request.botId}`;
    if (request.kind !== 'theme') {
      const bot = this.#db.prepare(`SELECT 1 AS x FROM bot WHERE id = ? AND archived_at IS NULL`).get(request.botId);
      if (bot === undefined) throw new TrophyError('BOT_NOT_FOUND');
    }
    if (request.item === null) {
      this.#db.prepare(`DELETE FROM cosmetic_wear WHERE slot = ?`).run(slot);
      return this.equipped();
    }
    if (rewardKind(request.item) !== request.kind) throw new TrophyError('WRONG_KIND');
    if (this.#db.prepare(`SELECT 1 AS x FROM season_reward WHERE id = ?`).get(request.item) === undefined) throw new TrophyError('NOT_OWNED');
    this.#db
      .prepare(
        `INSERT INTO cosmetic_wear (slot, item, updated_at) VALUES (?, ?, ?)
         ON CONFLICT (slot) DO UPDATE SET item = excluded.item, updated_at = excluded.updated_at`,
      )
      .run(slot, request.item, this.#now().toISOString());
    return this.equipped();
  }

  /** What is worn now; a bot that was archived or deleted wears nothing. */
  equipped(): Equipped {
    const rows = this.#db
      .prepare(
        `SELECT w.slot AS slot, w.item AS item FROM cosmetic_wear w
         WHERE w.slot = 'theme' OR EXISTS (SELECT 1 FROM bot b WHERE b.archived_at IS NULL AND w.slot IN ('skin:' || b.id, 'badge:' || b.id))`,
      )
      .all() as Array<{ slot: string; item: string }>;
    const out: { theme: SeasonRewardId | null; skins: Record<string, SeasonRewardId>; badges: Record<string, SeasonRewardId> } = {
      theme: null,
      skins: {},
      badges: {},
    };
    for (const { slot, item } of rows) {
      if (!isRewardId(item)) continue;
      if (slot === 'theme') out.theme = item;
      else if (slot.startsWith('skin:')) out.skins[slot.slice(5)] = item;
      else if (slot.startsWith('badge:')) out.badges[slot.slice(6)] = item;
    }
    return out;
  }

  /** Read the records, light what is newly earned (in one transaction), and return it all. */
  state(): TrophyState {
    const now = this.#now();
    const at = now.toISOString();
    const season = seasonAt(now);
    const readings = new Map(TROPHIES.filter((t) => t.read).map((t) => [t.id, (t.read as NonNullable<typeof t.read>)(this.#evidence)]));
    const challengeReadings = CHALLENGES.map((c) => ({ def: c, reading: c.read(this.#evidence, season) }));

    this.#db.exec('BEGIN IMMEDIATE');
    try {
      const earnStmt = this.#db.prepare(`INSERT INTO trophy_earned (id, earned_at) VALUES (?, ?) ON CONFLICT (id) DO NOTHING`);
      for (const [id, r] of readings) if (r.done >= r.goal) earnStmt.run(id, at);
      // A platinum lights once every other star of its constellation is lit.
      const lit = new Set((this.#db.prepare(`SELECT id FROM trophy_earned`).all() as Array<{ id: string }>).map((r) => r.id));
      for (const t of TROPHIES.filter((d) => d.tier === 'platinum')) {
        if (TROPHIES.filter((d) => d.set === t.set && d.tier !== 'platinum').every((d) => lit.has(d.id))) earnStmt.run(t.id, at);
      }
      const doneStmt = this.#db.prepare(
        `INSERT INTO season_challenge (season, id, points, done_at) VALUES (?, ?, ?, ?) ON CONFLICT (season, id) DO NOTHING`,
      );
      for (const { def, reading } of challengeReadings) if (reading.done >= reading.goal) doneStmt.run(season.number, def.id, def.points, at);
      const points = Number(
        (this.#db.prepare(`SELECT COALESCE(SUM(points), 0) AS n FROM season_challenge WHERE season = ?`).get(season.number) as { n: number }).n,
      );
      const rewardStmt = this.#db.prepare(`INSERT INTO season_reward (id, season, earned_at) VALUES (?, ?, ?) ON CONFLICT (id) DO NOTHING`);
      for (const step of TRACK) if (points >= step.points) rewardStmt.run(step.reward, season.number, at);
      this.#db.exec('COMMIT');
    } catch (error) {
      this.#db.exec('ROLLBACK');
      throw error;
    }

    const earned = new Map(
      (this.#db.prepare(`SELECT id, earned_at, seen_at FROM trophy_earned`).all() as Array<{ id: string; earned_at: string; seen_at: string | null }>)
        .filter((r) => isTrophyId(r.id))
        .map((r) => [r.id, r]),
    );
    const trophies: TrophyView[] = TROPHIES.map((t) => {
      const row = earned.get(t.id);
      const reading =
        t.tier === 'platinum'
          ? {
              done: TROPHIES.filter((d) => d.set === t.set && d.tier !== 'platinum' && earned.has(d.id)).length,
              goal: TROPHIES.filter((d) => d.set === t.set && d.tier !== 'platinum').length,
            }
          : readings.get(t.id);
      const showCount = (t.counted || t.tier === 'platinum') && row === undefined && reading !== undefined;
      return {
        id: t.id,
        set: t.set,
        tier: t.tier,
        earnedAt: row?.earned_at ?? null,
        seen: row?.seen_at !== null && row !== undefined,
        ...(showCount && { progress: { done: Math.min(reading.done, reading.goal), goal: reading.goal } }),
      };
    });
    const done = new Map(
      (this.#db.prepare(`SELECT id, points, done_at FROM season_challenge WHERE season = ?`).all(season.number) as Array<{ id: string; points: number; done_at: string }>).map(
        (r) => [r.id, r],
      ),
    );
    const points = [...done.values()].reduce((sum, r) => sum + Number(r.points), 0);
    const owned = (this.#db.prepare(`SELECT id FROM season_reward ORDER BY earned_at, id`).all() as Array<{ id: string }>)
      .map((r) => r.id)
      .filter(isRewardId);
    return {
      trophies,
      season: {
        number: season.number,
        startsOn: season.startsOn,
        endsOn: season.endsOn,
        points,
        challenges: challengeReadings.map(({ def, reading }) => {
          const row = done.get(def.id);
          return {
            id: def.id,
            points: def.points,
            doneAt: row?.done_at ?? null,
            progress: row ? { done: reading.goal, goal: reading.goal } : { done: reading.done, goal: reading.goal },
          };
        }),
        track: [...TRACK],
      },
      owned,
      equipped: this.equipped(),
      // Reserved for partner offers (docs/PLAN.md); nothing fills it today.
      partnerRewards: [],
    };
  }
}
