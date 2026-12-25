import { expect, test, type Page } from '@playwright/test';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { call } from '../call.js';
import { isE2eBuild, launchApp, removeProfileDir, type LaunchedApp } from '../launch-app.js';
import { say, shellReady, useWideLayout } from '../team.js';

// A key pasted into the first message of a new chat, from Home, in the real window over the real
// main process and store: once it is moved to the vault it stands nowhere in the database.

const keyring = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'keyring.cjs');
// Made here, so that the source holds nothing shaped like a real one.
const KEY = ['gh', 'p_'].join('') + 'Ab3dEf6h'.repeat(5).slice(0, 36);

let launched: LaunchedApp | undefined;
let profileDir = '';

test.beforeEach(() => {
  test.skip(!isE2eBuild(), 'dist/main.cjs is a shipped build; rebuild with MAJARRA_E2E_BUILD=1');
  profileDir = mkdtempSync(path.join(os.tmpdir(), 'majarra-e2e-key-'));
});

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
  if (profileDir !== '') removeProfileDir(profileDir);
  profileDir = '';
});

/** The files of the database, its write-ahead log and settings, that hold these words. */
const filesWith = (words: string): string[] =>
  readdirSync(profileDir, { withFileTypes: true })
    .filter((f) => f.isFile() && /\.(?:db(?:-wal|-shm)?|json)$/.test(f.name))
    .map((f) => f.name)
    .filter((name) => readFileSync(path.join(profileDir, name)).includes(words));

const box = (page: Page) => page.getByRole('textbox', { name: say('chatPromptLabel'), exact: true });
const chats = async (page: Page) => (await call<{ title: string }[]>(page, 'thread.list', {})).map((t) => t.title);

test('a key pasted at Home goes to the vault, and the database never has it', async () => {
  launched = await launchApp({ fakeScript: 'plain', profileDir, before: keyring });
  const { page } = launched;
  await useWideLayout(page);
  await shellReady(page);
  const before = await chats(page);
  await box(page).fill(`Push the site with ${KEY} tonight`);
  await box(page).press('Enter');
  await expect(page.getByText(say('godHeldTitle'))).toBeVisible();
  expect(await chats(page)).toEqual(before);

  await page.getByRole('button', { name: say('godKeyMove') }).click();
  const clean = `Push the site with ${say('godKeyInDraft', { name: 'my-key' })} tonight`;
  await expect(box(page)).toHaveValue(clean);
  await box(page).press('Enter');
  await expect(page.locator('.chat-log .msg--assistant').last()).toContainText('Hello! I am a test engine');
  expect(await chats(page)).toContain(clean.slice(0, 60));

  // The search does find what is there, so finding nothing means something.
  expect(filesWith('Push the site with').some((name) => name.startsWith('majarra.db'))).toBe(true);
  expect(filesWith(KEY)).toEqual([]);
  await launched.close();
  launched = undefined;
  expect(filesWith('Push the site with')).toEqual(expect.arrayContaining(['majarra.db']));
  expect(filesWith(KEY)).toEqual([]);
});
