import { describe, expect, it } from 'vitest';
import { MIGRATIONS, currentVersion, migrateDown, openDatabase, runMigrations } from '../../src/store/index.js';

/**
 * Subscriptions (owner, 2026-12-19): `account` takes three more kinds (google_plan, grok_plan,
 * cursor_plan). The table is rebuilt; every row, its order and its reading are kept.
 */
type Db = ReturnType<typeof openDatabase>;
const UP_TO = MIGRATIONS.findIndex((m) => m.name === 'subscription-accounts') + 1;
const BEFORE = MIGRATIONS.slice(0, UP_TO - 1);
const AT = '2026-12-19T10:00:00.000Z';

const add = (db: Db, id: string, kind: string, engine: string, position: number): void => {
  db.prepare(
    'INSERT INTO account (id, kind, engine, label, limit_percent, own_profile, needs_sign_in, position, created_at) VALUES (?, ?, ?, ?, 80, 0, 1, ?, ?)',
  ).run(id, kind, engine, `L ${id}`, position, AT);
};

describe('migration: subscription account kinds', () => {
  it('is registered', () => {
    expect(UP_TO).toBeGreaterThan(0);
  });

  it('keeps every account, its bot order and its reading, and accepts the new kinds', () => {
    const db = openDatabase(':memory:');
    runMigrations(db, BEFORE);
    add(db, 'a1', 'claude_plan', 'claude', 0);
    add(db, 'a2', 'api_key', 'openai', 1);
    expect(() => add(db, 'x', 'google_plan', 'antigravity', 2)).toThrow(/CHECK/);
    db.exec("INSERT INTO account_order (scope, account_id, position) VALUES ('bot-1', 'a2', 0), ('bot-1', 'a1', 1)");
    db.exec("INSERT INTO account_reading (account_id, used_percent, resets_at, limited, reported_at) VALUES ('a1', 42.5, 1000, 0, 2000)");

    runMigrations(db, MIGRATIONS.slice(0, UP_TO));
    expect(db.prepare('SELECT id, kind, engine, limit_percent, needs_sign_in, position FROM account ORDER BY position').all()).toEqual([
      { id: 'a1', kind: 'claude_plan', engine: 'claude', limit_percent: 80, needs_sign_in: 1, position: 0 },
      { id: 'a2', kind: 'api_key', engine: 'openai', limit_percent: 80, needs_sign_in: 1, position: 1 },
    ]);
    expect(db.prepare('SELECT scope, account_id, position FROM account_order ORDER BY position').all()).toEqual([
      { scope: 'bot-1', account_id: 'a2', position: 0 },
      { scope: 'bot-1', account_id: 'a1', position: 1 },
    ]);
    expect(db.prepare('SELECT account_id, used_percent FROM account_reading').all()).toEqual([{ account_id: 'a1', used_percent: 42.5 }]);
    add(db, 'g', 'google_plan', 'antigravity', 2);
    add(db, 'k', 'grok_plan', 'grok', 3);
    add(db, 'c', 'cursor_plan', 'cursor', 4);
    expect(() => add(db, 'bad', 'mystery_plan', 'x', 5)).toThrow(/CHECK/);
    // The foreign keys still point at the rebuilt table.
    db.exec("INSERT INTO account_order (scope, account_id, position) VALUES ('bot-1', 'g', 2)");
    db.exec("DELETE FROM account WHERE id = 'g'");
    expect(db.prepare("SELECT COUNT(*) AS n FROM account_order WHERE account_id = 'g'").get()).toEqual({ n: 0 });
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name LIKE '%_keep' OR name LIKE 'account_v%'").all()).toEqual([]);
    db.close();
  });

  it('down drops the accounts of the new kinds and keeps the rest', () => {
    const db = openDatabase(':memory:');
    runMigrations(db, MIGRATIONS.slice(0, UP_TO));
    add(db, 'a1', 'codex_plan', 'codex', 0);
    add(db, 'k', 'grok_plan', 'grok', 1);
    db.exec("INSERT INTO account_order (scope, account_id, position) VALUES ('bot-1', 'a1', 0), ('bot-1', 'k', 1)");
    migrateDown(db, MIGRATIONS[UP_TO - 2]?.version ?? 0, MIGRATIONS.slice(0, UP_TO));
    expect(currentVersion(db)).toBe(MIGRATIONS[UP_TO - 2]?.version);
    expect(db.prepare('SELECT id FROM account').all()).toEqual([{ id: 'a1' }]);
    expect(db.prepare('SELECT account_id FROM account_order').all()).toEqual([{ account_id: 'a1' }]);
    expect(() => add(db, 'g', 'google_plan', 'antigravity', 2)).toThrow(/CHECK/);
    db.close();
  });
});
