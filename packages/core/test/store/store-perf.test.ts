import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { RoomConversation } from '../../src/rooms/room-view.js';
import { ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';

// Speed pass (2026-12-17): the store's hot reads on a database with 10,000 messages. Each read must
// use an index (checked with EXPLAIN QUERY PLAN, which does not depend on the machine) and stay well
// under a generous time budget (median of several runs, so CI noise passes and a lost index fails).

type Db = ReturnType<typeof openDatabase>;

const THREADS = 30;
const PER_THREAD = 333;
const LONG = 1_000;

interface Seeded {
  db: Db;
  longThread: string;
  someRun: string;
  middleMessage: string;
}

function seed(): Seeded {
  const db = openDatabase(':memory:');
  runMigrations(db);
  const thread = db.prepare('INSERT INTO thread (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)');
  const run = db.prepare("INSERT INTO run (id, thread_id, engine, status, started_at) VALUES (?, ?, 'claude', 'done', ?)");
  const message = db.prepare('INSERT INTO message (id, thread_id, run_id, role, text, created_at) VALUES (?, ?, ?, ?, ?, ?)');
  const tool = db.prepare("INSERT INTO tool_run (id, run_id, tool, status, created_at, updated_at) VALUES (?, ?, 'Read', 'done', ?, ?)");
  let minute = 0;
  const at = () => new Date(Date.UTC(2026, 10, 1) + (minute += 1) * 60_000).toISOString();
  let someRun = '';
  let middleMessage = '';
  const fill = (count: number): string => {
    const id = randomUUID();
    thread.run(id, `chat ${id.slice(0, 4)}`, at(), at());
    for (let i = 0; i < count; i += 2) {
      const runId = randomUUID();
      const when = at();
      const userId = randomUUID();
      message.run(userId, id, null, 'user', `question ${i}`, when);
      run.run(runId, id, when);
      message.run(randomUUID(), id, runId, 'assistant', `answer ${i} `.repeat(20), at());
      if (i % 10 === 0) tool.run(randomUUID(), runId, when, when);
      if (count === LONG && i === 500) {
        someRun = runId;
        middleMessage = userId;
      }
    }
    return id;
  };
  db.exec('BEGIN');
  for (let n = 0; n < THREADS; n += 1) fill(PER_THREAD);
  const longThread = fill(LONG);
  db.exec('COMMIT');
  return { db, longThread, someRun, middleMessage };
}

const plan = (db: Db, sql: string): string =>
  (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as { detail: string }[]).map((r) => r.detail).join(' | ');

function median(fn: () => unknown, runs = 9): number {
  fn();
  const times: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const start = performance.now();
    fn();
    times.push(performance.now() - start);
  }
  return times.sort((a, b) => a - b)[Math.floor(runs / 2)] as number;
}

describe('store reads on 10,000 messages (speed pass)', () => {
  const s = seed();
  const threads = new ThreadStore(s.db);
  const room = new RoomConversation(s.db);

  it('has the history it claims', () => {
    expect((s.db.prepare('SELECT COUNT(*) AS n FROM message').get() as { n: number }).n).toBeGreaterThanOrEqual(10_000);
  });

  it("reads a run's reply by run id through an index, never a scan of every message", () => {
    for (const sql of [
      "SELECT text FROM message WHERE run_id = ? AND role = 'assistant' ORDER BY created_at, rowid",
      "SELECT text FROM message WHERE run_id = ? AND role = 'assistant' ORDER BY rowid",
      "SELECT text FROM message WHERE run_id = ? AND role = 'assistant' ORDER BY created_at DESC, rowid DESC LIMIT 1",
    ]) {
      const detail = plan(s.db, sql);
      expect(detail, sql).toContain('USING INDEX message_run');
      expect(detail, sql).not.toMatch(/SCAN message\b(?! USING)/);
    }
  });

  it('pages a chat and reads its history by the thread index', () => {
    const detail = plan(
      s.db,
      'SELECT id FROM message WHERE thread_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?',
    );
    expect(detail).toContain('USING INDEX message_thread');
  });

  it('stays fast: chat list, newest page, an older page, a reply by run, a room view', () => {
    const budgets: [string, number, () => unknown][] = [
      ['thread list', 50, () => threads.list()],
      ['newest page of 100', 30, () => threads.get(s.longThread, { limit: 100 })],
      ['older page of 100', 30, () => threads.get(s.longThread, { limit: 100, before: s.middleMessage })],
      ['reply text by run', 5, () => threads.lastReply(s.someRun)],
      ['room reply text', 5, () => room.replyText(s.someRun)],
    ];
    const measured = budgets.map(([name, budget, fn]) => ({ name, budget, ms: median(fn) }));
    // A failure names every read's time, so a slow run shows where; the speed pass doc has typical numbers.
    const all = measured.map((m) => `${m.name}: ${m.ms.toFixed(2)} ms`).join(', ');
    for (const m of measured) expect(m.ms, all).toBeLessThan(m.budget);
  });
});
