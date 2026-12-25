import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { call } from '../call.js';
import { crashApp, isE2eBuild, launchApp, removeProfileDir, type LaunchedApp } from '../launch-app.js';
import { say, STARTER, useWideLayout } from '../team.js';

// God mode when the app goes away in the middle of a step, and the Never rule from the question to
// Settings. The engines are scripted (apps/desktop/main/src/fake-script.ts); the rest is real.

let launched: LaunchedApp | undefined;
let profileDir = '';

test.beforeEach(() => {
  test.skip(!isE2eBuild(), 'dist/main.cjs is a shipped build; rebuild with MAJARRA_E2E_BUILD=1');
  profileDir = mkdtempSync(path.join(os.tmpdir(), 'majarra-e2e-god-'));
});

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
  if (profileDir !== '') removeProfileDir(profileDir);
  profileDir = '';
});

interface Report {
  ended: string | null;
  items: { status: string }[];
  entries: { kind: string; itemPosition: number | null; parked: string | null }[];
}

const reportOf = (page: Page, id: string): Promise<Report> => call<Report>(page, 'godMode.report', { id });
const sessions = async (page: Page): Promise<{ id: string; status: string }[]> => (await call<{ sessions: { id: string; status: string }[] }>(page, 'godMode.get', {})).sessions;
/** How each run of the profile ended, oldest first; the app may be open. */
function runs(): string[] {
  const db = new DatabaseSync(path.join(profileDir, 'majarra.db'), { readOnly: true });
  try {
    return db.prepare('SELECT status FROM run ORDER BY started_at, rowid').all().map((r) => String(r['status']));
  } finally {
    db.close();
  }
}

/** A goal in God mode whose second step never ends, and the app killed in the middle of it. */
async function killedMidStep(): Promise<{ id: string; keyring: boolean }> {
  // The scripted engine writes no files, so what steps 1 and 3 make is there already.
  mkdirSync(path.join(profileDir, 'workspace'));
  for (const file of ['notes.md', 'summary.md']) writeFileSync(path.join(profileDir, 'workspace', file), 'Made\n');
  launched = await launchApp({ fakeScript: 'goal-held', profileDir });
  const { page, app } = launched;
  const keyring = await app.evaluate(({ safeStorage }) => process.platform !== 'linux' || !['basic_text', 'unknown'].includes(safeStorage.getSelectedStorageBackend()));
  const { bots } = await call<{ bots: { id: string; name: string }[] }>(page, 'bot.list', {});
  const { id: threadId } = await call<{ id: string }>(page, 'thread.create', { title: 'Shop orders', botId: bots.find((b) => b.name === STARTER.general)?.id });
  const on = await call<{ sessions: { id: string }[] }>(page, 'godMode.enable', {
    ...{ scope: { kind: 'chat', threadId }, target: { kind: 'pc' }, minutes: 60, untilJobEnd: true, cap: 0, currency: 'USD', phrase: 'I take the risk' },
  });
  const id = on.sessions[0]?.id ?? '';
  await call(page, 'job.start', { threadId, goal: 'Write up the orders of the shop' });
  // The plan and step 1 are done, step 2 is at work.
  await expect.poll(runs, { timeout: 30_000 }).toEqual(['done', 'done', 'running']);
  expect((await reportOf(page, id)).items.map((i) => i.status)).toEqual(['done', 'open', 'open']);

  await crashApp(app);
  return { id, keyring };
}

test('a goal in God mode whose app was killed in the middle of a step goes on by itself and does no step twice', async () => {
  test.setTimeout(120_000);
  const { id, keyring } = await killedMidStep();
  test.skip(!keyring, 'no keyring here, so nothing says the session was not changed while the app was away');
  launched = await launchApp({ fakeScript: 'goal', profileDir });
  const { page } = launched;
  expect(await sessions(page)).toEqual([expect.objectContaining({ id, status: 'on' })]);

  await expect.poll(async () => (await reportOf(page, id)).items.map((i) => i.status), { timeout: 60_000 }).toEqual(['done', 'open', 'done']);
  const { ended, entries } = await reportOf(page, id);
  expect(ended).toBeNull();
  const steps = (kind: string) => entries.filter((e) => e.kind === kind).map((e) => e.itemPosition);
  expect(steps('done').sort()).toEqual([0, 2]);
  expect(steps('parked')).toEqual([1]);
  // Step 2 is begun again and step 3 follows; step 1 is not.
  expect(runs()).toEqual(['done', 'done', 'cancelled', 'done', 'done']);
});

test('without a key to check it with, a session does not outlive the app', async () => {
  test.setTimeout(120_000);
  const { id, keyring } = await killedMidStep();
  test.skip(keyring, 'this computer has a keyring');
  launched = await launchApp({ fakeScript: 'goal', profileDir });
  expect(await sessions(launched.page)).toEqual([]);
  expect((await reportOf(launched.page, id)).ended).toBe('broken_seal');
});

test('God mode that is on opens its report, and turned on again it keeps the step that waits', async () => {
  test.setTimeout(120_000);
  mkdirSync(path.join(profileDir, 'workspace'));
  for (const file of ['notes.md', 'summary.md']) writeFileSync(path.join(profileDir, 'workspace', file), 'Made\n');
  launched = await launchApp({ fakeScript: 'goal', profileDir });
  const { page } = launched;
  await useWideLayout(page);
  const door = async (): Promise<void> => {
    await page.getByRole('button', { name: new RegExp(`^${say('chatModeLabel')}`) }).click();
    await page.getByRole('menu').getByText(say('godOpen'), { exact: true }).click();
  };
  const form = page.getByRole('dialog');
  const turnOn = async (goal?: string): Promise<void> => {
    if (goal !== undefined) await form.getByRole('textbox', { name: say('godGoal') }).fill(goal);
    await form.getByRole('textbox', { name: say('godPhraseLabel', { phrase: say('godPhrase') }) }).fill(say('godPhrase'));
    await form.getByRole('button', { name: say('godOn'), exact: true }).click();
    await expect(form).toHaveCount(0);
  };
  await door();
  await turnOn('Write up the orders of the shop');
  const [first] = await sessions(page);
  const step = page.locator('.god-parked').filter({ hasText: 'Sign in to the shop' });
  await expect(step).toHaveCount(1, { timeout: 60_000 });

  // On already: the same way leads to the report, and nothing starts over.
  const live = page.getByRole('heading', { name: say('godReportLive'), exact: true });
  await door();
  await expect(form).toHaveCount(0);
  await expect(live).toBeFocused();
  expect((await sessions(page)).map((s) => s.id)).toEqual([first?.id]);

  await page.getByRole('button', { name: say('godBarStop'), exact: true }).first().click();
  await expect.poll(() => sessions(page)).toEqual([]);
  await door();
  await turnOn();
  const [second] = await sessions(page);
  expect(second?.id).not.toBe(first?.id);
  await expect(live).toBeVisible();
  await expect(step).toHaveCount(1);
  expect((await reportOf(page, second?.id ?? '')).entries.filter((e) => e.kind === 'parked')).toMatchObject([{ itemPosition: 1, parked: 'login' }]);
  expect((await reportOf(page, first?.id ?? '')).entries.filter((e) => e.kind === 'parked')).toEqual([]);
});

test('Never on a question stops the step the next time, names the rule and leads to it in Settings', async () => {
  launched = await launchApp({ fakeScript: 'approval', profileDir });
  const { page } = launched;
  await useWideLayout(page);
  const box = page.getByRole('textbox', { name: say('chatPromptLabel'), exact: true });
  const card = page.getByRole('region', { name: say('approvalTitle', { name: say('approvalSomeone'), act: say('toolDoCommand') }), exact: true });
  const rows = page.locator('.chat-log .tool-row');
  const ask = async (): Promise<void> => {
    await box.fill('Please run the dir command');
    await box.press('Enter');
  };
  await ask();
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: say('godNever'), exact: true }).click();
  await expect(card).toHaveCount(0);
  await expect(page.getByText(say('godNeverMadeCommand', { value: 'dir' }))).toBeVisible();

  await ask();
  await expect(rows).toHaveCount(2);
  await expect(rows.last()).toContainText(say('toolNever'));
  await expect(card).toHaveCount(0);

  await page.getByRole('button', { name: say('toolNeverOpen') }).last().click();
  const rules = page.getByRole('region', { name: say('godNeverTitle'), exact: true });
  const rule = rules.locator('[data-rule]');
  await expect(rule).toHaveCount(1);
  await expect(rule).toBeInViewport();
  expect(await rule.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  await rule.getByRole('button').click();
  await expect(rules.locator('[data-rule]')).toHaveCount(0);
  expect((await call<{ rules: unknown[] }>(page, 'settings.listAllowRules', {})).rules).toEqual([]);
});
