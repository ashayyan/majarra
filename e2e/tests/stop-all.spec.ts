import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isE2eBuild, launchApp, type LaunchedApp } from '../launch-app.js';
import { say } from '../team.js';

// P1-B7: the kill switch, end to end through the real main process, orchestrator and store.
// The FakeEngine `slow` script streams 20 words 50 ms apart (about 1 s), so Stop all is
// triggered from inside the page as soon as the first words show, not after a Playwright
// round trip that a slow CI runner could stretch past the end of the reply.

const PROMPT = 'Write me a long paragraph';
const DB_FILE_NAME = 'majarra.db';
const SLOW_REPLY = Array.from({ length: 20 }, () => 'word').join(' ');

// Strings the person sees, from apps/desktop/renderer/src/i18n/en.json.
const UI = {
  promptLabel: say('chatPromptLabel'),
  stopAll: say('stopAll'),
  cancelled: say('chatCancelled'),
} as const;

let launched: LaunchedApp | undefined;

test.beforeEach(() => {
  test.skip(!isE2eBuild(), 'dist/main.cjs is a shipped build; rebuild with MAJARRA_E2E_BUILD=1');
});

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
});

/** Close the app so SQLite lets go of the file, then read the runs and messages it stored. */
async function readStore(app: LaunchedApp): Promise<{ runs: { status: string }[]; assistant: string[] }> {
  await app.app.close();
  const db = new DatabaseSync(path.join(app.profileDir, DB_FILE_NAME), { readOnly: true });
  try {
    const runs = db.prepare('SELECT status FROM run ORDER BY started_at').all() as unknown as { status: string }[];
    const assistant = (
      db.prepare("SELECT text FROM message WHERE role = 'assistant' ORDER BY rowid").all() as unknown as {
        text: string;
      }[]
    ).map((r) => r.text);
    return { runs, assistant };
  } finally {
    db.close();
  }
}

/** Click the title bar's Stop all button the moment a streaming reply first shows text. */
async function stopOnFirstWords(page: Page): Promise<void> {
  await page.evaluate(() => {
    const observer = new MutationObserver(() => {
      const live = document.querySelector('.chat-log .msg--assistant[aria-busy="true"]');
      if (!live?.textContent?.trim()) return;
      observer.disconnect();
      document.querySelector<HTMLButtonElement>('.title-bar .btn-stop')?.click();
    });
    observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
  });
}

test('Stop all during a streaming reply ends it as stopped, on screen and in the store', async () => {
  launched = await launchApp({ fakeScript: 'slow' });
  const { page } = launched;
  // Stop all is there only while something runs.
  await expect(page.locator('section.threads')).toHaveAttribute('aria-busy', 'false');
  await expect(page.getByRole('button', { name: UI.stopAll })).toHaveCount(0);
  await stopOnFirstWords(page);

  const box = page.getByRole('textbox', { name: UI.promptLabel, exact: true });
  await box.fill(PROMPT);
  await box.press('Enter');

  await expect(page.locator('.chat-notice')).toHaveText(UI.cancelled);
  await expect(page.locator('.chat-log .msg--assistant[aria-busy="true"]')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);

  const stored = await readStore(launched);
  expect(stored.runs).toEqual([{ status: 'cancelled' }]);
  // The words that streamed before the stop are kept; the rest never came.
  expect(stored.assistant).toHaveLength(1);
  const partial = stored.assistant[0] ?? '';
  expect(partial.length).toBeGreaterThan(0);
  expect(partial.trim().length).toBeLessThan(SLOW_REPLY.length);
  expect(SLOW_REPLY.startsWith(partial.trim())).toBe(true);
});

test('run.stopAll stops every running thread at once and each ends with a cancelled result', async () => {
  launched = await launchApp({ fakeScript: 'slow' });
  const seen = await launched.page.evaluate(async (prompt) => {
    interface Res<T> {
      ok: boolean;
      data: T;
      error?: { code: string };
    }
    interface Bridge {
      invoke(channel: string, payload: unknown): Promise<unknown>;
      onRunEvent(listener: (payload: unknown) => void): () => void;
    }
    const bridge = (window as unknown as { majarra: Bridge }).majarra;
    const call = async <T>(channel: string, payload: unknown): Promise<T> => {
      const res = (await bridge.invoke(channel, payload)) as Res<T>;
      if (!res.ok) throw new Error(`${channel} failed: ${res.error?.code ?? 'unknown'}`);
      return res.data;
    };
    const ids = [
      (await call<{ id: string }>('thread.create', { title: 'one' })).id,
      (await call<{ id: string }>('thread.create', { title: 'two' })).id,
    ];
    const last = new Map<string, { type: string; status?: string }>();
    const started = new Set<string>();
    let stopped: Promise<{ stopped: number }> | null = null;
    const ended = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('runs did not end within 10 s')), 10_000);
      const off = bridge.onRunEvent((raw) => {
        const { threadId, event } = raw as { threadId: string; event: { type: string; status?: string } };
        last.set(threadId, event);
        if (event.type === 'text_delta') started.add(threadId);
        // Both replies are streaming: pull the kill switch once.
        if (started.size === ids.length && stopped === null) stopped = call('run.stopAll', {});
        if (ids.every((id) => ['result', 'error'].includes(last.get(id)?.type ?? ''))) {
          clearTimeout(timer);
          off();
          resolve();
        }
      });
    });
    for (const threadId of ids) await call('thread.send', { threadId, text: prompt });
    await ended;
    return {
      stopped: await (stopped as Promise<{ stopped: number }> | null),
      ends: ids.map((id) => last.get(id)),
      again: await call<{ stopped: number }>('run.stopAll', {}),
      strict: await bridge.invoke('run.stopAll', { all: true }),
    };
  }, PROMPT);

  expect(seen.stopped).toEqual({ stopped: 2 });
  expect(seen.ends).toEqual([
    expect.objectContaining({ type: 'result', status: 'cancelled' }),
    expect.objectContaining({ type: 'result', status: 'cancelled' }),
  ]);
  expect(seen.again).toEqual({ stopped: 0 });
  expect(seen.strict).toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
});
