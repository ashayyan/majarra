import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import { migrateDown, openDatabase, runMigrations, currentVersion } from '../../src/store/index.js';
import { SCHEMA_V54 } from '../../src/store/schema-v54.js';
import { seasonAt, TrophyError, TrophyStore } from '../../src/index.js';
import { Evidence } from '../../src/trophies/evidence.js';

const T0 = '2026-12-15T09:00:00.000Z';
let db: DatabaseSync;
let clock: Date;
let store: TrophyStore;

const day = (n: number) => new Date(Date.parse(T0) + n * 86_400_000).toISOString();

function bot(engine = 'claude'): string {
  const id = randomUUID();
  db.prepare(`INSERT INTO bot (id, name, avatar, engine, created_at, updated_at) VALUES (?, ?, 'sky', ?, ?, ?)`).run(id, `b${id.slice(0, 4)}`, engine, T0, T0);
  return id;
}
function thread(roomId: string | null = null): string {
  const id = randomUUID();
  db.prepare(`INSERT INTO thread (id, title, room_id, created_at, updated_at) VALUES (?, 't', ?, ?, ?)`).run(id, roomId, T0, T0);
  return id;
}
function run(threadId: string, opts: { engine?: string; model?: string; status?: string; at?: string; botId?: string } = {}): string {
  const id = randomUUID();
  db.prepare(`INSERT INTO run (id, thread_id, bot_id, engine, model, status, started_at) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
    id,
    threadId,
    opts.botId ?? null,
    opts.engine ?? 'claude',
    opts.model ?? null,
    opts.status ?? 'done',
    opts.at ?? T0,
  );
  return id;
}
function job(opts: { goal?: string; budget?: number | null; cost?: number; engines?: string[]; at?: string; items?: string[] } = {}): string {
  const id = randomUUID();
  const th = thread();
  const at = opts.at ?? T0;
  db.prepare(`INSERT INTO goal_job (id, thread_id, goal, status, budget_usd, created_at, updated_at) VALUES (?, ?, ?, 'done', ?, ?, ?)`).run(
    id,
    th,
    opts.goal ?? 'Book a table',
    opts.budget ?? null,
    at,
    at,
  );
  for (const engine of opts.engines ?? ['claude']) {
    const r = run(th, { engine, at });
    db.prepare(`INSERT INTO goal_run (run_id, job_id) VALUES (?, ?)`).run(r, id);
    db.prepare(`INSERT INTO usage_event (id, run_id, engine, source, cost_usd, created_at) VALUES (?, ?, ?, 'result', ?, ?)`).run(
      randomUUID(),
      r,
      engine,
      opts.cost ?? 0,
      at,
    );
  }
  (opts.items ?? ['done']).forEach((status, i) =>
    db.prepare(`INSERT INTO goal_item (job_id, position, title, evidence_json, status, updated_at) VALUES (?, ?, 'step', '{}', ?, ?)`).run(id, i, status, at),
  );
  return id;
}
function routineRun(trigger: string, status: string, at: string): void {
  let routine = (db.prepare(`SELECT id FROM routine LIMIT 1`).get() as { id: string } | undefined)?.id;
  const b = bot();
  if (!routine) {
    routine = randomUUID();
    db.prepare(
      `INSERT INTO routine (id, name, bot_id, prompt, schedule_json, timezone, created_at, updated_at) VALUES (?, 'r', ?, '/expenses', '{}', 'UTC', ?, ?)`,
    ).run(routine, b, T0, T0);
  }
  const r = run(thread(), { status, at });
  db.prepare(`INSERT INTO routine_run (run_id, routine_id, trigger, created_at) VALUES (?, ?, ?, ?)`).run(r, routine, trigger, at);
}
const trophy = (id: string) => store.state().trophies.find((t) => t.id === id);
const challenge = (id: string) => store.state().season.challenges.find((c) => c.id === id);

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  clock = new Date('2026-12-17T12:00:00.000Z');
  store = new TrophyStore(db, { now: () => clock });
});

describe('migration 54 (trophies and season)', () => {
  it('goes down and up again', () => {
    expect(currentVersion(db)).toBeGreaterThanOrEqual(SCHEMA_V54.version);
    migrateDown(db, SCHEMA_V54.version - 1);
    expect(db.prepare(`SELECT 1 AS x FROM sqlite_master WHERE name = 'trophy_earned'`).get()).toBeUndefined();
    runMigrations(db);
    expect(db.prepare(`SELECT 1 AS x FROM sqlite_master WHERE name = 'partner_reward'`).get()).toBeDefined();
  });

  it('keeps the partner rewards slot empty', () => {
    expect(store.state().partnerRewards).toEqual([]);
    expect(db.prepare(`SELECT COUNT(*) AS n FROM partner_reward`).get()).toEqual({ n: 0 });
  });
});

describe('trophies', () => {
  it('lights nothing with no records, and shows counts only for counted ones', () => {
    const s = store.state();
    expect(s.trophies.every((t) => t.earnedAt === null)).toBe(true);
    expect(s.trophies.find((t) => t.id === 'caravan_under_budget_10')?.progress).toEqual({ done: 0, goal: 10 });
    expect(s.trophies.find((t) => t.id === 'pleiades_clean_month')?.progress).toBeUndefined();
    expect(s.trophies.find((t) => t.id === 'caravan_platinum')?.progress).toEqual({ done: 0, goal: 4 });
  });

  it('lights the first finished job once, unseen until marked, and keeps it if the job goes', () => {
    const id = job();
    const first = trophy('caravan_first_job');
    expect(first?.earnedAt).toBe(clock.toISOString());
    expect(first?.seen).toBe(false);
    expect(store.markSeen(['caravan_first_job'])).toBe(1);
    expect(store.markSeen(['caravan_first_job'])).toBe(0);
    db.prepare(`DELETE FROM goal_job WHERE id = ?`).run(id);
    clock = new Date('2026-12-18T12:00:00.000Z');
    expect(trophy('caravan_first_job')).toMatchObject({ earnedAt: '2026-12-17T12:00:00.000Z', seen: true });
  });

  it('counts jobs under budget by what their runs cost, never spending itself', () => {
    for (let i = 0; i < 9; i++) job({ budget: 1, cost: 0.5 });
    job({ budget: 1, cost: 3 });
    job({ budget: null, cost: 100 });
    expect(trophy('caravan_under_budget_10')).toMatchObject({ earnedAt: null, progress: { done: 9, goal: 10 } });
    job({ budget: 2, cost: 2 });
    expect(trophy('caravan_under_budget_10')?.earnedAt).not.toBeNull();
  });

  it('lights a job handed between two accounts only when no step was lost', () => {
    job({ engines: ['claude', 'codex'], items: ['done', 'failed'] });
    expect(trophy('caravan_two_accounts')?.earnedAt).toBeNull();
    job({ engines: ['claude', 'codex'], items: ['done', 'done'] });
    expect(trophy('caravan_two_accounts')?.earnedAt).not.toBeNull();
  });

  it('lights two accounts when a one-engine job was switched to another account (account_switch)', () => {
    const steps = job({ engines: ['claude'], items: ['done', 'failed'] });
    const id = job({ engines: ['claude'], items: ['done', 'done'] });
    const switchRow = (jobId: string) => {
      const th = (db.prepare(`SELECT thread_id FROM goal_job WHERE id = ?`).get(jobId) as { thread_id: string }).thread_id;
      db.prepare(
        `INSERT INTO account_switch (id, thread_id, from_account, to_account, from_label, to_label, percent, created_at) VALUES (?, ?, NULL, NULL, 'Work', 'Home', 90, ?)`,
      ).run(randomUUID(), th, T0);
    };
    switchRow(steps);
    expect(trophy('caravan_two_accounts')?.earnedAt).toBeNull();
    switchRow(id);
    expect(trophy('caravan_two_accounts')?.earnedAt).not.toBeNull();
  });

  it('sees a model team in a finished model_team_run, not a running one', () => {
    const b = bot();
    db.prepare(`INSERT INTO model_team (id, name, bot_id, roles_json, created_at, updated_at) VALUES ('mt', 'Team', ?, '[]', ?, ?)`).run(b, T0, T0);
    db.prepare(`INSERT INTO model_team_run (id, team_id, status, started_at) VALUES ('mr1', 'mt', 'running', ?)`).run(T0);
    expect(trophy('caravan_model_team')?.earnedAt).toBeNull();
    expect(challenge('room_two_models')?.doneAt).toBeNull();
    db.prepare(`INSERT INTO model_team_run (id, team_id, status, started_at, ended_at) VALUES ('mr2', 'mt', 'done', ?, ?)`).run(T0, T0);
    expect(trophy('caravan_model_team')?.earnedAt).not.toBeNull();
    expect(challenge('room_two_models')?.doneAt).not.toBeNull();
  });

  it("does not count a team's own run as one more engine", () => {
    const w = { from: day(-1), to: day(1) };
    const evidence = new Evidence(db);
    const b = bot();
    run(thread(), { engine: 'claude' });
    run(thread(), { engine: 'team' });
    expect(evidence.enginesUsed(w)).toBe(1);
    job({ engines: ['claude', 'team'], items: ['done'] });
    expect(evidence.jobsAcrossAccounts(w)).toBe(0);
    const [from, to] = [thread(), thread()];
    run(from, { engine: 'team' });
    run(to, { engine: 'claude' });
    db.prepare("INSERT INTO bot_handoff (id, from_thread_id, to_thread_id, to_bot_id, title, created_at) VALUES ('h', ?, ?, ?, 'Task', ?)").run(from, to, b, T0);
    expect(evidence.modelTeams(w)).toBe(0);
  });

  it("counts what a team's roles cost against the job's budget", () => {
    const w = { from: day(-1), to: day(1) };
    const evidence = new Evidence(db);
    const id = job({ engines: ['team'], budget: 1 });
    expect(evidence.jobsUnderBudget(w)).toBe(1);
    const own = (db.prepare('SELECT run_id AS id FROM goal_run WHERE job_id = ?').get(id) as { id: string }).id;
    const role = thread();
    const turn = run(role, { engine: 'claude' });
    db.prepare("INSERT INTO usage_event (id, run_id, engine, source, cost_usd, created_at) VALUES ('role', ?, 'claude', 'result', 5, ?)").run(turn, T0);
    db.prepare("INSERT INTO model_team_run (id, run_id, status, started_at) VALUES ('x', ?, 'done', ?)").run(own, T0);
    db.prepare("INSERT INTO model_team_role_run (team_run_id, position, role_json, thread_id, estimate_json, status, state) VALUES ('x', 0, '{}', ?, '{}', 'done', 'done')").run(role);
    db.prepare("INSERT INTO model_team_turn (run_id, team_run_id, position) VALUES (?, 'x', 0)").run(turn);
    expect(evidence.jobsUnderBudget(w)).toBe(0);
  });

  it('sees a model team in a room where two models answered', () => {
    db.prepare(`INSERT INTO room (id, name, created_at) VALUES ('r1', 'Team', ?)`).run(T0);
    const th = thread('r1');
    run(th, { engine: 'claude' });
    expect(trophy('caravan_model_team')?.earnedAt).toBeNull();
    run(th, { engine: 'codex' });
    expect(trophy('caravan_model_team')?.earnedAt).not.toBeNull();
  });

  it('lights the platinum once the rest of the constellation is lit', () => {
    db.prepare(`INSERT INTO usage_event (id, engine, source, cache_read_tokens, created_at) VALUES ('u', 'claude', 'result', 10000000, ?)`).run(T0);
    const s = store.state();
    expect(s.trophies.filter((t) => t.set === 'well').every((t) => t.earnedAt !== null)).toBe(true);
  });

  it('a clean month needs 30 days of on-time runs with no miss between them', () => {
    for (let d = 0; d <= 30; d += 7) routineRun('schedule', 'done', day(d));
    routineRun('schedule', 'done', day(31));
    clock = new Date(day(32));
    expect(trophy('pleiades_clean_month')?.earnedAt).not.toBeNull();
  });

  it('a miss starts the month again, without taking anything back', () => {
    for (const d of [0, 7, 14]) routineRun('schedule', 'done', day(d));
    clock = new Date(day(15));
    store.noteRoutineFiring({ trigger: 'schedule', status: 'missed' });
    store.noteRoutineFiring({ trigger: 'manual', status: 'refused' });
    for (const d of [21, 28, 35, 42]) routineRun('schedule', 'done', day(d));
    clock = new Date(day(43));
    expect(trophy('pleiades_clean_month')?.earnedAt).toBeNull();
    expect(trophy('pleiades_first_on_time')?.earnedAt).not.toBeNull();
    expect(db.prepare(`SELECT COUNT(*) AS n FROM trophy_note`).get()).toEqual({ n: 1 });
  });

  it('record and replay needs a recorded skill saved, then a skill used after it', () => {
    const r = run(thread());
    db.prepare(`INSERT INTO tool_run (id, run_id, tool, status, created_at, updated_at) VALUES ('t1', ?, 'mcp__majarra__skills__use', 'done', ?, ?)`).run(
      r,
      '2026-12-17T10:00:00.000Z',
      '2026-12-17T10:00:00.000Z',
    );
    store.noteRecordedSkillSaved();
    expect(trophy('loom_record_replay')?.earnedAt).toBeNull();
    db.prepare(`INSERT INTO tool_run (id, run_id, tool, status, created_at, updated_at) VALUES ('t2', ?, 'skills__use', 'done', ?, ?)`).run(
      r,
      '2026-12-17T12:30:00.000Z',
      '2026-12-17T12:30:00.000Z',
    );
    expect(trophy('loom_record_replay')?.earnedAt).not.toBeNull();
  });
});

describe('season pass', () => {
  it('runs 8 weeks from Monday 14 December 2026', () => {
    expect(seasonAt(new Date('2026-12-17T00:00:00Z'))).toMatchObject({ number: 1, startsOn: '2026-12-14', endsOn: '2027-02-07' });
    expect(seasonAt(new Date('2027-02-08T00:00:00Z'))).toMatchObject({ number: 2, startsOn: '2027-02-08' });
    expect(seasonAt(new Date('2026-01-01T00:00:00Z')).number).toBe(1);
  });

  it('counts only this season, and fills the track with fixed cosmetic rewards', () => {
    job({ goal: 'old job', at: '2026-12-01T00:00:00.000Z' });
    expect(challenge('job_done')?.doneAt).toBeNull();
    job({ budget: 1, cost: 0.1 });
    const s = store.state();
    expect(s.season.points).toBe(10 + 20);
    expect(s.owned).toEqual(['badge_comet']);
    expect(challenge('job_under_budget')?.doneAt).not.toBeNull();
    expect(challenge('jobs_done_5')?.progress).toEqual({ done: 1, goal: 5 });
  });

  it('keeps challenges and rewards after the season ends', () => {
    job({ budget: 1 });
    job();
    store.state();
    clock = new Date('2027-03-01T00:00:00Z');
    const s = store.state();
    expect(s.season.number).toBe(2);
    expect(s.season.points).toBe(0);
    expect(s.owned).toContain('badge_comet');
    expect(db.prepare(`SELECT COUNT(*) AS n FROM season_challenge WHERE season = 1`).get()).toMatchObject({ n: 2 });
  });

  it('wears only owned rewards of the right kind on live bots', () => {
    const b = bot();
    expect(() => store.equip({ kind: 'badge', botId: b, item: 'badge_comet' })).toThrow(TrophyError);
    job();
    job({ budget: 1 });
    store.state();
    expect(store.equip({ kind: 'badge', botId: b, item: 'badge_comet' }).badges).toEqual({ [b]: 'badge_comet' });
    expect(() => store.equip({ kind: 'skin', botId: b, item: 'badge_comet' })).toThrow('WRONG_KIND');
    expect(() => store.equip({ kind: 'badge', botId: randomUUID(), item: 'badge_comet' })).toThrow('BOT_NOT_FOUND');
    db.prepare(`UPDATE bot SET archived_at = ? WHERE id = ?`).run(T0, b);
    expect(store.equipped().badges).toEqual({});
    expect(store.equip({ kind: 'theme', item: null }).theme).toBeNull();
  });
});
