/**
 * Skills pop-up: "Use in this chat" puts `/skill-name` at the start of the box, the way a routine
 * names a skill (P12-S4). A chat message that starts with the name of a skill the chat's bot has
 * asks the bot to load that skill first; any other `/word` goes as written.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import type { EngineEvent } from '@majarra/shared';
import { FakeEngine } from '../../src/engines/fake-engine.js';
import type { EngineAdapter, EngineRunRequest } from '../../src/engines/types.js';
import { Orchestrator } from '../../src/orchestrator/orchestrator.js';
import { BotStore, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';

class RecordingEngine implements EngineAdapter {
  readonly id = 'recording';
  readonly prompts: string[] = [];
  readonly #inner = new FakeEngine();
  detect = (): ReturnType<FakeEngine['detect']> => this.#inner.detect();
  send = (runId: string, input: Parameters<FakeEngine['send']>[1]): Promise<void> => this.#inner.send(runId, input);
  start(request: EngineRunRequest, signal: AbortSignal): AsyncIterable<EngineEvent> {
    this.prompts.push(request.prompt);
    return this.#inner.start({ ...request, prompt: 'hello' }, signal);
  }
}

let db: DatabaseSync;
let threads: ThreadStore;
let bots: BotStore;
let engine: RecordingEngine;
beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  bots = new BotStore(db);
  engine = new RecordingEngine();
});
afterEach(() => db.close());

const make = (skillNames?: (threadId: string) => readonly string[]): Orchestrator =>
  new Orchestrator({
    db,
    threads,
    engine,
    onEvent: () => {},
    threadConfigFor: (id) => bots.threadConfig(id),
    threadChoiceFor: (id) => threads.choice(id),
    ...(skillNames && { skillNames }),
  });

describe('a chat message naming a saved skill', () => {
  it("asks the bot to load the skill first when the chat's bot has it", async () => {
    const thread = threads.create({ title: 't' }).id;
    const asked: string[] = [];
    const orch = make((id) => {
      asked.push(id);
      return ['weekly-report'];
    });
    const { message, done } = orch.send({ threadId: thread, text: '/weekly-report for this week' });
    await done;
    expect(asked).toEqual([thread]);
    expect(engine.prompts[0]).toBe('Use your saved skill "weekly-report": load its steps with skills__use first, then follow them.\n\nfor this week');
    expect(message.text).toBe(engine.prompts[0]);
  });

  it('leaves an unknown name, a plain message and a chat without skills as written', async () => {
    const thread = threads.create({ title: 't' }).id;
    const orch = make(() => ['weekly-report']);
    await orch.send({ threadId: thread, text: '/weekly for this week' }).done;
    await orch.send({ threadId: thread, text: 'hello /weekly-report' }).done;
    const bare = make();
    await bare.send({ threadId: thread, text: '/weekly-report now' }).done;
    const failing = make(() => {
      throw new Error('store closed');
    });
    await failing.send({ threadId: thread, text: '/weekly-report again' }).done;
    expect(engine.prompts).toEqual(['/weekly for this week', 'hello /weekly-report', '/weekly-report now', '/weekly-report again']);
  });
});
