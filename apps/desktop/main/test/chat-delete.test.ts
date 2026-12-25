/** Delete a chat: hidden at once with everything stopped, erased with its folders after the undo time or at the next start. */
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHAT_UNDO_MS } from '@majarra/shared';
import { BotStore, MemoryStore, ThreadNotFoundError, ThreadStore, openDatabase, runMigrations } from '@majarra/core';
import { createChatDelete, STOP_WAIT_MS, type ChatDeleteDeps } from '../src/chat-delete.js';

const WORK = path.resolve('/work');
let db: DatabaseSync;
let threads: ThreadStore;
let calls: string[];
let deps: ChatDeleteDeps;
let id: string;
let other: string;

const note =
  <T>(name: string, answer: T) =>
  (at: string): T => {
    calls.push(`${name} ${at === id ? 'chat' : at}`);
    return answer;
  };
const rowsOf = (table: string): number => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
const make = (extra: Partial<ChatDeleteDeps> = {}) => createChatDelete({ ...deps, ...extra });
/** An erase that has nothing left to do but wait. */
const undoTimeOver = () => vi.advanceTimersByTimeAsync(CHAT_UNDO_MS);

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-24T09:00:00Z') });
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db, { now: () => new Date() });
  const botId = new BotStore(db).create({ name: 'Noor', avatar: 'sky' }).id;
  id = threads.create({ title: 'Lighthouse', botId }).id;
  other = threads.create({ title: 'Harbour' }).id;
  threads.send({ threadId: id, text: 'The lighthouse opens at nine' });
  threads.send({ threadId: other, text: 'Stay' });
  calls = [];
  deps = {
    threads,
    orchestrator: { cancelThread: note('cancel', true), forgetThread: note('forget', undefined), isBusy: () => false, idle: async () => undefined },
    engine: { forgetThread: async (at) => note('engine', undefined)(at) },
    jobs: { store: { openFor: (at) => (at === id ? ({ id: 'job-1' } as never) : null) }, cancel: note('job', true) },
    teams: { stop: async (at) => note('team', undefined)(at) },
    terminals: { killThread: async (at) => note('terminals', 1)(at) },
    worktrees: { view: async () => null, discard: async (at) => note('copy', { removed: true, problem: null })(at) },
    godMode: {
      state: () => ({ sessions: [{ id: 'god-1', scope: { kind: 'chat', threadId: id } }, { id: 'god-2', scope: { kind: 'bot', botId } }] }) as never,
      stop: (session) => note('god', undefined)(String(session)),
    },
    sides: { closeFor: note('sides', undefined) },
    workDir: WORK,
    rm: async (dir) => note('rm', undefined)(dir),
    onChanged: (at) => note('changed', undefined)(at),
    log: () => undefined,
  };
});
afterEach(() => {
  vi.useRealTimers();
  db.close();
});

describe('delete', () => {
  it('hides the chat and stops its work at once, then erases it in order when the undo time is over', async () => {
    const chats = make();
    expect(chats.delete(id, { forgetFacts: false })).toEqual({ threadIds: [id], undoMs: CHAT_UNDO_MS });
    expect(threads.list().map((t) => t.id)).toEqual([other]);
    expect(calls).toEqual(['cancel chat', 'team chat', 'job job-1', 'god god-1', 'terminals chat', 'sides chat', 'forget chat', 'changed chat']);
    calls = [];
    await vi.advanceTimersByTimeAsync(CHAT_UNDO_MS - 1);
    expect(calls).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toEqual(['engine chat', 'team chat', 'copy chat', `rm ${path.join(WORK, 'handovers', id)}`]);
    expect([rowsOf('thread'), rowsOf('message')]).toEqual([1, 1]);
  });

  it('refuses a chat that is not there, or deleted already', () => {
    const chats = make();
    expect(() => chats.delete('nope', { forgetFacts: false })).toThrow(ThreadNotFoundError);
    chats.delete(id, { forgetFacts: false });
    expect(() => chats.delete(id, { forgetFacts: false })).toThrow(ThreadNotFoundError);
  });

  it('takes the chats of its helpers along, each one stopped and erased', async () => {
    db.prepare(
      "INSERT INTO delegate_task (id, parent_thread_id, child_thread_id, title, status, created_at, updated_at) VALUES ('d', ?, ?, 'Harbour', 'running', '2026-12-24T09:00:00.000Z', '2026-12-24T09:00:00.000Z')",
    ).run(id, other);
    const chats = make();
    expect(await chats.info(id)).toMatchObject({ helpers: 1 });
    expect(chats.delete(id, { forgetFacts: false }).threadIds).toEqual([id, other]);
    expect(calls).toContain(`cancel ${other}`);
    await undoTimeOver();
    expect(rowsOf('thread')).toBe(0);
    expect(calls).toContain(`copy ${other}`);
  });

  it('a stop that fails still leaves the chat hidden and the rest stopped', () => {
    const chats = make({
      jobs: { ...deps.jobs, cancel: () => { throw new Error('disk'); } },
      terminals: { killThread: () => Promise.reject(new Error('stuck')) },
    });
    chats.delete(id, { forgetFacts: false });
    expect(threads.isLive(id)).toBe(false);
    expect(calls).toEqual(expect.arrayContaining(['god god-1', 'sides chat', 'forget chat', 'changed chat']));
  });
});

describe('a team at work', () => {
  it('is stopped, and nothing is erased while a role of it is still ending', async () => {
    let roleEnded = (): void => undefined;
    const ends = new Promise<void>((resolve) => (roleEnded = resolve));
    const chats = make({ teams: { stop: () => ends } });
    chats.delete(id, { forgetFacts: false });
    await undoTimeOver();
    await vi.advanceTimersByTimeAsync(STOP_WAIT_MS);
    expect(rowsOf('thread')).toBe(2);
    expect(calls).not.toContain('copy chat');
    roleEnded();
    await undoTimeOver();
    expect(rowsOf('thread')).toBe(1);
  });
});

describe('Undo', () => {
  it('brings an archived chat back to the archive', () => {
    const chats = make();
    threads.archive(id, true);
    chats.delete(id, { forgetFacts: false });
    expect(chats.restore(id).archivedAt).toBeDefined();
  });

  it('at 29 seconds brings the chat back, and no file was touched then or later', async () => {
    const chats = make();
    chats.delete(id, { forgetFacts: true });
    await vi.advanceTimersByTimeAsync(29_000);
    calls = [];
    expect(chats.restore(id)).toMatchObject({ id, title: 'Lighthouse' });
    await undoTimeOver();
    expect(calls).toEqual(['changed chat']);
    expect(threads.get(id)?.messages).toHaveLength(1);
  });

  it('starts the time again when the chat is deleted once more', async () => {
    const chats = make();
    chats.delete(id, { forgetFacts: false });
    await vi.advanceTimersByTimeAsync(20_000);
    chats.restore(id);
    chats.delete(id, { forgetFacts: false });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(chats.restore(id).id).toBe(id);
  });

  it('is refused once the erase began', async () => {
    let copyGone = (): void => undefined;
    const chats = make({ worktrees: { ...deps.worktrees, discard: () => new Promise((resolve) => (copyGone = () => resolve({ removed: true, problem: null }))) } });
    chats.delete(id, { forgetFacts: false });
    await undoTimeOver();
    expect(() => chats.restore(id)).toThrow(ThreadNotFoundError);
    copyGone();
    await vi.advanceTimersByTimeAsync(0);
    expect(threads.list().map((t) => t.id)).toEqual([other]);
    expect(rowsOf('thread')).toBe(1);
  });
});

describe('at the next start', () => {
  it('erases a chat deleted 5 seconds before the app closed, and forgets its facts as the person chose', async () => {
    db.prepare("INSERT INTO run (id, thread_id, engine, status, started_at) VALUES ('r', ?, 'claude', 'done', '2026-12-24T09:00:00.000Z')").run(id);
    new MemoryStore(db).add({ text: 'The lighthouse opens at nine', source: 'extracted', runId: 'r', scope: 'user' });
    expect(rowsOf('memory')).toBe(1);
    make().delete(id, { forgetFacts: true });
    await vi.advanceTimersByTimeAsync(5_000);
    vi.clearAllTimers();
    await make().purgeAtStart();
    expect([rowsOf('thread'), rowsOf('message'), rowsOf('memory')]).toEqual([1, 1, 0]);
  });

  it.each(['the git copy', 'the handover folder'])('finishes when %s could not be removed before, with no word of the chat left meanwhile', async (what) => {
    const busy = Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
    const stuck = make(
      what === 'the git copy'
        ? { worktrees: { ...deps.worktrees, discard: async () => ({ removed: false, problem: 'failed' }) } }
        : { rm: () => Promise.reject(busy) },
    );
    stuck.delete(id, { forgetFacts: false });
    await undoTimeOver();
    expect(rowsOf('message')).toBe(1);
    expect(db.prepare('SELECT title FROM thread WHERE id = ?').get(id)).toEqual({ title: '' });
    expect(threads.list().map((t) => t.id)).toEqual([other]);
    await make().purgeAtStart();
    expect(rowsOf('thread')).toBe(1);
  });

  it('one chat that fails does not keep the next from going', async () => {
    const chats = make({ worktrees: { ...deps.worktrees, discard: async (at) => { if (at === id) throw new Error('git'); return { removed: false, problem: null }; } } });
    threads.markDeleted(id, { forgetFacts: false });
    threads.markDeleted(other, { forgetFacts: false });
    await chats.purgeAtStart();
    expect(threads.deletedBefore(null)).toEqual([id]);
  });
});

it('a run that does not stop in time keeps the chat hidden, and its files alone, until it did', async () => {
  let ended = (): void => undefined;
  const idle = new Promise<void>((resolve) => (ended = resolve));
  const chats = make({ orchestrator: { ...deps.orchestrator, idle: () => idle } });
  chats.delete(id, { forgetFacts: false });
  calls = [];
  await undoTimeOver();
  await vi.advanceTimersByTimeAsync(STOP_WAIT_MS);
  expect(threads.isLive(id)).toBe(false);
  expect(calls).toEqual(['engine chat', 'team chat']);
  expect(rowsOf('thread')).toBe(2);
  ended();
  await undoTimeOver();
  expect(rowsOf('thread')).toBe(1);
});

it.each(['..', '../../home', 'a/../..', '.', ''])('an id that is no folder name of its own never reaches the files: %s', async (bad) => {
  db.prepare("INSERT INTO thread (id, title, created_at, updated_at, deleted_at) VALUES (?, 'x', '2026-12-24T08:00:00.000Z', '2026-12-24T08:00:00.000Z', '2026-12-24T08:00:00.000Z')").run(bad);
  await make().purgeAtStart();
  expect(calls.filter((c) => c.startsWith('rm'))).toEqual([]);
  expect(rowsOf('thread')).toBe(2);
});

it('says what a delete takes along: work going on, unsaved work in the git copy, facts and a routine', async () => {
  const view = { uncommitted: 0, commits: 0 };
  const chats = make({
    orchestrator: { ...deps.orchestrator, isBusy: (at) => at === id },
    worktrees: { ...deps.worktrees, view: async (at) => (at === id ? (view as never) : null) },
  });
  expect(await chats.info(id)).toEqual({ running: true, helpers: 0, copy: { unsaved: false }, facts: 0, routine: null });
  view.uncommitted = 2;
  expect((await chats.info(id)).copy).toEqual({ unsaved: true });
  expect(await make().info(other)).toMatchObject({ running: false, copy: null });
  await expect(chats.info('nope')).rejects.toThrow(ThreadNotFoundError);
});
