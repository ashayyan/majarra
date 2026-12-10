import { expect, test, type Page } from '@playwright/test';
import { isE2eBuild, launchApp, type LaunchedApp } from '../launch-app.js';

// P1-Q2: FakeEngine E2E harness. The app runs the real main process, orchestrator, SQLite
// store and preload bridge; only the engine is scripted. MAJARRA_FAKE_SCRIPT picks the script
// in E2E builds (MAJARRA_E2E_BUILD=1). A shipped build must ignore it.
// The renderer has no chat view yet (P1-F1b), so replies are read where the renderer will read
// them: run.event pushes through window.majarra.onRunEvent, then thread.get.

const PLAIN_REPLY = 'أهلًا! أنا محرك تجريبي، وهذا ردّ قصير.';
const ARABIC_PROMPT = 'مرحبا، كيف الحال؟';

interface SeenEvent {
  type: string;
  seq: number;
  runId: string;
  text?: string;
  status?: string;
  code?: string;
  inputTokens?: number;
  outputTokens?: number;
}

interface Conversation {
  events: SeenEvent[];
  messages: { role: string; text: string }[];
}

/** Create a thread, send one prompt and collect its run.event pushes until the run ends. */
async function converse(page: Page, prompt: string): Promise<Conversation> {
  return page.evaluate(async (text) => {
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

    const thread = await call<{ id: string }>('thread.create', { title: 'P1-Q2 smoke' });
    const events: SeenEvent[] = [];
    // Subscribe before sending, so the first event cannot slip past.
    const ended = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('run did not end within 10 s')), 10_000);
      const off = bridge.onRunEvent((raw) => {
        const payload = raw as { threadId: string; event: SeenEvent };
        if (payload.threadId !== thread.id) return;
        events.push(payload.event);
        if (payload.event.type === 'result' || payload.event.type === 'error') {
          clearTimeout(timer);
          off();
          resolve();
        }
      });
    });
    await call('thread.send', { threadId: thread.id, text });
    await ended;
    const detail = await call<{ messages: { role: string; text: string }[] }>('thread.get', { threadId: thread.id });
    return { events, messages: detail.messages.map(({ role, text: t }) => ({ role, text: t })) };
  }, prompt);
}

const replyText = (events: SeenEvent[]): string =>
  events.map((e) => (e.type === 'text_delta' ? (e.text ?? '') : '')).join('');

function expectOrderedRun(events: SeenEvent[]): void {
  expect(events.length).toBeGreaterThan(0);
  expect(events.map((e) => e.seq)).toEqual(events.map((_, i) => i));
  expect(new Set(events.map((e) => e.runId)).size).toBe(1);
}

let launched: LaunchedApp | undefined;

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
});

test.describe('E2E build', () => {
  test.beforeEach(() => {
    test.skip(!isE2eBuild(), 'dist/main.cjs is a shipped build; rebuild with MAJARRA_E2E_BUILD=1');
  });

  test('MAJARRA_FAKE_SCRIPT=plain: an Arabic prompt gets the scripted plain reply, streamed and stored', async () => {
    launched = await launchApp({ fakeScript: 'plain' });
    const { events, messages } = await converse(launched.page, ARABIC_PROMPT);

    expectOrderedRun(events);
    expect(events.map((e) => e.type)).toEqual(['text_delta', 'text_delta', 'usage', 'result']);
    expect(replyText(events)).toBe(PLAIN_REPLY);
    expect(events[2]).toMatchObject({ inputTokens: 12, outputTokens: 9 });
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
    expect(messages).toEqual([
      { role: 'user', text: ARABIC_PROMPT },
      { role: 'assistant', text: PLAIN_REPLY },
    ]);
  });

  test('the variable wins over a prompt that names another script', async () => {
    launched = await launchApp({ fakeScript: 'error' });
    const { events, messages } = await converse(launched.page, 'plain');

    expectOrderedRun(events);
    expect(events.at(-1)).toMatchObject({ type: 'error', code: 'RATE_LIMITED' });
    expect(messages.at(-1)).toEqual({ role: 'assistant', text: 'لحظة…' });
  });

  test('an unknown script name falls back to prompt selection', async () => {
    launched = await launchApp({ fakeScript: 'no-such-script' });
    const { events } = await converse(launched.page, ARABIC_PROMPT);

    expect(replyText(events)).toBe(PLAIN_REPLY);
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
  });
});

test.describe('shipped build', () => {
  test.beforeEach(() => {
    test.skip(isE2eBuild(), 'dist/main.cjs is an E2E build');
  });

  test('ignores MAJARRA_FAKE_SCRIPT', async () => {
    launched = await launchApp({ fakeScript: 'error' });
    const { events } = await converse(launched.page, ARABIC_PROMPT);

    // Since P1-B6b the shipped build runs the user's own Claude Code, never a FakeEngine script.
    // CI has no Claude CLI, so the run ends with a clean engine error; either way no script plays.
    expectOrderedRun(events);
    expect(replyText(events)).not.toContain('لحظة…');
    expect(replyText(events)).not.toContain(PLAIN_REPLY);
    expect(events.at(-1)?.code).not.toBe('RATE_LIMITED');
    expect(['result', 'error']).toContain(events.at(-1)?.type);
  });
});
