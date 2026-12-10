import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isE2eBuild, launchApp, type LaunchedApp } from '../launch-app.js';

// P1-Q1 (first half): the on-screen chat, end to end. A person types an Arabic prompt into the
// composer, the reply streams into the chat view (P1-F1b) from the real main process,
// orchestrator and SQLite store, and the run leaves one usage_event row. Only the engine is
// scripted: MAJARRA_FAKE_SCRIPT picks one of the 5 FakeEngine scripts (P1-Q2 harness).
// Second half (shell call -> approval card -> Deny blocks) waits on P1-B6 + P1-F2b; its test is
// written below and marked fixme until the card is wired.

const ARABIC_PROMPT = 'مرحبا، كيف الحال؟ عندي سؤال عن C:\\Users\\Public';
const DB_FILE_NAME = 'majarra.db';

// Strings the person sees, from apps/desktop/renderer/src/i18n/ar.json.
const AR = {
  promptLabel: 'رسالتك',
  send: 'أرسل',
  writing: 'البوت يكتب…',
  done: 'وصل الرد.',
  rateLimited: 'وصلت لحد الاستخدام في البرنامج. انتظر شوي وحاول مرة ثانية.',
  approvalDeny: 'ارفض',
} as const;

// Replies as FAKE_SCRIPTS (packages/core/src/engines/fake-engine.ts) stream them.
const REPLY = {
  plain: 'أهلًا! أنا محرك تجريبي، وهذا ردّ قصير.',
  tool_call: 'سأطّلع على المجلد.وجدت ٣ ملفات.',
  slow: Array.from({ length: 20 }, () => 'كلمة').join(' '),
  error: 'لحظة…',
  approval: 'أحتاج إلى تشغيل أمر.',
  approvalDenied: 'أحتاج إلى تشغيل أمر.لم يُنفَّذ الأمر.',
} as const;

const APPROVED_ONLY_TEXT = 'تم تنفيذ الأمر.';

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

const composer = (page: Page) => page.getByRole('textbox', { name: AR.promptLabel, exact: true });
const sendButton = (page: Page) => page.getByRole('button', { name: AR.send, exact: true });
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

test('plain: an Arabic prompt typed in the composer gets a streamed reply on screen and one usage row', async () => {
  launched = await launchApp({ fakeScript: 'plain' });
  const { page } = launched;

  await sendPrompt(page, ARABIC_PROMPT);
  await expect(status(page)).toHaveText(AR.done);
  await expect(botMessages(page)).toHaveCount(1);
  await expect(botMessages(page).first()).toHaveText(REPLY.plain);
  await expect(streamingReply(page)).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
  // The new thread shows up in the sidebar list under the prompt as its title.
  await expect(page.getByTestId('thread-title').filter({ hasText: ARABIC_PROMPT })).toHaveCount(1);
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
    { role: 'user', text: ARABIC_PROMPT },
    { role: 'assistant', text: REPLY.plain },
  ]);
});

test('slow: the reply grows on screen delta by delta, and Send is held while it streams', async () => {
  launched = await launchApp({ fakeScript: 'slow' });
  const { page } = launched;
  await watchStream(page);

  await sendPrompt(page, ARABIC_PROMPT);
  await expect(streamingReply(page)).toBeVisible();
  await expect(status(page)).toHaveText(AR.writing);
  await expect(sendButton(page)).toHaveAttribute('aria-disabled', 'true');

  await expect(status(page)).toHaveText(AR.done);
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

test('tool_call: text on both sides of a tool call joins into one reply; usage keeps cache tokens', async () => {
  launched = await launchApp({ fakeScript: 'tool_call' });
  const { page } = launched;

  await sendPrompt(page, ARABIC_PROMPT);
  await expect(status(page)).toHaveText(AR.done);
  await expect(botMessages(page)).toHaveCount(1);
  await expect(botMessages(page).first()).toHaveText(REPLY.tool_call);

  const stored = await readStore(launched);
  expect(stored.runs).toMatchObject([{ status: 'done' }]);
  expect(stored.usage).toMatchObject([
    { run_id: stored.runs[0]?.id, input_tokens: 40, output_tokens: 15, cache_read_tokens: 30, cache_write_tokens: 0 },
  ]);
});

test('error: a rate limit shows the Arabic alert, keeps the partial reply and writes no usage row', async () => {
  launched = await launchApp({ fakeScript: 'error' });
  const { page } = launched;

  await sendPrompt(page, ARABIC_PROMPT);
  await expect(page.getByRole('alert')).toHaveText(AR.rateLimited);
  await expect(botMessages(page).first()).toHaveText(REPLY.error);
  await expect(streamingReply(page)).toHaveCount(0);
  // The run is over: Send is live again once there is a new prompt.
  await composer(page).fill('مرة ثانية');
  await expect(sendButton(page)).not.toHaveAttribute('aria-disabled', 'true');

  const stored = await readStore(launched);
  expect(stored.runs).toMatchObject([{ status: 'error', error_code: 'RATE_LIMITED' }]);
  expect(stored.usage).toEqual([]);
});

test('approval: the run stops at the approval gate; nothing past it streams and no usage is billed', async () => {
  launched = await launchApp({ fakeScript: 'approval' });
  const { page } = launched;

  await sendPrompt(page, ARABIC_PROMPT);
  await expect(streamingReply(page)).toHaveText(REPLY.approval);
  await expect(status(page)).toHaveText(AR.writing);
  // Far longer than the engine needs to run past the gate (the script's delays are 5 ms).
  await page.waitForTimeout(1_000);
  await expect(streamingReply(page)).toHaveText(REPLY.approval);
  await expect(sendButton(page)).toHaveAttribute('aria-disabled', 'true');

  const stored = await readStore(launched);
  expect(stored.usage).toEqual([]);
  expect(stored.messages.map((m) => m.text)).not.toContain(APPROVED_ONLY_TEXT);
});

// P1-Q1 second half. Needs P1-B6 (approval.decide + PolicyEngine) and P1-F2b (card wired into
// the chat view). Remove fixme when both land.
test.fixme('approval: shell call -> approval card -> Deny blocks the command', async () => {
  launched = await launchApp({ fakeScript: 'approval' });
  const { page } = launched;

  await sendPrompt(page, ARABIC_PROMPT);
  const card = page.locator('.approval-card');
  await expect(card).toBeVisible();
  await expect(card.locator('.approval-tool')).toHaveText('shell');
  await expect(card.locator('.approval-command')).toHaveText('dir');
  // P1-F2b ignores keys for ~300 ms after mount; a click is what a person does.
  await card.getByRole('button', { name: AR.approvalDeny, exact: true }).click();

  await expect(status(page)).toHaveText(AR.done);
  await expect(botMessages(page).last()).toHaveText(REPLY.approvalDenied);

  const stored = await readStore(launched);
  expect(stored.runs).toMatchObject([{ status: 'done' }]);
  expect(stored.messages.map((m) => m.text)).not.toContain(APPROVED_ONLY_TEXT);
  expect(stored.usage).toEqual([]);
});
