/** A note Majarra adds to one message: every run of it reads the note, nothing keeps it. */
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import type { EngineEvent } from '@majarra/shared';
import { FakeEngine } from '../../src/engines/fake-engine.js';
import type { EngineAdapter, EngineRunRequest } from '../../src/engines/types.js';
import { Orchestrator } from '../../src/orchestrator/orchestrator.js';
import { BotStore, RoomStore, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';

const NOTE = 'Look at three pages first.';

class Recording implements EngineAdapter {
  readonly id = 'fake';
  readonly prompts: string[] = [];
  readonly #inner = new FakeEngine();
  detect = (): ReturnType<FakeEngine['detect']> => this.#inner.detect();
  send = (runId: string, input: Parameters<FakeEngine['send']>[1]): Promise<void> => this.#inner.send(runId, input);
  start(request: EngineRunRequest, signal: AbortSignal): AsyncIterable<EngineEvent> {
    this.prompts.push(request.prompt);
    return this.#inner.start({ ...request, prompt: 'plain' }, signal);
  }
}

let db: DatabaseSync;
let threads: ThreadStore;
let bots: BotStore;
let rooms: RoomStore;
let engine: Recording;
let orchestrator: Orchestrator;
beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  bots = new BotStore(db);
  rooms = new RoomStore(db);
  engine = new Recording();
  orchestrator = new Orchestrator({ db, threads, engine, onEvent: () => undefined, threadConfigFor: (id) => bots.threadConfig(id), roomFor: (id) => rooms.routing(id) });
});
afterEach(() => db.close());

it('is read with that message only, and is not in the chat', async () => {
  const threadId = threads.create({ title: 't' }).id;
  const sent = orchestrator.send({ threadId, text: 'plain words', note: NOTE });
  expect(sent.message.text).toBe('plain words');
  await sent.done;
  await orchestrator.send({ threadId, text: 'more' }).done;
  expect(engine.prompts).toEqual([`plain words\n\n${NOTE}`, 'more']);
  expect(threads.get(threadId)?.messages.map((m) => m.text).join('\n')).not.toContain(NOTE);
  // The note is Majarra's own, not outside text.
  expect(db.prepare('SELECT untrusted_at FROM thread WHERE id = ?').get(threadId)).toEqual({ untrusted_at: null });
});

it('reaches every member of a room that answers', async () => {
  const [a, b] = ['Ann', 'Bea'].map((name) => bots.create({ name, avatar: 'sky' }).id) as [string, string];
  const room = rooms.create({ name: 'R', memberIds: [a, b], leadBotId: a });
  const threadId = threads.create({ title: 't', roomId: room.id }).id;
  await orchestrator.send({ threadId, text: '@Ann @Bea hello', note: NOTE }).done;
  expect(engine.prompts).toHaveLength(2);
  for (const prompt of engine.prompts) expect(prompt.endsWith(NOTE)).toBe(true);
});
