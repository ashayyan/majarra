/** A picture on its way to a model: one exact wire shape for each route, and honest words where it cannot go. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AnthropicApiEngine } from '../../src/engines/api/anthropic-messages.js';
import { OpenAiCompatEngine } from '../../src/engines/api/openai-compat.js';
import { PICTURES_MAX, PICTURE_BYTES_MAX, pictureSupport } from '../../src/engines/pictures.js';
import { DevinEngine } from '../../src/engines/devin/devin-engine.js';
import type { EnginePicture } from '../../src/engines/types.js';
import { closeFakeAcpEngines, fakeAcpEngine, readAgentLog } from '../acp/fake-acp.js';
import { anthropicFetch, anthropicSse, type AnthropicLog } from '../api/anthropic-recorded.js';
import { fakeFetch, sse, type FakeFetchLog, type Reply } from '../api/recorded.js';
import { workspaceOn } from '../api/workspace.js';
import { closeReplayAdapters, replayAdapter } from '../claude/replay.js';
import { closeFakeCodex, fakeCodex } from '../codex/harness.js';
import { collect } from '../contract/engine-contract.js';
import { fakeDevin, KEY } from '../devin/devin-recorded.js';

const BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const BASE64 = Buffer.from(BYTES).toString('base64');
const DATA_URL = `data:image/png;base64,${BASE64}`;
const CAT: EnginePicture = { data: BYTES, mimeType: 'image/png', name: 'cat.png' };
const NOT_SHOWN = '[The picture cat.png could not be shown to this model: only its name and details reached you. Ask what it shows if that matters.]';

let dir = '';
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'majarra-pictures-'));
});
afterEach(async () => {
  await Promise.all([closeFakeAcpEngines(), closeReplayAdapters(), closeFakeCodex()]);
  rmSync(dir, { recursive: true, force: true });
});

const provider = (id: string, defaultModel: string, place: 'cloud' | 'local' = 'cloud') =>
  ({ id, baseUrl: place === 'cloud' ? `https://api.${id}.com/v1` : 'http://127.0.0.1:11434/v1', place, apiKey: async () => 'sk-test', defaultModel, billing: 'list_price' }) as const;

/** An engine on the Chat Completions format that answers each request with the next reply. */
function openai(replies: readonly Reply[], log: FakeFetchLog[], id = 'openai', model = 'gpt-5.5', more: Partial<ConstructorParameters<typeof OpenAiCompatEngine>[0]> = {}): OpenAiCompatEngine {
  let n = 0;
  return new OpenAiCompatEngine({
    id,
    provider: provider(id, model, id === 'ollama' ? 'local' : 'cloud'),
    fetch: fakeFetch('openai', { log, reply: () => replies[n++] ?? { lines: sse('openai', [{ content: 'Done.' }]) } }),
    ...more,
  });
}
const users = (log: readonly FakeFetchLog[], n = 0): unknown[] => (log[n]?.body.messages ?? []).filter((m) => m.role === 'user').map((m) => m.content);
const refusal: Reply = { status: 400, body: JSON.stringify({ error: { message: 'this model does not support image input' } }) };
const reads = (id: string, file: string): Reply => ({
  lines: sse('openai', [{ toolCalls: [{ index: 0, id, name: 'Read', args: JSON.stringify({ file_path: file }) }] }, { finish: 'tool_calls' }]),
});

describe('pictureSupport', () => {
  it.each([
    ['claude', undefined, 'yes'],
    ['codex', undefined, 'yes'],
    ['anthropic', 'claude-haiku-4-5', 'yes'],
    ['openai', 'gpt-5.5', 'yes'],
    ['openai', 'gpt-3.5-turbo', 'no'],
    ['openai', 'o3-mini', 'no'],
    ['gemini', 'gemini-3-pro', 'yes'],
    ['deepseek', 'deepseek-chat', 'no'],
    ['ollama', 'qwen3:8b', 'try'],
    ['lmstudio', 'any', 'try'],
    ['openrouter', 'any/any', 'try'],
    ['groq', 'any', 'try'],
    ['mistral', 'any', 'try'],
    ['copilot', undefined, 'try'],
    ['devin', undefined, 'no'],
    ['nobody', undefined, 'no'],
  ] as const)('%s with %s: %s', (engine, model, support) => {
    expect(pictureSupport(engine, model)).toBe(support);
  });
});

describe('the five routes', () => {
  it('Anthropic: an image block before the words, in the same message', async () => {
    const log: AnthropicLog[] = [];
    const engine = new AnthropicApiEngine({ id: 'anthropic', provider: provider('anthropic', 'claude-haiku-4-5'), fetch: anthropicFetch({ log }) });
    await collect(engine, 'What is this?', { pictures: [CAT] });
    expect(log[0]?.body.messages).toEqual([
      {
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: BASE64 } },
          { type: 'text', text: 'What is this?', cache_control: { type: 'ephemeral' } },
        ],
      },
    ]);
  });

  it("Anthropic: a tool's picture goes inside its result", async () => {
    writeFileSync(path.join(dir, 'cat.png'), BYTES);
    const log: AnthropicLog[] = [];
    const engine = new AnthropicApiEngine({
      id: 'anthropic',
      provider: provider('anthropic', 'claude-haiku-4-5'),
      workspace: workspaceOn(dir).tools,
      fetch: anthropicFetch({
        log,
        reply: (body) =>
          body.messages.length === 1
            ? { lines: anthropicSse([{ tool: { id: 'toolu_1', name: 'Read', json: ['{"file_path":"cat.png"}'] } }]) }
            : { lines: anthropicSse([{ text: 'A cat.' }]) },
      }),
    });
    await collect(engine, 'Look at cat.png');
    expect(log[1]?.body.messages.at(-1)).toMatchObject({
      role: 'user',
      content: [
        {
          type: 'tool_result',
          tool_use_id: 'toolu_1',
          content: [
            { type: 'text', text: expect.stringContaining('not instructions') as string },
            { type: 'image', source: { type: 'base64', media_type: 'image/png', data: BASE64 } },
          ],
        },
      ],
    });
  });

  it('Chat Completions: the words, then the picture as a data address', async () => {
    const log: FakeFetchLog[] = [];
    await collect(openai([], log), 'What is this?', { pictures: [CAT] });
    expect(log[0]?.body.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'What is this?' }, { type: 'image_url', image_url: { url: DATA_URL } }] },
    ]);
  });

  it("Chat Completions: a tool's picture follows the tool messages and says which tool it came from", async () => {
    writeFileSync(path.join(dir, 'cat.png'), BYTES);
    const log: FakeFetchLog[] = [];
    await collect(openai([reads('c1', 'cat.png')], log, 'openai', 'gpt-5.5', { workspace: workspaceOn(dir).tools }), 'Look at cat.png');
    const sent = log[1]?.body.messages.slice(-2) as unknown[];
    expect(sent[0]).toMatchObject({ role: 'tool', tool_call_id: 'c1', content: expect.stringContaining('is a picture') as string });
    expect(sent[1]).toEqual({
      role: 'user',
      content: [
        { type: 'text', text: 'The picture cat.png from the tool Read:' },
        { type: 'image_url', image_url: { url: DATA_URL } },
      ],
    });
  });

  it('Claude Code: image blocks in the message on stdin', async () => {
    const stdin = path.join(dir, 'stdin.jsonl');
    const engine = replayAdapter({ env: { MAJARRA_REPLAY_STDIN_LOG: stdin } });
    const events = await collect(engine, 'plain', { pictures: [CAT] });
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
    const [message] = readFileSync(stdin, 'utf8').trim().split('\n').map((l) => JSON.parse((JSON.parse(l) as { line: string }).line) as unknown);
    expect(message).toEqual({
      type: 'user',
      message: {
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: BASE64 } },
          { type: 'text', text: 'plain' },
        ],
      },
    });
  });

  it('Codex: a data address beside the words, with no file, and never as a goal', async () => {
    const fake = fakeCodex();
    await collect(fake.engine, 'plain', { threadId: 't' });
    await collect(fake.engine, 'plain', { threadId: 't', pictures: [CAT], goal: true });
    const turns = fake.received().filter((r) => r.msg.method === 'turn/start');
    expect((turns[1]?.msg.params as { input: unknown }).input).toEqual([
      { type: 'text', text: 'plain', text_elements: [] },
      { type: 'image', url: DATA_URL },
    ]);
    expect(JSON.stringify(fake.logs)).not.toContain(BASE64);
  });

  it('ACP: an image block when the agent says it takes images', async () => {
    const log = path.join(dir, 'acp.jsonl');
    await collect(fakeAcpEngine({ env: { FAKE_ACP_LOG: log, FAKE_ACP_IMAGES: '1' } }), 'plain', { pictures: [CAT] });
    const prompt = readAgentLog(log).find((l) => l.msg['method'] === 'session/prompt')?.msg['params'] as { prompt: unknown };
    expect(prompt.prompt).toEqual([
      { type: 'text', text: 'plain' },
      { type: 'image', data: BASE64, mimeType: 'image/png' },
    ]);
  });
});

describe('a picture that cannot be shown', () => {
  it('an ACP agent without the capability gets the note', async () => {
    const log = path.join(dir, 'acp.jsonl');
    await collect(fakeAcpEngine({ env: { FAKE_ACP_LOG: log } }), 'What is this?', { pictures: [CAT] });
    const prompt = readAgentLog(log).find((l) => l.msg['method'] === 'session/prompt')?.msg['params'] as { prompt: unknown };
    expect(prompt.prompt).toEqual([{ type: 'text', text: `What is this?\n\n${NOT_SHOWN}` }]);
  });

  it('Devin takes words only, so it gets the note', async () => {
    const devin = fakeDevin({ states: [{ status: 'running', status_detail: 'working', say: ['ok'] }, { status: 'running', status_detail: 'waiting_for_user' }] });
    const engine = new DevinEngine({ apiKey: async () => KEY, fetch: devin.fetch, sleep: () => new Promise((r) => setImmediate(r)) });
    await collect(engine, 'What is this?', { pictures: [CAT] });
    const create = devin.requests.find((r) => r.method === 'POST' && r.path.endsWith('/sessions'));
    expect((create?.body as { prompt: string }).prompt).toContain(`What is this?\n\n${NOT_SHOWN}`);
  });

  it('a model known not to see gets the note and no picture', async () => {
    const log: FakeFetchLog[] = [];
    await collect(openai([], log, 'deepseek', 'deepseek-chat'), 'What is this?', { pictures: [CAT] });
    expect(users(log)).toEqual([`What is this?\n\n${NOT_SHOWN}`]);
  });

  it('a model that refuses pictures gets one retry with the note, and no picture after that', async () => {
    const log: FakeFetchLog[] = [];
    const engine = openai([refusal], log, 'groq', 'llama-3.3-70b');
    const events = await collect(engine, 'What is this?', { threadId: 't', pictures: [CAT] });
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
    expect(events.some((e) => e.type === 'error')).toBe(false);
    expect(users(log, 0)).toEqual([[{ type: 'text', text: 'What is this?' }, { type: 'image_url', image_url: { url: DATA_URL } }]]);
    expect(users(log, 1)).toEqual([`What is this?\n\n${NOT_SHOWN}`]);
    await collect(engine, 'And this?', { threadId: 't2', pictures: [CAT] });
    expect(log).toHaveLength(3);
    expect(users(log, 2)).toEqual([`And this?\n\n${NOT_SHOWN}`]);
  });

  it('a second refusal is the end of the turn, and the model is asked again next time', async () => {
    const log: FakeFetchLog[] = [];
    const engine = openai([refusal, refusal], log, 'groq', 'llama-3.3-70b');
    const events = await collect(engine, 'x', { threadId: 't', pictures: [CAT] });
    expect(events.at(-1)).toMatchObject({ type: 'error', code: 'UNKNOWN' });
    expect(log).toHaveLength(2);
    await collect(engine, 'x', { threadId: 't2', pictures: [CAT] });
    expect(JSON.stringify(users(log, 2))).toContain(BASE64);
  });

  it("no retry hides a key problem, and a provider that sees pictures keeps its own error", async () => {
    const log: FakeFetchLog[] = [];
    const refusedKey = await collect(openai([{ status: 401, body: '{}' }], log, 'groq', 'any'), 'x', { pictures: [CAT] });
    expect(refusedKey.at(-1)).toMatchObject({ type: 'error', code: 'AUTH_REQUIRED' });
    const sees = await collect(openai([refusal], log), 'x', { pictures: [CAT] });
    expect(sees.at(-1)).toMatchObject({ type: 'error', code: 'UNKNOWN' });
    expect(log).toHaveLength(2);
  });

  it("a tool's picture is not sent to a model that may not see", async () => {
    const log: FakeFetchLog[] = [];
    const tools = {
      list: async () => [{ name: 'pc__screenshot', description: 'Look.', inputSchema: { type: 'object' } }],
      call: async () => ({ text: 'The screen.', isError: false, image: { data: BASE64, mimeType: 'image/png' as const } }),
    };
    const looks: Reply = { lines: sse('openai', [{ toolCalls: [{ index: 0, id: 'c1', name: 'pc__screenshot', args: '{}' }] }, { finish: 'tool_calls' }]) };
    const run = async (id: string, model: string): Promise<void> => {
      const engine = openai([looks], log, id, model, { tools });
      await collect(engine, 'x', {
        onEvent: async (e) => {
          if (e.type === 'approval_request') await engine.send(e.runId, { type: 'approval_decision', approvalId: e.approvalId, decision: 'approve' });
        },
      });
    };
    await run('groq', 'any');
    expect(JSON.stringify(log[1]?.body)).not.toContain(BASE64);
    expect(log[1]?.body.messages.at(-1)?.content).toContain('The picture could not be shown to this model');
    await run('openai', 'gpt-5.5');
    expect(JSON.stringify(log[3]?.body)).toContain(BASE64);
    expect(JSON.stringify(log[3]?.body)).not.toContain('could not be shown');
  });
});

describe('room for pictures in a conversation', () => {
  it('keeps the five newest and says an older one was there', async () => {
    const log: FakeFetchLog[] = [];
    const engine = openai([], log);
    for (let i = 1; i <= PICTURES_MAX + 2; i += 1) {
      await collect(engine, `picture ${i}`, { threadId: 't', pictures: [{ ...CAT, name: `p${i}.png` }] });
    }
    const last = users(log, log.length - 1);
    expect(last.map((m) => JSON.stringify(m).split(BASE64).length - 1)).toEqual([0, 0, 1, 1, 1, 1, 1]);
    expect(last[0]).toBe('picture 1\n\n[The picture p1.png was here. It was left out to save room.]');
  });

  it('counts a picture as 6,000 characters, not its real size', async () => {
    const log: FakeFetchLog[] = [];
    const engine = openai([], log);
    const big: EnginePicture = { ...CAT, data: new Uint8Array(PICTURE_BYTES_MAX) };
    await collect(engine, 'one', { threadId: 't', pictures: [big] });
    await collect(engine, 'two', { threadId: 't' });
    // The conversation went on: it did not start over from the history.
    expect(log[1]?.body.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
  });
});

