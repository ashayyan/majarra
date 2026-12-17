/**
 * Plan value (2026-12-17): this month's usage per account and model at the API list prices, the
 * plan's own monthly price, and the models.dev list the person refreshes by hand.
 */
process.env.TZ = 'Asia/Riyadh';

import type { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { parseModelsDev, PRICE_LIST_MIN_MODELS } from '../../src/ledger/models-dev.js';
import { PlanValue } from '../../src/ledger/plan-value.js';
import { PriceBook } from '../../src/ledger/price-book.js';
import { currentVersion, migrateDown, openDatabase, runMigrations } from '../../src/store/index.js';
import { SCHEMA_V50 } from '../../src/store/schema-v50.js';

afterAll(() => {
  delete process.env.TZ;
});

let db: DatabaseSync;
const NOW = new Date('2026-12-17T09:00:00+03:00');

function daily(day: string, engine: string, model: string, t: [number, number, number, number], runs = 1, cost = 0): void {
  db.prepare(
    `INSERT INTO usage_daily (day, bot_id, engine, model, purpose, runs, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd)
     VALUES (?, '', ?, ?, 'foreground', ?, ?, ?, ?, ?, ?)`,
  ).run(day, engine, model, runs, ...t, cost);
}

/** A models.dev-shaped answer with `n` filler models plus the ones given. */
function modelsDev(extra: Record<string, unknown> = {}, n = PRICE_LIST_MIN_MODELS): Record<string, unknown> {
  const models: Record<string, unknown> = { ...extra };
  for (let i = 0; i < n; i += 1) models[`filler-${i}`] = { id: `filler-${i}`, name: 'F', cost: { input: 1, output: 2 } };
  return {
    anthropic: { id: 'anthropic', name: 'Anthropic', npm: '@ai-sdk/anthropic', models },
    openrouter: { id: 'openrouter', models: { 'claude-opus-5-5': { cost: { input: 999, output: 999 } } } },
  };
}

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
});

describe('migration 50', () => {
  it('adds plan_price and price_list and goes down cleanly', () => {
    expect(currentVersion(db)).toBeGreaterThanOrEqual(SCHEMA_V50.version);
    migrateDown(db, SCHEMA_V50.version - 1);
    const names = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((r) => r.name);
    expect(names).not.toContain('plan_price');
    expect(names).not.toContain('price_list');
  });

  it('refuses a negative or huge plan price', () => {
    const insert = db.prepare("INSERT INTO plan_price (engine, plan_name, monthly_usd, updated_at) VALUES ('claude', NULL, ?, 'x')");
    expect(() => insert.run(-1)).toThrow();
    expect(() => insert.run(100_001)).toThrow();
  });
});

describe('plan value per account and model', () => {
  it('prices each kind of token at the pinned list price, this month only', () => {
    // Pinned: claude-opus-5-5 is $4 in, $20 out, $0.20 cache read, $5 cache write per million.
    daily('2026-12-03', 'claude', 'claude-opus-5-5', [1_000_000, 100_000, 10_000_000, 200_000], 3);
    daily('2026-12-17', 'claude', 'claude-opus-5-5', [1_000_000, 0, 0, 0], 1);
    daily('2026-11-30', 'claude', 'claude-opus-5-5', [9_000_000, 0, 0, 0], 1);
    const report = new PlanValue({ db, book: new PriceBook(db), now: () => NOW }).month();
    expect(report).toMatchObject({ month: '2026-12', from: '2026-12-01', to: '2026-12-17' });
    expect(report.source).toEqual({ kind: 'pinned', name: 'litellm 1.113.3', date: '2026-12-12' });
    const [claude] = report.accounts;
    expect(claude).toMatchObject({ engine: 'claude', runs: 4, planName: null, monthlyUsd: null, unpricedTokens: 0 });
    expect(claude?.models[0]).toMatchObject({
      model: 'claude-opus-5-5',
      inputTokens: 2_000_000,
      inputUsd: 8,
      outputUsd: 2,
      cacheReadUsd: 2,
      cacheWriteUsd: 1,
      listUsd: 13,
      priceSource: 'pinned',
    });
    expect(claude?.listUsd).toBe(13);
  });

  it('never prices a model no list names as $0, and counts its tokens apart', () => {
    daily('2026-12-10', 'codex', 'mystery-model-9', [500, 500, 0, 0]);
    daily('2026-12-10', 'codex', '', [100, 0, 0, 0]);
    const [codex] = new PlanValue({ db, book: new PriceBook(db), now: () => NOW }).month().accounts;
    expect(codex?.listUsd).toBe(0);
    expect(codex?.unpricedTokens).toBe(1100);
    expect(codex?.models.every((m) => m.listUsd === null && m.inputUsd === null && m.priceSource === null)).toBe(true);
  });

  it('keeps the plan name and monthly price the person typed, shows the account unused, and clears both', () => {
    const value = new PlanValue({ db, book: new PriceBook(db), now: () => NOW });
    value.setPlan('claude', 'Max', 200);
    expect(value.month().accounts).toEqual([
      expect.objectContaining({ engine: 'claude', planName: 'Max', monthlyUsd: 200, runs: 0, listUsd: 0, models: [] }),
    ]);
    value.setPlan('claude', null, 100);
    expect(value.month().accounts[0]).toMatchObject({ planName: null, monthlyUsd: 100 });
    value.setPlan('claude', null, null);
    expect(value.month().accounts).toEqual([]);
    expect(() => value.setPlan('Claude Code', 'x', 1)).toThrow(RangeError);
  });

  it('puts the account worth the most first', () => {
    daily('2026-12-10', 'codex', 'gpt-5', [1_000_000, 0, 0, 0]);
    daily('2026-12-10', 'claude', 'claude-opus-5-5', [1_000_000, 1_000_000, 0, 0]);
    const engines = new PlanValue({ db, book: new PriceBook(db), now: () => NOW }).month().accounts.map((a) => a.engine);
    expect(engines).toEqual(['claude', 'codex']);
  });
});

describe('models.dev list (Refresh prices)', () => {
  it('keeps only the official providers, names and four prices', () => {
    const list = parseModelsDev(
      modelsDev({
        'claude-opus-5-5': { id: 'claude-opus-5-5', cost: { input: 3, output: 15, cache_read: 0.3, cache_write: 3.75, reasoning: 1 }, limit: { context: 1 } },
        'No Price': { id: 'x' },
        '../evil': { cost: { input: 1, output: 1 } },
        bad: { cost: { input: -1, output: 1 } },
      }),
    );
    expect(list?.prices['claude-opus-5-5']).toEqual({ input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 });
    expect(Object.keys(list?.prices ?? {})).not.toContain('../evil');
    expect(Object.keys(list?.prices ?? {})).not.toContain('bad');
    expect(Object.keys(list?.prices ?? {})).toHaveLength(PRICE_LIST_MIN_MODELS + 1);
  });

  it('refuses an answer that is not the list', () => {
    expect(parseModelsDev(null)).toBeNull();
    expect(parseModelsDev([])).toBeNull();
    expect(parseModelsDev('<html>')).toBeNull();
    expect(parseModelsDev({ openrouter: modelsDev().anthropic })).toBeNull();
    expect(parseModelsDev(modelsDev({}, PRICE_LIST_MIN_MODELS - 1))).toBeNull();
  });

  it('a refreshed list comes first, says what changed, is kept across restarts, and the pinned list stays the fallback', () => {
    daily('2026-12-10', 'claude', 'claude-opus-5-5', [1_000_000, 0, 0, 0]);
    daily('2026-12-10', 'codex', 'gpt-5', [1_000_000, 0, 0, 0]);
    const list = parseModelsDev(modelsDev({ 'claude-opus-5-5': { cost: { input: 3, output: 15 } } }));
    if (!list) throw new Error('list');
    const book = new PriceBook(db);
    const result = book.replace(list, NOW, 50);
    expect(result.source).toEqual({ kind: 'fetched', name: 'models.dev', date: '2026-12-17' });
    expect(result.changes).toEqual([
      { model: 'claude-opus-5-5', before: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 }, after: { input: 3, output: 15 } },
    ]);
    expect(result).toMatchObject({ changedCount: 1, addedCount: PRICE_LIST_MIN_MODELS, modelCount: PRICE_LIST_MIN_MODELS + 1 });

    const again = new PriceBook(db);
    expect(again.source().kind).toBe('fetched');
    const report = new PlanValue({ db, book: again, now: () => NOW }).month();
    const byEngine = Object.fromEntries(report.accounts.map((a) => [a.engine, a]));
    expect(byEngine.claude?.models[0]).toMatchObject({ listUsd: 3, priceSource: 'fetched' });
    // gpt-5 is not in the refreshed list: the pinned price still applies.
    expect(byEngine.codex?.models[0]?.priceSource).toBe('pinned');
  });

  it('reads a stored list of the wrong shape as no list', () => {
    db.prepare("INSERT INTO price_list (id, source, fetched_at, prices_json) VALUES (1, 'models.dev', ?, ?)").run(NOW.toISOString(), '[["x", -1, 2, null, null]]');
    expect(new PriceBook(db).source().kind).toBe('pinned');
  });
});
