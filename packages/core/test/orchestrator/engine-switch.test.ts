/**
 * P3-Q1: switching a thread's provider mid-thread keeps its context. The next turn on another
 * engine carries the thread's history; going back to an engine that served the thread before
 * must not reuse its out-of-date session (it never saw the turns the other engine answered); and
 * every run and usage row names the engine that answered. The engines here are FakeEngines that
 * keep a session per thread like a real warm engine and, with the `recall` script, say what that
 * session remembers.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import type { EngineEvent } from '@majarra/shared';
import { EngineRouter } from '../../src/engines/engine-router.js';
import { FAKE_SCRIPTS, FakeEngine, fakeRecallText } from '../../src/engines/fake-engine.js';
import type { EngineAdapter, EngineRunRequest, HistoryTurn } from '../../src/engines/types.js';
import { Orchestrator } from '../../src/orchestrator/orchestrator.js';
import { BotStore, RoomStore, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';

let db: DatabaseSync;
let threads: ThreadStore;
let bots: BotStore;
beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  bots = new BotStore(db);
});
afterEach(() => db.close());

/** A session-keeping fake that records each request it gets. */
class Recording implements EngineAdapter {
  readonly runs: EngineRunRequest[] = [];
  readonly #inner: FakeEngine;
  /** `signedOut`: a prompt naming auth_expired plays it (the engine's sign-in expired). */
  constructor(
    readonly id: string,
    signedOut = false,
  ) {
    this.#inner = new FakeEngine({ scripts: { plain: FAKE_SCRIPTS.recall, ...(signedOut && { auth_expired: FAKE_SCRIPTS.auth_expired }) } });
  }
  detect = (): ReturnType<FakeEngine['detect']> => this.#inner.detect();
  send = (runId: string, input: Parameters<FakeEngine['send']>[1]): Promise<void> => this.#inner.send(runId, input);
  start(request: EngineRunRequest, signal: AbortSignal): AsyncIterable<EngineEvent> {
    this.runs.push(request);
    return this.#inner.start(request, signal);
  }
}

const setup = (extra: { rooms?: RoomStore } = {}) => {
  const claude = new Recording('claude', true);
  const codex = new Recording('codex');
  const copilot = new Recording('copilot');
  const openai = new Recording('openai');
  const engine = new EngineRouter({ defaultEngine: 'claude', engines: { claude, codex, copilot, openai } });
  const orch = new Orchestrator({
    db,
    threads,
    engine,
    onEvent: () => undefined,
    threadConfigFor: (id) => bots.threadConfig(id),
    threadChoiceFor: (id) => threads.choice(id),
    ...(extra.rooms && { roomFor: (id: string) => extra.rooms?.routing(id) }),
  });
  return { claude, codex, copilot, openai, orch };
};

const replies = (threadId: string): string[] =>
  (db.prepare("SELECT text FROM message WHERE thread_id = ? AND role = 'assistant' ORDER BY created_at, rowid").all(threadId) as { text: string }[]).map(
    (r) => r.text,
  );
const said = (...turns: [string, string][]): HistoryTurn[] =>
  turns.flatMap(([user, assistant]) => [
    { role: 'user' as const, text: user },
    { role: 'assistant' as const, text: assistant },
  ]);

describe('switching a thread to another engine mid-thread (P3-Q1)', () => {
  it('the next turn on the new engine carries the thread so far; going back never reuses a stale session', async () => {
    const bot = bots.create({ name: 'R', avatar: 'oasis', engine: 'claude' });
    const threadId = threads.create({ title: 't', botId: bot.id }).id;
    const { claude, codex, orch } = setup();
    const switchTo = (engine: 'claude' | 'codex'): void => {
      bots.update(bot.id, { engine });
      orch.forgetBot(bot.id); // as bot.update does in main
    };

    await orch.send({ threadId, text: 'My name is Salma' }).done;
    await orch.send({ threadId, text: 'What comes next?' }).done;
    switchTo('codex');
    await orch.send({ threadId, text: 'Do you remember my name?' }).done;
    switchTo('claude');
    await orch.send({ threadId, text: 'And you, Claude?' }).done;

    const r = replies(threadId);
    const turns: [string, string][] = [
      ['My name is Salma', r[0] ?? ''],
      ['What comes next?', r[1] ?? ''],
      ['Do you remember my name?', r[2] ?? ''],
    ];
    expect(r).toEqual([
      fakeRecallText([]),
      fakeRecallText(said(turns[0] as [string, string])),
      fakeRecallText(said(...turns.slice(0, 2))),
      fakeRecallText(said(...turns)),
    ]);
    // Codex got the whole thread as history on its first turn.
    expect(codex.runs[0]?.history).toEqual(said(...turns.slice(0, 2)));
    expect(claude.runs.map((run) => run.fresh === true)).toEqual([false, false, true]);

    expect(db.prepare('SELECT engine FROM run ORDER BY started_at, rowid').all()).toEqual(
      ['claude', 'claude', 'codex', 'claude'].map((engine) => ({ engine })),
    );
    expect(db.prepare('SELECT u.engine FROM usage_event u JOIN run r ON r.id = u.run_id ORDER BY r.started_at, r.rowid').all()).toEqual(
      ['claude', 'claude', 'codex', 'claude'].map((engine) => ({ engine })),
    );
  });

  it('a turn on the engine that ran the last one stays warm; only a turn after another engine is fresh', async () => {
    const bot = bots.create({ name: 'R', avatar: 'oasis', engine: 'claude' });
    const threadId = threads.create({ title: 't', botId: bot.id }).id;
    const { claude, codex, orch } = setup();
    await orch.send({ threadId, text: 'one' }).done;
    await orch.send({ threadId, text: 'two' }).done;
    bots.update(bot.id, { engine: 'codex' });
    orch.forgetBot(bot.id);
    await orch.send({ threadId, text: 'three' }).done;
    await orch.send({ threadId, text: 'four' }).done;

    expect(claude.runs.map((run) => run.lastEngine ?? null)).toEqual([null, 'claude']);
    expect(claude.runs.map((run) => run.fresh === true)).toEqual([false, false]);
    expect(codex.runs.map((run) => run.lastEngine)).toEqual(['claude', 'codex']);
    expect(codex.runs.map((run) => run.fresh === true)).toEqual([true, false]);
  });

  it('after a backup answered a turn, the bot\'s own engine starts over from the history (P3-B7)', async () => {
    const bot = bots.create({ name: 'R', avatar: 'oasis', engine: 'claude', fallbacks: [{ engine: 'codex', model: null }] });
    const threadId = threads.create({ title: 't', botId: bot.id }).id;
    const { claude, codex, orch } = setup();
    await orch.send({ threadId, text: 'first' }).done;
    // The bot's own engine says its sign-in expired: the backup answers this turn.
    await orch.send({ threadId, text: 'auth_expired' }).done;
    await orch.send({ threadId, text: 'third' }).done;

    const r = replies(threadId);
    expect(r).toHaveLength(3);
    expect(r[2]).toBe(fakeRecallText(said(['first', r[0] ?? ''], ['auth_expired', r[1] ?? ''])));
    expect(codex.runs).toHaveLength(1);
    expect(claude.runs.map((run) => run.fresh === true)).toEqual([false, false, true]);
    expect(db.prepare('SELECT engine FROM run ORDER BY started_at, rowid').all()).toEqual(
      ['claude', 'codex', 'claude'].map((engine) => ({ engine })),
    );
  });

  it('a /model change on the same engine starts a new session from the history (P8-F2)', async () => {
    const threadId = threads.create({ title: 'plain' }).id;
    const { claude } = setup();
    const orch = new Orchestrator({
      db,
      threads,
      engine: new EngineRouter({ defaultEngine: 'claude', engines: { claude } }),
      onEvent: () => undefined,
      threadChoiceFor: (id) => threads.choice(id),
    });
    await orch.send({ threadId, text: 'first' }).done;
    threads.setChoice(threadId, { model: 'sonnet' });
    orch.forgetThread(threadId); // as thread.setModel does in main
    await orch.send({ threadId, text: 'second' }).done;

    const r = replies(threadId);
    expect(r[1]).toBe(fakeRecallText(said(['first', r[0] ?? ''])));
    expect(claude.runs.map((run) => run.model ?? null)).toEqual([null, 'sonnet']);
    expect(db.prepare('SELECT model FROM run ORDER BY started_at, rowid').all()).toEqual([{ model: null }, { model: 'sonnet' }]);
    expect(db.prepare('SELECT model FROM usage_event ORDER BY created_at, rowid').all()).toEqual([{ model: null }, { model: 'sonnet' }]);
  });

  it("a bot's chat moved to an API engine and back starts from the history each time; its other chats stay", async () => {
    const bot = bots.create({ name: 'R', avatar: 'oasis', engine: 'claude' });
    const [threadId, other] = [threads.create({ title: 't', botId: bot.id }).id, threads.create({ title: 'o', botId: bot.id }).id];
    const { claude, openai, orch } = setup();
    const move = (engine: string | null): void => {
      threads.setChoice(threadId, { model: null, engine });
      orch.forgetThread(threadId); // as thread.setModel does in main
    };
    await orch.send({ threadId, text: 'one' }).done;
    // A reply that is being written keeps the engine it started on.
    const live = orch.send({ threadId, text: 'two' });
    move('openai');
    await live.done;
    await orch.send({ threadId, text: 'three' }).done;
    await orch.send({ threadId: other, text: 'elsewhere' }).done;
    move(null);
    await orch.send({ threadId, text: 'four' }).done;

    const r = replies(threadId);
    expect(openai.runs.map((run) => run.prompt)).toEqual(['three']);
    expect(openai.runs[0]?.history).toEqual(said(['one', r[0] ?? ''], ['two', r[1] ?? '']));
    expect(r[3]).toBe(fakeRecallText(said(['one', r[0] ?? ''], ['two', r[1] ?? ''], ['three', r[2] ?? ''])));
    expect(claude.runs.map((run) => [run.prompt, run.fresh === true])).toEqual([['one', false], ['two', false], ['elsewhere', false], ['four', true]]);
    expect(openai.runs[0]?.fresh).toBe(true);
  });

  it('in a room, each member is judged by its own last turn, so members on different engines stay warm', async () => {
    const rooms = new RoomStore(db);
    const researcher = bots.create({ name: 'Researcher', avatar: 'oasis', engine: 'copilot' }).id;
    const writer = bots.create({ name: 'Writer', avatar: 'sky', engine: 'claude' }).id;
    const roomId = rooms.create({ name: 'team', memberIds: [researcher, writer], leadBotId: writer }).id;
    const threadId = threads.create({ title: 'room', roomId }).id;
    const { claude, copilot, orch } = setup({ rooms });
    await orch.send({ threadId, text: '@Researcher look' }).done;
    await orch.send({ threadId, text: 'write it' }).done;
    await orch.send({ threadId, text: '@Researcher again' }).done;
    await orch.send({ threadId, text: 'and again' }).done;

    expect(copilot.runs.map((run) => run.fresh === true)).toEqual([false, false]);
    expect(claude.runs.map((run) => run.fresh === true)).toEqual([false, false]);
  });
});
