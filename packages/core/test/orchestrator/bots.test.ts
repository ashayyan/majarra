/**
 * P2-B1: a thread that belongs to a bot runs with that bot's role prompt and model. The role text
 * stays fixed per thread (P1.5-B4) until the bot changes; then the next turn picks up the new
 * text, which on Claude changes the config fingerprint and so starts a new process.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import type { EngineEvent, RunEventPayload } from '@majarra/shared';
import { EngineRouter } from '../../src/engines/engine-router.js';
import { FakeEngine } from '../../src/engines/fake-engine.js';
import type { EngineAdapter, EngineRunRequest, EngineWarmRequest } from '../../src/engines/types.js';
import { Orchestrator, type OrchestratorOptions } from '../../src/orchestrator/orchestrator.js';
import { BotStore, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';
import { closeReplayAdapters, replayAdapter } from '../claude/replay.js';

let db: DatabaseSync;
let threads: ThreadStore;
let bots: BotStore;
beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  bots = new BotStore(db);
});
afterEach(async () => {
  await closeReplayAdapters();
  db.close();
});

class RecordingEngine implements EngineAdapter {
  readonly id = 'recording';
  readonly runs: EngineRunRequest[] = [];
  readonly warms: EngineWarmRequest[] = [];
  readonly #inner = new FakeEngine();
  detect = (): ReturnType<FakeEngine['detect']> => this.#inner.detect();
  send = (runId: string, input: Parameters<FakeEngine['send']>[1]): Promise<void> => this.#inner.send(runId, input);
  start(request: EngineRunRequest, signal: AbortSignal): AsyncIterable<EngineEvent> {
    this.runs.push(request);
    return this.#inner.start(request, signal);
  }
  prewarm(request: EngineWarmRequest): Promise<boolean> {
    this.warms.push(request);
    return Promise.resolve(true);
  }
}

const make = (engine: EngineAdapter, extra: Partial<OrchestratorOptions> = {}): Orchestrator =>
  new Orchestrator({
    db,
    threads,
    engine,
    onEvent: () => undefined,
    threadConfigFor: (id) => bots.threadConfig(id),
    ...extra,
  });

describe('Orchestrator with bots (P2-B1)', () => {
  it("a bot thread's turns carry the bot's role prompt and model; rows name the bot", async () => {
    const bot = bots.create({ name: 'R', avatar: 'oasis', rolePrompt: 'You research.', model: 'haiku' });
    const threadId = threads.create({ title: 't', botId: bot.id }).id;
    const engine = new RecordingEngine();
    const orch = make(engine, { model: 'default-model' });
    await orch.send({ threadId, text: 'hello' }).done;
    await orch.prewarm(threadId);

    expect(engine.runs[0]).toMatchObject({ instructions: 'You research.', model: 'haiku' });
    expect(engine.warms).toEqual([{ threadId, instructions: 'You research.', model: 'haiku', engine: 'claude' }]);
    expect(db.prepare('SELECT bot_id, model FROM run').all()).toEqual([{ bot_id: bot.id, model: 'haiku' }]);
    expect(db.prepare("SELECT DISTINCT bot_id FROM message WHERE role = 'assistant'").all()).toEqual([{ bot_id: bot.id }]);
    expect(db.prepare('SELECT DISTINCT bot_id, model FROM usage_event').all()).toEqual([{ bot_id: bot.id, model: 'haiku' }]);
  });

  it("a bot's turns and warms name its engine; the run and usage rows record the engine that ran (D26)", async () => {
    const copilot = bots.create({ name: 'C', avatar: 'sky', engine: 'copilot' });
    const threadId = threads.create({ title: 't', botId: copilot.id }).id;
    const inner = new RecordingEngine();
    const engine = new EngineRouter({ defaultEngine: 'claude', engines: { claude: new FakeEngine(), copilot: inner } });
    const orch = make(engine);
    await orch.prewarm(threadId);
    await orch.send({ threadId, text: 'hello' }).done;
    expect(inner.runs[0]?.engine).toBe('copilot');
    expect(inner.warms[0]?.engine).toBe('copilot');
    expect(db.prepare('SELECT engine FROM run').all()).toEqual([{ engine: 'copilot' }]);
    expect(db.prepare('SELECT DISTINCT engine FROM usage_event').all()).toEqual([{ engine: 'copilot' }]);
  });

  it("a bot's backups go with its turns; when one takes over, the run and usage rows name it (P3-B7)", async () => {
    const bot = bots.create({ name: 'B', avatar: 'sky', model: 'sonnet', fallbacks: [{ engine: 'openai', model: 'gpt-5-mini' }] });
    const threadId = threads.create({ title: 't', botId: bot.id }).id;
    const down: EngineAdapter = {
      id: 'claude',
      detect: () => new FakeEngine().detect(),
      send: () => Promise.resolve(),
      async *start(request: EngineRunRequest) {
        yield { runId: request.runId, seq: 0, type: 'error', code: 'RATE_LIMITED', message: 'busy', retryable: true } as EngineEvent;
      },
    };
    const openai = new RecordingEngine();
    const engine = new EngineRouter({ defaultEngine: 'claude', engines: { claude: down, openai } });
    const events: RunEventPayload[] = [];
    const orch = make(engine, { onEvent: (p) => events.push(p) });
    await orch.send({ threadId, text: 'hello' }).done;
    expect(openai.runs[0]).toMatchObject({ engine: 'openai', model: 'gpt-5-mini', prompt: 'hello' });
    // The chat hears which backup answered and why.
    expect(events.find((p) => p.event.type === 'result')?.event).toMatchObject({
      status: 'completed',
      fallback: { engine: 'openai', reason: 'RATE_LIMITED' },
    });
    expect(db.prepare('SELECT engine, model, status FROM run').all()).toEqual([{ engine: 'openai', model: 'gpt-5-mini', status: 'done' }]);
    expect(db.prepare('SELECT DISTINCT engine, model FROM usage_event').all()).toEqual([{ engine: 'openai', model: 'gpt-5-mini' }]);
  });

  it('an engine cannot claim a backup answered; only a real switch puts it on the result (P3-B7)', async () => {
    const claiming: EngineAdapter = {
      id: 'claude',
      detect: () => new FakeEngine().detect(),
      send: () => Promise.resolve(),
      async *start(request: EngineRunRequest) {
        yield { runId: request.runId, seq: 0, type: 'result', status: 'completed', fallback: { engine: 'codex', reason: 'NETWORK' } } as EngineEvent;
      },
    };
    const threadId = threads.create({ title: 't' }).id;
    const events: RunEventPayload[] = [];
    await make(new EngineRouter({ defaultEngine: 'claude', engines: { claude: claiming } }), { onEvent: (p) => events.push(p) }).send({ threadId, text: 'hi' }).done;
    expect(events.find((p) => p.event.type === 'result')?.event).not.toHaveProperty('fallback');
  });

  it("a bot's backups go with each turn in order, a default model as none (P3-B7)", async () => {
    const bot = bots.create({ name: 'B', avatar: 'sky', fallbacks: [{ engine: 'openai', model: null }, { engine: 'codex', model: 'o3' }] });
    const threadId = threads.create({ title: 't', botId: bot.id }).id;
    const engine = new RecordingEngine();
    await make(engine).send({ threadId, text: 'hello' }).done;
    expect(engine.runs[0]?.fallbacks).toEqual([{ engine: 'openai' }, { engine: 'codex', model: 'o3' }]);
  });

  it("short messages on an API engine go to the bot's light model; long ones and goals stay heavy (P3-B7)", async () => {
    const bot = bots.create({ name: 'L', avatar: 'sky', engine: 'openai', model: 'gpt-5', lightModel: 'gpt-5-mini' });
    const threadId = threads.create({ title: 't', botId: bot.id }).id;
    const openai = new RecordingEngine();
    const routed: { engine: string; reason: string }[] = [];
    const orch = make(new EngineRouter({ defaultEngine: 'claude', engines: { claude: new FakeEngine(), openai } }), {
      onLightRoute: ({ engine, reason }) => routed.push({ engine, reason }),
    });
    await orch.send({ threadId, text: 'thanks!' }).done;
    await orch.send({ threadId, text: 'Please write a plan.\n'.repeat(20) }).done;
    await orch.send({ threadId, text: 'ok', goal: true }).done;
    expect(openai.runs.map((r) => r.model)).toEqual(['gpt-5-mini', 'gpt-5', 'gpt-5']);
    expect(routed).toEqual([{ engine: 'openai', reason: 'short' }]);
    expect(db.prepare('SELECT model FROM run ORDER BY rowid').all()).toEqual([{ model: 'gpt-5-mini' }, { model: 'gpt-5' }, { model: 'gpt-5' }]);
    expect(db.prepare('SELECT DISTINCT model FROM usage_event ORDER BY model').all()).toEqual([{ model: 'gpt-5' }, { model: 'gpt-5-mini' }]);
  });

  it('a model picked for the chat is never rerouted, nor are attached files (P3-B7)', async () => {
    const bot = bots.create({ name: 'L', avatar: 'sky', engine: 'openai', model: 'gpt-5', lightModel: 'gpt-5-mini' });
    const pinnedThread = threads.create({ title: 'p', botId: bot.id }).id;
    const openai = new RecordingEngine();
    const engine = new EngineRouter({ defaultEngine: 'claude', engines: { claude: new FakeEngine(), openai } });
    await make(engine, { threadChoiceFor: (id) => (id === pinnedThread ? { model: 'gpt-5.1' } : undefined) }).send({ threadId: pinnedThread, text: 'hi' }).done;
    const other = threads.create({ title: 'a', botId: bot.id }).id;
    await make(engine).send({ threadId: other, text: 'hi', context: { source: 'notes.txt', text: 'x' } }).done;
    expect(openai.runs.map((r) => r.model)).toEqual(['gpt-5.1', 'gpt-5']);
  });

  it('near the budget every turn goes light (P3-B7, P9-B8)', async () => {
    const bot = bots.create({ name: 'L', avatar: 'sky', engine: 'openai', model: 'gpt-5', lightModel: 'gpt-5-mini' });
    const threadId = threads.create({ title: 't', botId: bot.id }).id;
    const openai = new RecordingEngine();
    let spentUsd = 0.5;
    const budget = { check: () => ({ botId: bot.id, capUsd: 1, spentUsd }), runCostUsd: () => 0 };
    const orch = make(new EngineRouter({ defaultEngine: 'claude', engines: { claude: new FakeEngine(), openai } }), { budget });
    const long = 'Please write a plan.\n'.repeat(20);
    await orch.send({ threadId, text: long }).done;
    spentUsd = 0.85;
    await orch.send({ threadId, text: long }).done;
    expect(openai.runs.map((r) => r.model)).toEqual(['gpt-5', 'gpt-5-mini']);
  });

  it('a subscription CLI bot is never rerouted (P9-B8)', async () => {
    const bot = bots.create({ name: 'C', avatar: 'sky', model: 'sonnet' });
    // The store refuses a light model on a CLI; a row written around it is still not rerouted.
    db.prepare('UPDATE bot SET light_model = ? WHERE id = ?').run('haiku', bot.id);
    const threadId = threads.create({ title: 't', botId: bot.id }).id;
    const engine = new RecordingEngine();
    await make(engine).send({ threadId, text: 'hi' }).done;
    expect(engine.runs[0]?.model).toBe('sonnet');
  });

  it('a plain thread keeps the orchestrator defaults and sends no model', async () => {
    const threadId = threads.create({ title: 'plain' }).id;
    const engine = new RecordingEngine();
    const orch = make(engine, { model: 'default-model', instructionsFor: () => 'fallback role' });
    await orch.send({ threadId, text: 'hello' }).done;
    expect(engine.runs[0]).not.toHaveProperty('model');
    expect(engine.runs[0]).not.toHaveProperty('engine');
    expect(engine.runs[0]?.instructions).toBe('fallback role');
    expect(db.prepare('SELECT bot_id, model FROM run').all()).toEqual([{ bot_id: null, model: 'default-model' }]);
  });

  it('a goal send hands the engine its text as the goal; a plain send carries none (P11-B1)', async () => {
    const threadId = threads.create({ title: 'goal' }).id;
    const engine = new RecordingEngine();
    const orch = make(engine);
    await orch.send({ threadId, text: 'Step 1 of 2: write the page', goal: true }).done;
    await orch.send({ threadId, text: 'hello' }).done;
    expect(engine.runs[0]?.goal).toEqual({ objective: 'Step 1 of 2: write the page' });
    expect(engine.runs[0]?.prompt).toBe('Step 1 of 2: write the page');
    expect(engine.runs[1]).not.toHaveProperty('goal');
    // The stored message is the text alone.
    expect((threads.get(threadId)?.messages ?? []).filter((m) => m.role === 'user').map((m) => m.text)).toEqual(['Step 1 of 2: write the page', 'hello']);
  });

  it('the role text stays fixed per thread until forgetBot; then the next turn uses the new prompt', async () => {
    const bot = bots.create({ name: 'G', avatar: 'sky', rolePrompt: 'old role' });
    const other = bots.create({ name: 'H', avatar: 'rose', rolePrompt: 'other role' });
    const threadId = threads.create({ title: 't', botId: bot.id }).id;
    const otherThread = threads.create({ title: 'u', botId: other.id }).id;
    const engine = new RecordingEngine();
    const orch = make(engine);
    await orch.send({ threadId, text: 'one' }).done;
    await orch.send({ threadId: otherThread, text: 'one' }).done;

    // Changed in the store but not announced: the cached text stays (cache-stable prefix).
    bots.update(bot.id, { rolePrompt: 'new role' });
    bots.update(other.id, { rolePrompt: 'other new' });
    await orch.send({ threadId, text: 'two' }).done;
    expect(engine.runs.at(-1)?.instructions).toBe('old role');

    orch.forgetBot(bot.id);
    await orch.send({ threadId, text: 'three' }).done;
    await orch.send({ threadId: otherThread, text: 'two' }).done;
    expect(engine.runs.map((r) => r.instructions)).toEqual([
      'old role',
      'other role',
      'old role',
      'new role',
      // Only the named bot's threads were dropped.
      'other role',
    ]);
  });

  it('after a bot is archived and forgotten, its thread runs with no bot', async () => {
    const bot = bots.create({ name: 'G', avatar: 'sky', rolePrompt: 'role', model: 'haiku' });
    const threadId = threads.create({ title: 't', botId: bot.id }).id;
    const engine = new RecordingEngine();
    const orch = make(engine);
    await orch.send({ threadId, text: 'one' }).done;
    expect(bots.delete(bot.id)).toEqual({ archived: true });
    orch.forgetBot(bot.id);
    await orch.send({ threadId, text: 'two' }).done;
    expect(engine.runs[1]).not.toHaveProperty('instructions');
    expect(engine.runs[1]).not.toHaveProperty('model');
    expect(db.prepare('SELECT bot_id FROM run ORDER BY rowid').all()).toEqual([{ bot_id: bot.id }, { bot_id: null }]);
  });

  it('forgetThread drops one thread only', async () => {
    let version = 1;
    const engine = new RecordingEngine();
    const orch = make(engine, { instructionsFor: (id) => `${id === a ? 'a' : 'b'}${version}` });
    const a = threads.create({ title: 'a' }).id;
    const b = threads.create({ title: 'b' }).id;
    await orch.send({ threadId: a, text: 'one' }).done;
    await orch.send({ threadId: b, text: 'one' }).done;
    version = 2;
    orch.forgetThread(a);
    await orch.send({ threadId: a, text: 'two' }).done;
    await orch.send({ threadId: b, text: 'two' }).done;
    expect(engine.runs.map((r) => r.instructions)).toEqual(['a1', 'b1', 'a2', 'b1']);
  });
});

describe('bot role prompt change on the real Claude path (P2-B1 + P1.5-B4)', () => {
  interface Echo {
    turn: number;
    pid: number;
  }
  const lastEcho = (threadId: string): Echo => {
    const row = db
      .prepare("SELECT text FROM message WHERE thread_id = ? AND role = 'assistant' ORDER BY rowid DESC LIMIT 1")
      .get(threadId) as { text: string };
    expect(row.text.startsWith('ECHO')).toBe(true);
    return JSON.parse(row.text.slice('ECHO'.length)) as Echo;
  };

  it('same prompt → same warm process; updated prompt → a new process on the next turn', async () => {
    const bot = bots.create({ name: 'G', avatar: 'sky', rolePrompt: 'role A' });
    const threadId = threads.create({ title: 't', botId: bot.id }).id;
    const orch = make(replayAdapter());

    expect(await orch.send({ threadId, text: 'echo one' }).done).toBe('done');
    const first = lastEcho(threadId);
    expect(await orch.send({ threadId, text: 'echo two' }).done).toBe('done');
    expect(lastEcho(threadId).pid).toBe(first.pid);

    bots.update(bot.id, { rolePrompt: 'role B' });
    orch.forgetBot(bot.id);
    expect(await orch.send({ threadId, text: 'echo three' }).done).toBe('done');
    const after = lastEcho(threadId);
    expect(after.pid).not.toBe(first.pid);
    expect(after.turn).toBe(1);
  });

  it("a bot's model goes into the Claude argv, so changing it also starts a new process", async () => {
    const bot = bots.create({ name: 'G', avatar: 'sky', model: 'sonnet' });
    const threadId = threads.create({ title: 't', botId: bot.id }).id;
    const orch = make(replayAdapter());
    await orch.send({ threadId, text: 'echo one' }).done;
    const first = lastEcho(threadId);
    bots.update(bot.id, { model: 'haiku' });
    orch.forgetBot(bot.id);
    await orch.send({ threadId, text: 'echo two' }).done;
    expect(lastEcho(threadId).pid).not.toBe(first.pid);
  });
});

describe('a bot says who it is from its description (P12-B12)', () => {
  it('"who are you?" runs with the description in the instructions, and a new description reaches the next turn', async () => {
    const bot = bots.create({ name: 'Planner', avatar: 'sky', rolePrompt: 'Plan carefully.', description: 'I plan trips.' });
    const threadId = threads.create({ title: 't', botId: bot.id }).id;
    const engine = new RecordingEngine();
    const orch = make(engine);
    await orch.send({ threadId, text: 'who are you?' }).done;
    expect(engine.runs[0]?.instructions).toMatch(/^Plan carefully\.\n\nAbout you, .*"I plan trips\."/);
    expect(engine.runs[0]?.instructions).toContain('When someone asks who you are or what you do, answer from this description');

    bots.update(bot.id, { description: 'I plan trips and book hotels.' });
    orch.forgetBot(bot.id); // as bot.update does in main
    await orch.send({ threadId, text: 'and now?' }).done;
    expect(engine.runs[1]?.instructions).toContain('"I plan trips and book hotels."');
  });
});
