import type { EngineEvent } from '@majarra/shared';
import { describe, expect, it } from 'vitest';
import {
  API_TOOL_RESULT_MAX,
  OpenAiCompatEngine,
  readUsage,
  wireToolNames,
  type ApiProvider,
} from '../../src/engines/api/openai-compat.js';
import { providerEndpoint, providerUrlProblem } from '../../src/engines/api/provider-url.js';
import { readSse, SseLineTooLongError } from '../../src/engines/api/sse.js';
import { collect } from '../contract/engine-contract.js';
import { fakeFetch, fakeTools, sse, type FakeFetchLog, type Flavor } from './recorded.js';

const OPENAI: ApiProvider = {
  id: 'openai',
  baseUrl: 'https://api.openai.com/v1',
  place: 'cloud',
  apiKey: async () => 'sk-test',
  defaultModel: 'gpt-4.1-mini',
  billing: 'list_price',
};
const OLLAMA: ApiProvider = { id: 'ollama', baseUrl: 'http://127.0.0.1:11434/v1', place: 'local', defaultModel: 'qwen3:8b', billing: 'free' };

function engine(
  flavor: Flavor = 'openai',
  extra: { provider?: Partial<ApiProvider>; log?: FakeFetchLog[]; calls?: { name: string; args: unknown }[]; reply?: NonNullable<Parameters<typeof fakeFetch>[1]>['reply']; maxToolSteps?: number; fetch?: typeof fetch } = {},
): OpenAiCompatEngine {
  const base = flavor === 'ollama' ? OLLAMA : { ...OPENAI, id: flavor };
  return new OpenAiCompatEngine({
    id: `api-${flavor}`,
    provider: { ...base, ...extra.provider },
    tools: fakeTools(extra.calls),
    fetch: extra.fetch ?? fakeFetch(flavor, { ...(extra.log && { log: extra.log }), ...(extra.reply && { reply: extra.reply }) }),
    ...(extra.maxToolSteps !== undefined && { maxToolSteps: extra.maxToolSteps }),
  });
}

const approveAll = (e: OpenAiCompatEngine) => async (event: EngineEvent): Promise<void> => {
  if (event.type === 'approval_request') await e.send(event.runId, { type: 'approval_decision', approvalId: event.approvalId, decision: 'approve' });
};

async function* bytes(parts: readonly string[]): AsyncGenerator<Uint8Array> {
  const enc = new TextEncoder();
  for (const p of parts) yield enc.encode(p);
}
async function all(gen: AsyncIterable<string>): Promise<string[]> {
  const out: string[] = [];
  for await (const x of gen) out.push(x);
  return out;
}

describe('providerUrlProblem', () => {
  it('takes public https addresses for a cloud provider', () => {
    expect(providerUrlProblem('https://api.openai.com/v1', 'cloud')).toBeNull();
    expect(providerUrlProblem('https://api.deepseek.com', 'cloud')).toBeNull();
    expect(providerUrlProblem('https://localhost./v1', 'cloud')).toBe('is not a public address');
  });
  it.each([
    ['http://api.openai.com/v1', 'is not an https address'],
    ['https://user:pw@api.openai.com/v1', 'has a user name in it'],
    ['https://api.openai.com/v1?x=1', 'has a query or fragment in it'],
    ['https://10.0.0.5/v1', 'points to a private address'],
    ['https://192.168.1.2/v1', 'points to a private address'],
    ['https://127.0.0.1:11434/v1', 'points to a private address'],
    ['https://llm.intranet/v1', 'is not a public address'],
    ['https://gpu-box/v1', 'is not a public address'],
    ['not a url', 'is not an address'],
  ])('refuses %s for a cloud provider', (url, why) => {
    expect(providerUrlProblem(url, 'cloud')).toBe(why);
  });
  it('takes only this PC for a local provider', () => {
    expect(providerUrlProblem('http://127.0.0.1:11434/v1', 'local')).toBeNull();
    expect(providerUrlProblem('http://localhost:1234/v1', 'local')).toBeNull();
    expect(providerUrlProblem('http://[::1]:11434/v1', 'local')).toBeNull();
    expect(providerUrlProblem('http://192.168.1.20:11434/v1', 'local')).toBe('is not on this PC');
    expect(providerUrlProblem('http://ollama.lan:11434/v1', 'local')).toBe('is not on this PC');
    expect(providerUrlProblem('file:///etc/passwd', 'local')).toBe('is not an http address');
  });
  it('joins paths with one slash', () => {
    expect(providerEndpoint('https://api.openai.com/v1/', '/chat/completions')).toBe('https://api.openai.com/v1/chat/completions');
  });
});

describe('readSse', () => {
  it('joins split chunks, skips comments and other fields, takes CRLF and multi-line data', async () => {
    const out = await all(readSse(bytes([': keep-alive\r\n', 'event: x\r\nda', 'ta: {"a":1}\r\n\r\n', 'data: one\ndata: two\n\n', 'data:[DONE]'])));
    expect(out).toEqual(['{"a":1}', 'one\ntwo', '[DONE]']);
  });
  it('stops a line that never ends', async () => {
    await expect(all(readSse(bytes(['data: ', 'x'.repeat(50), 'y'.repeat(50)]), 64))).rejects.toBeInstanceOf(SseLineTooLongError);
  });
});

describe('readUsage and wireToolNames', () => {
  it('reads OpenAI and DeepSeek cache counts, never more than the prompt', () => {
    expect(readUsage({ prompt_tokens: 100, completion_tokens: 5, prompt_tokens_details: { cached_tokens: 64 } })).toEqual({ input: 36, output: 5, cacheRead: 64, cacheWrite: 0 });
    expect(readUsage({ prompt_tokens: 100, completion_tokens: 5, prompt_cache_hit_tokens: 30 })).toEqual({ input: 70, output: 5, cacheRead: 30, cacheWrite: 0 });
    expect(readUsage({ prompt_tokens: 10, completion_tokens: 1, prompt_cache_hit_tokens: 99 })).toEqual({ input: 0, output: 1, cacheRead: 10, cacheWrite: 0 });
    expect(readUsage({ prompt_tokens: -3, completion_tokens: 'x' })).toEqual({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
    expect(readUsage(null)).toBeNull();
  });
  it('makes function names the APIs accept and keeps them apart', () => {
    const names = wireToolNames(['gmail__search', 'a.b/c', 'a_b_c', 'x'.repeat(80)]);
    expect(names.map((n) => n.wire)).toEqual(['gmail__search', 'a_b_c', 'a_b_c_2', 'x'.repeat(60)]);
    expect(names[0]).toEqual({ wire: 'gmail__search', bridge: 'gmail__search', full: 'mcp__majarra__gmail__search' });
    for (const n of names) expect(n.wire).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
  });
});

describe('OpenAiCompatEngine', () => {
  it('sends a team role effort as reasoning_effort where the provider has it, and nothing elsewhere', async () => {
    const log: FakeFetchLog[] = [];
    await collect(engine('openai', { log }), 'plain', { effort: 'high' });
    expect(log[0]?.body).toMatchObject({ reasoning_effort: 'high' });
    const plain: FakeFetchLog[] = [];
    await collect(engine('openai', { log: plain }), 'plain');
    expect(plain[0]?.body).not.toHaveProperty('reasoning_effort');
    const local: FakeFetchLog[] = [];
    await collect(engine('ollama', { log: local }), 'plain', { effort: 'high' });
    expect(local[0]?.body).not.toHaveProperty('reasoning_effort');
  });

  it('sends the key only as a bearer header to the provider, with no redirects, and streams usage', async () => {
    const log: FakeFetchLog[] = [];
    const events = await collect(engine('openai', { log }), 'plain');
    expect(log).toHaveLength(1);
    expect(log[0]?.url).toBe('https://api.openai.com/v1/chat/completions');
    expect(log[0]?.headers['authorization']).toBe('Bearer sk-test');
    expect(log[0]?.redirect).toBe('error');
    expect(log[0]?.body).toMatchObject({ model: 'gpt-4.1-mini', stream: true, stream_options: { include_usage: true } });
    expect(JSON.stringify(events)).not.toContain('sk-test');
    expect(events.filter((e) => e.type === 'text_delta').map((e) => (e as { text: string }).text).join('')).toBe('Hello! This is a short reply.');
    const usage = events.find((e) => e.type === 'usage');
    // 24 input at $0.40/M and 9 output at $1.60/M, a list price: an estimate.
    expect(usage).toMatchObject({ inputTokens: 24, outputTokens: 9, costUsd: 0.000024, costEstimated: true, model: 'gpt-4.1-mini-2025-04-14' });
  });

  it('counts cached input apart (OpenAI and DeepSeek) and prices it as a cache read', async () => {
    for (const flavor of ['openai', 'deepseek'] as const) {
      const e = engine(flavor, { provider: { defaultModel: flavor === 'openai' ? 'gpt-4.1-mini' : 'deepseek-chat' } });
      const events = await collect(e, 'tool_call');
      const second = events.filter((x) => x.type === 'usage')[1];
      expect(second).toMatchObject({ inputTokens: 26, outputTokens: 7, cacheReadTokens: 64, costEstimated: true });
    }
  });

  it('a local model costs nothing, and sends no key', async () => {
    const log: FakeFetchLog[] = [];
    const events = await collect(engine('ollama', { log }), 'plain');
    expect(log[0]?.url).toBe('http://127.0.0.1:11434/v1/chat/completions');
    expect(log[0]?.headers['authorization']).toBeUndefined();
    expect(events.find((e) => e.type === 'usage')).toMatchObject({ inputTokens: 24, outputTokens: 9, costUsd: 0 });
    expect(events.find((e) => e.type === 'usage')).not.toHaveProperty('costEstimated');
  });

  it('an unknown model has no cost rather than a wrong one; a model the run asked for wins', async () => {
    const events = await collect(engine('openai'), 'plain', { model: 'my-finetune' });
    expect(events.find((e) => e.type === 'usage')).toMatchObject({ model: 'my-finetune' });
    const usage = events.find((e) => e.type === 'usage');
    expect(usage).not.toHaveProperty('costUsd');
  });

  it('does not show DeepSeek reasoning as reply text', async () => {
    const events = await collect(engine('deepseek', { provider: { defaultModel: 'deepseek-chat' } }), 'plain');
    expect(JSON.stringify(events)).not.toContain('Say hello');
  });

  it('runs an approved tool through the bridge, by its bridge name, for this thread, and sends the result back', async () => {
    const log: FakeFetchLog[] = [];
    const calls: { name: string; args: unknown }[] = [];
    const results: [string, string][] = [];
    const e = engine('openai', { log, calls });
    const events: EngineEvent[] = [];
    for await (const ev of e.start({ runId: 'r-tool', threadId: 't-tool', prompt: 'approval', onToolResult: (id, s) => results.push([id, s]) }, new AbortController().signal)) {
      events.push(ev);
      await approveAll(e)(ev);
    }
    const call = events.find((x) => x.type === 'tool_call');
    expect(call).toMatchObject({ name: 'mcp__majarra__documents__write', input: { name: 'note.md', text: 'hi' } });
    expect(events.find((x) => x.type === 'approval_request')).toMatchObject({ tool: 'mcp__majarra__documents__write', toolCallId: 'call_save', risk: 'medium' });
    expect(calls).toEqual([{ name: 'documents__write', args: { name: 'note.md', text: 'hi' } }]);
    expect(results).toEqual([['call_save', 'done']]);
    expect(log[0]?.body.tools).toEqual([
      expect.objectContaining({ type: 'function', function: expect.objectContaining({ name: 'documents__write' }) }),
    ]);
    const sent = log[1]?.body.messages ?? [];
    expect(sent.at(-2)).toMatchObject({ role: 'assistant', tool_calls: [{ id: 'call_save', function: { name: 'documents__write' } }] });
    expect(sent.at(-1)).toEqual({ role: 'tool', tool_call_id: 'call_save', content: 'Saved note.md' });
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
  });

  it('a denied step never reaches the bridge, and the model hears that it was declined', async () => {
    const log: FakeFetchLog[] = [];
    const calls: { name: string; args: unknown }[] = [];
    const e = engine('openai', { log, calls });
    const events = await collect(e, 'approval', {
      onEvent: async (ev) => {
        if (ev.type === 'approval_request') await e.send(ev.runId, { type: 'approval_decision', approvalId: ev.approvalId, decision: 'deny' });
      },
    });
    expect(calls).toEqual([]);
    expect(log[1]?.body.messages.at(-1)?.content).toMatch(/^The person declined this step/);
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
  });

  it('cuts a long tool result before the model sees it', async () => {
    const log: FakeFetchLog[] = [];
    const e = new OpenAiCompatEngine({
      id: 'api-openai',
      provider: OPENAI,
      tools: { ...fakeTools(), call: async () => ({ text: 'x'.repeat(API_TOOL_RESULT_MAX + 500), isError: false }) },
      fetch: fakeFetch('openai', { log }),
    });
    await collect(e, 'approval', { onEvent: approveAll(e) });
    expect(log[1]?.body.messages.at(-1)?.content?.length).toBe(API_TOOL_RESULT_MAX + 1);
  });

  it('gives a board tool\'s answer whole: a diagram must go back whole to be changed', async () => {
    const log: FakeFetchLog[] = [];
    const long = 'x'.repeat(API_TOOL_RESULT_MAX + 500);
    const boards = new OpenAiCompatEngine({
      id: 'api-openai',
      provider: OPENAI,
      tools: { list: async () => [{ name: 'boards__look', description: '', inputSchema: { type: 'object' } }], call: async () => ({ text: long, isError: false }) },
      fetch: fakeFetch('openai', { log, reply: (body) => ({ lines: sse('openai', body.messages.at(-1)?.role === 'tool' ? [{ content: 'ok' }] : [{ toolCalls: [{ index: 0, id: 'c1', name: 'boards__look', args: '{}' }] }, { finish: 'tool_calls' }]) }) }),
    });
    await collect(boards, 'x', { onEvent: approveAll(boards) });
    expect(log[1]?.body.messages.at(-1)?.content).toBe(long);
  });

  it('pressing the same key again and again is work, not a loop', async () => {
    const pressed: unknown[] = [];
    let n = 0;
    const e: OpenAiCompatEngine = new OpenAiCompatEngine({
      id: 'api-openai',
      provider: OPENAI,
      tools: { list: async () => [{ name: 'web_browser__press', description: '', inputSchema: { type: 'object' } }], call: async (_name, args) => (pressed.push(args), { text: 'Pressed.', isError: false }) },
      fetch: fakeFetch('openai', { reply: () => ({ lines: sse('openai', n++ < 8 ? [{ toolCalls: [{ index: 0, id: `c${n}`, name: 'web_browser__press', args: '{"key":"Tab"}' }] }, { finish: 'tool_calls' }] : [{ content: 'ok' }]) }) }),
    });
    await collect(e, 'x', { onEvent: approveAll(e) });
    expect(pressed).toHaveLength(8);
  });

  it('says a picture from a tool did not reach a model that takes words only, and never sends its data (P4-B4)', async () => {
    const log: FakeFetchLog[] = [];
    const e = new OpenAiCompatEngine({
      id: 'api-openai',
      provider: { ...OPENAI, defaultModel: 'gpt-3.5-turbo' },
      tools: { ...fakeTools(), call: async () => ({ text: 'A picture of the window.', isError: false, image: { data: 'iVBORpicturedata', mimeType: 'image/png' as const } }) },
      fetch: fakeFetch('openai', { log }),
    });
    await collect(e, 'approval', { onEvent: approveAll(e) });
    const sent = log[1]?.body.messages.at(-1)?.content ?? '';
    expect(sent).toContain('A picture of the window.');
    expect(sent).toMatch(/picture.*not.*this model/i);
    expect(JSON.stringify(log)).not.toContain('iVBORpicturedata');
  });

  it('bad arguments and unknown tools run nothing and ask nothing; the model hears why', async () => {
    const log: FakeFetchLog[] = [];
    const calls: { name: string; args: unknown }[] = [];
    let step = 0;
    const e = engine('openai', {
      log,
      calls,
      reply: () =>
        step++ === 0
          ? { lines: sse('openai', [{ toolCalls: [{ index: 0, id: 'c1', name: 'documents__write', args: '{oops' }, { index: 1, id: 'c2', name: 'shell', args: '{"command":"del"}' }] }, { finish: 'tool_calls' }]) }
          : { lines: sse('openai', [{ content: 'ok' }]) },
    });
    const events = await collect(e, 'x');
    expect(events.some((x) => x.type === 'approval_request')).toBe(false);
    expect(calls).toEqual([]);
    expect(events.filter((x) => x.type === 'tool_call').map((x) => (x as { name: string }).name)).toEqual(['mcp__majarra__documents__write', 'shell']);
    expect(log[1]?.body.messages.slice(-2).map((m) => m.content)).toEqual([
      'Error: the arguments were not a JSON object.',
      'Error: there is no tool named shell.',
    ]);
  });

  it('a body that stops before the finish reason or [DONE] is cut off, after text or a half tool call', async () => {
    const text = sse('openai', [{ content: 'Here are the three steps:' }]).slice(0, 2);
    const afterText = await collect(engine('openai', { reply: () => ({ lines: text }) }), 'x');
    expect(afterText.at(-1)).toMatchObject({ type: 'error', code: 'INVALID_OUTPUT', retryable: true });
    const calls: { name: string; args: unknown }[] = [];
    const half = sse('openai', [{ toolCalls: [{ index: 0, id: 'c1', name: 'documents__write', args: '{"name":"a' }] }]).slice(0, 2);
    const afterCall = await collect(engine('openai', { calls, reply: () => ({ lines: half }) }), 'x');
    expect(afterCall.some((e) => e.type === 'approval_request' || e.type === 'tool_call')).toBe(false);
    expect(afterCall.at(-1)).toMatchObject({ type: 'error', code: 'INVALID_OUTPUT' });
    // A finish reason with no [DONE] (some servers leave it out) is whole.
    const noDone = sse('openai', [{ content: 'ok' }]).slice(0, -1);
    const whole = await collect(engine('openai', { reply: () => ({ lines: noDone }) }), 'x');
    expect(whole.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
  });

  it('keeps the tool results for the next turn even when the caller closes the stream at the result', async () => {
    const log: FakeFetchLog[] = [];
    const e = engine('openai', { log });
    const first = e.start({ runId: 'close-1', threadId: 'close', prompt: 'approval' }, new AbortController().signal)[Symbol.asyncIterator]();
    for (;;) {
      const { value } = await first.next();
      const ev = value as EngineEvent;
      if (ev.type === 'approval_request') await e.send(ev.runId, { type: 'approval_decision', approvalId: ev.approvalId, decision: 'approve' });
      if (ev.type === 'result') break;
    }
    // As the orchestrator does: return() as soon as the terminal event arrives.
    await first.return?.(undefined);
    await collect(e, 'plain', { threadId: 'close' });
    const roles = log.at(-1)?.body.messages.map((m) => m.role);
    expect(roles).toEqual(['user', 'assistant', 'tool', 'assistant', 'user']);
    expect(log.at(-1)?.body.messages[2]).toEqual({ role: 'tool', tool_call_id: 'call_save', content: 'Saved note.md' });
  });

  it('counts each tool call against the limit, and shows or runs none past it', async () => {
    const calls: { name: string; args: unknown }[] = [];
    let n = 0;
    const one = () => ({ lines: sse('openai', [{ toolCalls: [{ index: 0, id: `c${n++}`, name: 'documents__write', args: '{"name":"a","text":"b"}' }] }, { finish: 'tool_calls' }]) });
    const e1 = engine('openai', { calls, maxToolSteps: 2, reply: one });
    const events = await collect(e1, 'x', {
      onEvent: async (ev) => {
        if (ev.type === 'approval_request') await e1.send(ev.runId, { type: 'approval_decision', approvalId: ev.approvalId, decision: 'approve' });
      },
    });
    expect(calls).toHaveLength(2);
    expect(events.filter((ev) => ev.type === 'tool_call')).toHaveLength(2);
    expect(events.slice(-2)).toMatchObject([{ type: 'text_delta', text: 'I stopped after 2 tool steps, before the work was done.' }, { type: 'result', status: 'completed' }]);

    const batch: { name: string; args: unknown }[] = [];
    const three = () => ({
      lines: sse('openai', [
        { toolCalls: [0, 1, 2].map((i) => ({ index: i, id: `b${i}`, name: 'documents__write', args: '{"name":"a","text":"b"}' })) },
        { finish: 'tool_calls' },
      ]),
    });
    const e2 = engine('openai', { calls: batch, maxToolSteps: 2, reply: three });
    const second = await collect(e2, 'x', {
      onEvent: async (ev) => {
        if (ev.type === 'approval_request') await e2.send(ev.runId, { type: 'approval_decision', approvalId: ev.approvalId, decision: 'approve' });
      },
    });
    expect(batch).toHaveLength(2);
    expect(second.filter((ev) => ev.type === 'approval_request')).toHaveLength(2);
    expect(second.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
  });

  it.each([
    ['sends no id', undefined],
    ['says the same id each time', 'call_0'],
  ])('a server that %s: each step has an id of its own, in one turn and the next, and its result goes back to its call', async (_, id) => {
    const log: FakeFetchLog[] = [];
    let n = 0;
    const reply = () =>
      ++n % 3 === 0
        ? { lines: sse('openai', [{ content: 'Saved.' }]) }
        : { lines: sse('openai', [{ toolCalls: [{ index: 0, ...(id !== undefined && { id }), name: 'documents__write', args: `{"name":"${n}","text":"b"}` }] }, { finish: 'tool_calls' }]) };
    const e = engine('openai', { log, reply });
    const results: string[] = [];
    const events: EngineEvent[] = [];
    for (const runId of ['r1', 'r2']) {
      for await (const ev of e.start({ runId, threadId: 't-ids', prompt: 'x', onToolResult: (call) => results.push(call) }, new AbortController().signal)) {
        events.push(ev);
        await approveAll(e)(ev);
      }
    }
    const shown = events.flatMap((ev) => (ev.type === 'tool_call' ? [ev.toolCallId] : []));
    const asked = events.flatMap((ev) => (ev.type === 'approval_request' ? [ev.toolCallId] : []));
    expect(shown).toHaveLength(4);
    // What the server says itself may come back in another turn; the run then tells them apart.
    const perRun = events.flatMap((ev) => (ev.type === 'tool_call' ? [`${ev.runId} ${ev.toolCallId}`] : []));
    expect(new Set(id === undefined ? shown : perRun).size).toBe(4);
    expect(asked).toEqual(shown);
    expect(results).toEqual(shown);
    for (const { body } of log) {
      const calls = (body.messages as { role: string; tool_calls?: { id: string }[]; tool_call_id?: string }[]).flatMap((m) => m.tool_calls?.map((c) => c.id) ?? []);
      const answers = (body.messages as { tool_call_id?: string }[]).flatMap((m) => (m.tool_call_id === undefined ? [] : [m.tool_call_id]));
      expect(answers).toEqual(calls);
    }
  });

  it('stops a turn that keeps calling tools, and offers none for its last words', async () => {
    const log: FakeFetchLog[] = [];
    const e = engine('openai', {
      log,
      maxToolSteps: 2,
      reply: () => ({ lines: sse('openai', [{ toolCalls: [{ index: 0, id: `c${Math.random()}`, name: 'nope', args: '{}' }] }, { finish: 'tool_calls' }]) }),
    });
    const events = await collect(e, 'x');
    expect(events.filter((ev) => ev.type === 'tool_call')).toHaveLength(2);
    expect(log.map((l) => l.body.tools !== undefined)).toEqual([true, true, false]);
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
  });

  it.each([
    [401, 'AUTH_REQUIRED', false],
    [403, 'AUTH_REQUIRED', false],
    [429, 'RATE_LIMITED', true],
    [503, 'NETWORK', true],
    [400, 'UNKNOWN', false],
  ])('maps HTTP %i to %s', async (status, code, retryable) => {
    const events = await collect(engine('openai', { reply: () => ({ status, body: '{"error":{"message":"nope"}}' }) }), 'x');
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: 'error', code, retryable });
    expect((events[0] as { message: string }).message).toContain('nope');
  });

  it('a lost connection is NETWORK, a broken stream is INVALID_OUTPUT, an error chunk ends the run', async () => {
    const down = await collect(engine('openai', { fetch: (async () => { throw new TypeError('fetch failed'); }) as typeof fetch }), 'x');
    expect(down.at(-1)).toMatchObject({ type: 'error', code: 'NETWORK', retryable: true });
    const broken = await collect(engine('openai', { reply: () => ({ lines: ['data: {not json\n\n'] }) }), 'x');
    expect(broken.at(-1)).toMatchObject({ type: 'error', code: 'INVALID_OUTPUT' });
    const empty = await collect(engine('openai', { reply: () => ({ lines: [] }) }), 'x');
    expect(empty.at(-1)).toMatchObject({ type: 'error', code: 'INVALID_OUTPUT' });
    const midway = await collect(engine('openai', { reply: () => ({ lines: ['data: {"error":{"message":"overloaded"}}\n\n'] }) }), 'x');
    expect(midway.at(-1)).toMatchObject({ type: 'error', code: 'ENGINE_CRASHED', retryable: true });
  });

  it('asks for a key before any request when none is saved, and refuses a bad address', async () => {
    const log: FakeFetchLog[] = [];
    const noKey = await collect(engine('openai', { log, provider: { apiKey: async () => null } }), 'plain');
    expect(noKey).toEqual([expect.objectContaining({ type: 'error', code: 'AUTH_REQUIRED' })]);
    const intranet = await collect(engine('openai', { log, provider: { baseUrl: 'https://llm.intranet/v1' } }), 'plain');
    expect(intranet).toEqual([expect.objectContaining({ type: 'error', message: 'The openai address is not a public address' })]);
    const lan = await collect(engine('ollama', { log, provider: { baseUrl: 'http://192.168.1.9:11434/v1' } }), 'plain');
    expect(lan.at(-1)).toMatchObject({ type: 'error' });
    expect(log).toHaveLength(0);
  });

  it('keeps a thread warm: the next turn extends the same messages; a new model or a cancel starts over', async () => {
    const log: FakeFetchLog[] = [];
    const first = new OpenAiCompatEngine({
      id: 'api-openai',
      provider: OPENAI,
      tools: fakeTools(),
      fetch: fakeFetch('openai', { log }),
    });
    const go = (prompt: string, model?: string) =>
      collect(first, prompt, {
        threadId: 'warm',
        instructions: 'Be brief.',
        ...(model !== undefined && { model }),
      });
    await go('plain');
    await go('plain');
    expect(log[0]?.body.messages.map((m) => m.role)).toEqual(['system', 'user']);
    expect(log[1]?.body.messages.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'user']);
    expect(log[1]?.body.messages.slice(0, 3)).toEqual(log[0]?.body.messages.concat([{ role: 'assistant', content: 'Hello! This is a short reply.' }]));
    await go('plain', 'gpt-4o-mini');
    expect(log[2]?.body.messages.map((m) => m.role)).toEqual(['system', 'user']);
    await collect(first, 'slow', { threadId: 'warm', instructions: 'Be brief.', model: 'gpt-4o-mini', onEvent: (ev, run) => { if (ev.seq === 0) run.abort(); } });
    await go('plain', 'gpt-4o-mini');
    expect(log.at(-1)?.body.messages.map((m) => m.role)).toEqual(['system', 'user']);
  });

  it('a fresh turn (P3-Q1: another engine answered since) drops the kept messages and starts from history', async () => {
    const log: FakeFetchLog[] = [];
    const e = new OpenAiCompatEngine({ id: 'api-openai', provider: OPENAI, tools: fakeTools(), fetch: fakeFetch('openai', { log }) });
    await collect(e, 'plain', { threadId: 'sw' });
    await collect(e, 'plain', { threadId: 'sw', history: [{ role: 'user', text: 'asked claude' }], fresh: true });
    expect(log[1]?.body.messages.map((m) => m.role)).toEqual(['user']);
    expect(JSON.stringify(log[1]?.body.messages)).toContain('asked claude');
  });

  it('builds a fresh session from the recovery prompt, and from history when it throws', async () => {
    const log: FakeFetchLog[] = [];
    const e = engine('openai', { log });
    await collect(e, 'plain', { threadId: 'r1' });
    const runs: string[] = [];
    for await (const ev of e.start({ runId: 'rp', threadId: 'r2', prompt: 'plain', recoveryPrompt: (p) => `MEMORY\n${p}` }, new AbortController().signal)) runs.push(ev.type);
    expect(log[1]?.body.messages.at(-1)?.content).toBe('MEMORY\nplain');
    for await (const ev of e.start({ runId: 'rp2', threadId: 'r3', prompt: 'plain', history: [{ role: 'user', text: 'hi before' }], recoveryPrompt: () => { throw new Error('x'); } }, new AbortController().signal)) runs.push(ev.type);
    expect(log[2]?.body.messages.at(-1)?.content).toContain('hi before');
  });

  it('send() waits only for the approval it asked, and takes no note while it waits', async () => {
    const e = engine('openai');
    const controller = new AbortController();
    const iter = e.start({ runId: 'w1', threadId: 'w1', prompt: 'approval' }, controller.signal)[Symbol.asyncIterator]();
    let ev: EngineEvent | undefined;
    do ev = (await iter.next()).value as EngineEvent; while (ev.type !== 'approval_request');
    await expect(e.send('w1', { type: 'approval_decision', approvalId: 'other', decision: 'approve' })).rejects.toMatchObject({ code: 'NOT_WAITING' });
    // P7-B1: a note is never an answer to an approval.
    await expect(e.send('w1', { type: 'user_text', text: 'yes, do it' })).rejects.toMatchObject({ code: 'AWAITING_APPROVAL' });
    controller.abort();
    for (let r = await iter.next(); !r.done; r = await iter.next());
  });

  it('steering (P7-B1): a note sent during a tool step goes to the model before its next call', async () => {
    const log: FakeFetchLog[] = [];
    const calls: { name: string; args: unknown }[] = [];
    const note = 'use the 2025 numbers';
    const e = engine('openai', {
      log,
      calls,
      reply: (body) => (body.messages.at(-1)?.content === note ? { lines: sse('openai', [{ content: 'Noted, using 2025.' }]) } : undefined),
    });
    const events = await collect(e, 'approval', {
      runId: 's1',
      threadId: 's1',
      onEvent: async (ev) => {
        if (ev.type !== 'approval_request') return;
        await e.send('s1', { type: 'approval_decision', approvalId: ev.approvalId, decision: 'approve' });
        // The step runs next; the note waits for the model's next call.
        await e.send('s1', { type: 'user_text', text: note });
      },
    });
    expect(calls).toHaveLength(1);
    expect(log).toHaveLength(2);
    expect(log[1]?.body.messages.slice(-2).map((m) => m.role)).toEqual(['tool', 'user']);
    expect(log[1]?.body.messages.at(-1)?.content).toBe(note);
    expect(events.flatMap((ev) => (ev.type === 'text_delta' ? [ev.text] : [])).join('')).toContain('Noted, using 2025.');
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
  });

  it('steering: a note that comes while the last answer is written gets one more answer in the same run', async () => {
    const log: FakeFetchLog[] = [];
    const note = 'and one more thing';
    const e = engine('openai', {
      log,
      reply: (body) =>
        body.messages.at(-1)?.content === note
          ? { lines: sse('openai', [{ content: 'And once more.' }]) }
          : { lines: sse('openai', [{ content: 'one ' }, { content: 'two ' }, { content: 'three' }]), delayMs: 10 },
    });
    let sent = false;
    const events = await collect(e, 'plain', {
      runId: 's2',
      threadId: 's2',
      onEvent: async (ev) => {
        if (ev.type !== 'text_delta' || sent) return;
        sent = true;
        await e.send('s2', { type: 'user_text', text: note });
      },
    });
    expect(log).toHaveLength(2);
    expect(log[1]?.body.messages.slice(-2).map((m) => m.role)).toEqual(['assistant', 'user']);
    const text = events.flatMap((ev) => (ev.type === 'text_delta' ? [ev.text] : [])).join('');
    expect(text).toBe('one two three\n\nAnd once more.');
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
    // The kept conversation has the note, so the next turn's model saw it.
    await collect(e, 'plain', { threadId: 's2' });
    expect(log[2]?.body.messages.map((m) => m.content)).toContain(note);
  });

  it('detect: no key is signed out; a local server is ready only when it answers', async () => {
    expect(await engine('openai', { provider: { apiKey: async () => null } }).detect()).toEqual({ state: 'signed_out' });
    expect(await engine('openai').detect()).toEqual({ state: 'ready' });
    expect(await engine('ollama').detect()).toEqual({ state: 'ready' });
    const down = engine('ollama', { fetch: (async () => { throw new TypeError('ECONNREFUSED'); }) as typeof fetch });
    expect(await down.detect()).toEqual({ state: 'not_installed' });
    expect(await engine('ollama', { provider: { baseUrl: 'http://10.0.0.2:11434/v1' } }).detect()).toEqual({ state: 'not_installed' });
  });
});

describe('OpenAiCompatEngine review fixes', () => {
  // Gemini's OpenAI-compatible stream, as Google documents it: a signed call carries its thought
  // signature in extra_content.google; in parallel calls only the first one does.
  const geminiLine = (delta: Record<string, unknown>, finish: string | null = null): string =>
    `data: ${JSON.stringify({ id: 'g1', object: 'chat.completion.chunk', model: 'gemini-3-pro', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
  const signed = (index: number, id: string, args: string, signature?: string): Record<string, unknown> => ({
    index,
    id,
    type: 'function',
    function: { name: 'documents__write', arguments: args },
    ...(signature !== undefined && { extra_content: { google: { thought_signature: signature } } }),
  });

  it('sends Gemini\'s thought signature back on the same call with the tool result', async () => {
    const log: FakeFetchLog[] = [];
    const calls: { name: string; args: unknown }[] = [];
    const e = engine('openai', {
      log,
      calls,
      provider: { id: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai' },
      reply: (body) =>
        body.messages.some((m) => m.role === 'tool')
          ? { lines: sse('openai', [{ content: 'Saved both.' }]) }
          : {
              lines: [
                geminiLine({
                  role: 'assistant',
                  tool_calls: [signed(0, 'call_a', '{"name":"a.md","text":"a"}', 'SIG_A'), signed(1, 'call_b', '{"name":"b.md","text":"b"}')],
                }),
                geminiLine({}, 'tool_calls'),
                'data: [DONE]\n\n',
              ],
            },
    });
    const events = await collect(e, 'approval', { onEvent: approveAll(e) });
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
    expect(calls).toHaveLength(2);
    const sent = log[1]?.body.messages.find((m) => m.role === 'assistant') as unknown as { tool_calls: Record<string, unknown>[] };
    expect(sent.tool_calls).toEqual([
      { id: 'call_a', type: 'function', function: { name: 'documents__write', arguments: '{"name":"a.md","text":"a"}' }, extra_content: { google: { thought_signature: 'SIG_A' } } },
      { id: 'call_b', type: 'function', function: { name: 'documents__write', arguments: '{"name":"b.md","text":"b"}' } },
    ]);
    expect(JSON.stringify(events)).not.toContain('SIG_A');
  });

  it('a tool call cut off at the length limit never runs, and the model is told to send less', async () => {
    const log: FakeFetchLog[] = [];
    const calls: { name: string; args: unknown }[] = [];
    let first = true;
    const e = engine('openai', {
      log,
      calls,
      reply: () => {
        if (!first) return { lines: sse('openai', [{ content: 'Then not.' }]) };
        first = false;
        return { lines: sse('openai', [{ toolCalls: [{ index: 0, id: 'call_cut', name: 'documents__write', args: '{"name":"a.md","te' }] }, { finish: 'length' }]) };
      },
    });
    const events = await collect(e, 'long');
    expect(calls).toEqual([]);
    expect(events.some((ev) => ev.type === 'approval_request')).toBe(false);
    expect(log[1]?.body.messages.at(-1)?.content).toMatch(/^Error: The call was too long to send at once/);
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
  });

  it('a reply stopped at the length limit is not a finished reply, and is not kept', async () => {
    const log: FakeFetchLog[] = [];
    const calls: { name: string; args: unknown }[] = [];
    let first = true;
    const e = engine('openai', {
      log,
      calls,
      reply: () => {
        if (!first) return { lines: sse('openai', [{ content: 'Fresh.' }]) };
        first = false;
        return {
          lines: sse('openai', [{ content: 'The first half ' }, { finish: 'length' }]),
        };
      },
    });
    const events = await collect(e, 'long', { threadId: 'cut' });
    expect(events.at(-1)).toMatchObject({ type: 'error', code: 'UNKNOWN', retryable: false, message: 'openai cut the reply off at its length limit' });
    expect(events.some((ev) => ev.type === 'usage')).toBe(true);
    expect(events.some((ev) => ev.type === 'tool_call')).toBe(false);
    expect(calls).toEqual([]);
    await collect(e, 'next', { threadId: 'cut' });
    expect(log[1]?.body.messages.filter((m) => m.role !== 'system')).toHaveLength(1);
  });
});
