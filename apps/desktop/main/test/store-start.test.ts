import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { MIGRATIONS, openDatabase, runMigrations, type SafetyCopyFailure } from '@majarra/core';
import { startStore, type StartQuestions } from '../src/store-start.js';
import { DB_FILE_NAME } from '../src/store.js';

const AT = '2026-12-24T10:00:00.000Z';
const COPY = 'majarra.before-update.v58.db';
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** The data folder of an app at version 58: a chat, a routine that is on and a goal at work. */
function v58Folder(): string {
  const dir = mkdtempSync(join(tmpdir(), 'majarra-start-'));
  dirs.push(dir);
  // With the app's own settings: SQLite's would wait for the disk several times in each migration.
  const db = openDatabase(join(dir, DB_FILE_NAME));
  runMigrations(db, MIGRATIONS.filter((m) => m.version <= 58));
  db.exec(`
    INSERT INTO bot (id, name, avatar, engine, created_at, updated_at) VALUES ('b1', 'Noor', 'sky', 'claude', '${AT}', '${AT}');
    INSERT INTO thread (id, title, bot_id, created_at, updated_at) VALUES ('t1', 'First', 'b1', '${AT}', '${AT}');
    INSERT INTO goal_job (id, thread_id, goal, status, created_at, updated_at) VALUES ('j1', 't1', 'Ship it', 'running', '${AT}', '${AT}');
    INSERT INTO routine (id, name, bot_id, prompt, schedule_json, timezone, created_at, updated_at) VALUES ('u1', 'Daily', 'b1', 'Report', '{"kind":"interval","minutes":60}', 'UTC', '${AT}', '${AT}');
  `);
  db.close();
  return dir;
}

function usedByNewer(dir: string): void {
  const db = new DatabaseSync(join(dir, DB_FILE_NAME));
  db.exec(`INSERT INTO schema_migrations (version, name, applied_at) VALUES (9999, 'later', '${AT}'); UPDATE thread SET title = 'Newer';`);
  db.close();
}

function person(answers: Partial<StartQuestions> = {}): { ask: StartQuestions; asked: string[] } {
  const asked: string[] = [];
  const note = (what: string): void => void asked.push(what);
  return {
    asked,
    ask: {
      copyFailed: (failure) => (note(`copy failed: ${failure.why}`), Promise.resolve('quit')),
      tooNew: (copy) => (note(`too new: ${copy === null ? 'no copy' : `v${copy.version}`}`), Promise.resolve(copy === null ? 'quit' : 'open')),
      copyNotOpened: (damaged) => (note(damaged ? 'copy damaged' : 'copy held'), Promise.resolve()),
      failed: () => (note('failed'), Promise.resolve()),
      paused: ({ routines, jobs }) => (note(`paused ${routines} and ${jobs}`), Promise.resolve()),
      copying: () => undefined,
      ...answers,
    },
  };
}

describe('starting on the data of another version', () => {
  it('keeps a copy, updates and asks nothing', async () => {
    const dir = v58Folder();
    const log: unknown[] = [];
    const { ask, asked } = person();
    const store = await startStore(dir, { ask, log: (entry) => log.push(entry) });
    expect(store?.threads.list().map((t) => t.title)).toEqual(['First']);
    expect(store?.db.prepare('SELECT enabled FROM routine').get()).toEqual({ enabled: 1 });
    store?.close();
    expect(asked).toEqual([]);
    expect(readdirSync(dir)).toContain(COPY);
    expect(log).toEqual([{ event: 'safety-copy-kept' }]);
  });

  it('a new profile starts with no question and no copy', async () => {
    const dir = join(v58Folder(), 'new', 'Majarra');
    const { ask, asked } = person();
    const store = await startStore(dir, { ask });
    store?.close();
    expect(asked).toEqual([]);
    expect(readdirSync(dir)).toEqual([DB_FILE_NAME]);
  });

  it('no room for a copy: Quit leaves the data as it was, and the other answer updates it', async () => {
    const dir = v58Folder();
    const seen: SafetyCopyFailure[] = [];
    const quit = person({ copyFailed: (f) => (seen.push(f), Promise.resolve('quit')) });
    expect(await startStore(dir, { ask: quit.ask, free: () => 0 })).toBeNull();
    expect(seen[0]?.why).toBe('disk_full');
    expect(readdirSync(dir)).toEqual([DB_FILE_NAME]);
    const db = new DatabaseSync(join(dir, DB_FILE_NAME));
    expect(db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get()).toEqual({ v: 58 });
    db.close();

    const goOn = person({ copyFailed: () => Promise.resolve('go_on') });
    const store = await startStore(dir, { ask: goOn.ask, free: () => 0 });
    expect(store?.threads.list()).toHaveLength(1);
    store?.close();
  });

  it('data from a newer Majarra: opens the copy, pauses all of it and says so', async () => {
    const dir = v58Folder();
    (await startStore(dir, { ask: person().ask }))?.close();
    usedByNewer(dir);
    const { ask, asked } = person();
    const store = await startStore(dir, { ask });
    expect(asked).toEqual(['too new: v58', 'paused 1 and 1']);
    expect(store?.threads.list().map((t) => t.title)).toEqual(['First']);
    expect(store?.db.prepare('SELECT enabled FROM routine').get()).toEqual({ enabled: 0 });
    store?.close();
    expect(readdirSync(dir).some((n) => /^majarra\.newer-.*\.db$/.test(n))).toBe(true);
  });

  it('says so too when only a waiting message was paused', async () => {
    const dir = v58Folder();
    const db = new DatabaseSync(join(dir, DB_FILE_NAME));
    db.exec(`DELETE FROM routine; DELETE FROM goal_job; INSERT INTO queued_message (id, thread_id, text, created_at) VALUES ('q1', 't1', 'Send the invoice', '${AT}');`);
    db.close();
    (await startStore(dir, { ask: person().ask }))?.close();
    usedByNewer(dir);
    const { ask, asked } = person({ paused: (paused) => (asked.push(`paused ${JSON.stringify(paused)}`), Promise.resolve()) });
    const store = await startStore(dir, { ask });
    store?.close();
    expect(asked).toEqual(['too new: v58', 'paused {"routines":0,"jobs":0,"messages":1}']);
  });

  it('data from a newer Majarra: Quit moves nothing', async () => {
    const dir = v58Folder();
    (await startStore(dir, { ask: person().ask }))?.close();
    usedByNewer(dir);
    const names = readdirSync(dir).sort();
    const { ask } = person({ tooNew: () => Promise.resolve('quit') });
    expect(await startStore(dir, { ask })).toBeNull();
    expect(readdirSync(dir).sort()).toEqual(names);
  });

  it('data from a newer Majarra with no copy this one can open', async () => {
    const dir = v58Folder();
    (await startStore(dir, { ask: person().ask }))?.close();
    usedByNewer(dir);
    rmSync(join(dir, COPY));
    writeFileSync(join(dir, 'majarra.before-update.v9998.db'), 'from an even newer one');
    const { ask, asked } = person();
    expect(await startStore(dir, { ask })).toBeNull();
    expect(asked).toEqual(['too new: no copy']);
  });

  it('a damaged copy is told, and the one before it offered', async () => {
    const dir = v58Folder();
    const v58 = readFileSync(join(dir, DB_FILE_NAME));
    (await startStore(dir, { ask: person().ask }))?.close();
    usedByNewer(dir);
    writeFileSync(join(dir, 'majarra.before-update.v58.2.db'), v58.fill(7, 4096, 40_000));
    const { ask, asked } = person();
    const store = await startStore(dir, { ask });
    store?.close();
    expect(asked).toEqual(['too new: v58', 'copy damaged', 'too new: v58', 'paused 1 and 1']);
  });

  it('a file that is no database: says so, and changes nothing', async () => {
    const dir = v58Folder();
    const bytes = 'not a sqlite file'.repeat(500);
    writeFileSync(join(dir, DB_FILE_NAME), bytes);
    const log: unknown[] = [];
    const { ask, asked } = person();
    expect(await startStore(dir, { ask, log: (entry) => log.push(entry) })).toBeNull();
    expect(asked).toEqual(['failed']);
    expect(readFileSync(join(dir, DB_FILE_NAME), 'utf8')).toBe(bytes);
    // Codes only: a path holds the person's name.
    expect(JSON.stringify(log)).not.toContain(dir);
  });

  it('a data folder that cannot be made: says so', async () => {
    const dir = v58Folder();
    mkdirSync(join(dir, 'x'));
    writeFileSync(join(dir, 'x', 'file'), '');
    const { ask, asked } = person();
    expect(await startStore(join(dir, 'x', 'file', 'Majarra'), { ask })).toBeNull();
    expect(asked).toEqual(['failed']);
  });

  it('tells how far the copy is, and when it is done', async () => {
    const dir = v58Folder();
    const seen: (number | null)[] = [];
    const { ask } = person({ copying: (part) => void seen.push(part) });
    (await startStore(dir, { ask }))?.close();
    expect(seen[0]).toBe(0);
    expect(seen.at(-1)).toBeNull();
    // Nothing to copy, nothing to show.
    seen.length = 0;
    (await startStore(dir, { ask }))?.close();
    expect(seen).toEqual([]);
  });
});
