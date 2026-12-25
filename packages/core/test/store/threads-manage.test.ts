/** The person's own chat list: names, pins, the archive, and a delete that can be taken back. */
import type { DatabaseSync } from 'node:sqlite';
import type { EngineEvent } from '@majarra/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BackgroundQueue } from '../../src/background/background-queue.js';
import type { EngineAdapter } from '../../src/engines/types.js';
import { BotStore, ThreadNotFoundError, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';

let db: DatabaseSync;
let threads: ThreadStore;
let tick: number;
let ids = 0;

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  tick = Date.UTC(2026, 11, 24, 10);
  threads = new ThreadStore(db, { now: () => new Date((tick += 1000)) });
});
afterEach(() => db.close());

const chat = (title: string): string => threads.create({ title }).id;
const listed = (): string[] => threads.list().map((t) => t.title);
const titleOf = (id: string): string | undefined => [...threads.list(), ...threads.list({ archived: true })].find((t) => t.id === id)?.title;

function helper(parent: string, title: string): string {
  const child = chat(title);
  db.prepare("INSERT INTO delegate_task (id, parent_thread_id, child_thread_id, title, status, created_at, updated_at) VALUES (?, ?, ?, 'Part', 'done', 'x', 'x')").run(`d${String(++ids)}`, parent, child);
  return child;
}
function role(parent: string, title: string): string {
  const child = chat(title);
  const id = `x${String(++ids)}`;
  db.prepare("INSERT INTO model_team_run (id, thread_id, status, started_at) VALUES (?, ?, 'done', 'x')").run(id, parent);
  db.prepare("INSERT INTO model_team_role_run (team_run_id, position, role_json, thread_id, estimate_json, status, state) VALUES (?, 0, '{}', ?, '{}', 'done', 'done')").run(id, child);
  return child;
}
function handoff(from: string, title: string): string {
  const to = chat(title);
  db.prepare("INSERT INTO bot_handoff (id, from_thread_id, to_thread_id, to_bot_id, title, created_at) VALUES (?, ?, ?, 'b', 'Task', 'x')").run(`h${String(++ids)}`, from, to);
  return to;
}
function run(threadId: string): string {
  const id = `r${String(++ids)}`;
  db.prepare("INSERT INTO run (id, thread_id, engine, status, started_at) VALUES (?, ?, 'claude', 'done', '2026-12-24T10:00:00.000Z')").run(id, threadId);
  return id;
}

describe('a chat that works for another', () => {
  it("says that a helper's first message is another bot's, on each page it is on", () => {
    const top = chat('Top');
    const child = helper(top, 'Helper');
    for (const id of [top, child]) for (const text of ['Count the pages', 'And the words']) threads.send({ threadId: id, text });
    const marks = (id: string, page?: { limit: number }): (true | undefined)[] => (threads.get(id, page)?.messages ?? []).map((m) => m.fromBot);
    expect(marks(child)).toEqual([true, undefined]);
    expect(marks(child, { limit: 1 })).toEqual([undefined]);
    expect(marks(top)).toEqual([undefined, undefined]);
  });
});

describe('names', () => {
  /** The person's words and a finished reply: what a title is made from. */
  function exchange(threadId: string): void {
    threads.send({ threadId, text: 'Plan the launch' });
    db.prepare("INSERT INTO message (id, thread_id, run_id, role, text, created_at) VALUES (?, ?, ?, 'assistant', 'Sunday', '2027-01-01T00:00:00.000Z')").run(`m${String(++ids)}`, threadId, run(threadId));
  }

  /** An engine that answers a title once it is let go. */
  function slowTitles(): { queue: BackgroundQueue; answer: () => void } {
    let answer = (): void => undefined;
    const gate = new Promise<void>((resolve) => (answer = resolve));
    const engine: EngineAdapter = {
      id: 'titles',
      detect: async () => ({ state: 'ready', version: '1' }),
      send: async () => undefined,
      async *start({ runId }): AsyncIterable<EngineEvent> {
        await gate;
        yield { type: 'text_delta', runId, seq: 0, text: 'A made up title' };
        yield { type: 'result', runId, seq: 1, status: 'completed' };
      },
    };
    return { queue: new BackgroundQueue({ db, engine }), answer };
  }

  it('a title job that finishes after the person named the chat changes nothing', async () => {
    const id = chat('New chat');
    exchange(id);
    const { queue, answer } = slowTitles();
    expect(queue.enqueueTitle(id)).toBe(true);
    expect(threads.rename(id, 'Launch')).toMatchObject({ id, title: 'Launch' });
    answer();
    await queue.idle();
    expect(titleOf(id)).toBe('Launch');
    expect(queue.enqueueTitle(id)).toBe(false);
    await queue.closeAll();
  });

  it('naming it with the words it had still counts as named', async () => {
    const id = chat('New chat');
    exchange(id);
    const { queue, answer } = slowTitles();
    queue.enqueueTitle(id);
    threads.rename(id, 'New chat');
    answer();
    await queue.idle();
    expect(titleOf(id)).toBe('New chat');
    await queue.closeAll();
  });

  it('a chat nobody named still gets its title, and a name does not move the chat up', async () => {
    const [older, newer] = [chat('Older'), chat('Newer')];
    exchange(older);
    exchange(newer);
    const { queue, answer } = slowTitles();
    queue.enqueueTitle(newer);
    answer();
    await queue.idle();
    expect(titleOf(newer)).toBe('A made up title');
    threads.rename(older, 'Named');
    expect(listed()).toEqual(['A made up title', 'Named']);
    expect(threads.rename('gone', 'x')).toBeNull();
    await queue.closeAll();
  });
});

describe('pins and the archive', () => {
  it('shows pinned chats first, the newest pin on top, then the newest chats', () => {
    const [a, b] = [chat('A'), chat('B')];
    chat('C');
    chat('D');
    expect(threads.pin(b, true)?.pinnedAt).toBeDefined();
    threads.pin(a, true);
    expect(listed()).toEqual(['A', 'B', 'D', 'C']);
    // Pinning it again keeps its place.
    threads.pin(b, true);
    expect(listed()).toEqual(['A', 'B', 'D', 'C']);
    expect(threads.pin(a, false)).not.toHaveProperty('pinnedAt');
    expect(listed()).toEqual(['B', 'D', 'C', 'A']);
    expect(threads.pin('gone', true)).toBeNull();
  });

  it('an archived chat leaves the list, and a new message brings it back', () => {
    const [a] = [chat('A'), chat('B')];
    expect(threads.archive(a, true)?.archivedAt).toBeDefined();
    expect(listed()).toEqual(['B']);
    expect(threads.list({ archived: true }).map((t) => t.title)).toEqual(['A']);
    expect(threads.get(a)?.title).toBe('A');
    threads.send({ threadId: a, text: 'Hello again' });
    expect(listed()).toEqual(['A', 'B']);
    threads.archive(a, true);
    expect(threads.archive(a, false)).not.toHaveProperty('archivedAt');
    expect(listed()).toEqual(['A', 'B']);
    expect(threads.archive('gone', true)).toBeNull();
  });

  it('the archived chats are listed alone, the last one put away on top, and never a deleted one', () => {
    const [a, b, c, d] = [chat('A'), chat('B'), chat('C'), chat('D')];
    threads.pin(a, true);
    for (const id of [b, a, d]) threads.archive(id, true);
    threads.markDeleted(d, { forgetFacts: false });
    expect(threads.list({ archived: true }).map((t) => t.title)).toEqual(['A', 'B']);
    expect(threads.list().map((t) => t.id)).toEqual([c]);
  });
});

describe('delete and undo', () => {
  it('helpers and roles go and come back with the chat they work for, at every level', () => {
    const top = chat('Top');
    const planner = role(top, 'Planner');
    const part = helper(planner, 'Part');
    const own = helper(top, 'Own');
    chat('Other');
    const gone = threads.markDeleted(top, { forgetFacts: false });
    expect([...gone].sort()).toEqual([top, planner, part, own].sort());
    expect(listed()).toEqual(['Other']);
    expect(threads.isLive(part)).toBe(false);
    expect([...threads.restore(top)].sort()).toEqual([...gone].sort());
    expect([...listed()].sort()).toEqual(['Other', 'Own', 'Part', 'Planner', 'Top']);
    expect(threads.isLive(part)).toBe(true);
  });

  it('a chat the task was handed to stays, with its own helpers', () => {
    const top = chat('Top');
    const handed = handoff(top, 'Handed');
    helper(handed, 'Its helper');
    expect(threads.deleteInfo(top)?.helpers).toEqual([]);
    expect(threads.markDeleted(top, { forgetFacts: false })).toEqual([top]);
    expect([...listed()].sort()).toEqual(['Handed', 'Its helper']);
  });

  it('undo does not bring back a helper the person deleted before', () => {
    const top = chat('Top');
    const [first, second] = [helper(top, 'First'), helper(top, 'Second')];
    threads.markDeleted(first, { forgetFacts: false });
    expect(threads.markDeleted(top, { forgetFacts: true })).toEqual([top, second]);
    expect(threads.restore(top)).toEqual([top, second]);
    expect(threads.isLive(first)).toBe(false);
    // The choice to forget facts goes with the undo.
    expect(db.prepare('SELECT delete_facts AS f FROM thread WHERE id = ?').get(top)).toEqual({ f: 0 });
  });

  it('says what goes: helpers, roles, facts learned there and the routine that writes there', () => {
    const bot = new BotStore(db).create({ name: 'Noor', avatar: 'sky' }).id;
    const top = threads.create({ title: 'Top', botId: bot }).id;
    const [part, planner] = [helper(top, 'Part'), role(top, 'Planner')];
    const fact = (id: string, runId: string, over: string | null = null): void => {
      db.prepare(
        "INSERT INTO memory (id, scope, text, search_text, source, source_run_id, superseded_by, created_at) VALUES (?, 'user', ?, ?, 'extracted', ?, ?, 'x')",
      ).run(id, id, id, runId, over);
    };
    fact('now', run(top));
    fact('before', run(top), 'now');
    fact('part', run(part));
    fact('elsewhere', run(chat('Other')));
    db.prepare(
      "INSERT INTO routine (id, name, bot_id, prompt, schedule_json, timezone, thread_mode, thread_id, created_at, updated_at) VALUES ('u', 'Morning report', ?, 'x', '{}', 'UTC', 'same', ?, 'x', 'x')",
    ).run(bot, top);
    const info = threads.deleteInfo(top);
    expect([...(info?.helpers ?? [])].sort()).toEqual([part, planner].sort());
    expect(info).toMatchObject({ facts: 2, routine: 'Morning report' });
    db.prepare("UPDATE routine SET thread_mode = 'new'").run();
    expect(threads.deleteInfo(top)?.routine).toBeNull();
    expect(threads.deleteInfo('gone')).toBeNull();
  });

  it('lists what waits to be erased, by when it was deleted', () => {
    const [a, b] = [chat('A'), chat('B')];
    threads.markDeleted(a, { forgetFacts: false });
    const between = new Date(tick);
    threads.markDeleted(b, { forgetFacts: false });
    expect(threads.deletedBefore(between)).toEqual([a]);
    expect(threads.deletedBefore(null)).toEqual([a, b]);
    expect(threads.markDeleted(a, { forgetFacts: true })).toEqual([]);
    expect(threads.restore('gone')).toEqual([]);
    expect(() => threads.send({ threadId: a, text: 'x' })).toThrow(ThreadNotFoundError);
  });
});
