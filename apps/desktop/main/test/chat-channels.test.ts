/** What the older chat channels take since chats have a team, a plan and an engine of their own. */
import type { DatabaseSync } from 'node:sqlite';
import { BotStore, EngineRouter, FakeEngine, Orchestrator, RoomStore, ThreadStore, openDatabase, runMigrations } from '@majarra/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultHandlers, type HandlerContext } from '../src/handlers.js';
import { createIpcDispatcher } from '../src/ipc-router.js';

const UNKNOWN = '00000000-0000-4000-8000-00000000ffff';

let db: DatabaseSync;
let threads: ThreadStore;
let bots: BotStore;
let orchestrator: Orchestrator;
beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  bots = new BotStore(db);
  orchestrator = new Orchestrator({ db, threads, engine: new EngineRouter({ defaultEngine: 'claude', engines: { claude: new FakeEngine(), codex: new FakeEngine() } }), onEvent: () => undefined, threadConfigFor: (id) => bots.threadConfig(id), threadChoiceFor: (id) => threads.choice(id) });
});
afterEach(async () => {
  await orchestrator.cancelAll();
  db.close();
});

const dispatchWith = (ctx: Partial<HandlerContext> = {}) => createIpcDispatcher(createDefaultHandlers({ appVersion: '0.0.0', threads, orchestrator, ...ctx }));
const refused = (code: string) => ({ ok: false, error: { code } });
/** A helper of `parent`, in its own chat. */
const helperOf = (parent: string): string => {
  const { id } = threads.create({ title: 'helper' });
  db.prepare("INSERT INTO delegate_task (id, parent_thread_id, child_thread_id, title, status, created_at, updated_at) VALUES (?, ?, ?, 'x', 'running', 'x', 'x')").run(crypto.randomUUID(), parent, id);
  return id;
};

describe('thread.setModel', () => {
  it("gives a chat, a bot's too, its own engine, model and level; what is left out stays", async () => {
    const dispatch = dispatchWith();
    const threadId = threads.create({ title: 't', botId: bots.create({ name: 'Noor', avatar: 'sky' }).id }).id;
    expect(await dispatch('thread.setModel', { threadId, model: 'gpt-5-codex', engine: 'codex', effort: 'high' })).toMatchObject({ ok: true, data: { engine: 'codex', model: 'gpt-5-codex', effort: 'high' } });
    expect(await dispatch('thread.setModel', { threadId, model: null })).toMatchObject({ ok: true, data: { engine: 'codex', effort: 'high' } });
    await orchestrator.send({ threadId, text: 'plain' }).done;
    expect(db.prepare('SELECT engine, effort FROM run').get()).toEqual({ engine: 'codex', effort: 'high' });
  });

  it('refuses a helper and a room, an engine that is not connected, and a model the terms refuse', async () => {
    const ready = vi.fn(async (engine: string) => engine !== 'codex');
    const dispatch = dispatchWith({ engineReady: ready });
    const threadId = threads.create({ title: 't' }).id;
    const room = threads.create({ title: 'r', roomId: new RoomStore(db).create({ name: 'R', memberIds: [bots.create({ name: 'A', avatar: 'sky' }).id] }).id }).id;
    for (const id of [helperOf(threadId), room]) expect(await dispatch('thread.setModel', { threadId: id, model: 'opus' })).toMatchObject(refused('CHAT_NOT_ALLOWED'));
    expect(await dispatch('thread.setModel', { threadId, model: null, engine: 'codex' })).toMatchObject(refused('ENGINE_NOT_CONNECTED'));
    expect(await dispatch('thread.setModel', { threadId, model: 'claude-opus', engine: 'antigravity' })).toMatchObject(refused('ENGINE_NOT_ALLOWED'));
    expect(await dispatch('thread.setModel', { threadId: UNKNOWN, model: null })).toMatchObject(refused('NOT_FOUND'));
    expect(threads.choice(threadId)).toEqual({});
  });
});

describe('thread.get around a message', () => {
  it('opens the page that holds it; a message of another chat is NOT_FOUND', async () => {
    const dispatch = dispatchWith();
    const threadId = threads.create({ title: 't' }).id;
    const ids = Array.from({ length: 9 }, (_, i) => threads.send({ threadId, text: `m${String(i)}` }).id);
    const page = (await dispatch('thread.get', { threadId, limit: 3, around: ids[4] })) as unknown as { data: { messages: { id: string }[]; newer?: true } };
    expect(page.data.messages.map((m) => m.id)).toContain(ids[4]);
    expect(page.data).toMatchObject({ newer: true, hasMore: true });
    const other = threads.create({ title: 'o' }).id;
    expect(await dispatch('thread.get', { threadId: other, limit: 3, around: ids[4] })).toMatchObject(refused('NOT_FOUND'));
  });
});

describe('thread.fork without words', () => {
  it('copies the chat up to and with a message, a reply too, and sends nothing', async () => {
    const dispatch = dispatchWith();
    const threadId = threads.create({ title: 't' }).id;
    await orchestrator.send({ threadId, text: 'plain' }).done;
    const reply = threads.get(threadId)?.messages.at(-1)?.id;
    const forked = (await dispatch('thread.fork', { threadId, messageId: reply })) as unknown as { data: { thread: { id: string }; message: null } };
    expect(forked.data.message).toBeNull();
    expect(threads.get(forked.data.thread.id)?.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(db.prepare('SELECT COUNT(*) AS n FROM run').get()).toEqual({ n: 1 });
  });
});

describe('approval.listPending with family', () => {
  it("shows a helper's card in the chat it works for, with the chat it waits in", async () => {
    const dispatch = dispatchWith();
    const threadId = threads.create({ title: 't' }).id;
    const helper = helperOf(threadId);
    orchestrator.send({ threadId: helper, text: 'approval' });
    await vi.waitFor(() => expect(orchestrator.pendingApprovals(helper)).toHaveLength(1));
    expect(await dispatch('approval.listPending', { threadId })).toEqual({ ok: true, data: { approvals: [] } });
    expect(await dispatch('approval.listPending', { threadId, family: true })).toMatchObject({ ok: true, data: { approvals: [{ threadId: helper }] } });
  });
});

describe('room.update', () => {
  it('sets how the room picks who answers', async () => {
    const rooms = new RoomStore(db);
    const { id } = rooms.create({ name: 'R', memberIds: [bots.create({ name: 'A', avatar: 'sky' }).id] });
    expect(await dispatchWith({ rooms })('room.update', { roomId: id, pick: 'best' })).toMatchObject({ ok: true, data: { pick: 'best' } });
    expect(rooms.get(id)?.pick).toBe('best');
  });
});

describe('job.start', () => {
  const started: unknown[] = [];
  const jobs = {
    start: (input: unknown) => {
      started.push(input);
      throw new Error('started');
    },
  } as unknown as NonNullable<HandlerContext['jobs']>;

  it('is refused in plan mode, and takes how often a step may be tried', async () => {
    const dispatch = dispatchWith({ jobs });
    const threadId = threads.create({ title: 't' }).id;
    orchestrator.setPlanMode(threadId, true);
    expect(await dispatch('job.start', { threadId, goal: 'Ship' })).toMatchObject(refused('PLAN_MODE_ON'));
    expect(started).toEqual([]);
    orchestrator.setPlanMode(threadId, false);
    await dispatch('job.start', { threadId, goal: 'Ship', persist: true, tries: 'no_limit' });
    expect(started).toEqual([{ threadId, goal: 'Ship', budgetUsd: null, persist: true, tries: 'no_limit' }]);
  });
});
