/** How full each engine says its context is, from recorded lines, and the output of a running command. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { OpenAiCompatEngine } from '../../src/engines/api/openai-compat.js';
import { ClaudeStreamMapper } from '../../src/engines/claude/stream-mapper.js';
import { DevinEngine } from '../../src/engines/devin/devin-engine.js';
import type { EngineAdapter, EngineContextReading } from '../../src/engines/types.js';
import { closeFakeAcpEngines, fakeAcpEngine } from '../acp/fake-acp.js';
import { fakeFetch } from '../api/recorded.js';
import { closeReplayAdapters, replayAdapter } from '../claude/replay.js';
import { closeFakeCodex, fakeCodex } from '../codex/harness.js';
import { collect } from '../contract/engine-contract.js';
import { fakeDevin, KEY } from '../devin/devin-recorded.js';

afterEach(async () => {
  await Promise.all([closeFakeAcpEngines(), closeReplayAdapters(), closeFakeCodex()]);
});

async function readings(engine: EngineAdapter, prompt: string, threadId = 't'): Promise<EngineContextReading[]> {
  const read: EngineContextReading[] = [];
  await collect(engine, prompt, { threadId, onContext: (r) => read.push(r) });
  return read;
}

describe('claude', () => {
  const lines = (name: string): string[] =>
    readFileSync(fileURLToPath(new URL(`../fixtures/claude/${name}`, import.meta.url)), 'utf8')
      .split('\n')
      .filter((l) => l.trim() !== '');
  const said = (all: readonly string[], options = {}): EngineContextReading[] => {
    const mapper = new ClaudeStreamMapper(options);
    return all.flatMap((l) => mapper.map(l).context ?? []);
  };
  const boundary = JSON.stringify({ type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: 'auto', pre_tokens: 180000 } });
  const [first, second] = [4178, 4339];

  it("is the last call's tokens, not the turn's total, with the window the result names", () => {
    expect(said(lines('tool-call.jsonl'))).toEqual([
      { usedTokens: first, windowTokens: null },
      { usedTokens: second, windowTokens: null },
      { usedTokens: second, windowTokens: 1_000_000 },
    ]);
  });

  it('keeps the window it heard for the next turn of the same process', () => {
    expect(said(lines('tool-call.jsonl').slice(0, 2), { contextWindow: 1_000_000 })).toEqual([{ usedTokens: first, windowTokens: 1_000_000 }]);
  });

  it("does not take a helper's calls for the chat's", () => {
    const helper = JSON.stringify({ ...(JSON.parse(lines('tool-call.jsonl')[1] ?? '') as object), parent_tool_use_id: 'toolu_1' });
    expect(said([helper])).toEqual([]);
  });

  it('says once that the chat was summed up, with the first size after it', () => {
    const [init = '', one = '', , , two = '', end = ''] = lines('tool-call.jsonl');
    expect(said([init, one, boundary, two, end])).toEqual([
      { usedTokens: first, windowTokens: null },
      { usedTokens: second, windowTokens: null, compacted: true },
      { usedTokens: second, windowTokens: 1_000_000 },
    ]);
  });

  it('reaches the caller, and the window is there from the first call of the second turn', async () => {
    const engine = replayAdapter();
    expect((await readings(engine, 'tool_call')).at(-1)).toEqual({ usedTokens: second, windowTokens: 1_000_000 });
    expect((await readings(engine, 'tool_call'))[0]).toEqual({ usedTokens: first, windowTokens: 1_000_000 });
  });
});

describe('codex', () => {
  it('is the last call, never the thread total, with its window', async () => {
    const { engine } = fakeCodex();
    await readings(engine, 'tool_call');
    const read = await readings(engine, 'tool_call');
    expect(read[0]).toEqual({ usedTokens: 115, windowTokens: 258_400 });
  });

  it('says once that Codex summed the thread up', async () => {
    const read = await readings(fakeCodex().engine, 'compacts');
    expect(read[0]).toEqual({ usedTokens: 200_100, windowTokens: 258_400 });
    expect(read.slice(1).map((r) => r.compacted)).toEqual([true]);
  });

  it("passes a running command's output on, in order, after its tool call", async () => {
    const seen: string[] = [];
    let call = '';
    await collect(fakeCodex().engine, 'tool_call', {
      onEvent: (e) => void (e.type === 'tool_call' && ((call = e.toolCallId), seen.push('call'))),
      onToolOutput: (id, chunk) => seen.push(id === call ? chunk : `wrong call ${id}`),
    });
    expect(seen).toEqual(['call', 'a.', 'txt\n']);
  });
});

it('acp: what the agent says of its session, and nothing when it gives a cost only', async () => {
  const engine = fakeAcpEngine();
  expect(await readings(engine, 'costed')).toEqual([{ usedTokens: 1000, windowTokens: 200_000 }]);
  expect(await readings(engine, 'lenient')).toEqual([]);
});

describe('an API model', () => {
  const engine = (): OpenAiCompatEngine =>
    new OpenAiCompatEngine({
      id: 'openai',
      provider: { id: 'openai', baseUrl: 'https://api.openai.com/v1', place: 'cloud', apiKey: async () => 'sk-test', defaultModel: 'gpt-5.5', billing: 'list_price' },
      fetch: fakeFetch('openai'),
      tools: { list: async () => [{ name: 'mcp__files__read', description: 'Read', inputSchema: { type: 'object' } }], call: async () => ({ text: 'x', isError: false }) },
    });

  it("is the last round's tokens, with no window", async () => {
    const read: EngineContextReading[] = [];
    const events = await collect(engine(), 'tool_call', { onContext: (r) => read.push(r) });
    const used = events.flatMap((e) => (e.type === 'usage' ? [e.inputTokens + e.outputTokens + (e.cacheReadTokens ?? 0) + (e.cacheWriteTokens ?? 0)] : []));
    expect(used.length).toBeGreaterThan(1);
    expect(read).toEqual(used.map((usedTokens) => ({ usedTokens, windowTokens: null })));
  });

  it('says so when a chat grew too long and starts over from its summary', async () => {
    const e = engine();
    expect((await readings(e, `plain ${'x'.repeat(400_001)}`))[0]).not.toHaveProperty('compacted');
    expect((await readings(e, 'plain'))[0]).toMatchObject({ compacted: true });
    expect((await readings(e, 'plain'))[0]).not.toHaveProperty('compacted');
  });
});

it('devin says nothing of it', async () => {
  const engine = new DevinEngine({
    apiKey: async () => KEY,
    fetch: fakeDevin({ states: [{ status: 'running', status_detail: 'working', say: ['Hi.'] }, { status: 'running', status_detail: 'waiting_for_user' }] }).fetch,
    sleep: () => new Promise((r) => setImmediate(r)),
  });
  expect(await readings(engine, 'plain')).toEqual([]);
});
