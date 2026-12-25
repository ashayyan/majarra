import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { call } from '../call.js';
import { isE2eBuild, launchApp, removeProfileDir, type LaunchedApp } from '../launch-app.js';
import { chatReady, say, shellReady, STARTER, useWideLayout } from '../team.js';

// What a person does with a chat besides talking in it, in the real window over the real main process
// and store: name it, pin it, find it, throw it away, plan, ask on the side and save it as a file.

let launched: LaunchedApp | undefined;
let work = '';

test.beforeEach(() => {
  test.skip(!isE2eBuild(), 'dist/main.cjs is a shipped build; rebuild with MAJARRA_E2E_BUILD=1');
  work = mkdtempSync(path.join(os.tmpdir(), 'majarra-e2e-chat-'));
});

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
  if (work !== '') removeProfileDir(work);
  work = '';
});

const recent = (page: Page) => page.getByRole('list', { name: say('threadsNav'), exact: true }).locator('[data-thread]');
const row = (page: Page, title: string) => page.getByRole('navigation').locator('[data-thread]').filter({ hasText: title });
const box = (page: Page) => page.getByRole('textbox', { name: say('chatPromptLabel'), exact: true });
const log = (page: Page) => page.locator('.chat-log');

/** Opens the window on a new chat of the General. */
async function open(fakeScript: string, profileDir?: string): Promise<Page> {
  launched = await launchApp({ fakeScript, ...(profileDir !== undefined && { profileDir }) });
  await useWideLayout(launched.page);
  await shellReady(launched.page);
  return launched.page;
}
/** Starts a chat with the General in the window; its id. */
async function startChat(page: Page, words: string, answer: string): Promise<string> {
  const { bots } = await call<{ bots: { id: string; name: string }[] }>(page, 'bot.list', {});
  const { id } = await call<{ id: string }>(page, 'thread.create', { title: words, botId: bots.find((b) => b.name === STARTER.general)?.id });
  await page.reload();
  await shellReady(page);
  await row(page, words).click();
  await chatReady(page, words);
  await box(page).fill(words);
  await box(page).press('Enter');
  await expect(log(page).locator('.msg--assistant').last()).toContainText(answer);
  return id;
}
const HELLO = 'Hello! I am a test engine, and this is a short reply.';

async function rowMenu(page: Page, title: string, item: string): Promise<void> {
  await row(page, title).hover();
  await page.getByRole('navigation').getByRole('button', { name: say('chatRowMore', { name: title }) }).click();
  await page.getByRole('menuitem', { name: say(item), exact: true }).click();
}

test('a chat is renamed and pinned, is still so after a restart, and a word in it is found and jumped to', async () => {
  const profileDir = path.join(work, 'profile');
  mkdirSync(profileDir);
  let page = await open('plain', profileDir);
  await startChat(page, 'The lighthouse keeps its lamp', HELLO);
  await startChat(page, 'Something else', HELLO);

  await rowMenu(page, 'The lighthouse keeps its lamp', 'chatRename');
  await page.getByRole('textbox', { name: say('chatRenameLabel', { name: 'The lighthouse keeps its lamp' }) }).fill('Harbour');
  await page.keyboard.press('Enter');
  await rowMenu(page, 'Harbour', 'chatPin');
  await expect(recent(page).first()).toHaveAccessibleName(`${say('chatPinned')}: Harbour`);
  await launched?.close();

  page = await open('plain', profileDir);
  await expect(recent(page).first()).toHaveAccessibleName(`${say('chatPinned')}: Harbour`);
  await row(page, 'Something else').click();
  await page.keyboard.press('Control+K');
  await page.keyboard.type('lighthouse');
  await page.getByRole('option', { name: /lighthouse keeps its lamp/ }).click();
  await expect(page.locator('.chat-title')).toContainText('Harbour');
  await expect(log(page).getByText('The lighthouse keeps its lamp')).toBeInViewport();
});

test('a deleted chat comes back with Undo; deleted again and closed on, its words and its git copy are gone', async () => {
  const profileDir = path.join(work, 'profile');
  const project = path.join(work, 'project');
  mkdirSync(profileDir);
  mkdirSync(project);
  writeFileSync(path.join(project, 'readme.md'), 'Hello\n');
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: project });
  git('init', '-q');
  git('add', '.');
  git('commit', '-q', '-m', 'Start');

  let page = await open('plain', profileDir);
  const id = await startChat(page, 'Fix the build', HELLO);
  await launched?.app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [folder] });
  }, project);
  expect(await call(page, 'worktree.create', { threadId: id })).toMatchObject({ problem: null });
  const copy = rows<{ dir: string }>(profileDir, 'SELECT dir FROM thread_worktree')[0]?.dir ?? '';
  expect(existsSync(path.join(copy, 'readme.md'))).toBe(true);

  const remove = async () => {
    await rowMenu(page, 'Fix the build', 'chatDelete');
    const dialog = page.getByRole('dialog', { name: say('chatDeleteTitle', { name: 'Fix the build' }) });
    await expect(dialog).toContainText(say('chatDeleteCopy'));
    await dialog.getByRole('button', { name: say('chatDeleteYes') }).click();
    await expect(row(page, 'Fix the build')).toHaveCount(0);
  };
  await remove();
  await page.getByRole('button', { name: say('chatGoneUndoOne', { name: 'Fix the build' }) }).click();
  await row(page, 'Fix the build').click();
  await expect(log(page)).toContainText(HELLO);
  expect(existsSync(copy)).toBe(true);

  await remove();
  await launched?.close();
  page = await open('plain', profileDir);
  await expect.poll(() => existsSync(copy)).toBe(false);
  await expect(row(page, 'Fix the build')).toHaveCount(0);
  await launched?.close();
  for (const table of ['thread', 'message', 'run', 'thread_worktree']) expect(rows(profileDir, `SELECT * FROM ${table}`), table).toEqual([]);
  expect(existsSync(path.join(project, 'readme.md'))).toBe(true);
});

/** Reads the database, also while the app runs. */
function rows<T>(profileDir: string, sql: string): T[] {
  const db = new DatabaseSync(path.join(profileDir, 'majarra.db'), { readOnly: true });
  try {
    return db.prepare(sql).all() as unknown as T[];
  } finally {
    db.close();
  }
}

test('with Plan first the bot writes a plan; the words the person changed are what it starts on', async () => {
  const page = await open('plain');
  await startChat(page, 'The shop page', HELLO);
  await page.getByRole('button', { name: say('chatPlanMode'), exact: true }).click();
  await box(page).fill('Tidy the page');
  await box(page).press('Enter');
  await expect(page.getByRole('heading', { name: say('chatPlanTitle') })).toBeVisible();
  await page.getByRole('button', { name: say('chatPlanEdit'), exact: true }).click();
  await page.getByRole('textbox', { name: say('chatPlanText') }).fill('Only the prices');
  await page.getByRole('button', { name: say('chatPlanApprove') }).click();
  await expect(log(page).locator('.msg--user').last()).toContainText('Only the prices');
  await expect(log(page).locator('.msg--assistant')).toHaveCount(3);
  await expect(page.getByRole('button', { name: say('chatPlanMode'), exact: true })).toHaveAttribute('aria-pressed', 'false');
});

test('a question on the side is answered while the bot works, and the chat knows nothing of it', async () => {
  const page = await open('busy');
  const id = await startChat(page, 'Paint the house', 'I am on it.');
  await box(page).fill('/side Which colour was it?');
  await box(page).press('Enter');
  await expect(page.getByRole('complementary')).toContainText('It is blue.');
  // The bot's work went on meanwhile.
  await expect(page.getByRole('button', { name: say('stopAll') })).toBeVisible();
  await page.getByRole('button', { name: say('stopAll') }).click();
  await expect(page.getByRole('button', { name: say('stopAll') })).toHaveCount(0);
  const { messages } = await call<{ messages: { text: string }[] }>(page, 'thread.get', { threadId: id });
  expect(messages.map((m) => m.text)).toEqual(['Paint the house', 'I am on it.']);
});

test('a chat is saved as Markdown and as a PDF, where the person says', async () => {
  const page = await open('plain');
  await startChat(page, 'Prices: spring', HELLO);
  const files = { md: path.join(work, 'chat.md'), pdf: path.join(work, 'chat.pdf') };
  await launched?.app.evaluate(({ dialog }, folder) => {
    const asked: string[] = [];
    Object.assign(globalThis, { asked });
    // With a window first, or without one.
    dialog.showSaveDialog = ((...args: unknown[]) => {
      const name = ((args.at(-1) as { defaultPath?: string }).defaultPath ?? '').split(/[\\/]/).at(-1) ?? '';
      asked.push(name);
      return Promise.resolve({ canceled: false, filePath: name.endsWith('.pdf') ? folder.pdf : folder.md });
    }) as typeof dialog.showSaveDialog;
  }, files);
  for (const kind of ['chatSaveMd', 'chatSavePdf'] as const) {
    await rowMenu(page, 'Prices: spring', 'chatSaveFile');
    const dialog = page.getByRole('dialog', { name: say('chatSaveTitle') });
    await dialog.getByRole('radio', { name: say(kind), exact: true }).check();
    await dialog.getByRole('button', { name: say('chatSaveGo') }).click();
    await expect(dialog).toHaveCount(0);
  }
  expect(await launched?.app.evaluate(() => (globalThis as unknown as { asked: string[] }).asked)).toEqual(['Prices spring.md', 'Prices spring.pdf']);
  expect(readFileSync(files.md, 'utf8')).toContain(HELLO);
  expect(readFileSync(files.pdf).subarray(0, 5).toString()).toBe('%PDF-');
});
