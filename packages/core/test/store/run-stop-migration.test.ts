import { describe, expect, it } from 'vitest';
import { MIGRATIONS, currentVersion, migrateDown, openDatabase, runMigrations } from '../../src/store/index.js';

/** P2-B5: run.stopped_by records why the app (not the engine or the person) stopped a run. */
type Db = ReturnType<typeof openDatabase>;
const columns = (db: Db, table: string): string[] =>
  (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
const UP_TO = MIGRATIONS.findIndex((m) => m.name === 'run-stopped-by') + 1;

const insertRun = (db: Db, id: string, stoppedBy: string | null): void => {
  db.prepare(
    "INSERT INTO run (id, thread_id, engine, status, started_at, stopped_by) VALUES (?, 't', 'fake', 'cancelled', 'x', ?)",
  ).run(id, stoppedBy);
};

describe('migration 10: run.stopped_by', () => {
  it('is registered as version 10', () => {
    expect(MIGRATIONS[UP_TO - 1]?.version).toBe(10);
  });

  it("adds stopped_by: null by default, 'budget' or 'cap' only", () => {
    const db = openDatabase(':memory:');
    runMigrations(db, MIGRATIONS.slice(0, UP_TO));
    expect(columns(db, 'run')).toContain('stopped_by');
    db.exec("INSERT INTO thread (id, title, created_at, updated_at) VALUES ('t', 't', 'x', 'x')");
    insertRun(db, 'a', null);
    insertRun(db, 'b', 'budget');
    insertRun(db, 'c', 'cap');
    expect(() => insertRun(db, 'd', 'other')).toThrow(/CHECK/);
    db.close();
  });

  it('keeps runs written before it, and migrates back down', () => {
    const db = openDatabase(':memory:');
    runMigrations(db, MIGRATIONS.slice(0, UP_TO - 1));
    db.exec("INSERT INTO thread (id, title, created_at, updated_at) VALUES ('t', 't', 'x', 'x')");
    db.exec("INSERT INTO run (id, thread_id, engine, status, started_at) VALUES ('old', 't', 'fake', 'done', 'x')");
    runMigrations(db, MIGRATIONS.slice(0, UP_TO));
    expect(db.prepare('SELECT id, stopped_by FROM run').all()).toEqual([{ id: 'old', stopped_by: null }]);
    expect(migrateDown(db, UP_TO - 1, MIGRATIONS.slice(0, UP_TO))).toEqual([UP_TO]);
    expect(currentVersion(db)).toBe(UP_TO - 1);
    expect(columns(db, 'run')).not.toContain('stopped_by');
    expect(db.prepare('SELECT id FROM run').all()).toEqual([{ id: 'old' }]);
    db.close();
  });
});
