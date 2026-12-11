import { describe, expect, it } from 'vitest';
import { MIGRATIONS, currentVersion, migrateDown, openDatabase, runMigrations } from '../../src/store/index.js';

/**
 * P2-B7: room.cap_daily (a room's daily spending cap, null: none) and cap_spend_daily, the
 * ledger's per-scope daily rollup the hot-path cap check reads by primary key.
 */
type Db = ReturnType<typeof openDatabase>;
const columns = (db: Db, table: string): string[] =>
  (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
const tables = (db: Db): string[] =>
  (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name);
const UP_TO = MIGRATIONS.findIndex((m) => m.name === 'spending-caps') + 1;

describe('migration 12: spending caps', () => {
  it('is registered as version 12, the last one', () => {
    expect(UP_TO).toBeGreaterThan(0);
    expect(MIGRATIONS[UP_TO - 1]?.version).toBe(12);
  });

  it('adds room.cap_daily (null or >= 0) and the cap_spend_daily rollup', () => {
    const db = openDatabase(':memory:');
    runMigrations(db, MIGRATIONS.slice(0, UP_TO));
    expect(columns(db, 'room')).toContain('cap_daily');
    expect(columns(db, 'cap_spend_daily')).toEqual(['day', 'scope', 'scope_id', 'runs', 'cost_usd']);
    db.exec("INSERT INTO room (id, name, created_at) VALUES ('r', 'R', 'x')");
    expect(db.prepare('SELECT cap_daily FROM room').get()).toEqual({ cap_daily: null });
    db.exec("UPDATE room SET cap_daily = 2.5 WHERE id = 'r'");
    expect(() => db.exec("UPDATE room SET cap_daily = -1 WHERE id = 'r'")).toThrow(/CHECK/);
    db.exec("INSERT INTO cap_spend_daily (day, scope, scope_id, runs, cost_usd) VALUES ('2026-12-11', 'room', 'r', 1, 0.5)");
    db.exec("INSERT INTO cap_spend_daily (day, scope, scope_id, runs, cost_usd) VALUES ('2026-12-11', 'routine', 'r', 1, 0.5)");
    expect(() =>
      db.exec("INSERT INTO cap_spend_daily (day, scope, scope_id, runs, cost_usd) VALUES ('2026-12-11', 'bot', 'r', 1, 0.5)"),
    ).toThrow(/CHECK/);
    expect(() =>
      db.exec("INSERT INTO cap_spend_daily (day, scope, scope_id, runs, cost_usd) VALUES ('2026-12-11', 'room', 'r', 1, 0.5)"),
    ).toThrow(/UNIQUE|PRIMARY/);
    db.close();
  });

  it('keeps rooms written before it, and migrates back down', () => {
    const db = openDatabase(':memory:');
    runMigrations(db, MIGRATIONS.slice(0, UP_TO - 1));
    db.exec("INSERT INTO room (id, name, created_at) VALUES ('old', 'Old', 'x')");
    runMigrations(db, MIGRATIONS.slice(0, UP_TO));
    expect(db.prepare('SELECT id, cap_daily FROM room').all()).toEqual([{ id: 'old', cap_daily: null }]);
    expect(migrateDown(db, UP_TO - 1, MIGRATIONS.slice(0, UP_TO))).toEqual([UP_TO]);
    expect(currentVersion(db)).toBe(UP_TO - 1);
    expect(columns(db, 'room')).not.toContain('cap_daily');
    expect(tables(db)).not.toContain('cap_spend_daily');
    expect(db.prepare('SELECT id FROM room').all()).toEqual([{ id: 'old' }]);
    db.close();
  });
});
