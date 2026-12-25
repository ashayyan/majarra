import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { EngineEvent } from '@majarra/shared';
import { FAKE_SCRIPTS, fakeRecallText, type EngineAdapter, type ServedTools } from '@majarra/core';
import {
  FAKE_SCRIPT_ENV,
  LIMITED_MODEL,
  MAX_SLOW_PAINT_MS,
  SLOW_PAINT_ENV,
  createE2eEngine,
  createE2ePaintDelay,
  isFakeScriptName,
  parseSlowPaintMs,
} from '../src/fake-script.js';
import type { LogEntry } from '../src/log.js';

let runs = 0;
async function play(engine: EngineAdapter, prompt: string, extra: { engine?: string; model?: string; lastEngine?: string; history?: { role: 'user' | 'assistant'; text: string }[] } = {}): Promise<EngineEvent[]> {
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

  it('team: each role plays its part, on the engine and model it was given', async () => {
    const engine = createE2eEngine({ [FAKE_SCRIPT_ENV]: 'team' });
    const turn = async (prompt: string, engineId = 'claude', model?: string) => text(await play(engine, prompt, { engine: engineId, ...(model !== undefined && { model }) }));
    expect(await turn('Turn the goal into a plan')).toMatch(/^The plan.*\(claude, its own model\)$/s);
    expect(await turn('Do the work. End with\n```majarra-ask')).toMatch(/```majarra-ask\n.*\n```$/s);
    expect(await turn('Sidekick answered your question.', 'codex', 'gpt-5-codex')).toMatch(/\(codex, gpt-5-codex\)$/);
    expect(await turn('Check the work against the goal')).toMatch(/^SEND BACK:\n/);
    expect(await turn('Check the work against the goal')).toMatch(/^The page is ready/);
    expect((await play(engine, 'Do the work', { engine: 'claude', model: LIMITED_MODEL })).at(-1)).toMatchObject({ code: 'RATE_LIMITED' });
  });

  it('rejects inherited object keys as script names', () => {
    expect(isFakeScriptName('plain')).toBe(true);
    expect(isFakeScriptName('toString')).toBe(false);
    expect(isFakeScriptName('__proto__')).toBe(false);
  });
});

describe('the tools script', () => {
  it("calls Majarra's own tools as the last message says, for its chat, and answers with what they said", async () => {
    const calls: unknown[] = [];
    const tools: ServedTools = {
      list: () => Promise.resolve([]),
      call: (name, args, _signal, context) => {
        calls.push([name, args, context?.threadId]);
        return Promise.resolve({ text: 'done', isError: false });
      },
    };
    const engine = createE2eEngine({ [FAKE_SCRIPT_ENV]: 'tools' }, undefined, tools);
    let answer = '';
    const prompt = 'Use your tools:\nboards__look {}\n\nUse your tools:\nboards__draw {"board":"Shop"}\nand no more';
    for await (const event of engine.start({ threadId: 't', runId: 'r', prompt }, new AbortController().signal)) {
      if (event.type === 'text_delta') answer += event.text;
    }
    expect(calls).toEqual([['boards__draw', { board: 'Shop' }, 't']]);
    expect(answer).toBe('boards__draw: done');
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

describe('the shipped build', () => {
  const bundle = async (e2e: boolean): Promise<string> => {
    const out = await build({
      entryPoints: [fileURLToPath(new URL('../src/main.ts', import.meta.url))],
      bundle: true,
      write: false,
      platform: 'node',
      format: 'cjs',
      external: ['electron'],
      define: { __MAJARRA_E2E__: JSON.stringify(e2e) },
      minifySyntax: true,
      logLevel: 'silent',
    });
    return out.outputFiles[0]?.text ?? '';
  };

  it('has no trace of any script', async () => {
    const words = ['teamPlay', 'goalPlay', 'visualsPlay', 'toolsPlay', 'Which colour is the page?', FAKE_SCRIPT_ENV];
    const [shipped, e2e] = await Promise.all([bundle(false), bundle(true)]);
    expect(words.filter((w) => shipped.includes(w))).toEqual([]);
    expect(words.filter((w) => e2e.includes(w))).toEqual(words);
  }, 60_000);
});
