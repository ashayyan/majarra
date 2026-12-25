import type { EngineEvent } from '@majarra/shared';
import { describe, expect, it } from 'vitest';
import { AnthropicApiEngine, ANTHROPIC_VERSION } from '../../src/engines/api/anthropic-messages.js';
import type { ApiProvider } from '../../src/engines/api/api-engine.js';
import { PROVIDER_PRESETS, providerPreset } from '../../src/engines/api/providers.js';
import { providerUrlProblem } from '../../src/engines/api/provider-url.js';
import { collect } from '../contract/engine-contract.js';
import { anthropicFetch, anthropicSse, type AnthropicBody, type AnthropicLog } from './anthropic-recorded.js';
import { fakeTools, type Reply } from './recorded.js';

const PROVIDER: ApiProvider = {
  id: 'anthropic',
  baseUrl: 'https://api.anthropic.com/v1',
  place: 'cloud',
  apiKey: async () => 'sk-ant-test',
  defaultModel: 'claude-haiku-4-5',
  billing: 'list_price',
};

function engine(extra: { log?: AnthropicLog[]; calls?: { name: string; args: unknown }[]; reply?: (body: AnthropicBody) => Reply | undefined } = {}): AnthropicApiEngine {
  return new AnthropicApiEngine({
    id: 'api-anthropic',
    provider: PROVIDER,
    tools: fakeTools(extra.calls),
    fetch: anthropicFetch({ ...(extra.log && { log: extra.log }), ...(extra.reply && { reply: extra.reply }) }),
  });
}

describe('AnthropicApiEngine', () => {
  it('steering (P7-B1): a note sent during a tool step rides in the same user message as its result', async () => {
    const log: AnthropicLog[] = [];
    const note = 'use the 2025 numbers';
    const e = engine({
      log,
      reply: (body) =>
        body.messages.at(-1)?.content.some((b) => b['type'] === 'text' && b['text'] === note)
          ? { lines: anthropicSse([{ text: 'Noted.' }]) }
          : undefined,
    });
    const events = await collect(e, 'approval', {
      runId: 'an-s',
      threadId: 'an-s',
      onEvent: async (ev: EngineEvent) => {
        if (ev.type !== 'approval_request') return;
        await expect(e.send('an-s', { type: 'user_text', text: 'approve' })).rejects.toMatchObject({ code: 'AWAITING_APPROVAL' });
        await e.send('an-s', { type: 'approval_decision', approvalId: ev.approvalId, decision: 'approve' });
        await e.send('an-s', { type: 'user_text', text: note });
      },
    });
    const sent = log[1]?.body.messages ?? [];
    expect(sent.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(sent.at(-1)?.content.map((b) => b['type'])).toEqual(['tool_result', 'text']);
    expect(events.flatMap((ev) => (ev.type === 'text_delta' ? [ev.text] : [])).join('')).toContain('Noted.');
  });

  it('sends the key as x-api-key with the API version, never as a bearer header, and never in an event', async () => {
    const log: AnthropicLog[] = [];
    const events = await collect(engine({ log }), 'plain', { instructions: 'Be brief.' });
    expect(log[0]?.url).toBe('https://api.anthropic.com/v1/messages');
    expect(log[0]?.headers['x-api-key']).toBe('sk-ant-test');
    expect(log[0]?.headers['anthropic-version']).toBe(ANTHROPIC_VERSION);
    expect(log[0]?.headers['authorization']).toBeUndefined();
    expect(log[0]?.body).toMatchObject({ model: 'claude-haiku-4-5', stream: true, max_tokens: 32_000 });
    expect(JSON.stringify(events)).not.toContain('sk-ant-test');
    expect(events.filter((e) => e.type === 'text_delta').map((e) => (e as { text: string }).text).join('')).toBe('Hello! This is a short reply.');
    expect(JSON.stringify(events)).not.toContain('Say hello');
  });

  it('puts cache breakpoints on the tools, the system text and the newest message, and nowhere else', async () => {
    const log: AnthropicLog[] = [];
    const e = engine({ log });
    await collect(e, 'plain', { threadId: 'cache', instructions: 'Be brief.' });
    await collect(e, 'plain', { threadId: 'cache', instructions: 'Be brief.' });
    const second = log[1]?.body;
    expect(second?.system).toEqual([{ type: 'text', text: 'Be brief.', cache_control: { type: 'ephemeral' } }]);
    expect(second?.tools?.at(-1)).toMatchObject({ name: 'documents__write', cache_control: { type: 'ephemeral' } });
    expect(second?.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    const marked = (second?.messages ?? []).flatMap((m) => m.content).filter((b) => b['cache_control'] !== undefined);
    expect(marked).toEqual([{ type: 'text', text: 'plain', cache_control: { type: 'ephemeral' } }]);
    // The earlier turns are sent exactly as before, so the cache matches them.
    expect(log[1]?.body.messages[0]).toEqual({ role: 'user', content: [{ type: 'text', text: 'plain' }] });
  });

  it('counts cache reads and writes apart and prices them at the cache prices', async () => {
    const events = await collect(engine(), 'plain');
    // claude-haiku-4-5: $1/M input, $5/M output, $1.25/M cache write.
    expect(events.find((e) => e.type === 'usage')).toMatchObject({
      inputTokens: 30,
      outputTokens: 9,
      cacheWriteTokens: 1200,
      costUsd: (30 * 1 + 9 * 5 + 1200 * 1.25) / 1e6,
      costEstimated: true,
      model: 'claude-haiku-4-5-20251001',
    });
    const tool = await collect(engine(), 'tool_call');
    expect(tool.filter((e) => e.type === 'usage')[0]).toMatchObject({ inputTokens: 12, outputTokens: 18, cacheReadTokens: 1200 });
  });

  it('runs an approved tool and sends its result back as a tool_result block', async () => {
    const log: AnthropicLog[] = [];
    const calls: { name: string; args: unknown }[] = [];
    const e = engine({ log, calls });
    const events = await collect(e, 'approval', {
      onEvent: async (ev: EngineEvent) => {
        if (ev.type === 'approval_request') await e.send(ev.runId, { type: 'approval_decision', approvalId: ev.approvalId, decision: 'approve' });
      },
    });
    expect(events.find((x) => x.type === 'tool_call')).toMatchObject({ toolCallId: 'toolu_save', name: 'mcp__majarra__documents__write', input: { name: 'note.md', text: 'hi' } });
    expect(calls).toEqual([{ name: 'documents__write', args: { name: 'note.md', text: 'hi' } }]);
    const sent = log[1]?.body.messages ?? [];
    expect(sent.at(-2)).toEqual({
      role: 'assistant',
      content: [
        { type: 'text', text: 'I will save the note.' },
        { type: 'tool_use', id: 'toolu_save', name: 'documents__write', input: { name: 'note.md', text: 'hi' } },
      ],
    });
    expect(sent.at(-1)).toEqual({
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: 'toolu_save', content: 'Saved note.md', cache_control: { type: 'ephemeral' } }],
    });
  });

  it('a server that sends no ids: each step has an id of its own, also beside thinking, and its result goes back to its call', async () => {
    const log: AnthropicLog[] = [];
    let n = 0;
    const e = engine({
      log,
      reply: () =>
        ++n % 3 === 0
          ? { lines: anthropicSse([{ text: 'Saved.' }]) }
          : { lines: anthropicSse([{ thinking: 'Save it.' }, { tool: { id: '', name: 'documents__write', json: [`{"name":"${String(n)}","text":"b"}`] } }]) },
    });
    const events: EngineEvent[] = [];
    for (const runId of ['a1', 'a2']) {
      for await (const ev of e.start({ runId, threadId: 't-ids', prompt: 'x' }, new AbortController().signal)) {
        events.push(ev);
        if (ev.type === 'approval_request') await e.send(ev.runId, { type: 'approval_decision', approvalId: ev.approvalId, decision: 'approve' });
      }
    }
    const shown = events.flatMap((ev) => (ev.type === 'tool_call' ? [ev.toolCallId] : []));
    expect(shown).toHaveLength(4);
    expect(new Set(shown).size).toBe(4);
    const blocks = (log.at(-1)?.body.messages ?? []).flatMap((m) => m.content);
    expect(blocks.flatMap((b) => (b['type'] === 'tool_use' ? [b['id']] : []))).toEqual(shown);
    expect(blocks.flatMap((b) => (b['type'] === 'tool_result' ? [b['tool_use_id']] : []))).toEqual(shown);
  });

  it('a denied step is sent back as an error result and never runs', async () => {
    const log: AnthropicLog[] = [];
    const calls: { name: string; args: unknown }[] = [];
    const e = engine({ log, calls });
    await collect(e, 'approval', {
      onEvent: async (ev: EngineEvent) => {
        if (ev.type === 'approval_request') await e.send(ev.runId, { type: 'approval_decision', approvalId: ev.approvalId, decision: 'deny' });
      },
    });
    expect(calls).toEqual([]);
    expect(log[1]?.body.messages.at(-1)?.content[0]).toMatchObject({ type: 'tool_result', is_error: true });
  });

  it('maps stream errors and a cut stream', async () => {
    const overloaded = await collect(engine({ reply: () => ({ lines: ['event: error\ndata: {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}\n\n'] }) }), 'x');
    expect(overloaded.at(-1)).toMatchObject({ type: 'error', code: 'NETWORK', retryable: true });
    const limited = await collect(engine({ reply: () => ({ lines: ['data: {"type":"error","error":{"type":"rate_limit_error","message":"slow down"}}\n\n'] }) }), 'x');
    expect(limited.at(-1)).toMatchObject({ type: 'error', code: 'RATE_LIMITED' });
    const cut = await collect(engine({ reply: () => ({ lines: anthropicSse([{ text: 'half' }]).slice(0, 4) }) }), 'x');
    expect(cut.at(-1)).toMatchObject({ type: 'error', code: 'INVALID_OUTPUT' });
    const refused = await collect(engine(), 'error');
    expect(refused).toEqual([expect.objectContaining({ type: 'error', code: 'AUTH_REQUIRED', message: expect.stringContaining('invalid x-api-key') })]);
  });
});

describe('AnthropicApiEngine review fixes', () => {
  const approve = (e: AnthropicApiEngine) => async (event: EngineEvent): Promise<void> => {
    if (event.type === 'approval_request') await e.send(event.runId, { type: 'approval_decision', approvalId: event.approvalId, decision: 'approve' });
  };

  it('sends signed thinking back unchanged, in its place, with the tool result', async () => {
    const log: AnthropicLog[] = [];
    const calls: { name: string; args: unknown }[] = [];
    const e = engine({
      log,
      calls,
      reply: (body) => {
        const done = body.messages.some((m) => m.content.some((b) => b['type'] === 'tool_result'));
        return done
          ? { lines: anthropicSse([{ text: 'Saved.' }]) }
          : {
              lines: anthropicSse([
                { thinking: 'Plan the save.' },
                { redacted: 'opaque-data' },
                { tool: { id: 'toolu_save', name: 'documents__write', json: ['{"name":"note.md",', '"text":"hi"}'] } },
              ]),
            };
      },
    });
    const events = await collect(e, 'approval', { onEvent: approve(e) });
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
    expect(calls).toHaveLength(1);
    expect(log[1]?.body.messages[1]).toEqual({
      role: 'assistant',
      content: [
        { type: 'thinking', thinking: 'Plan the save.', signature: 'sig' },
        { type: 'redacted_thinking', data: 'opaque-data' },
        { type: 'tool_use', id: 'toolu_save', name: 'documents__write', input: { name: 'note.md', text: 'hi' } },
      ],
    });
    expect(JSON.stringify(events)).not.toContain('Plan the save');
    expect(JSON.stringify(events)).not.toContain('opaque-data');
  });

  it.each([
    ['max_tokens', []],
    ['model_context_window_exceeded', [{ tool: { id: 'toolu_cut', name: 'documents__write', json: ['{"name":"a.md","text":"x"}'] } }]],
  ])('a reply stopped by %s is not a finished reply and is not kept', async (stop, tool) => {
    const log: AnthropicLog[] = [];
    const calls: { name: string; args: unknown }[] = [];
    let first = true;
    const e = engine({
      log,
      calls,
      reply: () => {
        if (!first) return { lines: anthropicSse([{ text: 'Fresh.' }]) };
        first = false;
        return { lines: anthropicSse([{ text: 'The first half of a long ' }, ...tool], { input: 10, output: 8192 }, undefined, stop) };
      },
    });
    const events = await collect(e, 'long', { threadId: 'cut' });
    expect(events.find((ev) => ev.type === 'usage')).toMatchObject({ outputTokens: 8192 });
    expect(events.at(-1)).toMatchObject({ type: 'error', code: 'UNKNOWN', retryable: false, message: 'anthropic cut the reply off at its length limit' });
    expect(events.some((ev) => ev.type === 'tool_call' || ev.type === 'approval_request')).toBe(false);
    expect(calls).toEqual([]);
    await collect(e, 'next', { threadId: 'cut' });
    expect(log[1]?.body.messages).toHaveLength(1);
  });
});

describe('provider presets', () => {
  it('every preset address passes the address rules for its place', () => {
    for (const p of PROVIDER_PRESETS) expect(providerUrlProblem(p.baseUrl, p.place), p.id).toBeNull();
    expect(new Set(PROVIDER_PRESETS.map((p) => p.id)).size).toBe(PROVIDER_PRESETS.length);
  });
  it('Gemini goes through its OpenAI-compatible endpoint; local servers need no key', () => {
    expect(providerPreset('gemini')?.baseUrl).toBe('https://generativelanguage.googleapis.com/v1beta/openai');
    expect(providerPreset('gemini')?.dialect.path).toBe('chat/completions');
    expect(providerPreset('anthropic')?.dialect.path).toBe('messages');
    for (const p of PROVIDER_PRESETS.filter((x) => x.place === 'local')) expect(p.keyPage).toBeUndefined();
    expect(providerPreset('nope')).toBeUndefined();
  });
});
