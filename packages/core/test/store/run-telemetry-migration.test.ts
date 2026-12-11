import { describe, expect, it } from 'vitest';
import { MIGRATIONS, currentVersion, migrateDown, openDatabase, runMigrations } from '../../src/store/index.js';

/** P1.5-B5: speed telemetry columns on run (migration 2). */
const TELEMETRY_COLUMNS = ['t_spawn', 't_init', 't_first_token', 't_first_paint', 't_result', 'cache_read_ratio', 'warm'];

const runColumns = (db: ReturnType<typeof openDatabase>): string[] =>
  (db.prepare('PRAGMA table_info(run)').all() as { name: string }[]).map((c) => c.name);

const insertRun = (db: ReturnType<typeof openDatabase>, id: string): void => {
  db.exec(`INSERT INTO run (id, thread_id, engine, status, started_at) VALUES ('${id}', 't1', 'fake', 'running', '2026-12-11T00:00:00.000Z')`);
};

describe('migration 2: run speed telemetry', () => {
  it('is registered after the initial schema', () => {
    expect(MIGRATIONS.slice(0, 2).map((m) => [m.version, m.name])).toEqual([
      [1, 'initial-schema'],
      [2, 'run-speed-telemetry'],
    ]);
  });

  it('adds the telemetry columns to run, all null for a new row', () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    expect(runColumns(db)).toEqual(expect.arrayContaining(TELEMETRY_COLUMNS));
    db.exec(`INSERT INTO thread (id, title, created_at, updated_at) VALUES ('t1', 'x', 'a', 'a')`);
    insertRun(db, 'r1');
    const row = db.prepare(`SELECT ${TELEMETRY_COLUMNS.join(', ')} FROM run`).get() as Record<string, unknown>;
    for (const c of TELEMETRY_COLUMNS) expect(row[c]).toBeNull();
    db.close();
  });

  it('keeps existing runs when applied to a v1 database', () => {
    const db = openDatabase(':memory:');
    runMigrations(db, MIGRATIONS.slice(0, 1));
    db.exec(`INSERT INTO thread (id, title, created_at, updated_at) VALUES ('t1', 'x', 'a', 'a')`);
    insertRun(db, 'old');
    expect(runMigrations(db, MIGRATIONS.slice(0, 2))).toEqual([2]);
    expect(db.prepare('SELECT id, t_spawn, warm FROM run').all()).toEqual([{ id: 'old', t_spawn: null, warm: null }]);
    db.close();
  });

  it('rejects impossible values: negative times, a ratio outside 0..1, warm other than 0/1', () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    db.exec(`INSERT INTO thread (id, title, created_at, updated_at) VALUES ('t1', 'x', 'a', 'a')`);
    insertRun(db, 'r1');
    const set = (sql: string) => () => db.exec(`UPDATE run SET ${sql} WHERE id = 'r1'`);
    expect(set('t_first_token = -1')).toThrow();
    expect(set('cache_read_ratio = 1.5')).toThrow();
    expect(set('warm = 2')).toThrow();
    expect(set('t_spawn = 1.25, t_init = 3, t_first_token = 4, t_first_paint = 5, t_result = 6, cache_read_ratio = 0.5, warm = 0')).not.toThrow();
    db.close();
  });

  it('migrates down to v1 without the telemetry columns, keeping the run rows', () => {
    const db = openDatabase(':memory:');
    runMigrations(db, MIGRATIONS.slice(0, 2));
    db.exec(`INSERT INTO thread (id, title, created_at, updated_at) VALUES ('t1', 'x', 'a', 'a')`);
    insertRun(db, 'r1');
    expect(migrateDown(db, 1, MIGRATIONS.slice(0, 2))).toEqual([2]);
    expect(currentVersion(db)).toBe(1);
    for (const c of TELEMETRY_COLUMNS) expect(runColumns(db)).not.toContain(c);
    expect(db.prepare('SELECT id FROM run').all()).toEqual([{ id: 'r1' }]);
    db.close();
  });
});
