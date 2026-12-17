/**
 * P9-B2: cache-stable injection. What an engine path puts ahead of the new message (role text,
 * pinned memory, tool list, MCP config, the first message of a session) must be byte-identical
 * on every turn of a thread, so the provider's prompt cache keeps serving it; anything that
 * changes from turn to turn comes last. Each engine path hashes its injected prefix across three
 * turns, with a skill used on every turn (a use count is the kind of thing that must not move it).
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { EngineEvent } from '@majarra/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ContextBudgeter } from '../../src/context/context-budgeter.js';
import { AnthropicApiEngine } from '../../src/engines/api/anthropic-messages.js';
import type { ApiProvider } from '../../src/engines/api/api-engine.js';
import { OpenAiCompatEngine } from '../../src/engines/api/openai-compat.js';
import type { EngineAdapter, HistoryTurn } from '../../src/engines/types.js';
import { startMcpBridge, type BridgeTools, type McpBridge } from '../../src/mcp/mcp-bridge.js';
import { MemoryStore } from '../../src/memory/memory-store.js';
import { PLAIN_CHAT_INSTRUCTIONS } from '../../src/orchestrator/plain-chat.js';
import { SkillStore } from '../../src/skills/skill-store.js';
import { SkillTools, withSkillTools } from '../../src/skills/skill-tools.js';
import { ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';
import { closeFakeAcpEngines, fakeAcpEngine, readAgentLog } from '../acp/fake-acp.js';
import { anthropicFetch, anthropicSse, type AnthropicBody, type AnthropicLog } from '../api/anthropic-recorded.js';
import { fakeFetch, fakeTools, sse, type FakeFetchLog } from '../api/recorded.js';
import { closeReplayAdapters, replayAdapter } from '../claude/replay.js';
import { closeFakeCodex, fakeCodex } from '../codex/harness.js';
import { collect, type CollectOptions } from '../contract/engine-contract.js';

const hash = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex');

const ROLE = 'You are Suhail, a careful helper.\nAnswer in the language the person writes in.';

let dir = '';
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'majarra-cache-stable-'));
});
afterEach(async () => {
  await Promise.all([closeReplayAdapters(), closeFakeCodex(), closeFakeAcpEngines()]);
  rmSync(dir, { recursive: true, force: true });
});

/** Two saved skills, so the skill tool's description lists both; `b-steps` is the one used. */
function skillBridge(rest: BridgeTools = fakeTools()): { tools: BridgeTools; store: SkillStore } {
  const store = new SkillStore({ root: join(dir, 'skills') });
  store.save({ name: 'a-steps', description: 'Plan a trip: flights first, then the hotel.', body: '1. Flights\n2. Hotel', botId: null });
  store.save({ name: 'b-steps', description: 'File the weekly expense report.', body: '1. Receipts\n2. Sheet', botId: null });
  return { tools: withSkillTools(rest, new SkillTools({ store, botOf: () => null })), store };
}

const approveAll =
  (engine: EngineAdapter) =>
  async (event: EngineEvent): Promise<void> => {
    if (event.type === 'approval_request') await engine.send(event.runId, { type: 'approval_decision', approvalId: event.approvalId, decision: 'approve' });
  };

describe('P9-B2: the tool list is byte-stable per thread', () => {
  it('the bridge serves the same tools/list on every turn while a skill is used each turn', async () => {
    const { tools } = skillBridge();
    let bridge: McpBridge | null = null;
    try {
      bridge = await startMcpBridge({ tools });
      const config = JSON.parse(bridge.mcpConfigFor('thread-1')) as {
        mcpServers: { majarra: { url: string; headers: Record<string, string> } };
      };
      const { url, headers } = config.mcpServers.majarra;
      const rpc = async (method: string, params: Record<string, unknown> = {}): Promise<unknown> => {
        const res = await fetch(url, {
          method: 'POST',
          headers: { ...headers, 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        });
        return ((await res.json()) as { result: unknown }).result;
      };
      const hashes: string[] = [];
      for (let turn = 0; turn < 3; turn += 1) {
        hashes.push(hash(await rpc('tools/list')));
        // The turn uses a skill: its use count goes up, which must not move the list.
        await rpc('tools/call', { name: 'skills__use', arguments: { name: 'b-steps' } });
      }
      expect(new Set(hashes).size).toBe(1);
    } finally {
      await bridge?.close();
    }
  });

  it('the skill tool lists skills in name order, not by use count', async () => {
    const { tools, store } = skillBridge();
    for (let i = 0; i < 3; i += 1) store.markUsed(store.read('b-steps', null) as NonNullable<ReturnType<SkillStore['read']>>);
    const listed = await tools.list({ threadId: 't' });
    const description = listed.find((t) => t.name === 'skills__use')?.description ?? '';
    expect(description.indexOf('- a-steps:')).toBeGreaterThan(-1);
    expect(description.indexOf('- a-steps:')).toBeLessThan(description.indexOf('- b-steps:'));
  });
});

describe('P9-B2: a new session’s first message puts what is stable first', () => {
  let db: DatabaseSync;
  beforeEach(() => {
    db = openDatabase(':memory:');
    runMigrations(db);
  });
  afterEach(() => db.close());

  it('pinned memory and the conversation come before the facts matched to the new message', () => {
    const memory = new MemoryStore(db);
    memory.add({ scope: 'user', text: 'The person lives in Doha', pinned: true });
    memory.add({ scope: 'user', text: 'The person deploys with Docker on Hetzner' });
    memory.add({ scope: 'user', text: 'The person keeps two cats at home' });
    const threads = new ThreadStore(db);
    const threadId = threads.create({ title: 't' }).id;
    const history: HistoryTurn[] = [
      { role: 'user', text: 'hello there' },
      { role: 'assistant', text: 'Hello! How can I help?' },
    ];
    const budgeter = new ContextBudgeter({ db, memory, capTokens: 4000 });
    const first = (prompt: string): string => budgeter.recoveryPrompt({ threadId, currentMessageId: 'm-now', history })(prompt);
    const docker = first('how do I deploy with docker?');
    const cats = first('what do my cats eat?');
    expect(docker).toContain('The person deploys with Docker on Hetzner');
    expect(cats).toContain('The person keeps two cats at home');
    // Byte-identical up to the end of the conversation: only the matched facts and the message differ.
    const end = '</conversation_so_far>';
    const stable = docker.slice(0, docker.indexOf(end) + end.length);
    expect(stable).toContain('The person lives in Doha');
    expect(stable).toContain('Hello! How can I help?');
    expect(stable).not.toContain('Docker');
    expect(cats.startsWith(stable)).toBe(true);
    expect(docker.indexOf('Docker on Hetzner')).toBeGreaterThan(docker.indexOf(end));
    expect(docker.endsWith('\n\nhow do I deploy with docker?')).toBe(true);
  });
});

describe('P9-B2: injected prefix hash identical across 3 turns, per engine path', () => {
  const history: HistoryTurn[] = [
    { role: 'user', text: 'earlier question' },
    { role: 'assistant', text: 'earlier answer' },
  ];

  it('Claude Code: argv (role text, tools, ask rules, per-thread MCP config) and the first message', async () => {
    const argvLog = join(dir, 'argv.jsonl');
    const stdinLog = join(dir, 'stdin.jsonl');
    const engine = replayAdapter({
      mcpConfig: (threadId) => JSON.stringify({ mcpServers: { majarra: { type: 'http', url: `http://127.0.0.1:9/mcp/t/${threadId}` } } }),
      tools: ['Read', 'Glob', 'Grep', 'Bash', 'Edit', 'Write', 'TodoWrite', 'AskUserQuestion'],
      model: 'sonnet',
      env: { MAJARRA_REPLAY_ARGV_LOG: argvLog, MAJARRA_REPLAY_STDIN_LOG: stdinLog },
    });
    const read = <T>(file: string): T[] =>
      existsSync(file)
        ? readFileSync(file, 'utf8')
            .split('\n')
            .filter((l) => l.length > 0)
            .map((l) => JSON.parse(l) as T)
        : [];
    const opts: CollectOptions = { threadId: 'thread-1', instructions: PLAIN_CHAT_INSTRUCTIONS, askEveryTool: true, history };
    const hashes: string[] = [];
    const inputs: string[] = [];
    for (const prompt of ['echo one', 'echo two', 'echo three']) {
      const events = await collect(engine, prompt, opts);
      expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
      const text = events.flatMap((e) => (e.type === 'text_delta' ? [e.text] : [])).join('');
      const echo = JSON.parse(text.slice('ECHO'.length)) as { pid: number };
      const spawn = read<{ pid: number; argv: string[] }>(argvLog).find((s) => s.pid === echo.pid);
      const lines = read<{ pid: number; line: string }>(stdinLog).filter((l) => l.pid === echo.pid);
      const messages = lines.map((l) => (JSON.parse(l.line) as { message: { content: string } }).message.content);
      hashes.push(hash([spawn?.argv, messages[0]]));
      inputs.push(messages.at(-1) ?? '');
    }
    expect(new Set(hashes).size).toBe(1);
    // Turns after the first carry only the new text: nothing volatile in front of it.
    expect(inputs.slice(1)).toEqual(['echo two', 'echo three']);
  });

  it('Codex: a team role effort goes on turn/start as Codex reasoning effort (max is xhigh)', async () => {
    const fake = fakeCodex();
    const events = await collect(fake.engine, 'plain', { threadId: 'thread-effort', effort: 'max' });
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
    const start = fake.received().find((r) => r.msg.method === 'turn/start')?.msg.params as { effort?: string } | undefined;
    expect(start?.effort).toBe('xhigh');
  });

  it('Codex: thread/start (developer instructions) once, its first input fixed, later turns only the text', async () => {
    const fake = fakeCodex();
    const hashes: string[] = [];
    for (let turn = 0; turn < 3; turn += 1) {
      const events = await collect(fake.engine, 'plain', { threadId: 'thread-1', instructions: ROLE, history });
      expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
      const sent = fake.received();
      const start = sent.find((r) => r.msg.method === 'thread/start')?.msg.params;
      const firstInput = (sent.find((r) => r.msg.method === 'turn/start')?.msg.params as { input: unknown } | undefined)?.input;
      hashes.push(hash([start, firstInput]));
    }
    expect(new Set(hashes).size).toBe(1);
    const inputs = fake
      .received()
      .filter((r) => r.msg.method === 'turn/start')
      .map((r) => (r.msg.params as { input: { text: string }[] }).input[0]?.text);
    expect(inputs.slice(1)).toEqual(['plain', 'plain']);
    expect(fake.received().filter((r) => r.msg.method === 'thread/start')).toHaveLength(1);
  });

  for (const systemPrompt of [true, false]) {
    it(`ACP (${systemPrompt ? 'systemPrompt in session/new' : 'instructions lead the first prompt'}): session/new and the first prompt are fixed`, async () => {
      const log = join(dir, `acp-${String(systemPrompt)}.log`);
      const engine = fakeAcpEngine({ env: { FAKE_ACP_LOG: log, ...(systemPrompt && { FAKE_ACP_SYSTEM_PROMPT: '1' }) } });
      const hashes: string[] = [];
      for (let turn = 0; turn < 3; turn += 1) {
        const events = await collect(engine, 'echo', { threadId: 'thread-1', instructions: ROLE, history });
        expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
        const sent = readAgentLog(log).map((e) => e.msg);
        const created = sent.find((m) => m['method'] === 'session/new')?.['params'];
        const firstPrompt = (sent.find((m) => m['method'] === 'session/prompt')?.['params'] as { prompt: unknown } | undefined)?.prompt;
        hashes.push(hash([created, firstPrompt]));
      }
      expect(new Set(hashes).size).toBe(1);
      const prompts = readAgentLog(log)
        .map((e) => e.msg)
        .filter((m) => m['method'] === 'session/prompt')
        .map((m) => (m['params'] as { prompt: { text: string }[] }).prompt[0]?.text);
      expect(prompts.slice(1)).toEqual(['echo', 'echo']);
      expect(prompts[0]?.startsWith(systemPrompt ? '<conversation_so_far>' : `Instructions for this conversation:\n${ROLE}`)).toBe(true);
    });
  }

  /** Drops Anthropic's cache breakpoint marks, which move to the newest block on every request. */
  const unmarked = (value: unknown): unknown =>
    JSON.parse(JSON.stringify(value, (key, v: unknown) => (key === 'cache_control' ? undefined : v)));

  it('Anthropic Messages API: tools, system and earlier messages are byte-identical; each request only appends', async () => {
    const { tools } = skillBridge();
    const log: AnthropicLog[] = [];
    const provider: ApiProvider = {
      id: 'anthropic',
      baseUrl: 'https://api.anthropic.com/v1',
      place: 'cloud',
      apiKey: async () => 'sk-ant-test',
      defaultModel: 'claude-haiku-4-5',
      billing: 'list_price',
    };
    // Every turn uses a skill, then answers.
    const reply = (body: AnthropicBody) => {
      const last = body.messages.at(-1)?.content.at(-1);
      return last?.['type'] === 'tool_result'
        ? { lines: anthropicSse([{ text: 'Done.' }]) }
        : { lines: anthropicSse([{ tool: { id: `toolu_${String(body.messages.length)}`, name: 'skills__use', json: ['{"name":"b-steps"}'] } }]) };
    };
    const engine = new AnthropicApiEngine({ id: 'api-anthropic', provider, tools, fetch: anthropicFetch({ log, reply }) });
    const hashes: string[] = [];
    let before: unknown[] = [];
    for (const prompt of ['first', 'second', 'third']) {
      const at = log.length;
      const events = await collect(engine, prompt, { threadId: 'thread-1', instructions: ROLE, history, onEvent: approveAll(engine) });
      expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
      for (const entry of log.slice(at)) {
        const body = unmarked(entry.body) as AnthropicBody;
        hashes.push(hash([body.tools, body.system, body.messages[0]]));
        // The conversation only grows: what the previous request sent is the start of this one.
        expect(body.messages.slice(0, before.length)).toEqual(before);
        before = body.messages;
      }
    }
    expect(log.length).toBe(6);
    expect(new Set(hashes).size).toBe(1);
  });

  it('OpenAI-compatible API: tools, system and earlier messages are byte-identical; each request only appends', async () => {
    const { tools } = skillBridge();
    const log: FakeFetchLog[] = [];
    const provider: ApiProvider = {
      id: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      place: 'cloud',
      apiKey: async () => 'sk-test',
      defaultModel: 'gpt-4.1-mini',
      billing: 'list_price',
    };
    const reply = (body: { messages: { role: string }[] }) =>
      body.messages.at(-1)?.role === 'tool'
        ? { lines: sse('openai', [{ content: 'Done.' }]) }
        : {
            lines: sse('openai', [
              { toolCalls: [{ index: 0, id: `call_${String(body.messages.length)}`, name: 'skills__use', args: '{"name":"b-steps"}' }] },
              { finish: 'tool_calls' },
            ]),
          };
    const engine = new OpenAiCompatEngine({ id: 'api-openai', provider, tools, fetch: fakeFetch('openai', { log, reply }) });
    const hashes: string[] = [];
    let before: unknown[] = [];
    for (const prompt of ['first', 'second', 'third']) {
      const at = log.length;
      const events = await collect(engine, prompt, { threadId: 'thread-1', instructions: ROLE, history, onEvent: approveAll(engine) });
      expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
      for (const entry of log.slice(at)) {
        const { body } = entry;
        hashes.push(hash([body.tools, body.messages.slice(0, 2)]));
        expect(body.messages.slice(0, before.length)).toEqual(before);
        before = body.messages;
      }
    }
    expect(log.length).toBe(6);
    expect(new Set(hashes).size).toBe(1);
  });
});
