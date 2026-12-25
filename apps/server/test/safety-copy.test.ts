import { mkdtempSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { MIGRATIONS, SafetyCopyFailedError, SchemaTooNewError, openDatabase, runMigrations } from '@majarra/core';
import { pausedNote, startProblem } from '../src/cli.js';
import { createKeyFileCipher, ensureKeyFile } from '../src/key-cipher.js';
import { openServerRuntime, type ServerRuntime } from '../src/runtime.js';

const AT = '2026-12-24T10:00:00.000Z';
const COPY = 'majarra.before-update.v58.db';
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A server's data folder at version 58, with a routine that was due long ago. */
function v58Server(): { dir: string; dbFile: string } {
  const dir = mkdtempSync(path.join(tmpdir(), 'majarra-server-copy-'));
  dirs.push(dir);
  ensureKeyFile(path.join(dir, 'vault.key'));
  const dbFile = path.join(dir, 'majarra.db');
  // With the app's own settings: SQLite's would wait for the disk several times in each migration.
  const db = openDatabase(dbFile);
  runMigrations(db, MIGRATIONS.filter((m) => m.version <= 58));
  db.exec(`
    INSERT INTO bot (id, name, avatar, engine, model, created_at, updated_at) VALUES ('b1', 'Noor', 'sky', 'ollama', 'llama3.2', '${AT}', '${AT}');
    INSERT INTO routine (id, name, bot_id, prompt, schedule_json, timezone, next_run_at, created_at, updated_at) VALUES ('u1', 'Daily', 'b1', 'Report', '{"kind":"interval","minutes":60}', 'UTC', '${AT}', '${AT}', '${AT}');
  `);
  db.close();
  return { dir, dbFile };
}
const open = (dbFile: string, options: { schedule?: boolean; free?: (dir: string) => number } = {}): Promise<ServerRuntime> =>
  openServerRuntime({ dbFile, cipher: createKeyFileCipher(path.join(path.dirname(dbFile), 'vault.key')), schedule: false, ...options });

describe('the server keeps a copy before it updates its data', () => {
  it('copies a v58 database once and then migrates it', async () => {
    const { dir, dbFile } = v58Server();
    const runtime = await open(dbFile);
    expect(runtime.bots().map((b) => b.name)).toEqual(['Noor']);
    runtime.close();
    (await open(dbFile)).close();
    expect(readdirSync(dir).filter((n) => n.includes('before-update'))).toEqual([COPY]);
  });

  it('with no room for the copy it stops, changes nothing and says how much it needs', async () => {
    const { dir, dbFile } = v58Server();
    const problem = await open(dbFile, { free: () => 0 }).then(
      () => null,
      (error: unknown) => error,
    );
    expect(problem).toBeInstanceOf(SafetyCopyFailedError);
    expect(startProblem(problem)).toMatch(/^Majarra needs \d+ MB of free space to keep a copy of your data before it updates it\.$/);
    expect(readdirSync(dir).sort()).toEqual(['majarra.db', 'vault.key']);
  });

  it('put back from the copy by hand, as docs/BACKUP.md says, its routines start nothing by themselves', async () => {
    const { dir, dbFile } = v58Server();
    (await open(dbFile)).close();
    const db = new DatabaseSync(dbFile);
    db.exec(`INSERT INTO schema_migrations (version, name, applied_at) VALUES (9999, 'later', '${AT}')`);
    db.close();
    const problem = await open(dbFile).then(
      () => null,
      (error: unknown) => error,
    );
    expect(problem).toBeInstanceOf(SchemaTooNewError);
    expect(startProblem(problem)).toContain('docs/BACKUP.md');
    renameSync(dbFile, path.join(dir, 'majarra.newer.db'));
    renameSync(path.join(dir, COPY), dbFile);
    const runtime = await open(dbFile, { schedule: true });
    expect(runtime.db.prepare('SELECT enabled FROM routine').get()).toEqual({ enabled: 0 });
    expect(runtime.runs('u1')).toEqual([]);
    expect(runtime.paused).toEqual({ routines: 1, jobs: 0, messages: 0 });
    expect(pausedNote(runtime.paused)).toMatch(/older copy.*routines are paused/);
    runtime.close();
    const again = await open(dbFile);
    expect(pausedNote(again.paused)).toBeNull();
    again.close();
  });

  it('says other problems as before', () => {
    expect(startProblem(new Error('--name and --engine are needed'))).toBe('--name and --engine are needed');
    expect(startProblem('x')).toBe('failed');
  });
});
