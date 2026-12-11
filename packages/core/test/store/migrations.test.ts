import { mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  MIGRATIONS,
  MigrationError,
  SchemaTooNewError,
  currentVersion,
  migrateDown,
  openDatabase,
  runMigrations,
  type Migration,
} from '../../src/store/index.js';

const PLAN_TABLES = [
  'bot',
  'room',
  'room_member',
  'thread',
  'message',
  'run',
  'tool_run',
  'approval',
  'usage_event',
  'usage_daily',
  'memory',
  'job',
  'vault_index',
  'vault',
  'audit_entry',
];

const dirs: string[] = [];
function tempDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'majarra-store-'));
  dirs.push(dir);
  return join(dir, 'majarra.db');
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tableNames(db: ReturnType<typeof openDatabase>): string[] {
  const rows = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all() as { name: string }[];
  return rows.map((r) => r.name);
}

describe('openDatabase', () => {
  it('uses WAL, enforces foreign keys and waits on a busy database', () => {
    const db = openDatabase(tempDbPath());
    expect(db.prepare('PRAGMA journal_mode').get()).toEqual({ journal_mode: 'wal' });
    expect(db.prepare('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1 });
    expect((db.prepare('PRAGMA busy_timeout').get() as { timeout: number }).timeout).toBeGreaterThan(0);
    db.close();
  });
});

describe('openDatabase on a corrupt file', () => {
  it('throws and leaves the file free to move (Windows locks open handles)', () => {
    const path = tempDbPath();
    writeFileSync(path, 'not a sqlite database '.repeat(500));
    expect(() => openDatabase(path)).toThrow();
    expect(() => renameSync(path, `${path}.corrupt`)).not.toThrow();
  });
});

describe('runMigrations', () => {
  it('creates every PLAN §3 table from an empty database', () => {
    const db = openDatabase(':memory:');
    const applied = runMigrations(db);
    expect(applied).toEqual(MIGRATIONS.map((m) => m.version));
    const names = tableNames(db);
    for (const table of PLAN_TABLES) expect(names).toContain(table);
    expect(names).toContain('memory_fts');
    expect(currentVersion(db)).toBe(MIGRATIONS.at(-1)?.version);
    db.close();
  });

  it('is a no-op when re-run', () => {
    const path = tempDbPath();
    const first = openDatabase(path);
    runMigrations(first);
    const before = first.prepare('SELECT sql FROM sqlite_master ORDER BY name').all();
    first.close();

    const second = openDatabase(path);
    expect(runMigrations(second)).toEqual([]);
    expect(second.prepare('SELECT sql FROM sqlite_master ORDER BY name').all()).toEqual(before);
    expect(second.prepare('SELECT COUNT(*) AS n FROM schema_migrations').get()).toEqual({
      n: MIGRATIONS.length,
    });
    second.close();
  });

  it('rolls a failing migration back completely', () => {
    const db = openDatabase(':memory:');
    const broken: Migration[] = [
      {
        version: 1,
        name: 'broken',
        up: 'CREATE TABLE half_done (id TEXT); INSERT INTO no_such_table VALUES (1);',
        down: 'DROP TABLE half_done;',
      },
    ];
    expect(() => runMigrations(db, broken)).toThrow(MigrationError);
    expect(tableNames(db)).not.toContain('half_done');
    expect(currentVersion(db)).toBe(0);
    db.close();
  });

  it('refuses a database written by a newer version of the app', () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
      999,
      'from-the-future',
      new Date(0).toISOString(),
    );
    expect(() => runMigrations(db)).toThrow(SchemaTooNewError);
    db.close();
  });

  it('rejects a migration list that is not strictly increasing', () => {
    const db = openDatabase(':memory:');
    const bad: Migration[] = [
      { version: 2, name: 'b', up: 'SELECT 1;', down: 'SELECT 1;' },
      { version: 1, name: 'a', up: 'SELECT 1;', down: 'SELECT 1;' },
    ];
    expect(() => runMigrations(db, bad)).toThrow(/strictly increasing/);
    db.close();
  });

  it('migrates down to an empty schema and back up again', () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    migrateDown(db, 0);
    expect(currentVersion(db)).toBe(0);
    expect(tableNames(db)).toEqual(['schema_migrations']);
    expect(runMigrations(db)).toEqual(MIGRATIONS.map((m) => m.version));
    db.close();
  });
});
