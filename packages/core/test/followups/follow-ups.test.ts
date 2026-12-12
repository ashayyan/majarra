/** P12-G2: a stale job or chat raises one follow-up. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { FOLLOW_UP_BATCH, FollowUps, MemoryFollowUpSeen, findFollowUps } from '../../src/followups/follow-ups.js';
import { ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';

const NOW = new Date('2026-12-12T12:00:00.000Z');
const ago = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000).toISOString();

let db: DatabaseSync;
let threads: ThreadStore;
let n = 0;

const chat = (title: string) => threads.create({ title }).id;
function run(threadId: string, status: string, endedHoursAgo: number, stoppedBy: string | null = null): string {
  const id = `run-${++n}`;
  db.prepare('INSERT INTO run (id, thread_id, engine, status, started_at, ended_at, stopped_by) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    id,
    threadId,
    'claude',
    status,
    ago(endedHoursAgo + 0.1),
    ago(endedHoursAgo),
    stoppedBy,
  );
  return id;
}
function say(threadId: string, hoursAgo: number, role = 'user'): void {
  db.prepare('INSERT INTO message (id, thread_id, role, text, created_at) VALUES (?, ?, ?, ?, ?)').run(`m-${++n}`, threadId, role, 'x', ago(hoursAgo));
}
function job(threadId: string, status: string, updatedHoursAgo: number, goal = 'Book a table'): string {
  const id = `job-${++n}`;
  db.prepare('INSERT INTO goal_job (id, thread_id, goal, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(
    id,
    threadId,
    goal,
    status,
    ago(updatedHoursAgo + 1),
    ago(updatedHoursAgo),
  );
  return id;
}

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
});
afterEach(() => db.close());

describe('findFollowUps', () => {
  it('finds a job waiting on the person for a day, not a newer one, a working one or a very old one', () => {
    const a = chat('a');
    job(a, 'blocked', 30, 'Renew the parking permit');
    job(chat('b'), 'blocked', 2);
    job(chat('c'), 'running', 30);
    job(chat('d'), 'blocked', 24 * 8);
    expect(findFollowUps(db, NOW)).toEqual([expect.objectContaining({ kind: 'job_waiting', threadId: a, title: 'Renew the parking permit', since: ago(30) })]);
  });

  it('finds a chat whose last reply failed or hit a cap, until the person writes again', () => {
    const failed = chat('Trip plan');
    run(failed, 'done', 40);
    run(failed, 'error', 30);
    say(failed, 30.05, 'assistant');
    const capped = chat('Shopping');
    run(capped, 'cancelled', 26, 'cap');
    const answered = chat('Answered');
    run(answered, 'error', 30);
    say(answered, 20);
    const fine = chat('Fine');
    run(fine, 'error', 50);
    run(fine, 'done', 30);
    const stoppedByPerson = chat('Stopped');
    run(stoppedByPerson, 'cancelled', 30);
    const withJob = chat('Has a job');
    run(withJob, 'error', 30);
    job(withJob, 'running', 1);
    const found = findFollowUps(db, NOW);
    expect(found.map((f) => [f.kind, f.title])).toEqual([
      ['chat_stopped', 'Trip plan'],
      ['chat_stopped', 'Shopping'],
    ]);
  });
});

describe('FollowUps', () => {
  it('raises each item once, and again only after a new stop', () => {
    const a = chat('Trip plan');
    run(a, 'error', 30);
    let now = NOW;
    const followUps = new FollowUps({ db, seen: new MemoryFollowUpSeen(), now: () => now });
    expect(followUps.due()).toHaveLength(1);
    expect(followUps.due()).toEqual([]);
    say(a, 29);
    run(a, 'error', 0);
    now = new Date(NOW.getTime() + 25 * 3_600_000);
    expect(followUps.due().map((f) => f.title)).toEqual(['Trip plan']);
  });

  it('raises at most a few at once, and nothing when the store of raised items fails', () => {
    for (let i = 0; i < FOLLOW_UP_BATCH + 2; i++) run(chat(`c${i}`), 'error', 30 + i);
    const followUps = new FollowUps({ db, seen: new MemoryFollowUpSeen(), now: () => NOW });
    expect(followUps.due()).toHaveLength(FOLLOW_UP_BATCH);
    expect(followUps.due()).toHaveLength(2);
    const broken = new FollowUps({
      db,
      now: () => NOW,
      seen: {
        has: () => false,
        add: () => {
          throw new Error('disk');
        },
      },
    });
    expect(broken.due()).toEqual([]);
  });
});
