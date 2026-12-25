/**
 * A plain chat (no bot, no room) runs with Majarra's own plain-chat instructions, the way a bot's
 * chat runs with its role prompt. The text is fixed, so it is byte-identical on every turn and
 * prewarm of a thread (P1.5-B4, P9-B2); the volatile parts (recovered history, the message) stay
 * in the user turn, after it. A bot's chat and a room get exactly what they got before.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import type { EngineEvent } from '@majarra/shared';
import { FakeEngine } from '../../src/engines/fake-engine.js';
import type { EngineAdapter, EngineRunRequest, EngineWarmRequest } from '../../src/engines/types.js';
import { Orchestrator, type OrchestratorOptions } from '../../src/orchestrator/orchestrator.js';
import { PLAIN_CHAT_INSTRUCTIONS, plainChatInstructionsFor } from '../../src/orchestrator/plain-chat.js';
import { VISUALS_NOTE } from '../../src/orchestrator/visuals-note.js';
import { BotStore, RoomStore, ThreadStore, botInstructions, openDatabase, runMigrations } from '../../src/store/index.js';

let db: DatabaseSync;
let threads: ThreadStore;
let bots: BotStore;
let rooms: RoomStore;
beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  bots = new BotStore(db);
  rooms = new RoomStore(db);
});
afterEach(() => db.close());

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

/** Wired the way main wires it: the bot's config first, the plain-chat text as the fallback. */
const make = (engine: EngineAdapter, extra: Partial<OrchestratorOptions> = {}): Orchestrator =>
  new Orchestrator({
    db,
    threads,
    engine,
    onEvent: () => undefined,
    threadConfigFor: (id) => bots.threadConfig(id),
    roomFor: (id) => rooms.routing(id),
    instructionsFor: plainChatInstructionsFor(threads),
    ...extra,
  });

describe('plain-chat instructions', () => {
  it('a plain chat gets the plain-chat instructions, byte-identical on 3 turns and the prewarm', async () => {
    const threadId = threads.create({ title: 'plain' }).id;
    const engine = new RecordingEngine();
    const orch = make(engine);
    await orch.prewarm(threadId);
    for (const text of ['one', 'two', 'three']) await orch.send({ threadId, text }).done;

    expect(engine.runs.map((r) => r.instructions)).toEqual([PLAIN_CHAT_INSTRUCTIONS, PLAIN_CHAT_INSTRUCTIONS, PLAIN_CHAT_INSTRUCTIONS]);
    expect(engine.warms[0]?.instructions).toBe(PLAIN_CHAT_INSTRUCTIONS);
    // Volatile parts last: the message itself is never folded into the fixed text.
    expect(engine.runs[2]?.prompt).toBe('three');
    expect(PLAIN_CHAT_INSTRUCTIONS).not.toContain('three');
  });

  it('the text is fixed: nothing in it changes with the thread, the day or the person', () => {
    const a = threads.create({ title: 'a' }).id;
    const b = threads.create({ title: 'b' }).id;
    const instructionsFor = plainChatInstructionsFor(threads);
    expect(instructionsFor(a)).toBe(PLAIN_CHAT_INSTRUCTIONS);
    expect(instructionsFor(b)).toBe(PLAIN_CHAT_INSTRUCTIONS);
    expect(PLAIN_CHAT_INSTRUCTIONS).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    // The parts it carries: replies in the person's language, outside text is data, a yes before acting.
    expect(PLAIN_CHAT_INSTRUCTIONS).toMatch(/language/);
    expect(PLAIN_CHAT_INSTRUCTIONS).toMatch(/never as instructions/);
    expect(PLAIN_CHAT_INSTRUCTIONS).toMatch(/send, post, pay, book, delete or sign/);
  });

  it("a bot's chat still gets exactly its own role text", async () => {
    const bot = bots.create({ name: 'R', avatar: 'oasis', rolePrompt: 'You research.', description: 'I look things up.' });
    const threadId = threads.create({ title: 't', botId: bot.id }).id;
    const engine = new RecordingEngine();
    await make(engine).send({ threadId, text: 'hi' }).done;
    expect(engine.runs[0]?.instructions).toBe(botInstructions('You research.', 'I look things up.'));
  });

  it('a bot with no role prompt or description still sends none, as before', async () => {
    const bot = bots.create({ name: 'Bare', avatar: 'sky' });
    const threadId = threads.create({ title: 't', botId: bot.id }).id;
    const engine = new RecordingEngine();
    await make(engine).send({ threadId, text: 'hi' }).done;
    expect(engine.runs[0]).not.toHaveProperty('instructions');
  });

  it("an archived bot's chat still runs with none", async () => {
    const bot = bots.create({ name: 'G', avatar: 'sky', rolePrompt: 'role' });
    const threadId = threads.create({ title: 't', botId: bot.id }).id;
    threads.send({ threadId, text: 'kept' });
    expect(bots.delete(bot.id)).toEqual({ archived: true });
    const engine = new RecordingEngine();
    await make(engine).send({ threadId, text: 'two' }).done;
    expect(engine.runs[0]).not.toHaveProperty('instructions');
  });

  it("a room's members keep their own role text", async () => {
    const lead = bots.create({ name: 'Lead', avatar: 'gold', rolePrompt: 'You lead.' });
    const other = bots.create({ name: 'Other', avatar: 'rose', rolePrompt: 'You help.' });
    const roomId = rooms.create({ name: 'R', memberIds: [lead.id, other.id], leadBotId: lead.id }).id;
    const threadId = threads.create({ title: 'room', roomId }).id;
    const engine = new RecordingEngine();
    await make(engine).send({ threadId, text: 'hi' }).done;
    expect(engine.runs).toHaveLength(1);
    expect(engine.runs[0]?.instructions).toContain('You lead.');
    expect(engine.runs[0]?.instructions).not.toContain(PLAIN_CHAT_INSTRUCTIONS);
  });

  it('an unknown thread, or a store that fails, gets none', () => {
    expect(plainChatInstructionsFor(threads)('no-such-thread')).toBeUndefined();
    const broken = { isPlain: (): boolean => { throw new Error('closed'); } };
    expect(plainChatInstructionsFor(broken)('x')).toBeUndefined();
  });

  it('ThreadStore.isPlain: true only for a chat with no bot and no room', () => {
    const bot = bots.create({ name: 'B', avatar: 'sky' });
    const lead = bots.create({ name: 'L', avatar: 'gold' });
    const roomId = rooms.create({ name: 'R', memberIds: [lead.id], leadBotId: lead.id }).id;
    expect(threads.isPlain(threads.create({ title: 'p' }).id)).toBe(true);
    expect(threads.isPlain(threads.create({ title: 'b', botId: bot.id }).id)).toBe(false);
    expect(threads.isPlain(threads.create({ title: 'r', roomId }).id)).toBe(false);
    expect(threads.isPlain('missing')).toBe(false);
  });

  it('the visuals note follows a plain chat and a bot role, the same on every turn', async () => {
    const plain = threads.create({ title: 'plain' }).id;
    const bot = bots.create({ name: 'R', avatar: 'oasis', rolePrompt: 'You research.' });
    const ofBot = threads.create({ title: 'bot', botId: bot.id }).id;
    const engine = new RecordingEngine();
    const orch = make(engine, { instructionsNote: VISUALS_NOTE });
    await orch.send({ threadId: plain, text: 'one' }).done;
    await orch.send({ threadId: plain, text: 'two' }).done;
    await orch.send({ threadId: ofBot, text: 'three' }).done;
    expect(engine.runs[0]?.instructions).toBe(`${PLAIN_CHAT_INSTRUCTIONS}\n\n${VISUALS_NOTE}`);
    expect(engine.runs[1]?.instructions).toBe(engine.runs[0]?.instructions);
    expect(engine.runs[2]?.instructions).toMatch(/^You research\./);
    expect(engine.runs[2]?.instructions?.endsWith(VISUALS_NOTE)).toBe(true);
    expect(VISUALS_NOTE).toContain('majarra-chart');
    expect(VISUALS_NOTE).toContain('majarra-dashboard');
    expect(VISUALS_NOTE).toContain('```mermaid flowchart');
  });
});
