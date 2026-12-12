import { expect, test } from '@playwright/test';
import { converse, replyText, type SeenEvent } from '../converse.js';
import { isE2eBuild, launchApp, type LaunchedApp } from '../launch-app.js';

// P1-Q2: FakeEngine E2E harness. The app runs the real main process, orchestrator, SQLite
// store and preload bridge; only the engine is scripted. MAJARRA_FAKE_SCRIPT picks the script
// in E2E builds (MAJARRA_E2E_BUILD=1). A shipped build must ignore it.
// The renderer has no chat view yet (P1-F1b), so replies are read where the renderer will read
// them: run.event pushes through window.majarra.onRunEvent, then thread.get.

const PLAIN_REPLY = 'أهلًا! أنا محرك تجريبي، وهذا ردّ قصير.';
const ARABIC_PROMPT = 'مرحبا، كيف الحال؟';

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

  test('MAJARRA_FAKE_SCRIPT=todo and clarify (P8-F2): the checklist and the question reach the chat, unanswered', async () => {
    launched = await launchApp({ fakeScript: 'todo' });
    const todo = await converse(launched.page, ARABIC_PROMPT);
    expectOrderedRun(todo.events);
    expect(todo.events.filter((e) => e.type === 'tool_call').map((e) => e.name)).toEqual(['TodoWrite', 'TodoWrite']);
    expect(todo.events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
    await launched.close();

    launched = await launchApp({ fakeScript: 'clarify' });
    const clarify = await converse(launched.page, ARABIC_PROMPT);
    expect(clarify.events.filter((e) => e.type === 'tool_call').map((e) => e.name)).toEqual(['AskUserQuestion']);
    expect(clarify.events.some((e) => e.type === 'approval_request')).toBe(false);
    expect(clarify.events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
    // Never answered for the person: their prompt is the only message of theirs.
    expect(clarify.messages.filter((m) => m.role === 'user')).toEqual([{ role: 'user', text: ARABIC_PROMPT }]);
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
