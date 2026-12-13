import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isE2eBuild, launchApp, type LaunchedApp } from '../launch-app.js';
import { chat, rail, replies, runLine, say, STARTER, useWideLayout, type Locale } from '../team.js';

// P3-Q1: switching provider mid-thread keeps the chat's context, and AC8: an engine whose sign-in
// expired shows the "sign in again" message in the UI language, never the engine's raw words.
// The real main process, orchestrator, engine router and SQLite store run; only the engines are
// scripted. In E2E builds every engine id (Claude Code, Codex, the model APIs…) is its own
// FakeEngine with its own sessions, and MAJARRA_FAKE_SCRIPT=recall makes each reply say what that
// engine's session remembers of the chat, so a lost context shows on screen.

const DB_FILE_NAME = 'majarra.db';

/** The `recall` reply (fakeRecallText in packages/core/src/engines/fake-engine.ts). */
function recall(count: number, first?: string): string {
  return count === 0 ? 'سياقي: لا رسائل سابقة.' : `سياقي: ${count} رسائل سابقة، أولها «${first ?? ''}».`;
}

/** The raw words the `auth_expired` script's engine prints; the person must never see them. */
const RAW_AUTH_MESSAGE = 'OAuth token has expired. Please run /login';

let launched: LaunchedApp | undefined;

test.beforeEach(() => {
  test.skip(!isE2eBuild(), 'dist/main.cjs is a shipped build; rebuild with MAJARRA_E2E_BUILD=1');
});

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
});

const composer = (page: Page, locale: Locale) => chat(page).getByRole('textbox', { name: say(locale, 'chatPromptLabel'), exact: true });

/** Type a message the way a person does, send it with Enter and wait for its reply. */
async function sendAndWait(page: Page, locale: Locale, text: string): Promise<string> {
  const before = await replies(page).count();
  const box = composer(page, locale);
  await box.fill(text);
  await box.press('Enter');
  await expect(replies(page)).toHaveCount(before + 1);
  await expect(runLine(page)).toHaveText(say(locale, 'chatReplyDone'));
  return (await replies(page).last().getByRole('article').textContent()) ?? '';
}

/** What a bot's editor does when its "Runs on" choice changes: bot.update through the bridge. */
async function setBotEngine(page: Page, botName: string, engine: string): Promise<void> {
  await page.evaluate(
    async ({ name, to }) => {
      interface Res {
        ok: boolean;
        data: { bots: { id: string; name: string }[] };
      }
      const bridge = (window as unknown as { majarra: { invoke(channel: string, payload: unknown): Promise<unknown> } }).majarra;
      const list = (await bridge.invoke('bot.list', {})) as Res;
      const bot = list.data.bots.find((b) => b.name === name);
      if (!bot) throw new Error('no such bot');
      const res = (await bridge.invoke('bot.update', { botId: bot.id, engine: to })) as { ok: boolean };
      if (!res.ok) throw new Error('bot.update failed');
    },
    { name: botName, to: engine },
  );
}

interface StoredRun {
  engine: string;
  model: string | null;
  status: string;
  error_code: string | null;
  usageEngine: string | null;
  usageModel: string | null;
}

/** Close the app (SQLite flushes), then read each run with its usage row, oldest first. */
async function readRuns(app: LaunchedApp): Promise<StoredRun[]> {
  await app.app.close();
  const db = new DatabaseSync(path.join(app.profileDir, DB_FILE_NAME), { readOnly: true });
  try {
    return db
      .prepare(
        `SELECT r.engine, r.model, r.status, r.error_code,
                (SELECT u.engine FROM usage_event u WHERE u.run_id = r.id) AS usageEngine,
                (SELECT u.model FROM usage_event u WHERE u.run_id = r.id) AS usageModel
           FROM run r ORDER BY r.started_at, r.rowid`,
      )
      .all() as unknown as StoredRun[];
  } finally {
    db.close();
  }
}

test('P3-Q1: a bot switched from Claude Code to Codex and back mid-chat keeps the whole conversation; usage goes to the engine that answered', async () => {
  launched = await launchApp({ locale: 'ar', fakeScript: 'recall' });
  await useWideLayout(launched.page);
  const { page } = launched;
  const bot = STARTER.ar.general;
  await rail(page, 'ar', 'botsNav').getByRole('button', { name: say('ar', 'botChatWith', { name: bot }), exact: true }).click();

  const NAME = 'اسمي سلمى';
  expect(await sendAndWait(page, 'ar', NAME)).toBe(recall(0));
  expect(await sendAndWait(page, 'ar', 'وماذا بعد؟')).toBe(recall(2, NAME));

  // Mid-chat, the bot moves to Codex: its first turn there is handed the chat so far.
  await setBotEngine(page, bot, 'codex');
  expect(await sendAndWait(page, 'ar', 'هل تذكر اسمي؟')).toBe(recall(4, NAME));

  // And back to Claude Code: its session from before the switch never saw Codex's turn, so it
  // must start over from the chat, not carry on with what it had.
  await setBotEngine(page, bot, 'claude');
  expect(await sendAndWait(page, 'ar', 'وأنت؟')).toBe(recall(6, NAME));
  await expect(page.getByRole('alert')).toHaveCount(0);

  const runs = await readRuns(launched);
  expect(runs.map((r) => [r.status, r.engine, r.usageEngine])).toEqual([
    ['done', 'claude', 'claude'],
    ['done', 'claude', 'claude'],
    ['done', 'codex', 'codex'],
    ['done', 'claude', 'claude'],
  ]);
});

test('P3-Q1: /model mid-chat moves the next messages to the new model, with the conversation, and counts them under it', async () => {
  launched = await launchApp({ locale: 'ar', fakeScript: 'recall' });
  const { page } = launched;

  const NAME = 'اسمي سلمى';
  expect(await sendAndWait(page, 'ar', NAME)).toBe(recall(0));

  const box = composer(page, 'ar');
  await box.fill('/model sonnet');
  await box.press('Enter');
  await expect(chat(page).getByText(say('ar', 'chatModelChanged', { model: say('ar', 'modelSonnet') }), { exact: true })).toBeVisible();

  expect(await sendAndWait(page, 'ar', 'هل تذكر اسمي؟')).toBe(recall(2, NAME));

  const runs = await readRuns(launched);
  expect(runs).toHaveLength(2);
  expect(runs[0]?.model).not.toBe('sonnet');
  expect(runs[1]).toMatchObject({ status: 'done', model: 'sonnet', usageModel: 'sonnet' });
});

for (const locale of ['ar', 'en'] as const) {
  test(`AC8 (${locale}): an expired sign-in shows the "sign in again" message, never the engine's raw words`, async () => {
    launched = await launchApp({ locale, fakeScript: 'auth_expired' });
    const { page } = launched;

    const box = composer(page, locale);
    await box.fill(locale === 'ar' ? 'مرحبا' : 'Hello');
    await box.press('Enter');
    await expect(page.getByRole('alert')).toHaveText(say(locale, 'runErrAuth'));
    await expect(page.getByText(RAW_AUTH_MESSAGE)).toHaveCount(0);
    expect(await page.locator('body').textContent()).not.toContain('OAuth');

    // run-error-messages: reopened later, the chat says the same thing again, from the run row.
    await page.reload();
    await expect(composer(page, locale)).toBeVisible();
    await page.getByRole('list', { name: say(locale, 'threadsNav'), exact: true }).getByRole('button').first().click();
    await expect(page.getByRole('alert')).toHaveText(say(locale, 'runErrAuth'));
    expect(await page.locator('body').textContent()).not.toContain('OAuth');

    const runs = await readRuns(launched);
    expect(runs).toMatchObject([{ status: 'error', error_code: 'AUTH_REQUIRED', usageEngine: null }]);
  });
}
