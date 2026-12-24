/** A deleted chat counts as gone for every reader, from the moment it is deleted. */
import type { DatabaseSync } from 'node:sqlite';
import type { EngineEvent } from '@majarra/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BoardStore } from '../../src/boards/board-store.js';
import { FakeEngine } from '../../src/engines/fake-engine.js';
import type { EngineAdapter } from '../../src/engines/types.js';
import { findFollowUps } from '../../src/followups/follow-ups.js';
import { SessionSearch } from '../../src/memory/session-search.js';
import { Orchestrator } from '../../src/orchestrator/orchestrator.js';
import { RoutineRuns } from '../../src/routines/routine-runs.js';
import { RoutineStore } from '../../src/routines/routine-store.js';
import { RoutineScheduler } from '../../src/routines/scheduler.js';
import { BotStore, QueuedMessages, ThreadNotFoundError, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';
import { Delegator } from '../../src/team/delegate.js';
import { Handoff } from '../../src/team/handoff.js';
import { FakeClock } from '../routines/fake-clock.js';

let db: DatabaseSync;
let threads: ThreadStore;
let bots: BotStore;
let orchestrator: Orchestrator;
let queue: QueuedMessages;
let botId: string;
let id: string;
let messageId: string;

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  bots = new BotStore(db);
  queue = new QueuedMessages(db);
  orchestrator = new Orchestrator({ db, threads, engine: new FakeEngine(), onEvent: () => undefined, queue });
  botId = bots.create({ name: 'Noor', avatar: 'sky' }).id;
  id = threads.create({ title: 'Lighthouse', botId }).id;
  messageId = threads.send({ threadId: id, text: 'The lighthouse opens at nine' }).id;
});
afterEach(() => db.close());

const remove = (): void => void threads.markDeleted(id, { forgetFacts: false });
const badRun = (): void => {
  db.prepare("INSERT INTO run (id, thread_id, engine, status, started_at, ended_at) VALUES ('r', ?, 'claude', 'error', '2026-12-24T09:00:00.000Z', '2026-12-24T09:00:01.000Z')").run(id);
  db.prepare('UPDATE message SET created_at = ?').run('2026-12-24T08:00:00.000Z');
};

describe('a deleted chat is gone', () => {
  it('from the list, the open chat, its choices and the archive', () => {
    remove();
    expect(threads.list()).toEqual([]);
    expect(threads.list({ archived: true })).toEqual([]);
    expect(threads.get(id)).toBeNull();
    expect(threads.choice(id)).toBeUndefined();
    expect(threads.isLive(id)).toBe(false);
    expect(threads.setMode(id, 'ask_always')).toBeNull();
    expect(threads.setChoice(id, { model: null })).toBeNull();
    expect(threads.rename(id, 'Back')).toBeNull();
  });

  it('for a fork', () => {
    remove();
    expect(() => threads.fork({ threadId: id, beforeMessageId: messageId })).toThrow(ThreadNotFoundError);
    expect(() => orchestrator.fork({ threadId: id, messageId })).toThrow(ThreadNotFoundError);
  });

  it('from both searches', () => {
    const search = new SessionSearch(db);
    expect(search.search('lighthouse', { botId })).toHaveLength(1);
    expect(search.searchAll({ query: 'lighthouse', archived: true, limit: 20 }).length).toBeGreaterThan(0);
    remove();
    expect(search.search('lighthouse', { botId })).toEqual([]);
    expect(search.searchAll({ query: 'lighthouse', archived: true, limit: 20 })).toEqual([]);
  });

  it('from the follow-ups, for a stopped chat and a waiting job; an archived chat too', () => {
    badRun();
    const now = new Date('2026-12-25T10:00:00.000Z');
    const found = () => findFollowUps(db, now, { afterMs: 0, maxAgeMs: 100 * 86_400_000 }).map((f) => f.kind);
    expect(found()).toEqual(['chat_stopped']);
    threads.archive(id, true);
    expect(found()).toEqual([]);
    threads.archive(id, false);
    db.prepare("INSERT INTO goal_job (id, thread_id, goal, status, created_at, updated_at) VALUES ('j', ?, 'Ship', 'blocked', '2026-12-24T09:00:00.000Z', '2026-12-24T09:00:00.000Z')").run(id);
    expect(found()).toEqual(['job_waiting']);
    remove();
    expect(found()).toEqual([]);
    db.prepare("DELETE FROM goal_job WHERE id = 'j'").run();
    expect(found()).toEqual([]);
  });

  it('a "same chat" routine fires into a new chat', async () => {
    const clock = new FakeClock('2026-12-24T05:00:00Z');
    const routines = new RoutineStore(db, { now: clock.now, defaultTimeZone: () => 'UTC' });
    const routine = routines.create({ name: 'Daily', botId, prompt: 'Report', schedule: { kind: 'interval', minutes: 60 } });
    const scheduler = new RoutineScheduler({ db, routines, runs: new RoutineRuns({ db, now: clock.now }), threads, orchestrator, now: clock.now, timers: clock });
    scheduler.start();
    const first = scheduler.runNow(routine.id);
    await until(() => orchestrator.busyThreadCount === 0);
    expect(routines.get(routine.id)?.threadId).toBe(first.threadId);
    threads.markDeleted(first.threadId, { forgetFacts: false });
    const second = scheduler.runNow(routine.id);
    expect(second.threadId).not.toBe(first.threadId);
    expect(threads.isLive(second.threadId)).toBe(true);
    await until(() => orchestrator.busyThreadCount === 0);
    scheduler.stop();
  });

  it('its waiting messages do not go out and none can be added', () => {
    queue.add(id, 'Later');
    remove();
    expect(queue.oldest(id)).toBeNull();
    expect(orchestrator.sendQueued(id)).toBeNull();
    expect(() => queue.add(id, 'More')).toThrow(/THREAD_NOT_FOUND/);
    threads.restore(id);
    expect(queue.list(id).map((m) => m.text)).toEqual(['Later']);
  });

  it('for a message, a steering note, the waiting cards and a warm start', async () => {
    remove();
    expect(() => orchestrator.send({ threadId: id, text: 'Hello' })).toThrow(ThreadNotFoundError);
    expect(() => threads.steer({ threadId: id, runId: 'r', text: 'Hello' })).toThrow(ThreadNotFoundError);
    await expect(orchestrator.steer(id, 'Hello')).rejects.toThrow(/THREAD_NOT_FOUND/);
    expect(() => orchestrator.pendingApprovals(id)).toThrow(ThreadNotFoundError);
    await expect(orchestrator.prewarm(id)).rejects.toThrow(ThreadNotFoundError);
    expect(db.prepare('SELECT COUNT(*) AS n FROM message').get()).toEqual({ n: 1 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM run').get()).toEqual({ n: 0 });
  });

  it('for a note to a run that is still being stopped: the engine never gets it', async () => {
    const sent: unknown[] = [];
    const engine: EngineAdapter = {
      id: 'slow',
      detect: async () => ({ state: 'ready', version: '1' }),
      send: async (_runId, input) => void sent.push(input),
      async *start({ runId }, signal): AsyncIterable<EngineEvent> {
        await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve()));
        yield { type: 'result', runId, seq: 0, status: 'cancelled' };
      },
    };
    const live = new Orchestrator({ db, threads, engine, onEvent: () => undefined, queue });
    const run = live.send({ threadId: id, text: 'Work' });
    remove();
    await expect(live.steer(id, 'Hello')).rejects.toThrow(/THREAD_NOT_FOUND/);
    expect(sent).toEqual([]);
    live.cancel(run.runId);
    await run.done;
  });

  it('from the boards it drew on', () => {
    const boards = new BoardStore({ db });
    const made = boards.draw({ board: 'Sales', tile: 'Notes', botId, threadId: id, content: { kind: 'note', text: 'x' } });
    const seen = () => {
      const tile = boards.find('Sales')?.tiles[0];
      return { chats: boards.list()[0]?.threadIds, threadId: tile?.threadId, canRefresh: tile?.canRefresh };
    };
    expect(made.ok).toBe(true);
    expect(seen()).toEqual({ chats: [id], threadId: id, canRefresh: true });
    remove();
    expect(seen()).toEqual({ chats: [], threadId: null, canRefresh: false });
  });

  it('for a helper or another bot asked from it', () => {
    remove();
    expect(new Delegator({ db, threads, orchestrator }).check(id)).toBe('NO_THREAD');
    expect(new Handoff({ db, threads, bots, orchestrator }).check(id)).toBe('NO_THREAD');
  });
});

async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 400 && !check(); i += 1) await new Promise((r) => setTimeout(r, 5));
  expect(check()).toBe(true);
}
