import type { Migration } from './migrations.js';

/**
 * Chat essentials (2026-12-24): a chat can be pinned, archived, deleted with an undo and kept in
 * plan mode; it keeps its plans, how full its engine's context is, and where a fork came from.
 * `forked_from_thread_id` has no foreign key: a fork keeps where it came from after the first chat
 * is erased. `message_fts_mark` moves the search index's mark back when the newest messages go, so
 * a rowid used again is indexed.
 */
const up = `
ALTER TABLE thread ADD COLUMN pinned_at TEXT;
ALTER TABLE thread ADD COLUMN archived_at TEXT;
ALTER TABLE thread ADD COLUMN deleted_at TEXT;
ALTER TABLE thread ADD COLUMN delete_facts INTEGER NOT NULL DEFAULT 0 CHECK (delete_facts IN (0, 1));
ALTER TABLE thread ADD COLUMN titled_by_person INTEGER NOT NULL DEFAULT 0 CHECK (titled_by_person IN (0, 1));
ALTER TABLE thread ADD COLUMN plan_mode INTEGER NOT NULL DEFAULT 0 CHECK (plan_mode IN (0, 1));
ALTER TABLE thread ADD COLUMN compact_next INTEGER NOT NULL DEFAULT 0 CHECK (compact_next IN (0, 1));
ALTER TABLE thread ADD COLUMN forked_from_thread_id TEXT;
ALTER TABLE thread ADD COLUMN forked_from_message_id TEXT;
CREATE INDEX thread_deleted ON thread(deleted_at) WHERE deleted_at IS NOT NULL;
CREATE INDEX thread_forked ON thread(forked_from_thread_id) WHERE forked_from_thread_id IS NOT NULL;
CREATE TABLE thread_context (
  thread_id TEXT PRIMARY KEY REFERENCES thread(id) ON DELETE CASCADE,
  engine TEXT NOT NULL CHECK (length(engine) BETWEEN 1 AND 64),
  model TEXT,
  used_tokens INTEGER CHECK (used_tokens IS NULL OR used_tokens >= 0),
  window_tokens INTEGER CHECK (window_tokens IS NULL OR window_tokens > 0),
  compacted_at TEXT,
  updated_at TEXT NOT NULL
) STRICT;
CREATE TABLE thread_plan (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES thread(id) ON DELETE CASCADE,
  run_id TEXT REFERENCES run(id) ON DELETE SET NULL,
  text TEXT NOT NULL CHECK (length(text) BETWEEN 1 AND 31000),
  status TEXT NOT NULL CHECK (status IN ('draft', 'approved', 'dismissed')),
  created_at TEXT NOT NULL,
  decided_at TEXT
) STRICT;
CREATE UNIQUE INDEX thread_plan_draft ON thread_plan(thread_id) WHERE status = 'draft';
CREATE INDEX thread_plan_thread ON thread_plan(thread_id, created_at);
CREATE INDEX thread_plan_run ON thread_plan(run_id) WHERE run_id IS NOT NULL;
CREATE TABLE saved_prompt (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  text TEXT NOT NULL CHECK (length(text) BETWEEN 1 AND 32000),
  created_at TEXT NOT NULL
) STRICT;
CREATE TRIGGER message_fts_mark AFTER DELETE ON message BEGIN
  UPDATE message_fts_state SET last_rowid = MIN(last_rowid, COALESCE((SELECT MAX(rowid) FROM message), 0)) WHERE id = 1;
END;
`;

const down = `
DROP TRIGGER message_fts_mark;
DROP TABLE saved_prompt;
DROP TABLE thread_plan;
DROP TABLE thread_context;
DROP INDEX thread_forked;
DROP INDEX thread_deleted;
ALTER TABLE thread DROP COLUMN forked_from_message_id;
ALTER TABLE thread DROP COLUMN forked_from_thread_id;
ALTER TABLE thread DROP COLUMN compact_next;
ALTER TABLE thread DROP COLUMN plan_mode;
ALTER TABLE thread DROP COLUMN titled_by_person;
ALTER TABLE thread DROP COLUMN delete_facts;
ALTER TABLE thread DROP COLUMN deleted_at;
ALTER TABLE thread DROP COLUMN archived_at;
ALTER TABLE thread DROP COLUMN pinned_at;
`;

export const SCHEMA_V63: Migration = { version: 63, name: 'chat-essentials', up, down };
