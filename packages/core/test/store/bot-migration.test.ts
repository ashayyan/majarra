import { describe, expect, it } from 'vitest';
import { MIGRATIONS, currentVersion, migrateDown, openDatabase, runMigrations } from '../../src/store/index.js';

/** P2-B1/P2-B6: bot names unique among live bots, archived bots, and the app_meta flags table. */
type Db = ReturnType<typeof openDatabase>;
const columns = (db: Db, table: string): string[] =>
  (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
const UP_TO = MIGRATIONS.findIndex((m) => m.name === 'bots') + 1;

describe('migration 7: bots', () => {
  it('is registered as version 8', () => {
    expect(MIGRATIONS[UP_TO - 1]?.version).toBe(8);
  });

  it('adds name_key and archived_at; live names are unique, archived ones are not', () => {
    const db = openDatabase(':memory:');
    runMigrations(db, MIGRATIONS.slice(0, UP_TO));
    expect(columns(db, 'bot')).toEqual(expect.arrayContaining(['name_key', 'archived_at']));
    expect(columns(db, 'app_meta')).toEqual(['key', 'value', 'updated_at']);
    const insert = db.prepare(
      "INSERT INTO bot (id, name, name_key, avatar, engine, archived_at, created_at, updated_at) VALUES (?, ?, ?, 'sky', 'claude', ?, 'x', 'x')",
    );
    insert.run('a', 'A', 'a', 'then');
    insert.run('b', 'A', 'a', null);
    expect(() => insert.run('c', 'a', 'a', null)).toThrow(/UNIQUE/);
    db.close();
  });

  it('fills name_key for bots written before it', () => {
    const db = openDatabase(':memory:');
    runMigrations(db, MIGRATIONS.slice(0, UP_TO - 1));
    db.exec("INSERT INTO bot (id, name, avatar, engine, created_at, updated_at) VALUES ('a', ' General ', 'sky', 'claude', 'x', 'x')");
    runMigrations(db, MIGRATIONS.slice(0, UP_TO));
    expect(db.prepare('SELECT name_key FROM bot').get()).toEqual({ name_key: 'general' });
    db.close();
  });

  it('migrates back down', () => {
    const db = openDatabase(':memory:');
    runMigrations(db, MIGRATIONS.slice(0, UP_TO));
    expect(migrateDown(db, UP_TO - 1, MIGRATIONS.slice(0, UP_TO))).toEqual([UP_TO]);
    expect(currentVersion(db)).toBe(UP_TO - 1);
    expect(columns(db, 'bot')).not.toContain('archived_at');
    expect(columns(db, 'app_meta')).toEqual([]);
    expect(runMigrations(db, MIGRATIONS.slice(0, UP_TO))).toEqual([UP_TO]);
    db.close();
  });
});
