import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isE2eBuild, launchApp, type LaunchedApp } from '../launch-app.js';
import { say } from '../team.js';

// P1-Q1 (first half): the on-screen chat, end to end. A person types a prompt into the
// composer, the reply streams into the chat view (P1-F1b) from the real main process,
// orchestrator and SQLite store, and the run leaves one usage_event row. Only the engine is
// scripted: MAJARRA_FAKE_SCRIPT picks one of the 5 FakeEngine scripts (P1-Q2 harness).
// Second half (shell call -> approval card -> Deny blocks) is approval.spec.ts.

const PROMPT = 'Hello, I have a question about C:\\Users\\Public';
const DB_FILE_NAME = 'majarra.db';

// Strings the person sees, from apps/desktop/renderer/src/i18n/en.json.
const UI = {
  promptLabel: say('chatPromptLabel'),
  send: say('chatSend'),
  // P7-B1: while a reply runs, the composer's button queues the next message.
  queue: say('chatQueue'),
  // P7-B1: beside it, a note for the bot that works, read at its next step.
  steer: say('chatSteer'),
  steerNote: say('chatSteerNote'),
  writing: say('chatWriting'),
  done: say('chatReplyDone'),
  sendAgain: say('chatSendAgain'),
  waiting: say('runWaiting'),
  rateLimited: say('runErrRateLimited'),
  kept: say('runErrKept'),
  editOne: say('chatEditOne'),
  editing: say('chatEditing'),
} as const;

// Replies as FAKE_SCRIPTS (packages/core/src/engines/fake-engine.ts) stream them.
const REPLY = {
  plain: 'Hello! I am a test engine, and this is a short reply.',
  tool_call: 'I will look at the folder.I found 3 files.',
  slow: Array.from({ length: 20 }, () => 'word').join(' '),
  error: 'One moment…',
  approval: 'I need to run a command.',
} as const;

const APPROVED_ONLY_TEXT = 'The command ran.';

interface RunRow {
  id: string;
  status: string;
  error_code: string | null;
  engine: string;
}

interface UsageRow {
  run_id: string;
  engine: string;
  source: string;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
}

interface Stored {
  runs: RunRow[];
  usage: UsageRow[];
  messages: { role: string; text: string }[];
}

let launched: LaunchedApp | undefined;

test.beforeEach(() => {
  test.skip(!isE2eBuild(), 'dist/main.cjs is a shipped build; rebuild with MAJARRA_E2E_BUILD=1');
});

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
});

const composer = (page: Page) => page.getByRole('textbox', { name: UI.promptLabel, exact: true });
const sendButton = (page: Page) => page.getByRole('button', { name: UI.send, exact: true });
const queueButton = (page: Page) => page.getByRole('button', { name: UI.queue, exact: true });
const status = (page: Page) => page.locator('.chat-notice');
const userMessages = (page: Page) => page.locator('.chat-log .msg--user');
const botMessages = (page: Page) => page.locator('.chat-log .msg--assistant');
const streamingReply = (page: Page) => page.locator('.chat-log .msg--assistant[aria-busy="true"]');

/** Type the prompt the way a person does and send it with Enter. */
async function sendPrompt(page: Page, text: string): Promise<void> {
  const box = composer(page);
  await expect(box).toBeVisible();
  await box.fill(text);
  await box.press('Enter');
  await expect(userMessages(page).last()).toHaveText(text);
}

/**
 * Close the app (so SQLite has flushed and let go of the file), then read what the run left in
 * the temp profile's database. launched.close() removes the profile afterwards.
 */
async function readStore(app: LaunchedApp): Promise<Stored> {
  await app.app.close();
  const db = new DatabaseSync(path.join(app.profileDir, DB_FILE_NAME), { readOnly: true });
  try {
    const runs = db
      .prepare('SELECT id, status, error_code, engine FROM run ORDER BY started_at')
      .all() as unknown as RunRow[];
    const usage = db
      .prepare(
        `SELECT run_id, engine, source, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens
           FROM usage_event ORDER BY created_at`,
      )
      .all() as unknown as UsageRow[];
    const messages = db
      .prepare('SELECT role, text FROM message ORDER BY created_at, rowid')
      .all() as unknown as { role: string; text: string }[];
    return { runs, usage, messages };
  } finally {
    db.close();
  }
}

/** Record every distinct text the streaming reply shows, from the renderer's own DOM. */
async function watchStream(page: Page): Promise<void> {
  await page.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { __streamSeen: string[] }).__streamSeen = seen;
    new MutationObserver(() => {
      const live = document.querySelector('.chat-log .msg--assistant[aria-busy="true"]');
      const text = live?.textContent ?? '';
      if (text && seen.at(-1) !== text) seen.push(text);
    }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
  });
}

const streamSeen = (page: Page): Promise<string[]> =>
  page.evaluate(() => (window as unknown as { __streamSeen: string[] }).__streamSeen);

test('plain: a prompt typed in the composer gets a streamed reply on screen and one usage row', async () => {
  launched = await launchApp({ fakeScript: 'plain' });
  const { page } = launched;

  await sendPrompt(page, PROMPT);
  await expect(status(page)).toHaveText(UI.done);
  await expect(botMessages(page)).toHaveCount(1);
  await expect(botMessages(page).first()).toHaveText(REPLY.plain);
  await expect(streamingReply(page)).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
  // The new thread shows up in the sidebar list under the prompt as its title.
  await expect(page.getByTestId('thread-title').filter({ hasText: PROMPT })).toHaveCount(1);
  // The composer is empty and focused, ready for the next prompt.
  await expect(composer(page)).toHaveValue('');
  await expect(composer(page)).toBeFocused();

  const stored = await readStore(launched);
  expect(stored.runs).toHaveLength(1);
  expect(stored.runs[0]).toMatchObject({ status: 'done', error_code: null, engine: 'fake' });
  expect(stored.usage).toEqual([
    {
      run_id: stored.runs[0]?.id,
      engine: 'fake',
      source: 'result',
      input_tokens: 12,
      output_tokens: 9,
      cache_read_tokens: 0,
      cache_write_tokens: 0,
    },
  ]);
  expect(stored.messages).toEqual([
    { role: 'user', text: PROMPT },
    { role: 'assistant', text: REPLY.plain },
  ]);
});

test('a screenshot: the + menu says how, and the picture on the clipboard is pasted, read by main and sent', async () => {
  launched = await launchApp({ fakeScript: 'plain' });
  const { app, page } = launched;
  await expect(composer(page)).toBeVisible();
  // What Win+Shift+S leaves behind: a picture on the clipboard.
  await app.evaluate(async ({ clipboard, ClipboardItem, nativeImage }) => {
    const shot = nativeImage.createFromBitmap(Buffer.alloc(40 * 30 * 4, 200), { width: 40, height: 30 }).toPNG();
    await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(shot)], { type: 'image/png' }) })]);
  });
  await page.getByRole('button', { name: say('chatPlusMenu') }).click();
  await page.getByRole('menuitem', { name: say('composerShot') }).click();
  await expect(page.getByText(say('composerShotHow'))).toBeVisible();
  await expect(composer(page)).toBeFocused();
  await page.keyboard.press('Control+V');
  await expect(page.getByRole('list', { name: say('chatAttachedLabel') }).getByRole('listitem')).toHaveCount(1);
  await page.keyboard.type('What is in this picture?');
  await page.keyboard.press('Enter');
  await expect(userMessages(page).last()).toContainText('What is in this picture?');
  await expect(status(page)).toHaveText(UI.done);
  await expect(page.getByRole('alert')).toHaveCount(0);
  // The message main kept names the picture it was given.
  const stored = await readStore(launched);
  expect(stored.messages[0]?.text).toMatch(/\.png/);
});

test('slow: the reply grows on screen delta by delta, and Send is held (it queues) while it streams', async () => {
  launched = await launchApp({ fakeScript: 'slow' });
  const { page } = launched;
  await watchStream(page);

  await sendPrompt(page, PROMPT);
  await expect(streamingReply(page)).toBeVisible();
  await expect(status(page)).toHaveText(UI.writing);
  await expect(sendButton(page)).toHaveCount(0);
  await expect(queueButton(page)).toHaveAttribute('aria-disabled', 'true');

  await expect(status(page)).toHaveText(UI.done);
  await expect(botMessages(page).first()).toHaveText(REPLY.slow);

  // Several partial states were painted, each a longer prefix of the final reply.
  const seen = (await streamSeen(page)).map((s) => s.trim());
  expect(seen.length).toBeGreaterThanOrEqual(3);
  for (let i = 1; i < seen.length; i += 1) {
    expect(seen[i]?.length).toBeGreaterThan(seen[i - 1]?.length ?? 0);
  }
  for (const partial of seen) expect(REPLY.slow.startsWith(partial)).toBe(true);
  expect(seen[0]?.length).toBeLessThan(REPLY.slow.length);

  const stored = await readStore(launched);
  expect(stored.runs).toMatchObject([{ status: 'done' }]);
  // The slow script reports no usage, so no usage row is invented.
  expect(stored.usage).toEqual([]);
});

test('steer (P7-B1): a note written while the bot works is read at its next step, and the run goes on', async () => {
  launched = await launchApp({ fakeScript: 'steer' });
  const { page } = launched;
  const note = 'Use the 2025 figures';
  await sendPrompt(page, PROMPT);
  await expect(streamingReply(page)).toBeVisible();
  await composer(page).fill(note);
  await page.getByRole('button', { name: UI.steer, exact: true }).click();
  await expect(page.locator('.chat-log').getByText(UI.steerNote)).toBeVisible();
  await expect(composer(page)).toHaveValue('');

  await expect(status(page)).toHaveText(UI.done);
  await expect(botMessages(page).first()).toContainText(`"${note}"`);
  await expect(page.locator('.chat-log').getByText(UI.steerNote)).toBeVisible();

  const stored = await readStore(launched);
  // One run, not stopped; the note is the person's message beside it.
  expect(stored.runs).toMatchObject([{ status: 'done' }]);
  expect(stored.messages.filter((m) => m.role === 'user').map((m) => m.text)).toEqual([PROMPT, note]);
});

test('tool_call: text on both sides of a tool call joins into one reply; usage keeps cache tokens', async () => {
  launched = await launchApp({ fakeScript: 'tool_call' });
  const { page } = launched;

  await sendPrompt(page, PROMPT);
  await expect(status(page)).toHaveText(UI.done);
  await expect(botMessages(page)).toHaveCount(1);
  await expect(botMessages(page).first()).toHaveText(REPLY.tool_call);

  const stored = await readStore(launched);
  expect(stored.runs).toMatchObject([{ status: 'done' }]);
  expect(stored.usage).toMatchObject([
    { run_id: stored.runs[0]?.id, input_tokens: 40, output_tokens: 15, cache_read_tokens: 30, cache_write_tokens: 0 },
  ]);
});

test('error: a rate limit shows the alert, keeps the partial reply and writes no usage row', async () => {
  launched = await launchApp({ fakeScript: 'error' });
  const { page } = launched;

  await sendPrompt(page, PROMPT);
  // UX-6: Suhail says what stopped the bot and that its partial reply is kept.
  await expect(page.getByRole('alert')).toHaveText(`${UI.rateLimited}${UI.kept}${UI.sendAgain}`);
  await expect(botMessages(page).first()).toHaveText(REPLY.error);
  await expect(streamingReply(page)).toHaveCount(0);
  // The run is over: Send is live again once there is a new prompt.
  await composer(page).fill('once more');
  await expect(sendButton(page)).not.toHaveAttribute('aria-disabled', 'true');

  const stored = await readStore(launched);
  expect(stored.runs).toMatchObject([{ status: 'error', error_code: 'RATE_LIMITED' }]);
  expect(stored.usage).toEqual([]);
});

test('approval: the run stops at the approval gate; nothing past it streams and no usage is billed', async () => {
  launched = await launchApp({ fakeScript: 'approval' });
  const { page } = launched;

  await sendPrompt(page, PROMPT);
  await expect(streamingReply(page)).toHaveText(REPLY.approval);
  // UX-3: the run line says the bot is waiting on the card.
  await expect(status(page)).toHaveText(UI.waiting);
  // Far longer than the engine needs to run past the gate (the script's delays are 5 ms).
  await page.waitForTimeout(1_000);
  await expect(streamingReply(page)).toHaveText(REPLY.approval);
  await expect(queueButton(page)).toHaveAttribute('aria-disabled', 'true');

  const stored = await readStore(launched);
  expect(stored.usage).toEqual([]);
  expect(stored.messages.map((m) => m.text)).not.toContain(APPROVED_ONLY_TEXT);
});

test('fork: Edit on an earlier prompt goes on in a new chat; the first chat is kept as it was (P7-B1)', async () => {
  launched = await launchApp({ fakeScript: 'plain' });
  const { page } = launched;
  const FIRST = 'The first question';
  const SECOND = 'The second question';
  const EDITED = 'The second question, put more clearly';

  await sendPrompt(page, FIRST);
  await expect(status(page)).toHaveText(UI.done);
  await sendPrompt(page, SECOND);
  await expect(status(page)).toHaveText(UI.done);
  await expect(botMessages(page)).toHaveCount(2);

  const edits = page.getByRole('button', { name: UI.editOne, exact: true });
  await expect(edits).toHaveCount(2);
  await edits.nth(1).click();
  await expect(composer(page)).toHaveValue(SECOND);
  await expect(page.getByText(UI.editing, { exact: true })).toBeVisible();
  await sendPrompt(page, EDITED);
  await expect(status(page)).toHaveText(UI.done);

  // On screen: what came before the edited prompt, then the edit and its reply.
  await expect(userMessages(page)).toHaveText([FIRST, EDITED]);
  await expect(botMessages(page)).toHaveText([REPLY.plain, REPLY.plain]);
  await expect(page.getByText(UI.editing, { exact: true })).toHaveCount(0);
  // Both chats are in the list, under the first prompt as their title.
  await expect(page.getByTestId('thread-title').filter({ hasText: FIRST })).toHaveCount(2);

  await launched.app.close();
  const db = new DatabaseSync(path.join(launched.profileDir, DB_FILE_NAME), { readOnly: true });
  try {
    const rows = db
      .prepare('SELECT thread_id AS threadId, role, text, run_id AS runId FROM message ORDER BY rowid')
      .all() as unknown as { threadId: string; role: string; text: string; runId: string | null }[];
    const [source, copy] = [...new Set(rows.map((r) => r.threadId))];
    expect(rows.filter((r) => r.threadId === source).map((r) => r.text)).toEqual([FIRST, REPLY.plain, SECOND, REPLY.plain]);
    const forked = rows.filter((r) => r.threadId === copy);
    expect(forked.map((r) => r.text)).toEqual([FIRST, REPLY.plain, EDITED, REPLY.plain]);
    // The copied words carry no run of the first chat; only the new reply has a run.
    expect(forked.slice(0, 2).map((r) => r.runId)).toEqual([null, null]);
    const runs = db.prepare('SELECT thread_id AS threadId, status FROM run ORDER BY started_at').all() as unknown as {
      threadId: string;
      status: string;
    }[];
    expect(runs).toEqual([
      { threadId: source, status: 'done' },
      { threadId: source, status: 'done' },
      { threadId: copy, status: 'done' },
    ]);
  } finally {
    db.close();
  }
});
