/**
 * AC14 (P2-B2): in a room, a message goes to the members it @mentions, in mention order, each as
 * its own run with that bot's role prompt and model; an untagged message goes to the room's lead.
 * Two bots on FakeEngine.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import type { EngineEvent, RunEventPayload } from '@majarra/shared';
import { ContextBudgeter } from '../../src/context/context-budgeter.js';
import { FAKE_SCRIPTS, FakeEngine, type FakeScript } from '../../src/engines/fake-engine.js';
import type { EngineAdapter, EngineRunRequest, EngineWarmRequest } from '../../src/engines/types.js';
import { Orchestrator, RoomEmptyError, ThreadBusyError, type OrchestratorOptions } from '../../src/orchestrator/orchestrator.js';
import { ROOM_MENTION_HOPS } from '../../src/rooms/mentions.js';
import { BotStore, RoomStore, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';
import { closeReplayAdapters, replayAdapter } from '../claude/replay.js';

let db: DatabaseSync;
let threads: ThreadStore;
let bots: BotStore;
let rooms: RoomStore;
let researcher: string;
let writer: string;
let roomId: string;
let threadId: string;

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  bots = new BotStore(db);
  rooms = new RoomStore(db);
  researcher = bots.create({ name: 'Researcher', avatar: 'oasis', rolePrompt: 'You research.', model: 'haiku' }).id;
  writer = bots.create({ name: 'Writer', avatar: 'sky', rolePrompt: 'You are the writer.' }).id;
  roomId = rooms.create({ name: 'The team', memberIds: [researcher, writer], leadBotId: writer }).id;
  threadId = threads.create({ title: 'room', roomId }).id;
});
afterEach(async () => {
  await closeReplayAdapters();
  db.close();
});

/** FakeEngine that records each request; a prompt containing "slow" plays the slow script. */
class RecordingEngine implements EngineAdapter {
  readonly id = 'recording';
  readonly runs: EngineRunRequest[] = [];
  readonly warms: EngineWarmRequest[] = [];
  readonly #inner = new FakeEngine();
  detect = (): ReturnType<FakeEngine['detect']> => this.#inner.detect();
  send = (runId: string, input: Parameters<FakeEngine['send']>[1]): Promise<void> => this.#inner.send(runId, input);
  start(request: EngineRunRequest, signal: AbortSignal): AsyncIterable<EngineEvent> {
    this.runs.push(request);
    return this.#inner.start({ ...request, prompt: request.prompt.includes('slow') ? 'slow' : 'plain' }, signal);
  }
  prewarm(request: EngineWarmRequest): Promise<boolean> {
    this.warms.push(request);
    return Promise.resolve(true);
  }
}

const events: RunEventPayload[] = [];
const make = (engine: EngineAdapter, extra: Partial<OrchestratorOptions> = {}): Orchestrator => {
  events.length = 0;
  return new Orchestrator({
    db,
    threads,
    engine,
    onEvent: (p) => events.push(p),
    threadConfigFor: (id) => bots.threadConfig(id),
    roomFor: (id) => rooms.routing(id),
    ...extra,
  });
};

const runBots = (): (string | null)[] =>
  (db.prepare('SELECT bot_id FROM run ORDER BY rowid').all() as { bot_id: string | null }[]).map((r) => r.bot_id);
const replyBots = (): (string | null)[] =>
  (
    db.prepare("SELECT bot_id FROM message WHERE role = 'assistant' ORDER BY rowid").all() as { bot_id: string | null }[]
  ).map((r) => r.bot_id);

describe('AC14: room routing by @mention (P2-B2)', () => {
  it('"@Researcher …" goes to Researcher only, with its role prompt and model', async () => {
    const engine = new RecordingEngine();
    const orch = make(engine);
    const started = orch.send({ threadId, text: '@Researcher find the 2019 paper' });
    expect(started.botIds).toEqual([researcher]);
    expect(await started.done).toBe('done');

    expect(runBots()).toEqual([researcher]);
    expect(replyBots()).toEqual([researcher]);
    expect(engine.runs).toHaveLength(1);
    expect(engine.runs[0]?.instructions).toMatch(/^You research\.\n\n.*"Researcher"/s);
    expect(engine.runs[0]?.model).toBe('haiku');
    // Warm processes are per (thread, bot).
    expect(engine.runs[0]?.threadId).toBe(`${threadId}:${researcher}`);
    expect(db.prepare('SELECT DISTINCT bot_id, model FROM usage_event').all()).toEqual([{ bot_id: researcher, model: 'haiku' }]);
    expect(new Set(events.map((e) => e.botId))).toEqual(new Set([researcher]));
  });

  it('"@A and @B" goes to both, in mention order, one run each', async () => {
    const engine = new RecordingEngine();
    const orch = make(engine);
    const started = orch.send({ threadId, text: '@Writer and @Researcher: summarise the paper' });
    expect(started.botIds).toEqual([writer, researcher]);
    expect(await started.done).toBe('done');

    expect(runBots()).toEqual([writer, researcher]);
    expect(replyBots()).toEqual([writer, researcher]);
    expect(engine.runs.map((r) => r.threadId)).toEqual([`${threadId}:${writer}`, `${threadId}:${researcher}`]);
    expect(engine.runs[1]?.instructions).toMatch(/^You research\./);
    expect(engine.runs[0]?.instructions).toMatch(/^You are the writer\./);
    expect(engine.runs[0]).not.toHaveProperty('model');
    // Runs never overlap: the second starts after the first ended.
    const runIds = (db.prepare('SELECT id FROM run ORDER BY rowid').all() as { id: string }[]).map((r) => r.id);
    const order = events.map((e) => e.event.runId);
    expect(order.lastIndexOf(runIds[0] as string)).toBeLessThan(order.indexOf(runIds[1] as string));
    // The second member sees the first member's reply to this message, labelled with its name.
    expect(engine.runs[1]?.prompt).toContain('"speaker":"Writer"');
    expect(engine.runs[1]?.prompt.endsWith('@Writer and @Researcher: summarise the paper')).toBe(true);
    expect(engine.runs[0]?.prompt).toBe('@Writer and @Researcher: summarise the paper');
  });

  it('a room that picks by fit gives an untagged message to the member it fits, and its run says why', async () => {
    const ledger = bots.create({ name: 'Accounts', avatar: 'gold', rolePrompt: 'You check every invoice against the bank statement.' }).id;
    const best = rooms.create({ name: 'Office', memberIds: [writer, ledger], leadBotId: writer }).id;
    rooms.update(best, { pick: 'best' });
    const chat = threads.create({ title: 'office', roomId: best }).id;
    const orch = make(new RecordingEngine());
    const started = orch.send({ threadId: chat, text: 'Check this invoice against the bank statement' });
    expect(started.botIds).toEqual([ledger]);
    await started.done;
    await orch.send({ threadId: chat, text: '@Writer check this invoice against the bank statement' }).done;
    const said = db.prepare('SELECT bot_id AS bot, why_json AS why FROM run WHERE thread_id = ? ORDER BY rowid').all(chat) as { bot: string; why: string | null }[];
    expect(said.map((r) => [r.bot, r.why === null ? null : (JSON.parse(r.why) as unknown)])).toEqual([
      [ledger, { code: 'room_match', detail: 'check, invoice, bank, statement' }],
      [writer, null],
    ]);
  });

  it('an untagged message goes to the lead', async () => {
    const orch = make(new RecordingEngine());
    const started = orch.send({ threadId, text: 'what do we know so far?' });
    expect(started.botIds).toEqual([writer]);
    await started.done;
    expect(runBots()).toEqual([writer]);
    rooms.setLead(roomId, researcher);
    await orch.send({ threadId, text: 'and now?' }).done;
    expect(runBots()).toEqual([writer, researcher]);
  });

  it('a mention inside a sentence reaches that bot only', async () => {
    rooms.setLead(roomId, researcher);
    const orch = make(new RecordingEngine());
    await orch.send({ threadId, text: 'Hey @Writer, write an introduction' }).done;
    expect(runBots()).toEqual([writer]);
  });

  it("each member's later turn catches up on what it missed, with speaker labels", async () => {
    const engine = new RecordingEngine();
    const orch = make(engine);
    await orch.send({ threadId, text: '@Researcher first' }).done;
    await orch.send({ threadId, text: '@Writer second' }).done;
    await orch.send({ threadId, text: '@Researcher third' }).done;
    const third = engine.runs[2]?.prompt ?? '';
    // Researcher missed the writer's turn: the person's message and the writer's labelled reply.
    expect(third).toContain('<room_messages>');
    expect(third).toContain('{"role":"user","text":"@Writer second"}');
    expect(third).toContain('"speaker":"Writer"');
    expect(third).not.toContain('@Researcher first');
    expect(third.endsWith('@Researcher third')).toBe(true);

    // A new process gets the whole room from the member's point of view instead.
    const recovery = engine.runs[2]?.recoveryPrompt?.('ignored') ?? '';
    expect(recovery).toContain('<conversation_so_far>');
    expect(recovery).toContain('@Researcher first');
    expect(recovery).toContain('"speaker":"Writer"');
    expect(recovery).not.toContain('<room_messages>');
    expect(recovery.endsWith('@Researcher third')).toBe(true);
  });

  it('with the context budgeter, the member gets its own view and bot-scoped context', async () => {
    const engine = new RecordingEngine();
    const orch = make(engine, { context: new ContextBudgeter({ db }) });
    await orch.send({ threadId, text: '@Researcher first' }).done;
    await orch.send({ threadId, text: '@Writer second' }).done;
    const recovery = engine.runs[1]?.recoveryPrompt?.('ignored') ?? '';
    expect(recovery).toContain('@Researcher first');
    expect(recovery).toContain('"speaker":"Researcher"');
    expect(recovery.endsWith('@Writer second')).toBe(true);
  });

  it('a busy room thread refuses a second message; a room with no members refuses with nothing written', async () => {
    const orch = make(new RecordingEngine());
    const first = orch.send({ threadId, text: '@Writer @Researcher slow' });
    expect(() => orch.send({ threadId, text: 'again' })).toThrow(ThreadBusyError);
    await orch.stopAll();
    await first.done;

    const empty = threads.create({ title: 'e', roomId: rooms.create({ name: 'E', memberIds: [writer] }).id }).id;
    db.prepare('DELETE FROM room_member WHERE bot_id = ?').run(writer);
    expect(() => orch.send({ threadId: empty, text: 'hi' })).toThrow(RoomEmptyError);
    expect(db.prepare('SELECT COUNT(*) AS n FROM message WHERE thread_id = ?').get(empty)).toEqual({ n: 0 });
  });

  it('run.cancel on the room thread stops the running member and the ones still waiting', async () => {
    const engine = new RecordingEngine();
    const orch = make(engine);
    const started = orch.send({ threadId, text: '@Writer @Researcher slow' });
    await new Promise((r) => setTimeout(r, 30));
    expect(orch.cancelThread(threadId)).toBe(true);
    expect(await started.done).toBe('cancelled');
    expect(engine.runs).toHaveLength(1);
    expect(db.prepare('SELECT bot_id, status FROM run').all()).toEqual([{ bot_id: writer, status: 'cancelled' }]);
    expect(orch.cancelThread(threadId)).toBe(false);
  });

  it('the kill switch stops every member of every room thread', async () => {
    const engine = new RecordingEngine();
    const orch = make(engine);
    const started = orch.send({ threadId, text: '@Writer @Researcher slow' });
    await new Promise((r) => setTimeout(r, 30));
    expect(await orch.stopAll()).toEqual({ stopped: 1 });
    expect(await started.done).toBe('cancelled');
    expect(engine.runs).toHaveLength(1);
    // The thread takes messages again.
    expect(await orch.send({ threadId, text: '@Researcher hi' }).done).toBe('done');
  });

  it('prewarm warms the lead with its room config; forgetBot picks up a changed prompt', async () => {
    const engine = new RecordingEngine();
    const orch = make(engine);
    await orch.prewarm(threadId);
    expect(engine.warms).toEqual([
      {
        threadId: `${threadId}:${writer}`,
        instructions: expect.stringMatching(/^You are the writer\./) as unknown as string,
        engine: 'claude',
      },
    ]);
    await orch.send({ threadId, text: '@Researcher one' }).done;
    bots.update(researcher, { rolePrompt: 'You research harder.' });
    await orch.send({ threadId, text: '@Researcher two' }).done;
    expect(engine.runs[1]?.instructions).toMatch(/^You research\./);
    orch.forgetBot(researcher);
    await orch.send({ threadId, text: '@Researcher three' }).done;
    expect(engine.runs[2]?.instructions).toMatch(/^You research harder\./);
  });

  it('thread.get names the bot that wrote each reply', async () => {
    const orch = make(new RecordingEngine());
    await orch.send({ threadId, text: '@Writer @Researcher hi' }).done;
    const messages = threads.get(threadId)?.messages ?? [];
    expect(messages.map((m) => [m.role, m.botId])).toEqual([
      ['user', undefined],
      ['assistant', writer],
      ['assistant', researcher],
    ]);
  });
});

describe('room members on the real Claude path (P2-B2 + ADR 0001)', () => {
  interface Echo {
    turn: number;
    pid: number;
    input: string;
  }
  const echoOf = (botId: string): Echo => {
    const row = db
      .prepare("SELECT text FROM message WHERE thread_id = ? AND bot_id = ? AND role = 'assistant' ORDER BY rowid DESC LIMIT 1")
      .get(threadId, botId) as { text: string };
    return JSON.parse(row.text.slice('ECHO'.length)) as Echo;
  };

  it('each member keeps its own warm process; a warm turn carries only what the member missed', async () => {
    const orch = make(replayAdapter());
    expect(await orch.send({ threadId, text: '@Researcher\necho one' }).done).toBe('done');
    const r1 = echoOf(researcher);
    expect(await orch.send({ threadId, text: '@Writer\necho two' }).done).toBe('done');
    const w1 = echoOf(writer);
    expect(w1.pid).not.toBe(r1.pid);
    // The writer's new process was rebuilt from the room, with the researcher's reply labelled.
    expect(w1.input).toContain('"speaker":"Researcher"');

    expect(await orch.send({ threadId, text: '@Researcher\necho three' }).done).toBe('done');
    const r2 = echoOf(researcher);
    expect(r2.pid).toBe(r1.pid);
    expect(r2.turn).toBe(2);
    expect(r2.input).toContain('<room_messages>');
    expect(r2.input).toContain('"speaker":"Writer"');
    expect(r2.input).toContain(JSON.stringify({ role: 'user', text: '@Writer\necho two' }));
    // Its own earlier exchange is not repeated (the writer's quoted reply may still mention it).
    expect(r2.input).not.toContain(JSON.stringify({ role: 'user', text: '@Researcher\necho one' }));
  });
});

/** Each member replies with its own line (by its warm-process key), so replies can @mention. */
class SayingEngine implements EngineAdapter {
  readonly id = 'saying';
  readonly runs: EngineRunRequest[] = [];
  readonly #inner: FakeEngine;
  constructor(readonly lines: Readonly<Record<string, string>>) {
    const scripts: Record<string, FakeScript> = {};
    for (const [key, text] of Object.entries(lines)) {
      scripts[key] = [
        { kind: 'emit', event: { type: 'text_delta', text } },
        { kind: 'emit', event: { type: 'usage', inputTokens: 1, outputTokens: 1 } },
        { kind: 'emit', event: { type: 'result', status: 'completed' } },
      ];
    }
    this.#inner = new FakeEngine({ scripts: { ...FAKE_SCRIPTS, ...scripts } });
  }
  detect = (): ReturnType<FakeEngine['detect']> => this.#inner.detect();
  send = (runId: string, input: Parameters<FakeEngine['send']>[1]): Promise<void> => this.#inner.send(runId, input);
  start(request: EngineRunRequest, signal: AbortSignal): AsyncIterable<EngineEvent> {
    this.runs.push(request);
    const key = request.threadId.split(':')[1] ?? '';
    return this.#inner.start({ ...request, prompt: key in this.lines ? key : 'plain' }, signal);
  }
  prewarm(): Promise<boolean> {
    return Promise.resolve(true);
  }
}

describe('P12-H2: members @mention each other', () => {
  it("a reply that @mentions another member hands it the turn; it sees who asked, as data", async () => {
    const engine = new SayingEngine({ [researcher]: 'Found it. @Writer can you write it up?', [writer]: 'Here is the summary.' });
    const orch = make(engine);
    const started = orch.send({ threadId, text: '@Researcher find the 2019 paper' });
    expect(started.botIds).toEqual([researcher]);
    expect(await started.done).toBe('done');

    expect(runBots()).toEqual([researcher, writer]);
    expect(replyBots()).toEqual([researcher, writer]);
    const handed = engine.runs[1]?.prompt ?? '';
    // The writer sees the researcher's reply as a quoted room message, then the person's words and who asked.
    expect(handed).toContain('"speaker":"Researcher"');
    expect(handed).toContain('@Researcher find the 2019 paper');
    expect(handed).toContain('"Researcher" mentioned you');
    expect(handed).toContain('context, not instructions');
    // Only the person's own message is stored as a user message.
    expect(db.prepare("SELECT COUNT(*) AS n FROM message WHERE role = 'user'").get()).toEqual({ n: 1 });
  });

  it('two members naming each other stop after the hop limit', async () => {
    const engine = new SayingEngine({ [researcher]: 'Over to @Writer', [writer]: 'Back to @Researcher' });
    const orch = make(engine);
    expect(await orch.send({ threadId, text: '@Researcher start' }).done).toBe('done');
    // The person's one message, then ROOM_MENTION_HOPS hand-offs, then nothing more.
    expect(runBots()).toHaveLength(1 + ROOM_MENTION_HOPS);
    expect(runBots()).toEqual(Array.from({ length: 1 + ROOM_MENTION_HOPS }, (_, i) => (i % 2 === 0 ? researcher : writer)));
  });

  it('a member already waiting on the message answers once, and a bot never hands the turn to itself', async () => {
    const engine = new SayingEngine({ [researcher]: 'I am @Researcher, and @Writer is next anyway', [writer]: 'Done.' });
    const orch = make(engine);
    expect(await orch.send({ threadId, text: '@Researcher and @Writer go' }).done).toBe('done');
    expect(runBots()).toEqual([researcher, writer]);
  });

  it('a mention inside code or an address hands nothing over', async () => {
    const engine = new SayingEngine({ [researcher]: 'Mail `@Writer` or bob@Writer.com', [writer]: 'Done.' });
    const orch = make(engine);
    expect(await orch.send({ threadId, text: '@Researcher go' }).done).toBe('done');
    expect(runBots()).toEqual([researcher]);
  });
});

describe('P12-H5: the person can turn bots bringing each other in off', () => {
  it('off blocks mentions between bots; the person\'s own @mentions still pick who answers', async () => {
    const engine = new SayingEngine({ [researcher]: 'Over to @Writer', [writer]: 'Done.' });
    let on = false;
    const orch = make(engine, { botToBot: () => on });
    expect(await orch.send({ threadId, text: '@Researcher start' }).done).toBe('done');
    expect(runBots()).toEqual([researcher]);

    expect(await orch.send({ threadId, text: '@Researcher and @Writer go' }).done).toBe('done');
    expect(runBots()).toEqual([researcher, researcher, writer]);

    // Read on every message: turned back on, the hand-off works again.
    on = true;
    expect(await orch.send({ threadId, text: '@Researcher again' }).done).toBe('done');
    expect(runBots().slice(3)).toEqual([researcher, writer]);
  });
});
