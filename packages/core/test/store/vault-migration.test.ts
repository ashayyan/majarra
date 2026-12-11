import { describe, expect, it } from 'vitest';
import { MIGRATIONS, currentVersion, migrateDown, openDatabase, runMigrations } from '../../src/store/index.js';

/** P0-B5: the vault table holds each secret's ciphertext (migration 5). */
describe('migration 5: vault ciphertext', () => {
  it('is registered as version 5', () => {
    expect(MIGRATIONS.slice(0, 5).map((m) => [m.version, m.name]).at(4)).toEqual([5, 'vault-ciphertext']);
  });

  it('applies on a v4 database and migrates down to v4 without the table', () => {
    const db = openDatabase(':memory:');
    runMigrations(db, MIGRATIONS.slice(0, 4));
    expect(runMigrations(db, MIGRATIONS.slice(0, 5))).toEqual([5]);
    const tables = () =>
      (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((r) => r.name);
    expect(tables()).toContain('vault');
    expect(migrateDown(db, 4, MIGRATIONS.slice(0, 5))).toEqual([5]);
    expect(currentVersion(db)).toBe(4);
    expect(tables()).not.toContain('vault');
    expect(tables()).toContain('vault_index');
    db.close();
  });
});
