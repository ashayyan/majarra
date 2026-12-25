import type { Migration } from './migrations.js';

/**
 * Boards (2026-12-24): named boards of tiles on a grid of twelve columns, and the steps undo and
 * redo walk. A tile keeps its content when the bot, chat or routine it came from is deleted.
 */
const up = `
CREATE TABLE board (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  name_key TEXT NOT NULL,
  rev INTEGER NOT NULL DEFAULT 0 CHECK (rev >= 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
) STRICT;
CREATE UNIQUE INDEX board_name ON board(name_key) WHERE deleted_at IS NULL;
CREATE TABLE board_tile (
  id TEXT PRIMARY KEY,
  board_id TEXT NOT NULL REFERENCES board(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  name_key TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('data', 'numbers', 'diagram', 'note', 'page', 'sheet')),
  content_json TEXT NOT NULL CHECK (json_valid(content_json) AND length(content_json) <= 400000),
  content_rev INTEGER NOT NULL DEFAULT 0 CHECK (content_rev >= 0),
  view_json TEXT NOT NULL CHECK (json_valid(view_json)),
  x INTEGER NOT NULL CHECK (x BETWEEN 0 AND 11),
  y INTEGER NOT NULL CHECK (y BETWEEN 0 AND 2000),
  w INTEGER NOT NULL CHECK (w BETWEEN 3 AND 12),
  h INTEGER NOT NULL CHECK (h BETWEEN 3 AND 30),
  changed_by TEXT NOT NULL CHECK (changed_by IN ('person', 'bot')),
  bot_id TEXT REFERENCES bot(id) ON DELETE SET NULL,
  thread_id TEXT REFERENCES thread(id) ON DELETE SET NULL,
  routine_id TEXT REFERENCES routine(id) ON DELETE SET NULL,
  content_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  CHECK (x + w <= 12)
) STRICT;
CREATE UNIQUE INDEX board_tile_name ON board_tile(board_id, name_key);
CREATE INDEX board_tile_bot ON board_tile(bot_id) WHERE bot_id IS NOT NULL;
CREATE INDEX board_tile_thread ON board_tile(thread_id) WHERE thread_id IS NOT NULL;
CREATE INDEX board_tile_routine ON board_tile(routine_id) WHERE routine_id IS NOT NULL;
CREATE TABLE board_step (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  board_id TEXT NOT NULL REFERENCES board(id) ON DELETE CASCADE,
  actor TEXT NOT NULL CHECK (actor IN ('person', 'bot')),
  label TEXT NOT NULL CHECK (length(label) <= 200),
  patches_json TEXT NOT NULL CHECK (json_valid(patches_json)),
  undone INTEGER NOT NULL DEFAULT 0 CHECK (undone IN (0, 1)),
  at TEXT NOT NULL
) STRICT;
CREATE INDEX board_step_board ON board_step(board_id, seq);
`;

const down = `
DROP TABLE board_step;
DROP TABLE board_tile;
DROP TABLE board;
`;

export const SCHEMA_V61: Migration = { version: 61, name: 'boards', up, down };
