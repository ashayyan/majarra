import { describe, expect, it } from 'vitest';
import { MIGRATIONS, currentVersion, migrateDown, openDatabase, runMigrations } from '../../src/store/index.js';

/** P2-B2: rooms get a lead, member order, updated_at and archived_at. */
type Db = ReturnType<typeof openDatabase>;
const columns = (db: Db, table: string): string[] =>
  (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
const UP_TO = MIGRATIONS.findIndex((m) => m.name === 'rooms') + 1;

describe('migration 11: rooms', () => {
  it('is registered as version 11', () => {
    expect(UP_TO).toBeGreaterThan(0);
    expect(MIGRATIONS[UP_TO - 1]?.version).toBe(11);
  });

  it('adds the lead, member order and archive columns', () => {
    const db = openDatabase(':memory:');
    runMigrations(db, MIGRATIONS.slice(0, UP_TO));
    expect(columns(db, 'room')).toEqual(['id', 'name', 'created_at', 'lead_bot_id', 'updated_at', 'archived_at']);
    expect(columns(db, 'room_member')).toEqual(['room_id', 'bot_id', 'position']);
    db.close();
  });

  it('fills order and lead for a room written before it (oldest bot first, as the starter team)', () => {
    const db = openDatabase(':memory:');
    runMigrations(db, MIGRATIONS.slice(0, UP_TO - 1));
    const bot = db.prepare(
      "INSERT INTO bot (id, name, name_key, avatar, engine, created_at, updated_at) VALUES (?, ?, ?, 'sky', 'claude', ?, ?)",
    );
    bot.run('g', 'General', 'general', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
    bot.run('r', 'Researcher', 'researcher', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
    bot.run('c', 'Computer', 'computer', '2026-01-02T00:00:00.000Z', '2026-01-02T00:00:00.000Z');
    db.exec("INSERT INTO room (id, name, created_at) VALUES ('room', 'Starter team', '2026-01-03T00:00:00.000Z')");
    for (const id of ['c', 'r', 'g']) db.prepare("INSERT INTO room_member (room_id, bot_id) VALUES ('room', ?)").run(id);
    runMigrations(db, MIGRATIONS.slice(0, UP_TO));
    expect(db.prepare('SELECT bot_id, position FROM room_member ORDER BY position').all()).toEqual([
      { bot_id: 'g', position: 0 },
      { bot_id: 'r', position: 1 },
      { bot_id: 'c', position: 2 },
    ]);
    expect(db.prepare('SELECT lead_bot_id, updated_at FROM room').get()).toEqual({
      lead_bot_id: 'g',
      updated_at: '2026-01-03T00:00:00.000Z',
    });
    db.close();
  });

  it('migrates back down', () => {
    const db = openDatabase(':memory:');
    runMigrations(db, MIGRATIONS.slice(0, UP_TO));
    expect(migrateDown(db, UP_TO - 1, MIGRATIONS.slice(0, UP_TO))).toEqual([UP_TO]);
    expect(currentVersion(db)).toBe(UP_TO - 1);
    expect(columns(db, 'room')).toEqual(['id', 'name', 'created_at']);
    expect(columns(db, 'room_member')).toEqual(['room_id', 'bot_id']);
    expect(runMigrations(db, MIGRATIONS.slice(0, UP_TO))).toEqual([UP_TO]);
    db.close();
  });
});
