import { describe, expect, it } from 'vitest';
import type { EngineEvent } from '@majarra/shared';
import { FAKE_SCRIPTS, fakeRecallText, type EngineAdapter } from '@majarra/core';
import {
  FAKE_SCRIPT_ENV,
  MAX_SLOW_PAINT_MS,
  SLOW_PAINT_ENV,
  createE2eEngine,
  createE2ePaintDelay,
  isFakeScriptName,
  parseSlowPaintMs,
} from '../src/fake-script.js';
import type { LogEntry } from '../src/log.js';

let runs = 0;
async function play(engine: EngineAdapter, prompt: string, extra: { engine?: string; lastEngine?: string; history?: { role: 'user' | 'assistant'; text: string }[] } = {}): Promise<EngineEvent[]> {
  const events: EngineEvent[] = [];
  const signal = new AbortController().signal;
  runs += 1;
  for await (const event of engine.start({ runId: `run-${runs}`, threadId: 'thread-1', prompt, ...extra }, signal)) {
    events.push(event);
  }
  return events;
}

const text = (events: EngineEvent[]): string =>
  events.map((e) => (e.type === 'text_delta' ? e.text : '')).join('');

describe('createE2eEngine (P1-Q2)', () => {
  it('names the variable the E2E harness sets', () => {
    expect(FAKE_SCRIPT_ENV).toBe('MAJARRA_FAKE_SCRIPT');
  });

  it('plays the selected script whatever the prompt says', async () => {
    const events = await play(createE2eEngine({ [FAKE_SCRIPT_ENV]: 'error' }), 'Hello, how are you?');
    expect(events.at(-1)).toMatchObject({ type: 'error', code: 'RATE_LIMITED' });
    expect(text(events)).toBe('One moment…');
  });

  it('overrides a prompt that names another script', async () => {
    const events = await play(createE2eEngine({ [FAKE_SCRIPT_ENV]: 'tool_call' }), 'plain');
    expect(events.some((e) => e.type === 'tool_call')).toBe(true);
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
  });

  it('leaves prompt selection alone when the variable is unset or empty', async () => {
    for (const env of [{}, { [FAKE_SCRIPT_ENV]: '' }]) {
      const events = await play(createE2eEngine(env), 'error');
      expect(events.at(-1)).toMatchObject({ type: 'error', code: 'RATE_LIMITED' });
    }
  });

  it('logs and falls back to prompt selection for an unknown name', async () => {
    const logged: LogEntry[] = [];
    const engine = createE2eEngine({ [FAKE_SCRIPT_ENV]: 'nope' }, (e) => logged.push(e));
    expect(logged).toEqual([expect.objectContaining({ event: 'fake-script-unknown' })]);
    const events = await play(engine, 'plain');
    expect(text(events)).toBe('Hello! I am a test engine, and this is a short reply.');
  });

  it('routes a plain chat to `fake` and a bot to the fake of its own engine, each with its own sessions (P3-Q1)', async () => {
    const engine = createE2eEngine({ [FAKE_SCRIPT_ENV]: 'recall' });
    expect(engine.id).toBe('fake');
    expect(engine.engineIdFor(undefined)).toBe('fake');
    expect(engine.engineIds()).toEqual(expect.arrayContaining(['fake', 'claude', 'codex', 'copilot', 'opencode', 'openai', 'anthropic']));
    const first = text(await play(engine, 'one', { engine: 'claude' }));
    expect(first).toBe(fakeRecallText([]));
    const history = [
      { role: 'user' as const, text: 'one' },
      { role: 'assistant' as const, text: first },
    ];
    // Codex has its own session: it starts from the history it is handed.
    expect(text(await play(engine, 'two', { engine: 'codex', lastEngine: 'claude', history }))).toBe(fakeRecallText(history));
    expect(Object.hasOwn(FAKE_SCRIPTS, 'recall')).toBe(true);
  });

  it('rejects inherited object keys as script names', () => {
    expect(isFakeScriptName('plain')).toBe(true);
    expect(isFakeScriptName('toString')).toBe(false);
    expect(isFakeScriptName('__proto__')).toBe(false);
  });
});

describe('seeded slow paint path (P1.5-Q1)', () => {
  it('names the variable the speed spec documents', () => {
    expect(SLOW_PAINT_ENV).toBe('MAJARRA_E2E_SLOW_PAINT_MS');
  });

  it('reads whole milliseconds and ignores anything else', () => {
    expect(parseSlowPaintMs({})).toBe(0);
    expect(parseSlowPaintMs({ [SLOW_PAINT_ENV]: '' })).toBe(0);
    expect(parseSlowPaintMs({ [SLOW_PAINT_ENV]: ' 300 ' })).toBe(300);
    expect(parseSlowPaintMs({ [SLOW_PAINT_ENV]: '-5' })).toBe(0);
    expect(parseSlowPaintMs({ [SLOW_PAINT_ENV]: '1.5' })).toBe(0);
    expect(parseSlowPaintMs({ [SLOW_PAINT_ENV]: '1e3' })).toBe(0);
    expect(parseSlowPaintMs({ [SLOW_PAINT_ENV]: '999999' })).toBe(MAX_SLOW_PAINT_MS);
  });

  it('gives no delay when none is seeded, and a logged sleep when one is', async () => {
    expect(createE2ePaintDelay({})).toBeUndefined();
    const logged: LogEntry[] = [];
    const delay = createE2ePaintDelay({ [SLOW_PAINT_ENV]: '30' }, (e) => logged.push(e));
    expect(logged).toEqual([{ event: 'e2e-slow-paint', ms: 30 }]);
    const start = performance.now();
    await delay?.();
    expect(performance.now() - start).toBeGreaterThanOrEqual(25);
  });
});
