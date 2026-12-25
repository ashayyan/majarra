import { expect, test, type Page } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { MIGRATIONS, runMigrations } from '../../packages/core/src/store/migrations.js';
import { call } from '../call.js';
import { isE2eBuild, launchApp, removeProfileDir, type LaunchedApp } from '../launch-app.js';
import { chatReady, openPlace, say, shellReady, STARTER, useWideLayout } from '../team.js';

// The owner's line-up of five roles on four engines, at work in one chat, from the window down to the
// rows. The engines are scripted (`team` in apps/desktop/main/src/fake-script.ts); the rest is real.

const DB_FILE_NAME = 'majarra.db';
const AT = '2026-12-24T10:00:00.000Z';
const TEAM = 'Page makers';
const FABLE = 'claude-fable-5-2';
const OPUS = 'claude-opus-5-6';
const SONNET = 'claude-sonnet-5';
const GEMINI = 'gemini-3.1-pro';
/** A model whose engine is always at its limit in the script, so the backup takes the role. */
const LIMITED = 'limited';

let launched: LaunchedApp | undefined;
let profileDir = '';

test.beforeEach(() => {
  test.skip(!isE2eBuild(), 'dist/main.cjs is a shipped build; rebuild with MAJARRA_E2E_BUILD=1');
  profileDir = mkdtempSync(path.join(os.tmpdir(), 'majarra-e2e-team-'));
});

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
  if (profileDir !== '') removeProfileDir(profileDir);
  profileDir = '';
});

const role = (id: string, kind: string, label: string, stage: number | null, engine: string, model: string | null, more: Record<string, unknown> = {}) => ({
  ...{ id, kind, label, stage, engine, model, part: null, botId: null, effort: null, reviews: null, backups: [], capUsd: null, minutes: null },
  ...more,
});

/** Saves the five roles and opens a chat of the General; the chat's id. */
async function setUp(page: Page): Promise<string> {
  const { bots } = await call<{ bots: { id: string; name: string }[] }>(page, 'bot.list', {});
  const botId = bots.find((b) => b.name === STARTER.general)?.id;
  await call(page, 'team.save', {
    ...{ name: TEAM, style: 'work', quick: false, asks: 3, botId },
    roles: [
      role('facts', 'researcher', 'Researcher', 0, 'claude', FABLE),
      role('plan', 'planner', 'Planner', 1, 'claude', OPUS),
      role('do', 'executor', 'Executor', 2, 'antigravity', GEMINI),
      role('check', 'reviewer', 'Reviewer', 3, 'codex', LIMITED, { reviews: { sendBacks: 2 }, backups: [{ engine: 'claude', model: OPUS }] }),
      role('side', 'sidekick', 'Sidekick', null, 'claude', SONNET),
    ],
  });
  const { id } = await call<{ id: string }>(page, 'thread.create', { title: 'A page for the shop', botId });
  // The window made neither, so it reads its lists again.
  await page.reload();
  await shellReady(page);
  return id;
}

const chatRow = (page: Page, title: string) => page.getByRole('list', { name: say('threadsNav'), exact: true }).getByRole('button', { name: title, exact: true });
const box = (page: Page) => page.getByRole('textbox', { name: say('chatPromptLabel'), exact: true });
const teamPanel = (page: Page) => page.getByRole('region', { name: TEAM, exact: true });

/** Picks the team in the chat's plus menu and gives it the work, as a person does. */
async function giveWork(page: Page, title: string, team: string, words: string): Promise<void> {
  await chatRow(page, title).click();
  await chatReady(page, title);
  await page.getByRole('button', { name: say('chatPlusMenu') }).click();
  await page.getByRole('menuitem', { name: say('teamUse') }).click();
  await page.getByRole('dialog', { name: say('teamUse') }).getByRole('button', { name: team }).click();
  await expect(page.getByRole('button', { name: say('teamChip', { name: team }) })).toBeVisible();
  await box(page).fill(words);
  await box(page).press('Enter');
}

interface Live {
  status: string;
  sentBack: number;
  asks: { used: number };
  roles: { label: string; state: string; threadId: string | null; used: { engine: string; model: string | null } }[];
}
const liveOf = async (page: Page, threadId: string): Promise<Live | null> => (await call<{ live: Live | null }>(page, 'team.live', { threadId })).live;

/** Reads the closed app's database. */
function rows<T>(sql: string): T[] {
  const db = new DatabaseSync(path.join(profileDir, DB_FILE_NAME), { readOnly: true });
  try {
    return db.prepare(sql).all() as unknown as T[];
  } finally {
    db.close();
  }
}
/** Every run of a role's chat, in order: which role, on what, and how it ended. */
const ROLE_RUNS = `SELECT json_extract(x.role_json, '$.label') AS label, r.engine, r.model, r.status
  FROM run r JOIN (SELECT DISTINCT thread_id, role_json FROM model_team_role_run) x ON x.thread_id = r.thread_id ORDER BY r.started_at, r.rowid`;
interface RoleRun {
  label: string;
  engine: string;
  model: string | null;
  status: string;
}

test('the engine and model of each role are the ones chosen, with one send-back, one ask and one backup', async () => {
  launched = await launchApp({ fakeScript: 'team', profileDir });
  const { page } = launched;
  await useWideLayout(page);
  const threadId = await setUp(page);
  await giveWork(page, 'A page for the shop', TEAM, 'Make the page');

  await expect(page.locator('.chat-log .msg--assistant').last()).toContainText('The page is ready.');
  const panel = teamPanel(page);
  await expect(panel).toContainText(say('teamStatusDone'));
  await expect(panel).toContainText(say('teamLiveSentBackOne'));
  await expect(panel).toContainText(say('teamLiveAsks', { n: '1', max: '3' }));
  const reviewer = panel.getByRole('listitem').filter({ hasText: 'Reviewer' }).last();
  await expect(reviewer).toContainText(OPUS);
  await expect(reviewer).toContainText(say('teamLivePlanned', { planned: `Codex, ${LIMITED}` }));

  // The reply of the role's own chat says why another engine wrote it.
  await reviewer.getByRole('button', { name: say('teamLiveOpen', { role: 'Reviewer' }) }).click();
  await expect(page.locator('.chat-log .reply-fallback').first()).toHaveText(say('chatWhyLimit', { engine: 'Codex' }));

  expect((await liveOf(page, threadId))?.roles.map((r) => [r.label, r.state, r.used.engine, r.used.model])).toEqual([
    ['Researcher', 'done', 'claude', FABLE],
    ['Planner', 'done', 'claude', OPUS],
    ['Executor', 'done', 'antigravity', GEMINI],
    ['Reviewer', 'done', 'claude', OPUS],
    ['Sidekick', 'done', 'claude', SONNET],
  ]);
  await launched.close();
  const of = (label: string) => rows<RoleRun>(ROLE_RUNS).filter((r) => r.label === label && r.status === 'done').map((r) => [r.engine, r.model]);
  expect(of('Researcher')).toEqual([['claude', FABLE]]);
  expect(of('Planner')).toEqual([['claude', OPUS]]);
  // Once with a question to the sidekick, once with its answer, once more after the send-back.
  expect(of('Executor')).toEqual([['antigravity', GEMINI], ['antigravity', GEMINI], ['antigravity', GEMINI]]);
  expect(of('Reviewer')).toEqual([['claude', OPUS], ['claude', OPUS]]);
  expect(of('Sidekick')).toEqual([['claude', SONNET]]);
});

test('closed in the third step, the team goes on from there: what is done is not done or paid again', async () => {
  launched = await launchApp({ fakeScript: 'team-held', profileDir });
  await useWideLayout(launched.page);
  const threadId = await setUp(launched.page);
  await giveWork(launched.page, 'A page for the shop', TEAM, 'Make the page');
  await expect.poll(async () => (await liveOf(launched?.page as Page, threadId))?.roles.map((r) => r.state).slice(0, 4)).toEqual(['done', 'done', 'working', 'waiting']);
  await launched.close();
  expect(rows<{ status: string }>('SELECT status FROM model_team_run')).toHaveLength(1);

  launched = await launchApp({ fakeScript: 'team', profileDir });
  const { page } = launched;
  await useWideLayout(page);
  expect(rows("SELECT id FROM run WHERE status = 'running'")).toEqual([]);
  await chatRow(page, 'A page for the shop').click();
  const panel = teamPanel(page);
  await expect(panel).toContainText(say('teamStatusInterrupted'));
  await panel.getByRole('button', { name: say('teamLiveGoOn'), exact: true }).click();
  await expect(page.locator('.chat-log .msg--assistant').last()).toContainText('The page is ready.');
  await expect(panel).toContainText(say('teamStatusDone'));
  await launched.close();

  const runs = rows<RoleRun>(ROLE_RUNS);
  expect(runs.filter((r) => r.label === 'Researcher' || r.label === 'Planner').map((r) => [r.label, r.status])).toEqual([['Researcher', 'done'], ['Planner', 'done']]);
  expect(rows<{ status: string }>('SELECT status FROM model_team_run ORDER BY started_at').map((r) => r.status)).toEqual(['interrupted', 'done']);
});

test('Stop all ends every role of a team at work', async () => {
  launched = await launchApp({ fakeScript: 'team-held', profileDir });
  const { page } = launched;
  await useWideLayout(page);
  const threadId = await setUp(page);
  await giveWork(page, 'A page for the shop', TEAM, 'Make the page');
  await expect.poll(async () => (await liveOf(page, threadId))?.roles[2]?.state).toBe('working');
  await page.getByRole('button', { name: say('stopAll') }).click();
  await expect(teamPanel(page)).toContainText(say('teamStatusCancelled'));
  await expect(page.getByRole('button', { name: say('stopAll') })).toHaveCount(0);
  expect((await liveOf(page, threadId))?.roles.map((r) => r.state)).toEqual(['done', 'done', 'stopped', 'waiting', 'waiting']);
  await launched.close();
  expect(rows("SELECT id FROM run WHERE status = 'running'")).toEqual([]);
  expect(rows<{ status: string }>('SELECT status FROM model_team_run').map((r) => r.status)).toEqual(['cancelled']);
});

test('a team of an older version loads, works in the same order and saves again', async () => {
  const [bot, chat, team] = [1, 2, 3].map((n) => `0000000${String(n)}-0000-4000-8000-000000000000`);
  const old = (kind: string, engine: string, capUsd: number | null) => ({ kind, label: '', engine, model: null, effort: null, capUsd });
  const db = new DatabaseSync(path.join(profileDir, DB_FILE_NAME));
  try {
    db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
    runMigrations(db, MIGRATIONS.filter((m) => m.version <= 53));
    db.exec(`
      INSERT INTO bot (id, name, avatar, engine, created_at, updated_at) VALUES ('${String(bot)}', 'Noor', 'sky', 'claude', '${AT}', '${AT}');
      INSERT INTO thread (id, title, bot_id, created_at, updated_at) VALUES ('${String(chat)}', 'Old work', '${String(bot)}', '${AT}', '${AT}');`);
    db.prepare('INSERT INTO model_team (id, name, bot_id, roles_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      ...[String(team), 'From before', String(bot), JSON.stringify([old('planner', 'claude', 2), old('builder', 'codex', null), old('builder', 'claude', null), old('reviewer', 'claude', null)]), AT, AT],
    );
  } finally {
    db.close();
  }

  launched = await launchApp({ fakeScript: 'team', profileDir });
  const { page } = launched;
  await useWideLayout(page);
  await giveWork(page, 'Old work', 'From before', 'Make the page');
  await expect(page.locator('.chat-log .msg--assistant').last()).toContainText('The page is ready.');
  expect((await liveOf(page, String(chat)))?.roles.map((r) => [r.label, r.state])).toEqual([['Planner', 'done'], ['Builder', 'done'], ['Builder 2', 'done'], ['Reviewer', 'done']]);

  await openPlace(page, say('teamTitle'));
  await page.getByRole('main').getByRole('button', { name: 'From before', exact: true }).click();
  await expect(page.getByRole('textbox', { name: say('teamName') })).toHaveValue('From before');
  await page.getByRole('button', { name: say('teamSave'), exact: true }).click();
  await expect(page.getByText(say('teamSavedNote'))).toBeVisible();
});
