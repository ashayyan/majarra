import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { crashApp, isE2eBuild, launchApp, removeProfileDir, type LaunchedApp } from '../launch-app.js';
import { ask, call } from '../call.js';
import { STARTER } from '../team.js';

// Goals in God mode, teams and the chat essentials, end to end through the real preload bridge,
// main process, orchestrator and store; only the engines are scripted (apps/desktop/main/src/fake-script.ts).

let launched: LaunchedApp | undefined;
let keptProfile: string | undefined;

test.beforeEach(() => {
  test.skip(!isE2eBuild(), 'dist/main.cjs is a shipped build; rebuild with MAJARRA_E2E_BUILD=1');
});

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
  if (keptProfile !== undefined) removeProfileDir(keptProfile);
  keptProfile = undefined;
});

interface Message {
  id: string;
  role: string;
  text: string;
  runId?: string | null;
}

const general = async (page: Page): Promise<string | undefined> =>
  (await call<{ bots: { id: string; name: string }[] }>(page, 'bot.list', {})).bots.find((b) => b.name === STARTER.general)?.id;

const chatWith = async (page: Page, title: string): Promise<string> =>
  (await call<{ id: string }>(page, 'thread.create', { title, botId: await general(page) })).id;

const messages = async (page: Page, threadId: string): Promise<Message[]> => (await call<{ messages: Message[] }>(page, 'thread.get', { threadId })).messages;

/** The chat's last answer, once it has `count` of them and nothing runs. */
async function answers(page: Page, threadId: string, count: number): Promise<string[]> {
  await expect
    .poll(async () => (await messages(page, threadId)).filter((m) => m.role === 'assistant' && m.text !== '').length, { timeout: 30_000 })
    .toBe(count);
  return (await messages(page, threadId)).filter((m) => m.role === 'assistant').map((m) => m.text);
}

const chats = async (page: Page): Promise<string[]> => (await call<{ id: string }[]>(page, 'thread.list', {})).map((t) => t.id);

/** Turns God mode on for a chat until its goal ends; the session's id. */
async function turnOnGodMode(page: Page, threadId: string): Promise<string | undefined> {
  const { sessions } = await call<{ sessions: { id: string }[] }>(page, 'godMode.enable', {
    scope: { kind: 'chat', threadId },
    target: { kind: 'pc' },
    minutes: 60,
    untilJobEnd: true,
    cap: 0,
    currency: 'USD',
    phrase: 'I take the risk',
  });
  return sessions[0]?.id;
}

/** A session outlives the app only with a key in the vault, and a Linux runner has no keyring for one. */
const hasKeyring = ({ app }: LaunchedApp): Promise<boolean> =>
  app.evaluate(({ safeStorage }) => process.platform !== 'linux' || !['basic_text', 'unknown'].includes(safeStorage.getSelectedStorageBackend()));

/** What the closed app's database still holds of a chat. */
function rowsOf(profileDir: string, threadId: string): { chat: number; messages: number; runs: number } {
  const db = new DatabaseSync(path.join(profileDir, 'majarra.db'), { readOnly: true });
  try {
    const count = (sql: string): number => (db.prepare(sql).get(threadId) as { n: number }).n;
    return {
      chat: count('SELECT COUNT(*) AS n FROM thread WHERE id = ?'),
      messages: count('SELECT COUNT(*) AS n FROM message WHERE thread_id = ?'),
      runs: count('SELECT COUNT(*) AS n FROM run WHERE thread_id = ?'),
    };
  } finally {
    db.close();
  }
}

const role = (id: string, kind: string, label: string, stage: number | null, more: Record<string, unknown> = {}) => ({
  id,
  kind,
  label,
  stage,
  part: null,
  botId: null,
  engine: 'claude',
  model: null,
  effort: null,
  reviews: null,
  backups: [],
  capUsd: null,
  minutes: null,
  ...more,
});

test('a chat with a team of three roles and a sidekick answers: the work is sent back once and a backup goes on', async () => {
  launched = await launchApp({ fakeScript: 'team' });
  const { page } = launched;
  const threadId = await chatWith(page, 'A page');
  const team = await call<{ id: string }>(page, 'team.save', {
    name: 'Page makers',
    style: 'work',
    quick: false,
    asks: 3,
    botId: await general(page),
    roles: [
      role('plan', 'planner', 'Planner', 0),
      role('build', 'builder', 'Builder', 1, { engine: 'codex' }),
      // `limited` is the model whose engine is always at its limit in this script.
      role('check', 'reviewer', 'Checker', 2, { model: 'limited', reviews: { sendBacks: 2 }, backups: [{ engine: 'codex', model: null }] }),
      role('side', 'sidekick', 'Sidekick', null),
    ],
  });
  await call(page, 'thread.setTeam', { threadId, teamId: team.id });
  await call(page, 'thread.send', { threadId, text: 'Make the page' });

  const [answer] = await answers(page, threadId, 1);
  expect(answer).toContain('The page is ready.');
  expect(answer).toContain('(codex, its own model)');

  const { live } = await call<{ live: { status: string; sentBack: number; asks: { used: number }; roles: { label: string; state: string; used: { engine: string } }[] } }>(page, 'team.live', { threadId });
  expect(live).toMatchObject({ status: 'done', sentBack: 1, asks: { used: 1 } });
  expect(live.roles.map((r) => [r.label, r.state, r.used.engine])).toEqual([
    ['Planner', 'done', 'claude'],
    ['Builder', 'done', 'codex'],
    ['Checker', 'done', 'codex'],
    ['Sidekick', 'done', 'claude'],
  ]);
  // Its roles work in chats of their own, each under this one.
  const listed = await call<{ id: string; parentThreadId?: string }[]>(page, 'thread.list', {});
  expect(listed.filter((t) => t.id !== threadId).map((t) => t.parentThreadId)).toEqual([threadId, threadId, threadId, threadId]);
});

test('a God mode goal does what it can alone, parks the sign-in and says so in its report', async () => {
  keptProfile = mkdtempSync(path.join(os.tmpdir(), 'majarra-e2e-'));
  // The scripted engine writes no files, so what steps 1 and 3 make is there already.
  mkdirSync(path.join(keptProfile, 'workspace'));
  for (const file of ['notes.md', 'summary.md']) writeFileSync(path.join(keptProfile, 'workspace', file), 'Made\n');
  launched = await launchApp({ fakeScript: 'goal', profileDir: keptProfile });
  const { page } = launched;
  const threadId = await chatWith(page, 'Shop orders');
  const id = await turnOnGodMode(page, threadId);
  await call(page, 'job.start', { threadId, goal: 'Write up the orders of the shop' });

  interface Report {
    ended: string | null;
    goal: string | null;
    session: { waiting: number };
    items: { title: string; status: string; lastFailure: string | null }[];
    entries: { id: string; kind: string; text: string; answer: string | null; itemPosition: number | null; parked: string | null }[];
  }
  const report = (): Promise<Report> => call<Report>(page, 'godMode.report', { id });
  await expect.poll(async () => (await report()).session.waiting, { timeout: 30_000 }).toBe(1);
  const job = () => call<{ status: string } | null>(page, 'job.get', { threadId });
  await expect.poll(async () => (await job())?.status, { timeout: 30_000 }).toBe('blocked');
  expect((await report()).items.map((i) => i.status)).toEqual(['done', 'open', 'done']);

  const { goal, entries } = await report();
  expect(goal).toBe('Write up the orders of the shop');
  const of = (kind: string) => entries.filter((e) => e.kind === kind);
  expect(of('done').map((e) => e.itemPosition).sort()).toEqual([0, 2]);
  expect(of('parked')).toEqual([expect.objectContaining({ itemPosition: 1, parked: 'login', text: expect.stringContaining('Sign in to the shop') as unknown as string })]);
  expect(of('chose')).toEqual([expect.objectContaining({ text: expect.stringContaining('Markdown') as unknown as string })]);

  // The person leaves that step out: the goal ends, and the report never says the step was done.
  expect(await call(page, 'godMode.answer', { entryId: of('parked')[0]?.id, answer: 'skip' })).toEqual({ answered: true });
  await expect.poll(async () => (await report()).ended, { timeout: 30_000 }).toBe('done');
  const last = await report();
  expect(last.session.waiting).toBe(0);
  expect(last.items[1]).toMatchObject({ status: 'failed', lastFailure: 'You skipped this step' });
  expect(last.entries.filter((e) => e.kind === 'done').map((e) => e.itemPosition).sort()).toEqual([0, 2]);
  expect((await call<{ sessions: unknown[] }>(page, 'godMode.get', {})).sessions).toEqual([]);
});

test('God mode goes on after a crash and ends when the person closes the app', async () => {
  keptProfile = mkdtempSync(path.join(os.tmpdir(), 'majarra-e2e-'));
  launched = await launchApp({ fakeScript: 'plain', profileDir: keptProfile });
  const keyring = await hasKeyring(launched);
  test.skip(!keyring, 'no keyring here');
  const id = await turnOnGodMode(launched.page, await chatWith(launched.page, 'Long work'));

  await crashApp(launched.app);
  launched = await launchApp({ fakeScript: 'plain', profileDir: keptProfile });
  expect((await call<{ sessions: { id: string; status: string }[] }>(launched.page, 'godMode.get', {})).sessions).toEqual([expect.objectContaining({ id, status: 'on' })]);

  await launched.close();
  launched = await launchApp({ fakeScript: 'plain', profileDir: keptProfile });
  expect((await call<{ sessions: unknown[] }>(launched.page, 'godMode.get', {})).sessions).toEqual([]);
  expect((await call<{ ended: string | null }>(launched.page, 'godMode.report', { id })).ended).toBe('app_closed');
});

test('when the key that seals God mode cannot be read any more, the next session outlives a crash all the same', async () => {
  test.setTimeout(120_000);
  keptProfile = mkdtempSync(path.join(os.tmpdir(), 'majarra-e2e-'));
  launched = await launchApp({ fakeScript: 'plain', profileDir: keptProfile });
  const keyring = await hasKeyring(launched);
  test.skip(!keyring, 'no keyring here');
  await launched.close();

  const db = new DatabaseSync(path.join(keptProfile, 'majarra.db'));
  try {
    const { changes } = db.prepare("UPDATE vault SET ciphertext = x'00' WHERE id = (SELECT id FROM vault_index WHERE label = 'god-mode-seal')").run();
    expect(Number(changes)).toBe(1);
  } finally {
    db.close();
  }

  launched = await launchApp({ fakeScript: 'plain', profileDir: keptProfile });
  const id = await turnOnGodMode(launched.page, await chatWith(launched.page, 'Long work'));
  await crashApp(launched.app);
  launched = await launchApp({ fakeScript: 'plain', profileDir: keptProfile });
  expect((await call<{ sessions: { id: string; status: string }[] }>(launched.page, 'godMode.get', {})).sessions).toEqual([expect.objectContaining({ id, status: 'on' })]);
});

test('a chat is deleted, brought back, deleted again and erased; one deleted just before the app closes is erased at the next start', async () => {
  test.setTimeout(120_000);
  keptProfile = mkdtempSync(path.join(os.tmpdir(), 'majarra-e2e-'));
  launched = await launchApp({ fakeScript: 'plain', profileDir: keptProfile });
  const { page } = launched;
  const [first, second, stays] = [await chatWith(page, 'One'), await chatWith(page, 'Two'), await chatWith(page, 'Three')];
  for (const threadId of [first, second, stays]) {
    await call(page, 'thread.send', { threadId, text: 'Hello there' });
    await answers(page, threadId, 1);
  }

  expect((await call<{ threadIds: string[] }>(page, 'thread.delete', { threadId: first, forgetFacts: false })).threadIds).toEqual([first]);
  expect(await chats(page)).not.toContain(first);
  await call(page, 'thread.restore', { threadId: first });
  expect(await chats(page)).toContain(first);
  expect((await messages(page, first)).map((m) => m.role)).toEqual(['user', 'assistant']);

  const { undoMs } = await call<{ undoMs: number }>(page, 'thread.delete', { threadId: first, forgetFacts: false });
  await page.waitForTimeout(undoMs + 1_000);
  expect((await ask(page, 'thread.restore', { threadId: first })).error?.code).toBe('NOT_FOUND');
  await call(page, 'thread.delete', { threadId: second, forgetFacts: false });
  await launched.close();
  expect(rowsOf(keptProfile, first)).toEqual({ chat: 0, messages: 0, runs: 0 });

  launched = await launchApp({ fakeScript: 'plain', profileDir: keptProfile });
  await expect.poll(() => rowsOf(keptProfile ?? '', second).chat).toBe(0);
  expect(await chats(launched.page)).toEqual([stays]);
});

test('plan mode: the answer is a plan, a goal waits, and approving it lets the bot start', async () => {
  launched = await launchApp({ fakeScript: 'plain' });
  const { page } = launched;
  const threadId = await chatWith(page, 'Plan it');
  expect(await call(page, 'plan.setMode', { threadId, on: true })).toEqual({ on: true });
  await call(page, 'thread.send', { threadId, text: 'Tidy the folder' });
  const [text] = await answers(page, threadId, 1);
  const readPlan = () => call<{ on: boolean; plan: { id: string; text: string; status: string } | null }>(page, 'plan.get', { threadId });
  await expect.poll(async () => (await readPlan()).plan?.status).toBe('draft');
  const { plan } = await readPlan();
  expect(plan?.text).toBe(text);
  expect((await ask(page, 'job.start', { threadId, goal: 'Tidy the folder' })).error?.code).toBe('PLAN_MODE_ON');

  await call(page, 'plan.approve', { threadId, planId: plan?.id, text: 'Only the old files' });
  await answers(page, threadId, 2);
  expect(await readPlan()).toMatchObject({ on: false, plan: { status: 'approved' } });
  expect((await messages(page, threadId)).filter((m) => m.role === 'user').at(-1)?.text).toContain('Only the old files');
});

test('a side question is answered beside the chat and leaves nothing in it', async () => {
  launched = await launchApp({ fakeScript: 'plain' });
  const { page } = launched;
  const threadId = await chatWith(page, 'Main work');
  await call(page, 'thread.send', { threadId, text: 'Hello there' });
  await answers(page, threadId, 1);
  const before = await messages(page, threadId);

  await page.evaluate(() => {
    const seen: unknown[] = [];
    (window as unknown as { sideSeen: unknown[] }).sideSeen = seen;
    (window as unknown as { majarra: { onSideEvent(l: (p: unknown) => void): void } }).majarra.onSideEvent((p) => seen.push(p));
  });
  const { sideId } = await call<{ sideId: string }>(page, 'side.ask', { threadId, sideId: null, text: 'What was that file?' });
  const seen = () => page.evaluate(() => (window as unknown as { sideSeen: { sideId: string; type: string; text?: string }[] }).sideSeen);
  await expect.poll(async () => (await seen()).at(-1)?.type).toBe('done');
  const events = await seen();
  expect(events.every((e) => e.sideId === sideId)).toBe(true);
  expect(events.map((e) => e.text ?? '').join('')).toBe('Hello! I am a test engine, and this is a short reply.');
  await call(page, 'side.close', { sideId });
  expect(await messages(page, threadId)).toEqual(before);
});

test('a pasted key is held: nothing is stored or sent until the person says to send it as it is', async () => {
  launched = await launchApp({ fakeScript: 'plain' });
  const { page } = launched;
  const threadId = await chatWith(page, 'Keys');
  const text = `Use this key: sk-ant-api03-${'aB3dE5fG7h'.repeat(9)}`;
  expect((await ask(page, 'thread.send', { threadId, text })).error?.code).toBe('SECRET_IN_TEXT');
  expect((await ask(page, 'job.start', { threadId, goal: text })).error?.code).toBe('SECRET_IN_TEXT');
  expect(await messages(page, threadId)).toEqual([]);

  await call(page, 'thread.send', { threadId, text, secretOk: true });
  await answers(page, threadId, 1);
});
