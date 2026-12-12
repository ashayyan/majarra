import type { Migration } from './migrations.js';

/**
 * P7-B4: a chat's own git worktree (a copy of a folder the person picked, on a branch of its
 * own), and the snapshot trees around each reply that changed files, for the per-turn diff.
 * Deleting the thread forgets the copy here; the folder and branch stay for the person. `down`
 * drops both tables.
 */
const up = `
CREATE TABLE thread_worktree (
  thread_id TEXT PRIMARY KEY REFERENCES thread(id) ON DELETE CASCADE,
  repo_dir TEXT NOT NULL,
  dir TEXT NOT NULL UNIQUE,
  branch TEXT NOT NULL,
  base_branch TEXT,
  base_commit TEXT NOT NULL,
  created_at TEXT NOT NULL
) STRICT;
CREATE TABLE worktree_turn (
  run_id TEXT PRIMARY KEY REFERENCES run(id) ON DELETE CASCADE,
  thread_id TEXT NOT NULL REFERENCES thread_worktree(thread_id) ON DELETE CASCADE,
  before_tree TEXT NOT NULL,
  after_tree TEXT NOT NULL,
  files INTEGER NOT NULL CHECK (files >= 0),
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX worktree_turn_thread ON worktree_turn(thread_id, created_at);
`;

const down = `
DROP TABLE worktree_turn;
DROP TABLE thread_worktree;
`;

export const SCHEMA_V42: Migration = { version: 42, name: 'thread-worktree', up, down };
