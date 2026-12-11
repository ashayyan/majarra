import { describe, expect, it } from 'vitest';
import { MIGRATIONS, currentVersion, migrateDown, openDatabase, runMigrations } from '../../src/store/index.js';

/** P1.5-B6: usage_event.purpose separates background jobs from replies (migration 3). */
type Db = ReturnType<typeof openDatabase>;

const columns = (db: Db): string[] =>
  (db.prepare('PRAGMA table_info(usage_event)').all() as { name: string }[]).map((c) => c.name);

const insertUsage = (db: Db, id: string, purpose?: string): void => {
  const cols = purpose === undefined ? '' : ', purpose';
  const vals = purpose === undefined ? '' : `, '${purpose}'`;
  db.exec(
    `INSERT INTO usage_event (id, engine, source, created_at${cols}) VALUES ('${id}', 'fake', 'result', '2026-12-11T00:00:00.000Z'${vals})`,
  );
};

describe('migration 3: usage purpose', () => {
  it('is registered as version 3', () => {
    expect(MIGRATIONS.slice(0, 3).map((m) => [m.version, m.name])).toEqual([
      [1, 'initial-schema'],
      [2, 'run-speed-telemetry'],
      [3, 'usage-purpose'],
    ]);
  });

  it("defaults purpose to 'foreground' and accepts 'background'", () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    expect(columns(db)).toContain('purpose');
    insertUsage(db, 'a');
    insertUsage(db, 'b', 'background');
    expect(db.prepare('SELECT id, purpose FROM usage_event ORDER BY id').all()).toEqual([
      { id: 'a', purpose: 'foreground' },
      { id: 'b', purpose: 'background' },
    ]);
    expect(() => insertUsage(db, 'c', 'other')).toThrow();
    db.close();
  });

  it('marks existing ledger rows as foreground when applied to a v2 database', () => {
    const db = openDatabase(':memory:');
    runMigrations(db, MIGRATIONS.slice(0, 2));
    insertUsage(db, 'old');
    expect(runMigrations(db, MIGRATIONS.slice(0, 3))).toEqual([3]);
    expect(db.prepare('SELECT id, purpose FROM usage_event').all()).toEqual([{ id: 'old', purpose: 'foreground' }]);
    db.close();
  });

  it('migrates down to v2 without the column, keeping the rows', () => {
    const db = openDatabase(':memory:');
    runMigrations(db, MIGRATIONS.slice(0, 3));
    insertUsage(db, 'x', 'background');
    expect(migrateDown(db, 2, MIGRATIONS.slice(0, 3))).toEqual([3]);
    expect(currentVersion(db)).toBe(2);
    expect(columns(db)).not.toContain('purpose');
    expect(db.prepare('SELECT id FROM usage_event').all()).toEqual([{ id: 'x' }]);
    db.close();
  });
});
