/**
 * P5-B5: runs whose engine reports no money are shown at their model's list price, from a pinned
 * copy of LiteLLM's price list. The list price is never part of the cost, a cap or a budget.
 */
process.env.TZ = 'Asia/Riyadh';

import type { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { listPriceUsd, priceFor, PRICE_TABLE_SOURCE } from '../../src/ledger/prices.js';
import { UsageLedger } from '../../src/ledger/usage-ledger.js';
import { currentVersion, migrateDown, openDatabase, runMigrations } from '../../src/store/index.js';
import { SCHEMA_V36 } from '../../src/store/schema-v36.js';

afterAll(() => {
  delete process.env.TZ;
});

const tokens = (input: number, output = 0, cacheRead = 0, cacheWrite = 0) => ({
  inputTokens: input,
  outputTokens: output,
  cacheReadTokens: cacheRead,
  cacheWriteTokens: cacheWrite,
});

describe('the pinned price list (P5-B5)', () => {
  it('names its source version', () => {
    expect(PRICE_TABLE_SOURCE).toBe('litellm 1.113.3');
  });

  it('finds a model by its own name, with case, a provider prefix, a mode note and a date set aside', () => {
    const codex = priceFor('gpt-5.1-codex');
    expect(codex).toEqual({ input: 1.25, output: 10, cacheRead: 0.125 });
    expect(priceFor('OpenAI/GPT-5.1-Codex')).toEqual(codex);
    expect(priceFor('claude-sonnet-4-5-20250929')).toEqual(priceFor('claude-sonnet-4-5'));
    expect(priceFor('gpt-5-2025-08-07')).toEqual(priceFor('gpt-5'));
    expect(priceFor('claude-opus-4-5[1m]')).toEqual(priceFor('claude-opus-4-5'));
  });

  it('guesses nothing: an unknown or partial name has no price', () => {
    expect(priceFor('gpt-5.1-codex-turbo-x')).toBeNull();
    expect(priceFor('codex')).toBeNull();
    expect(priceFor('')).toBeNull();
    expect(priceFor(null)).toBeNull();
    expect(priceFor('constructor')).toBeNull();
    expect(priceFor('__proto__')).toBeNull();
  });

  it('prices each kind of token at its own rate, and a cache token at the input rate when the list has none', () => {
    // 1M input at $1.25, 1M output at $10, 1M cache reads at $0.125.
    expect(listPriceUsd('gpt-5.1-codex', tokens(1_000_000, 1_000_000, 1_000_000))).toBe(11.375);
    // OpenAI lists no cache-write price: those tokens count as input.
    expect(listPriceUsd('gpt-5.1-codex', tokens(0, 0, 0, 2_000_000))).toBe(2.5);
    expect(listPriceUsd('claude-sonnet-4-5', tokens(1000, 100, 10_000, 500))).toBeCloseTo(0.003 + 0.0015 + 0.003 + 0.001875, 9);
    expect(listPriceUsd('no-such-model', tokens(1000))).toBeNull();
  });
});

const NOW = new Date('2026-12-11T10:00:00.000Z');
const THREAD = '6f1c2a4e-8b3d-4c5e-9f7a-1b2c3d4e5f60';

describe('list prices in the usage ledger (P5-B5)', () => {
  let db: DatabaseSync;
  let ledger: UsageLedger;
  let n = 0;

  beforeEach(() => {
    db = openDatabase(':memory:');
    runMigrations(db);
    db.prepare("INSERT INTO thread (id, title, created_at, updated_at) VALUES (?, 'x', 'a', 'a')").run(THREAD);
    ledger = new UsageLedger({ db, now: () => NOW });
  });

  function runWith(id: string, engine: string, model: string, cost: number | null, input: number, output: number): void {
    db.prepare("INSERT INTO run (id, thread_id, engine, model, status, started_at, ended_at) VALUES (?, ?, ?, ?, 'done', ?, ?)").run(
      id,
      THREAD,
      engine,
      model,
      '2026-12-11T08:00:00.000Z',
      '2026-12-11T08:00:00.000Z',
    );
    n += 1;
    db.prepare(
      `INSERT INTO usage_event (id, run_id, engine, model, source, input_tokens, output_tokens, cost_usd, created_at)
       VALUES (?, ?, ?, ?, 'result', ?, ?, ?, '2026-12-11T08:00:01.000Z')`,
    ).run(`u${n}`, id, engine, model, input, output, cost);
    ledger.runChanged(id);
  }

  it('shows a run with no cost at its list price, apart from the cost, and leaves runs with a cost alone', () => {
    runWith('codex-1', 'codex', 'gpt-5.1-codex', null, 1_000_000, 100_000);
    runWith('claude-1', 'claude', 'claude-sonnet-4-5', 0.25, 1000, 100);
    runWith('odd-1', 'acp', 'someone-elses-model', null, 5000, 500);
    const today = ledger.today();
    // Only the reported cost counts; the list price is beside it.
    expect(today.costUsd).toBe(0.25);
    expect(today.uncostedRuns).toBe(2);
    expect(today.listPriceUsd).toBe(2.25);
    expect(today.listPricedRuns).toBe(1);
    const runs = ledger.runs(THREAD);
    expect(runs.find((r) => r.runId === 'codex-1')).toMatchObject({ costUsd: null, costStatus: 'unknown', listPriceUsd: 2.25 });
    expect(runs.find((r) => r.runId === 'claude-1')).not.toHaveProperty('listPriceUsd');
    expect(runs.find((r) => r.runId === 'odd-1')).not.toHaveProperty('listPriceUsd');
  });

  it('leaves listPriceUsd out of today when no run needs it', () => {
    runWith('claude-1', 'claude', 'claude-sonnet-4-5', 0.25, 1000, 100);
    expect(ledger.today()).not.toHaveProperty('listPriceUsd');
  });

  it('migrates down and up again', () => {
    const v = currentVersion(db);
    // Below v36 (list prices), whatever came after it.
    migrateDown(db, SCHEMA_V36.version - 1);
    expect((db.prepare('PRAGMA table_info(usage_daily)').all() as { name: string }[]).map((c) => c.name)).not.toContain('list_price_usd');
    runMigrations(db);
    expect(currentVersion(db)).toBe(v);
  });
});
