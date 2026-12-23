import type { Migration } from './migrations.js';

/**
 * Library and sheets (2026-12-24): one row for each file, board or link a bot made, the folders the
 * person added, and the edits of an open sheet that were not saved yet. `library_fts.rowid` is
 * `library_item.seq`: the store writes the index row, the trigger removes it.
 */
const up = `
CREATE TABLE library_item (
  seq INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (length(kind) BETWEEN 2 AND 20),
  title TEXT NOT NULL CHECK (length(title) <= 200),
  name TEXT NOT NULL CHECK (length(name) <= 300),
  source TEXT NOT NULL CHECK (source IN ('file', 'board', 'link')),
  ref TEXT NOT NULL CHECK (length(ref) BETWEEN 1 AND 4096),
  bot_id TEXT REFERENCES bot(id) ON DELETE SET NULL,
  thread_id TEXT REFERENCES thread(id) ON DELETE SET NULL,
  bytes INTEGER CHECK (bytes IS NULL OR bytes >= 0),
  words_json TEXT CHECK (words_json IS NULL OR json_valid(words_json)),
  file_hash TEXT CHECK (file_hash IS NULL OR length(file_hash) = 64),
  kept INTEGER NOT NULL DEFAULT 0 CHECK (kept IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (source, ref)
) STRICT;
CREATE INDEX library_item_updated ON library_item(updated_at DESC);
CREATE INDEX library_item_bot ON library_item(bot_id) WHERE bot_id IS NOT NULL;
CREATE INDEX library_item_thread ON library_item(thread_id) WHERE thread_id IS NOT NULL;
CREATE VIRTUAL TABLE library_fts USING fts5(title, name, body, tokenize = 'unicode61 remove_diacritics 2');
CREATE TRIGGER library_fts_forget AFTER DELETE ON library_item BEGIN
  DELETE FROM library_fts WHERE rowid = old.seq;
END;
CREATE TABLE library_folder (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 255),
  path TEXT NOT NULL UNIQUE CHECK (length(path) BETWEEN 1 AND 4096),
  added_at TEXT NOT NULL
) STRICT;
CREATE TABLE sheet_draft (
  path_key TEXT PRIMARY KEY,
  path TEXT NOT NULL,
  base_hash TEXT NOT NULL CHECK (length(base_hash) = 64),
  ops_json TEXT NOT NULL CHECK (json_valid(ops_json) AND length(ops_json) <= 2000000),
  updated_at TEXT NOT NULL
) STRICT;
`;

const down = `
DROP TABLE sheet_draft;
DROP TABLE library_folder;
DROP TRIGGER library_fts_forget;
DROP TABLE library_fts;
DROP TABLE library_item;
`;

export const SCHEMA_V62: Migration = { version: 62, name: 'library-and-sheets', up, down };
