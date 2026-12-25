import type { DatabaseSync } from 'node:sqlite';

/**
 * P12-G2: follow up on unfinished work. Two kinds of item are found:
 * - a goal-mode job that has waited on the person (blocked) for a day;
 * - a chat whose last reply stopped with an error or at a budget or spending cap a day ago, with
 *   nothing the person said in it since, and no open job of its own (the job is followed up instead).
 * Each item is raised once: its key holds the moment it went quiet, so only a new stop raises the
 * same chat or job again. Items quiet for over a week, and archived or deleted chats, are left alone. Only ids, titles and times
 * are read; never a message's words.
 */

export const FOLLOW_UP_AFTER_MS = 24 * 60 * 60_000;
export const FOLLOW_UP_MAX_AGE_MS = 7 * 24 * 60 * 60_000;
/** At most this many items are raised in one look, oldest first. */
export const FOLLOW_UP_BATCH = 5;

export type FollowUpKind = 'job_waiting' | 'chat_stopped';

export interface FollowUp {
  readonly kind: FollowUpKind;
  readonly threadId: string;
  /** The job's goal or the chat's title, as stored. */
  readonly title: string;
  /** When it went quiet (ISO). */
  readonly since: string;
  /** Raised once per key. */
  readonly key: string;
}

/** The keys already raised. Main keeps them in a file; MemoryFollowUpSeen keeps them in memory. */
export interface FollowUpSeen {
  has(key: string): boolean;
  add(key: string): void;
}

export class MemoryFollowUpSeen implements FollowUpSeen {
  readonly #keys = new Set<string>();
  has(key: string): boolean {
    return this.#keys.has(key);
  }
  add(key: string): void {
    this.#keys.add(key);
  }
}

const JOBS_SQL = `SELECT j.id, j.thread_id, j.goal, j.updated_at FROM goal_job j
  JOIN thread t ON t.id = j.thread_id AND t.archived_at IS NULL AND t.deleted_at IS NULL
  WHERE j.status = 'blocked' AND j.updated_at <= ? AND j.updated_at >= ?
  ORDER BY j.updated_at, j.rowid`;

// The newest run of each chat, when it stopped badly and nothing was said after it.
const CHATS_SQL = `SELECT t.id, t.title, r.id AS run_id, r.ended_at FROM thread t
  JOIN run r ON r.id = (SELECT r2.id FROM run r2 WHERE r2.thread_id = t.id ORDER BY r2.started_at DESC, r2.rowid DESC LIMIT 1)
  WHERE (r.status = 'error' OR r.stopped_by IS NOT NULL)
    AND t.archived_at IS NULL AND t.deleted_at IS NULL
    AND r.ended_at IS NOT NULL AND r.ended_at <= ? AND r.ended_at >= ?
    AND NOT EXISTS (SELECT 1 FROM message m WHERE m.thread_id = t.id AND m.role = 'user' AND m.created_at > r.ended_at)
    AND NOT EXISTS (SELECT 1 FROM goal_job j WHERE j.thread_id = t.id AND j.status IN ('planning', 'running', 'blocked'))
  ORDER BY r.ended_at, t.rowid`;

/** Every item quiet for between `afterMs` and `maxAgeMs` at `now`, oldest first. */
export function findFollowUps(
  db: DatabaseSync,
  now: Date,
  options: { readonly afterMs?: number; readonly maxAgeMs?: number } = {},
): FollowUp[] {
  const latest = new Date(now.getTime() - (options.afterMs ?? FOLLOW_UP_AFTER_MS)).toISOString();
  const earliest = new Date(now.getTime() - (options.maxAgeMs ?? FOLLOW_UP_MAX_AGE_MS)).toISOString();
  const jobs = db.prepare(JOBS_SQL).all(latest, earliest) as { id: string; thread_id: string; goal: string; updated_at: string }[];
  const chats = db.prepare(CHATS_SQL).all(latest, earliest) as { id: string; title: string; run_id: string; ended_at: string }[];
  const items: FollowUp[] = [
    ...jobs.map((j) => ({ kind: 'job_waiting' as const, threadId: j.thread_id, title: j.goal, since: j.updated_at, key: `job:${j.id}:${j.updated_at}` })),
    ...chats.map((c) => ({ kind: 'chat_stopped' as const, threadId: c.id, title: c.title, since: c.ended_at, key: `chat:${c.id}:${c.run_id}` })),
  ];
  return items.sort((a, b) => (a.since < b.since ? -1 : a.since > b.since ? 1 : 0));
}

export interface FollowUpsOptions {
  readonly db: DatabaseSync;
  readonly seen: FollowUpSeen;
  readonly now?: () => Date;
  readonly afterMs?: number;
  readonly maxAgeMs?: number;
}

export class FollowUps {
  readonly #options: FollowUpsOptions;
  constructor(options: FollowUpsOptions) {
    this.#options = options;
  }

  /** The items not raised before, up to FOLLOW_UP_BATCH; each is marked raised. Never throws. */
  due(): FollowUp[] {
    const { db, seen } = this.#options;
    let found: FollowUp[];
    try {
      found = findFollowUps(db, (this.#options.now ?? (() => new Date()))(), this.#options);
    } catch {
      return [];
    }
    const fresh: FollowUp[] = [];
    for (const item of found) {
      if (fresh.length >= FOLLOW_UP_BATCH) break;
      try {
        if (seen.has(item.key)) continue;
        seen.add(item.key);
      } catch {
        // A store that cannot say or keep what was raised raises nothing: no repeats.
        continue;
      }
      fresh.push(item);
    }
    return fresh;
  }
}
