import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { SqliteCodexState } from '../../src/engines/codex/sqlite-codex-state.js';
import { PLAN_LIMIT_COOLDOWN_MS, PlanHeadroom } from '../../src/engines/plan-headroom.js';
import { MIGRATIONS, currentVersion, migrateDown, openDatabase, runMigrations } from '../../src/store/index.js';

/**
 * P3-B12: each subscription plan's last known room: what its tool reported, and when it hit its
 * limit. Never a message, an account or a token.
 */
const T0 = Date.parse('2026-12-12T13:10:00.000Z');
const MIN = 60_000;

let db: DatabaseSync;
let now: number;
let plans: PlanHeadroom;
beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  now = T0;
  plans = new PlanHeadroom(db, { now: () => now });
});
afterEach(() => db.close());

describe('PlanHeadroom (P3-B12)', () => {
  it('keeps what a tool last reported, and nothing else', () => {
    plans.record('claude', { usedPercent: 27, windowMins: 300, resetsAt: T0 + 90 * MIN, limited: false, extra: 'secret' } as never);
    expect(plans.state('claude')).toEqual({
      engine: 'claude',
      usedPercent: 27,
      windowMins: 300,
      resetsAt: T0 + 90 * MIN,
      reportedAt: T0,
      limitedAt: null,
      limitedUntil: null,
      full: false,
    });
    const row = db.prepare('SELECT * FROM engine_plan_state').get() as Record<string, unknown>;
    expect(Object.keys(row).sort()).toEqual(
      ['engine', 'limited_at', 'limited_until', 'reported_at', 'resets_at', 'updated_at', 'used_percent', 'window_mins'].sort(),
    );
    expect(JSON.stringify(row)).not.toContain('secret');
  });

  it('ignores engines that are not subscription plans', () => {
    plans.record('openai', { usedPercent: 10, windowMins: null, resetsAt: null, limited: false });
    plans.limitHit('openai');
    expect(plans.state('openai')).toBeNull();
    expect(plans.outOfRoom('openai')).toBeNull();
    expect(db.prepare('SELECT COUNT(*) AS n FROM engine_plan_state').get()).toEqual({ n: 0 });
  });

  it('a tool that says the plan is out of room keeps it full until the reset passes', () => {
    plans.record('claude', { usedPercent: 100, windowMins: 300, resetsAt: T0 + 150 * MIN, limited: true });
    expect(plans.outOfRoom('claude')).toEqual({ since: T0, until: T0 + 150 * MIN });
    now = T0 + 149 * MIN;
    expect(plans.outOfRoom('claude')).not.toBeNull();
    now = T0 + 150 * MIN;
    expect(plans.outOfRoom('claude')).toBeNull();
    expect(plans.state('claude')?.full).toBe(false);
  });

  it('a limit hit with no reset time counts as full for a cautious hour', () => {
    plans.limitHit('copilot');
    expect(plans.outOfRoom('copilot')).toEqual({ since: T0, until: null });
    now = T0 + PLAN_LIMIT_COOLDOWN_MS - 1;
    expect(plans.outOfRoom('copilot')).not.toBeNull();
    now = T0 + PLAN_LIMIT_COOLDOWN_MS;
    expect(plans.outOfRoom('copilot')).toBeNull();
  });

  it("a limit hit takes the reset time the tool gave with its full window, and never an earlier window's", () => {
    // The 5-hour window was fine; the hit came from elsewhere: no reset time is known.
    plans.record('claude', { usedPercent: 27, windowMins: 300, resetsAt: T0 + 30 * MIN, limited: false });
    plans.limitHit('claude');
    expect(plans.outOfRoom('claude')).toEqual({ since: T0, until: null });
    // The tool said the plan is full, with its reset: the hit keeps that time.
    plans.record('claude', { usedPercent: 100, windowMins: 300, resetsAt: T0 + 200 * MIN, limited: true });
    plans.limitHit('claude');
    expect(plans.outOfRoom('claude')).toEqual({ since: T0, until: T0 + 200 * MIN });
  });

  it('a later report with room, or an answer on that plan, ends the limit', () => {
    plans.limitHit('claude');
    now = T0 + 5 * MIN;
    plans.record('claude', { usedPercent: 3, windowMins: 300, resetsAt: T0 + 300 * MIN, limited: false });
    expect(plans.outOfRoom('claude')).toBeNull();
    plans.limitHit('copilot');
    plans.answered('copilot');
    expect(plans.outOfRoom('copilot')).toBeNull();
    expect(plans.state('copilot')?.limitedAt).toBeNull();
  });

  it("reads Codex's own rate-limit snapshot (migration 15) and its full window", () => {
    const codex = new SqliteCodexState(db);
    codex.setPlan({
      accountType: 'chatgpt',
      planType: 'plus',
      primary: { usedPercent: 62, windowDurationMins: 300, resetsAt: (T0 + 150 * MIN) / 1000 },
      secondary: { usedPercent: 40, windowDurationMins: 10_080, resetsAt: (T0 + 3 * 24 * 60 * MIN) / 1000 },
      limitReached: null,
      updatedAt: T0 - MIN,
    });
    expect(plans.state('codex')).toMatchObject({ usedPercent: 62, windowMins: 300, resetsAt: T0 + 150 * MIN, reportedAt: T0 - MIN, full: false });
    codex.setPlan({
      accountType: 'chatgpt',
      planType: 'plus',
      primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: (T0 + 30 * MIN) / 1000 },
      secondary: { usedPercent: 40, windowDurationMins: 10_080, resetsAt: (T0 + 3 * 24 * 60 * MIN) / 1000 },
      limitReached: 'primary',
      updatedAt: T0,
    });
    expect(plans.outOfRoom('codex')).toEqual({ since: T0, until: T0 + 30 * MIN });
    // A RATE_LIMITED error then keeps the reset Codex gave.
    plans.limitHit('codex');
    expect(plans.outOfRoom('codex')).toEqual({ since: T0, until: T0 + 30 * MIN });
    now = T0 + 31 * MIN;
    expect(plans.outOfRoom('codex')).toBeNull();
  });

  it('lists each plan seen lately: one with a report or a limit, or one that ran in the last 30 days', () => {
    expect(plans.list()).toEqual([]);
    db.exec(`INSERT INTO thread (id, title, created_at, updated_at) VALUES ('t', 't', 'x', 'x')`);
    db.prepare(`INSERT INTO run (id, thread_id, engine, status, started_at) VALUES ('r', 't', 'copilot', 'done', ?)`).run(new Date(T0 - 2 * 24 * 60 * MIN).toISOString());
    db.prepare(
      `INSERT INTO usage_event (id, run_id, engine, source, input_tokens, output_tokens, created_at) VALUES ('u', 'r', 'copilot', 'result', 1, 1, ?)`,
    ).run(new Date(T0 - 2 * 24 * 60 * MIN).toISOString());
    plans.limitHit('claude');
    expect(plans.list().map((p) => [p.engine, p.full])).toEqual([
      ['claude', true],
      ['copilot', false],
    ]);
  });
});

describe('migration 41: plan headroom', () => {
  const UP_TO = MIGRATIONS.findIndex((m) => m.name === 'plan-headroom') + 1;
  const columns = (d: DatabaseSync, table: string): string[] =>
    (d.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);

  it('adds bot.skip_full_plan (off for existing bots) and engine_plan_state, and migrates back down', () => {
    expect(MIGRATIONS[UP_TO - 1]?.version).toBe(41);
    const d = openDatabase(':memory:');
    runMigrations(d, MIGRATIONS.slice(0, UP_TO - 1));
    d.exec(
      `INSERT INTO bot (id, name, name_key, avatar, role_prompt, engine, approval_level, created_at, updated_at)
       VALUES ('b', 'B', 'b', 'sky', '', 'claude', 'ask_risky', 'x', 'x')`,
    );
    runMigrations(d, MIGRATIONS.slice(0, UP_TO));
    expect(d.prepare('SELECT skip_full_plan FROM bot').get()).toEqual({ skip_full_plan: 0 });
    expect(() => d.exec(`UPDATE bot SET skip_full_plan = 2`)).toThrow(/CHECK/);
    expect(() => d.exec(`INSERT INTO engine_plan_state (engine, updated_at) VALUES ('openai', 'x')`)).toThrow(/CHECK/);
    expect(() => d.exec(`INSERT INTO engine_plan_state (engine, used_percent, updated_at) VALUES ('claude', -1, 'x')`)).toThrow(/CHECK/);
    const before = MIGRATIONS[UP_TO - 2]?.version ?? 0;
    expect(migrateDown(d, before, MIGRATIONS.slice(0, UP_TO))).toEqual([41]);
    expect(currentVersion(d)).toBe(before);
    expect(columns(d, 'bot')).not.toContain('skip_full_plan');
    expect(columns(d, 'engine_plan_state')).toEqual([]);
    d.close();
  });
});
