import type { Migration } from './migrations.js';

/**
 * P8-B5: the parts a bot handed to helpers with the `delegate` tool. Each part runs in its own
 * child thread with the same bot (so the same role, tools and approval rules, never more), and
 * this row ties it to the thread that asked. A child thread never delegates again.
 *
 * A row goes with either thread (ON DELETE CASCADE). `run_id` is the child's run once started.
 * Self-contained so it can be renumbered at merge. `down` drops the table.
 */
const up = `
CREATE TABLE delegate_task (
  id TEXT PRIMARY KEY,
  parent_thread_id TEXT NOT NULL REFERENCES thread(id) ON DELETE CASCADE,
  child_thread_id TEXT NOT NULL UNIQUE REFERENCES thread(id) ON DELETE CASCADE,
  run_id TEXT,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 80),
  status TEXT NOT NULL CHECK (status IN ('running', 'done', 'error', 'cancelled', 'budget')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;
CREATE INDEX delegate_task_parent ON delegate_task(parent_thread_id);
`;

const down = `
DROP INDEX delegate_task_parent;
DROP TABLE delegate_task;
`;

export const SCHEMA_V25: Migration = { version: 25, name: 'delegate-task', up, down };
