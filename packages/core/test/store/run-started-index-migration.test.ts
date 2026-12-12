import { describe, expect, it } from 'vitest';
import { MIGRATIONS, currentVersion, migrateDown, openDatabase, runMigrations } from '../../src/store/index.js';

/** P5-F1: migration 41 indexes run by its start time for the usage dashboard and the rollup. */
type Db = ReturnType<typeof openDatabase>;

const indexes = (db: Db): string[] =>
  (db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'run'").all() as { name: string }[]).map(
    (r) => r.name,
  );

describe('migration 41: run start index', () => {
  it('is registered as version 41', () => {
    expect(MIGRATIONS.find((m) => m.version === 41)?.name).toBe('run-started-index');
  });

  it('adds run_started, keeps the runs, and migrates back down', () => {
    const db = openDatabase(':memory:');
    const before = MIGRATIONS.filter((m) => m.version < 41);
    runMigrations(db, before);
    db.prepare("INSERT INTO thread (id, title, created_at, updated_at) VALUES ('t', 'x', 'a', 'a')").run();
    db.prepare("INSERT INTO run (id, thread_id, engine, status, started_at) VALUES ('r', 't', 'claude', 'error', '2026-12-11T00:00:00.000Z')").run();
    expect(indexes(db)).not.toContain('run_started');
    expect(runMigrations(db, MIGRATIONS.filter((m) => m.version <= 41))).toEqual([41]);
    expect(indexes(db)).toContain('run_started');
    expect(db.prepare('SELECT id FROM run').all()).toEqual([{ id: 'r' }]);
    expect(migrateDown(db, 40, MIGRATIONS.filter((m) => m.version <= 41))).toEqual([41]);
    expect(currentVersion(db)).toBe(40);
    expect(indexes(db)).not.toContain('run_started');
    expect(db.prepare('SELECT id FROM run').all()).toEqual([{ id: 'r' }]);
    db.close();
  });
});
