/**
 * P12-O4: per-bot usage and the weekly meter, read from the same rollup as daily(), so the bot
 * rows add up to the daily totals. Runs in Asia/Riyadh like the ledger's own tests.
 */
process.env.TZ = 'Asia/Riyadh';

import type { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { UsageLedger } from '../../src/ledger/usage-ledger.js';
import { openDatabase, runMigrations } from '../../src/store/index.js';

afterAll(() => {
  delete process.env.TZ;
});

/** 2026-12-11 13:00 in Riyadh. */
const NOW = new Date('2026-12-11T10:00:00.000Z');
const THREAD = '6f1c2a4e-8b3d-4c5e-9f7a-1b2c3d4e5f60';

let db: DatabaseSync;
let ledger: UsageLedger;
let n = 0;

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  db.prepare("INSERT INTO thread (id, title, created_at, updated_at) VALUES (?, 'x', 'a', 'a')").run(THREAD);
  for (const id of ['b1', 'b2']) {
    db.prepare(
      "INSERT INTO bot (id, name, avatar, role_prompt, engine, approval_level, created_at, updated_at) VALUES (?, ?, 'sky', '', 'claude', 'ask_risky', 'a', 'a')",
    ).run(id, id);
  }
  ledger = new UsageLedger({ db, now: () => NOW });
});

/** A finished run for `bot` (null: a plain chat) started at `at`, with one result row. */
function spend(bot: string | null, at: string, input: number, cost: number | null, purpose: 'foreground' | 'background' = 'foreground'): void {
  n += 1;
  const runId = `r${n}`;
  db.prepare(
    "INSERT INTO run (id, thread_id, engine, status, started_at, ended_at, bot_id) VALUES (?, ?, 'claude', 'done', ?, ?, ?)",
  ).run(runId, THREAD, at, at, bot);
  db.prepare(
    `INSERT INTO usage_event (id, run_id, engine, model, source, input_tokens, output_tokens, cache_read_tokens,
       cache_write_tokens, cost_usd, created_at, purpose)
     VALUES (?, ?, 'claude', NULL, 'result', ?, 2, 0, 0, ?, ?, ?)`,
  ).run(`u${n}`, runId, input, cost, at, purpose);
  ledger.runChanged(runId);
}

describe('usage per bot (P12-O4)', () => {
  it('sums each bot over the days asked for, most spent first, plain chats as the null bot', () => {
    spend('b1', '2026-12-11T08:00:00.000Z', 10, 0.1);
    spend('b1', '2026-12-10T08:00:00.000Z', 10, 0.2);
    spend('b2', '2026-12-11T08:00:00.000Z', 100, 0.5);
    spend(null, '2026-12-11T08:00:00.000Z', 5, 0.05);
    // Outside a 2-day window.
    spend('b1', '2026-12-08T08:00:00.000Z', 1000, 9);

    const bots = ledger.bots(2);
    expect(bots.map((b) => [b.botId, b.runs, b.tokens, b.costUsd])).toEqual([
      ['b2', 1, 102, 0.5],
      ['b1', 2, 24, 0.3],
      [null, 1, 7, 0.05],
    ]);
    expect(ledger.bots(7)[0]).toMatchObject({ botId: 'b1', runs: 3, costUsd: 9.3 });
    expect(() => ledger.bots(0)).toThrow(RangeError);
    expect(() => ledger.bots(91)).toThrow(RangeError);
  });

  it('adds up to the daily totals over the same days', () => {
    spend('b1', '2026-12-11T08:00:00.000Z', 10, 0.1);
    spend('b2', '2026-12-09T08:00:00.000Z', 30, 0.123456789);
    spend(null, '2026-12-10T08:00:00.000Z', 7, 0.3, 'background');
    spend('b2', '2026-12-10T08:00:00.000Z', 3, null);
    const bots = ledger.bots(14);
    const days = ledger.daily(14);
    const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
    expect(sum(bots.map((b) => b.tokens))).toBe(sum(days.map((d) => d.tokens)));
    expect(sum(bots.map((b) => b.runs))).toBe(sum(days.map((d) => d.runs)));
    expect(sum(bots.map((b) => b.uncostedRuns))).toBe(sum(days.map((d) => d.uncostedRuns ?? 0)));
    expect(Math.round(sum(bots.map((b) => b.costUsd)) * 1e9)).toBe(Math.round(sum(days.map((d) => d.costUsd)) * 1e9));
    expect(bots.find((b) => b.botId === null)).toMatchObject({ backgroundCostUsd: 0.3 });
    expect(bots.find((b) => b.botId === 'b2')).toMatchObject({ uncostedRuns: 1, costUsd: 0.123456789 });
  });

  it('lists nothing when nothing ran', () => {
    expect(ledger.bots(7)).toEqual([]);
  });
});

describe('the weekly meter (P12-O4)', () => {
  it('compares today and the 6 days before with the 7 days before them', () => {
    spend('b1', '2026-12-11T08:00:00.000Z', 10, 0.1);
    // 2026-12-05 in Riyadh: the first day of this week.
    spend('b1', '2026-12-04T22:00:00.000Z', 10, 0.2);
    // 2026-12-04: the last day of the week before.
    spend('b2', '2026-12-04T08:00:00.000Z', 50, 0.4);
    // 2026-11-28: the first day of the week before.
    spend(null, '2026-11-28T08:00:00.000Z', 6, 0.05);
    // 2026-11-27: older, in neither week.
    spend(null, '2026-11-27T08:00:00.000Z', 1000, 5);

    expect(ledger.week()).toEqual({
      from: '2026-12-05',
      to: '2026-12-11',
      costUsd: 0.3,
      tokens: 24,
      runs: 2,
      costEstimated: false,
      uncostedRuns: 0,
      previousCostUsd: 0.45,
      previousTokens: 60,
      capUsd: null,
    });
  });

  it('gives seven times the daily cap as a guide when one is set', () => {
    const capped = new UsageLedger({ db, now: () => NOW, capUsd: () => 1.1 });
    expect(capped.week().capUsd).toBe(7.7);
    expect(capped.week()).toMatchObject({ costUsd: 0, tokens: 0, runs: 0, previousCostUsd: 0 });
  });
});
