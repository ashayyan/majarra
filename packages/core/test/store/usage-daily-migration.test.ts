import { describe, expect, it } from 'vitest';
import { MIGRATIONS, currentVersion, migrateDown, openDatabase, runMigrations } from '../../src/store/index.js';

/** P1-B5: usage_daily is the ledger's rollup, keyed by local day, bot, engine, model and purpose. */
type Db = ReturnType<typeof openDatabase>;

const columns = (db: Db): string[] =>
  (db.prepare('PRAGMA table_info(usage_daily)').all() as { name: string }[]).map((c) => c.name);

describe('migration 6: usage_daily rollup', () => {
  it('is registered as version 6', () => {
    expect(MIGRATIONS.slice(0, 6).map((m) => [m.version, m.name]).at(5)).toEqual([6, 'usage-daily-rollup']);
  });

  it('adds purpose to the key, a run count and the runs costed from OTel', () => {
    const db = openDatabase(':memory:');
    runMigrations(db, MIGRATIONS.slice(0, 6));
    expect(columns(db)).toEqual([
      'day',
      'bot_id',
      'engine',
      'model',
      'purpose',
      'runs',
      'input_tokens',
      'output_tokens',
      'cache_read_tokens',
      'cache_write_tokens',
      'cost_usd',
      'otel_cost_runs',
    ]);
    const insert = db.prepare("INSERT INTO usage_daily (day, engine, purpose) VALUES ('2026-12-11', 'claude', ?)");
    insert.run('foreground');
    // Same day, engine and model, other purpose: its own row (its own budget line).
    insert.run('background');
    expect(() => insert.run('background')).toThrow();
    expect(() => insert.run('other')).toThrow();
    db.close();
  });

  it('migrates back down to the v1 table', () => {
    const db = openDatabase(':memory:');
    runMigrations(db, MIGRATIONS.slice(0, 6));
    expect(migrateDown(db, 5, MIGRATIONS.slice(0, 6))).toEqual([6]);
    expect(currentVersion(db)).toBe(5);
    expect(columns(db)).not.toContain('purpose');
    expect(runMigrations(db, MIGRATIONS.slice(0, 6))).toEqual([6]);
    db.close();
  });
});
