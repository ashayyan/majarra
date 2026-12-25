import { expect, test, type Page } from '@playwright/test';
import { mkdtempSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { MIGRATIONS, runMigrations } from '../../packages/core/src/store/migrations.js';
import { launchApp, removeProfileDir, type LaunchedApp } from '../launch-app.js';
import { say } from '../team.js';

// Your data survives an update (2026-12-24): the real app starts on a profile an older version left,
// keeps a copy of its database before it updates it, and an app that finds data from a newer version
// can open that copy, with nothing in it running by itself.

const DB_FILE_NAME = 'majarra.db';
const COPY = 'majarra.before-update.v58.db';
const AT = '2026-12-24T10:00:00.000Z';
const [BOT, CHAT, MESSAGE, ROUTINE] = [1, 2, 3, 4].map((n) => `0000000${n}-0000-4000-8000-000000000000`);
const TITLE = 'Plan the spring launch';
const LATER_TITLE = 'Written in a newer Majarra';
const answerDialogs = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'answer-dialogs.cjs');

let profileDir = '';
let launched: LaunchedApp | undefined;

const file = (name: string): string => path.join(profileDir, name);
function inDatabase<T>(name: string, work: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(file(name));
  try {
    return work(db);
  } finally {
    db.close();
  }
}
const version = (name: string): unknown => inDatabase(name, (db) => db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get()?.['v']);
const chat = (page: Page, title: string) => page.getByRole('list', { name: say('threadsNav'), exact: true }).getByRole('button', { name: title });

test.describe.configure({ mode: 'serial' });

test.beforeAll(() => {
  profileDir = mkdtempSync(path.join(os.tmpdir(), 'majarra-e2e-update-'));
  inDatabase(DB_FILE_NAME, (db) => {
    // As the app opens it: SQLite's own settings would wait for the disk several times in each migration.
    db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
    runMigrations(
      db,
      MIGRATIONS.filter((m) => m.version <= 58),
    );
    db.exec(`
      INSERT INTO bot (id, name, avatar, engine, created_at, updated_at) VALUES ('${BOT}', 'Noor', 'sky', 'claude', '${AT}', '${AT}');
      INSERT INTO thread (id, title, bot_id, created_at, updated_at) VALUES ('${CHAT}', '${TITLE}', '${BOT}', '${AT}', '${AT}');
      INSERT INTO message (id, thread_id, role, text, created_at) VALUES ('${MESSAGE}', '${CHAT}', 'user', 'Hello from the older version', '${AT}');
      INSERT INTO routine (id, name, bot_id, prompt, schedule_json, timezone, next_run_at, created_at, updated_at)
        VALUES ('${ROUTINE}', 'Yearly', '${BOT}', 'Report', '{"kind":"once","at":"2099-01-01T00:00:00.000Z"}', 'UTC', '2099-01-01T00:00:00.000Z', '${AT}', '${AT}');
    `);
  });
});

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
});

test.afterAll(() => {
  if (profileDir !== '') removeProfileDir(profileDir);
});

test('starts on the data of an older version, shows its chat and keeps a copy', async () => {
  launched = await launchApp({ profileDir });
  await chat(launched.page, TITLE).click();
  await expect(launched.page.locator('.chat-log')).toContainText('Hello from the older version');
  expect(readdirSync(profileDir).filter((n) => n.startsWith('majarra.before-update'))).toEqual([COPY]);
  await launched.close();
  expect(version(COPY)).toBe(58);
  expect(version(DB_FILE_NAME)).toBe(MIGRATIONS.at(-1)?.version);
  expect(inDatabase(COPY, (db) => db.prepare('SELECT title FROM thread').all().map((r) => r['title']))).toEqual([TITLE]);
});

test('finds data from a newer version, opens the copy from before it and pauses its routines', async () => {
  inDatabase(DB_FILE_NAME, (db) => {
    db.exec(`INSERT INTO schema_migrations (version, name, applied_at) VALUES (9999, 'later', '${AT}');`);
    db.prepare('UPDATE thread SET title = ?').run(LATER_TITLE);
  });
  launched = await launchApp({ profileDir, before: answerDialogs });
  await expect(chat(launched.page, TITLE)).toBeVisible();
  await expect(chat(launched.page, LATER_TITLE)).toHaveCount(0);
  const shown = await launched.app.evaluate(() => (globalThis as unknown as { shownDialogs: string[] }).shownDialogs);
  expect(shown).toHaveLength(2);
  expect(shown[0]).toMatch(/newer Majarra.*open the copy/);
  expect(shown[1]).toMatch(/Routines and goals are paused/);
  await launched.close();
  expect(inDatabase(DB_FILE_NAME, (db) => db.prepare('SELECT enabled FROM routine').get()?.['enabled'])).toBe(0);
  // The newer data is still there, whole.
  const newer = readdirSync(profileDir).filter((n) => /^majarra\.newer-.*\.db$/.test(n));
  expect(newer).toHaveLength(1);
  expect(inDatabase(newer[0] ?? '', (db) => db.prepare('SELECT title FROM thread').get()?.['title'])).toBe(LATER_TITLE);
});
