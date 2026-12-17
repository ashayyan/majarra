import { describe, expect, it } from 'vitest';
import { MIGRATIONS, currentVersion, migrateDown, openDatabase, runMigrations } from '../../src/store/index.js';

/** Model teams: migration 53 adds a chat's engine and effort, a run's effort and the team tables. */
type Db = ReturnType<typeof openDatabase>;
const columns = (db: Db, table: string): string[] => (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
const tables = (db: Db): string[] =>
  (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((r) => r.name);

describe('migration 53: model teams', () => {
  it('is registered as version 53', () => {
    expect(MIGRATIONS.find((m) => m.version === 53)?.name).toBe('model-teams');
  });

  it('adds the columns and tables, keeps runs, refuses an unknown effort, and migrates back down', () => {
    const db = openDatabase(':memory:');
    runMigrations(db, MIGRATIONS.filter((m) => m.version < 53));
    db.prepare("INSERT INTO thread (id, title, created_at, updated_at) VALUES ('t', 'x', 'a', 'a')").run();
    db.prepare("INSERT INTO run (id, thread_id, engine, status, started_at) VALUES ('r', 't', 'claude', 'done', 'a')").run();
    expect(runMigrations(db, MIGRATIONS.filter((m) => m.version <= 53))).toEqual([53]);
    expect(columns(db, 'thread')).toEqual(expect.arrayContaining(['engine', 'effort']));
    expect(columns(db, 'run')).toContain('effort');
    expect(tables(db)).toEqual(expect.arrayContaining(['model_team', 'model_team_run', 'model_team_role_run']));
    expect(db.prepare('SELECT id, effort FROM run').all()).toEqual([{ id: 'r', effort: null }]);
    expect(() => db.prepare("UPDATE run SET effort = 'huge' WHERE id = 'r'").run()).toThrow();
    db.prepare("UPDATE run SET effort = 'max' WHERE id = 'r'").run();
    expect(migrateDown(db, 52, MIGRATIONS.filter((m) => m.version <= 53))).toEqual([53]);
    expect(currentVersion(db)).toBe(52);
    expect(columns(db, 'run')).not.toContain('effort');
    expect(tables(db)).not.toContain('model_team');
    db.close();
  });
});
