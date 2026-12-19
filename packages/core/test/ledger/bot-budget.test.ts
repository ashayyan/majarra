/**
 * P2-B5: a bot's daily budget. Spend is the bot's foreground cost on today's local day, read from
 * the ledger's rollup (same day boundary: a run counts on the local day it started). Runs in
 * Asia/Riyadh (UTC+3) so the boundary is visible.
 */
process.env.TZ = 'Asia/Riyadh';

import type { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { BotBudget } from '../../src/ledger/bot-budget.js';
import { UsageLedger } from '../../src/ledger/usage-ledger.js';
import { BotStore, openDatabase, runMigrations } from '../../src/store/index.js';

afterAll(() => {
  delete process.env.TZ;
});

/** 2026-12-11 13:00 in Riyadh. */
const NOW = new Date('2026-12-11T10:00:00.000Z');
const THREAD = '6f1c2a4e-8b3d-4c5e-9f7a-1b2c3d4e5f60';

let db: DatabaseSync;
let bots: BotStore;
let ledger: UsageLedger;
let budget: BotBudget;
let n = 0;

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  db.prepare("INSERT INTO thread (id, title, created_at, updated_at) VALUES (?, 'x', 'a', 'a')").run(THREAD);
  bots = new BotStore(db);
  ledger = new UsageLedger({ db, now: () => NOW });
  budget = new BotBudget({ db, now: () => NOW });
});

function run(id: string, botId: string | null, startedAt = '2026-12-11T08:00:00.000Z', engine = 'anthropic'): string {
  db.prepare(
    "INSERT INTO run (id, thread_id, bot_id, engine, status, started_at) VALUES (?, ?, ?, ?, 'done', ?)",
  ).run(id, THREAD, botId, engine, startedAt);
  return id;
}

function usage(row: {
  runId?: string | null;
  botId?: string | null;
  source?: 'result' | 'otel';
  cost: number | null;
  purpose?: 'foreground' | 'background';
  at?: string;
}): void {
  n += 1;
  db.prepare(
    `INSERT INTO usage_event (id, run_id, bot_id, engine, source, cost_usd, created_at, purpose)
     VALUES (?, ?, ?, 'anthropic', ?, ?, ?, ?)`,
  ).run(
    `u${n}`,
    row.runId ?? null,
    row.botId ?? null,
    row.source ?? 'result',
    row.cost,
    row.at ?? '2026-12-11T08:00:01.000Z',
    row.purpose ?? 'foreground',
  );
}

describe('BotBudget (P2-B5)', () => {
  it('a bot with no cap has no budget', () => {
    const bot = bots.create({ name: 'A', avatar: 'sky' });
    expect(budget.check(bot.id)).toBeNull();
    expect(budget.check('no-such-bot')).toBeNull();
  });

  it("today's spend is the bot's foreground cost on today's local day, exact to the nano-dollar", () => {
    const bot = bots.create({ name: 'A', avatar: 'sky', budgetDaily: 0.05 });
    const other = bots.create({ name: 'B', avatar: 'oasis', budgetDaily: 1 });
    usage({ runId: run('r1', bot.id), botId: bot.id, cost: 0.01 });
    usage({ runId: run('r2', bot.id), botId: bot.id, cost: 0.02 });
    // Another bot, a background job of this bot, and yesterday (Riyadh) are not counted.
    usage({ runId: run('r3', other.id), botId: other.id, cost: 0.5 });
    usage({ botId: bot.id, cost: 0.004, purpose: 'background' });
    usage({ runId: run('r4', bot.id, '2026-12-10T20:59:00.000Z'), botId: bot.id, cost: 0.3 });
    ledger.refreshOnStart();
    expect(budget.check(bot.id)).toEqual({ botId: bot.id, capUsd: 0.05, spentUsd: 0.03 });
    expect(budget.check(other.id)).toEqual({ botId: other.id, capUsd: 1, spentUsd: 0.5 });
  });

  it('subscriptions (owner, 2026-12-19): runs on the person\'s own plan spend limits, never the money budget', () => {
    const bot = bots.create({ name: 'A', avatar: 'sky', budgetDaily: 0.05 });
    usage({ runId: run('r1', bot.id), botId: bot.id, cost: 0.01 });
    // Claude Code and Antigravity report a value in USD, but no money changes hands.
    usage({ runId: run('r2', bot.id, '2026-12-11T08:00:00.000Z', 'claude'), botId: bot.id, cost: 3 });
    usage({ runId: run('r3', bot.id, '2026-12-11T08:00:00.000Z', 'antigravity'), botId: bot.id, cost: 1 });
    ledger.refreshOnStart();
    expect(budget.check(bot.id)).toEqual({ botId: bot.id, capUsd: 0.05, spentUsd: 0.01 });
  });

  it('a run that started just after local midnight counts today', () => {
    const bot = bots.create({ name: 'A', avatar: 'sky', budgetDaily: 0.05 });
    usage({ runId: run('r1', bot.id, '2026-12-10T21:00:00.000Z'), botId: bot.id, cost: 0.02 });
    ledger.refreshOnStart();
    expect(budget.check(bot.id)?.spentUsd).toBe(0.02);
  });

  it("a run's cost so far: its result cost, else its OTel cost, never both", () => {
    usage({ runId: run('r1', null), cost: 0.01 });
    usage({ runId: 'r1', cost: 0.02 });
    usage({ runId: 'r1', source: 'otel', cost: 0.5 });
    usage({ runId: run('r2', null), source: 'otel', cost: 0.04 });
    usage({ runId: run('r3', null), cost: null });
    expect(budget.runCostUsd('r1')).toBe(0.03);
    expect(budget.runCostUsd('r2')).toBe(0.04);
    expect(budget.runCostUsd('r3')).toBe(0);
    expect(budget.runCostUsd('none')).toBe(0);
  });

  it('the checks use indexes and take well under 1 ms on a year of rollups', () => {
    const bot = bots.create({ name: 'A', avatar: 'sky', budgetDaily: 5 });
    const insert = db.prepare(
      "INSERT INTO usage_daily (day, bot_id, engine, model, purpose, cost_usd) VALUES (?, ?, 'anthropic', ?, 'foreground', 0.01)",
    );
    db.exec('BEGIN');
    for (let d = 0; d < 365; d += 1) {
      const day = new Date(2026, 0, 1 + d);
      const key = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
      for (let b = 0; b < 8; b += 1) for (let m = 0; m < 4; m += 1) insert.run(key, b === 0 ? bot.id : `bot-${b}`, `m${m}`);
    }
    for (let i = 0; i < 5000; i += 1) usage({ runId: null, cost: 0.001, at: '2026-06-01T00:00:00.000Z' });
    db.exec('COMMIT');
    usage({ runId: run('live', bot.id), botId: bot.id, cost: 0.01 });

    const plans = budget.queryPlans().join('\n');
    expect(plans).not.toMatch(/SCAN usage_daily|SCAN usage_event|SCAN bot\b/);
    expect(plans).toMatch(/usage_daily/);

    const rounds = 2000;
    const t0 = performance.now();
    for (let i = 0; i < rounds; i += 1) {
      budget.check(bot.id);
      budget.runCostUsd('live');
    }
    const perCall = (performance.now() - t0) / rounds;
    expect(budget.check(bot.id)?.spentUsd).toBeCloseTo(0.04, 9);
    expect(perCall).toBeLessThan(1);
  });
});
