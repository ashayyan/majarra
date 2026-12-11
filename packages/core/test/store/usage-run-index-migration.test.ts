import { describe, expect, it } from 'vitest';
import { MIGRATIONS, currentVersion, migrateDown, openDatabase, runMigrations } from '../../src/store/index.js';

/**
 * P0-B6: OTel rows join the ledger next to stream-json `result` rows. Migration 4 indexes
 * usage_event by (run_id, source) so the ledger (P1-B5) can compare the two per run, and so
 * deleting a run (ON DELETE SET NULL) does not scan the whole ledger.
 */
type Db = ReturnType<typeof openDatabase>;

const indexes = (db: Db): string[] =>
  (db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'usage_event'").all() as {
    name: string;
  }[]).map((r) => r.name);

const insertUsage = (db: Db, id: string, source: string): void => {
  db.prepare(`INSERT INTO usage_event (id, engine, source, created_at) VALUES (?, 'claude', ?, '2026-12-11T00:00:00.000Z')`).run(
    id,
    source,
  );
};

describe('migration 4: usage run index', () => {
  it('is registered as version 4', () => {
    expect(MIGRATIONS.slice(0, 4).map((m) => [m.version, m.name])).toEqual([
      [1, 'initial-schema'],
      [2, 'run-speed-telemetry'],
      [3, 'usage-purpose'],
      [4, 'usage-run-source-index'],
    ]);
  });

  it("indexes usage_event by run and source; source tells 'otel' from 'result' rows", () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    expect(indexes(db)).toContain('usage_event_run_source');
    insertUsage(db, 'a', 'result');
    insertUsage(db, 'b', 'otel');
    expect(() => insertUsage(db, 'c', 'stream')).toThrow();
    const plan = db
      .prepare("EXPLAIN QUERY PLAN SELECT * FROM usage_event WHERE run_id = 'r' AND source = 'otel'")
      .all() as { detail: string }[];
    expect(plan.map((p) => p.detail).join(' ')).toContain('usage_event_run_source');
    db.close();
  });

  it('keeps existing rows when applied to a v3 database and migrates back down', () => {
    const db = openDatabase(':memory:');
    runMigrations(db, MIGRATIONS.slice(0, 3));
    insertUsage(db, 'old', 'result');
    expect(runMigrations(db, MIGRATIONS.slice(0, 4))).toEqual([4]);
    expect(db.prepare('SELECT id FROM usage_event').all()).toEqual([{ id: 'old' }]);
    expect(migrateDown(db, 3, MIGRATIONS.slice(0, 4))).toEqual([4]);
    expect(currentVersion(db)).toBe(3);
    expect(indexes(db)).not.toContain('usage_event_run_source');
    expect(db.prepare('SELECT id FROM usage_event').all()).toEqual([{ id: 'old' }]);
    db.close();
  });
});
