import type { Migration } from './migrations.js';

/**
 * PLAN §3 tables. Timestamps are ISO 8601 UTC strings; ids are UUIDs from crypto.randomUUID().
 * Plaintext secrets never live here: vault_index holds labels only; their safeStorage ciphertext is in
 * `vault` (schema v4, P0-B5).
 */
const up = `
CREATE TABLE bot (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  avatar TEXT NOT NULL,
  role_prompt TEXT NOT NULL DEFAULT '',
  engine TEXT NOT NULL,
  model TEXT,
  approval_level TEXT NOT NULL DEFAULT 'ask_risky'
    CHECK (approval_level IN ('ask_always', 'ask_risky', 'just_do_it')),
  budget_daily REAL CHECK (budget_daily IS NULL OR budget_daily >= 0),
  tone TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE TABLE room (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL
) STRICT;

CREATE TABLE room_member (
  room_id TEXT NOT NULL REFERENCES room(id) ON DELETE CASCADE,
  bot_id TEXT NOT NULL REFERENCES bot(id) ON DELETE CASCADE,
  PRIMARY KEY (room_id, bot_id)
) STRICT;

CREATE TABLE thread (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  bot_id TEXT REFERENCES bot(id) ON DELETE SET NULL,
  room_id TEXT REFERENCES room(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;
CREATE INDEX thread_updated ON thread(updated_at DESC);

CREATE TABLE run (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES thread(id) ON DELETE CASCADE,
  bot_id TEXT REFERENCES bot(id) ON DELETE SET NULL,
  engine TEXT NOT NULL,
  model TEXT,
  status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'done', 'error', 'cancelled')),
  error_code TEXT,
  started_at TEXT NOT NULL,
  ended_at TEXT
) STRICT;
CREATE INDEX run_thread ON run(thread_id);

CREATE TABLE message (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES thread(id) ON DELETE CASCADE,
  run_id TEXT REFERENCES run(id) ON DELETE SET NULL,
  bot_id TEXT REFERENCES bot(id) ON DELETE SET NULL,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system', 'tool')),
  text TEXT NOT NULL,
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX message_thread ON message(thread_id, created_at);

CREATE TABLE tool_run (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES run(id) ON DELETE CASCADE,
  tool TEXT NOT NULL,
  input_json TEXT,
  risk_class TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'denied', 'done', 'error')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;
CREATE INDEX tool_run_run ON tool_run(run_id);

CREATE TABLE approval (
  id TEXT PRIMARY KEY,
  tool_run_id TEXT NOT NULL REFERENCES tool_run(id) ON DELETE CASCADE,
  decision TEXT NOT NULL CHECK (decision IN ('approved', 'denied')),
  decided_by TEXT NOT NULL,
  decided_at TEXT NOT NULL
) STRICT;

CREATE TABLE usage_event (
  id TEXT PRIMARY KEY,
  run_id TEXT REFERENCES run(id) ON DELETE SET NULL,
  bot_id TEXT REFERENCES bot(id) ON DELETE SET NULL,
  engine TEXT NOT NULL,
  model TEXT,
  source TEXT NOT NULL CHECK (source IN ('result', 'otel', 'api')),
  input_tokens INTEGER NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
  output_tokens INTEGER NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  cache_read_tokens INTEGER NOT NULL DEFAULT 0 CHECK (cache_read_tokens >= 0),
  cache_write_tokens INTEGER NOT NULL DEFAULT 0 CHECK (cache_write_tokens >= 0),
  cost_usd REAL CHECK (cost_usd IS NULL OR cost_usd >= 0),
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX usage_event_created ON usage_event(created_at);

CREATE TABLE usage_daily (
  day TEXT NOT NULL,
  bot_id TEXT NOT NULL DEFAULT '',
  engine TEXT NOT NULL,
  model TEXT NOT NULL DEFAULT '',
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  cache_write_tokens INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (day, bot_id, engine, model)
) STRICT;

CREATE TABLE memory (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL CHECK (scope IN ('user', 'bot')),
  bot_id TEXT REFERENCES bot(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  source TEXT,
  superseded_by TEXT REFERENCES memory(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  CHECK ((scope = 'user' AND bot_id IS NULL) OR (scope = 'bot' AND bot_id IS NOT NULL))
) STRICT;

CREATE VIRTUAL TABLE memory_fts USING fts5(text, content = 'memory', content_rowid = 'rowid', tokenize = 'unicode61');
CREATE TRIGGER memory_fts_ai AFTER INSERT ON memory BEGIN
  INSERT INTO memory_fts(rowid, text) VALUES (new.rowid, new.text);
END;
CREATE TRIGGER memory_fts_ad AFTER DELETE ON memory BEGIN
  INSERT INTO memory_fts(memory_fts, rowid, text) VALUES ('delete', old.rowid, old.text);
END;
CREATE TRIGGER memory_fts_au AFTER UPDATE OF text ON memory BEGIN
  INSERT INTO memory_fts(memory_fts, rowid, text) VALUES ('delete', old.rowid, old.text);
  INSERT INTO memory_fts(rowid, text) VALUES (new.rowid, new.text);
END;

CREATE TABLE job (
  id TEXT PRIMARY KEY,
  bot_id TEXT REFERENCES bot(id) ON DELETE CASCADE,
  schedule TEXT NOT NULL,
  instructions TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  next_run_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;
CREATE INDEX job_next_run ON job(next_run_at) WHERE enabled = 1;

CREATE TABLE vault_index (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('api_key', 'login')),
  site TEXT,
  created_at TEXT NOT NULL
) STRICT;

CREATE TABLE audit_entry (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT,
  detail_json TEXT
) STRICT;
CREATE TRIGGER audit_entry_no_update BEFORE UPDATE ON audit_entry BEGIN
  SELECT RAISE(ABORT, 'audit_entry is append-only');
END;
CREATE TRIGGER audit_entry_no_delete BEFORE DELETE ON audit_entry BEGIN
  SELECT RAISE(ABORT, 'audit_entry is append-only');
END;
`;

const down = `
DROP TABLE audit_entry;
DROP TABLE vault_index;
DROP TABLE job;
DROP TABLE memory_fts;
DROP TABLE memory;
DROP TABLE usage_daily;
DROP TABLE usage_event;
DROP TABLE approval;
DROP TABLE tool_run;
DROP TABLE message;
DROP TABLE run;
DROP TABLE thread;
DROP TABLE room_member;
DROP TABLE room;
DROP TABLE bot;
`;

export const SCHEMA_V1: Migration = { version: 1, name: 'initial-schema', up, down };
