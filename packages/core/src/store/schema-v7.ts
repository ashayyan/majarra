import type { Migration } from './migrations.js';

/**
 * P2-B3: the memory store. The v1 table is rebuilt (the app never wrote it before this):
 *
 * - `seq INTEGER PRIMARY KEY` is the FTS content rowid. v1 used the implicit rowid of a table
 *   keyed by TEXT, which VACUUM may renumber, silently pointing FTS hits at the wrong facts.
 * - FTS indexes `search_text`, a copy of `text` folded by MemoryStore (Arabic tashkeel, tatweel,
 *   hamza seats, alef maqsura, taa marbuta, the definite article; Latin accents and case).
 *   SQLite's unicode61 `remove_diacritics` folds Latin accents only: Arabic harakat are
 *   separate combining marks that it treats as separators, so يُحِبُّ would index as ي ح ب.
 * - `source` is 'user' (entered in the UI) or 'extracted' (by the small model from a run, with
 *   `source_run_id`); a fact keeps living if its run is deleted.
 * - `text` holds 1..500 characters: memory stays small enough to never bloat a prompt.
 *
 * Self-contained so it can be renumbered at merge. v1 rows are copied (search_text = lower(text);
 * MemoryStore folds on write from here on).
 */
const up = `
CREATE TABLE memory_v7_copy AS SELECT rowid AS seq, id, scope, bot_id, text, source, superseded_by, created_at FROM memory;
DROP TRIGGER memory_fts_ai;
DROP TRIGGER memory_fts_ad;
DROP TRIGGER memory_fts_au;
DROP TABLE memory_fts;
UPDATE memory SET superseded_by = NULL;
DROP TABLE memory;

CREATE TABLE memory (
  seq INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  scope TEXT NOT NULL CHECK (scope IN ('user', 'bot')),
  bot_id TEXT REFERENCES bot(id) ON DELETE CASCADE,
  text TEXT NOT NULL CHECK (length(text) BETWEEN 1 AND 500),
  search_text TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'user' CHECK (source IN ('user', 'extracted')),
  source_run_id TEXT REFERENCES run(id) ON DELETE SET NULL,
  superseded_by TEXT REFERENCES memory(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  CHECK ((scope = 'user' AND bot_id IS NULL) OR (scope = 'bot' AND bot_id IS NOT NULL)),
  CHECK (source = 'extracted' OR source_run_id IS NULL)
) STRICT;
CREATE INDEX memory_current ON memory(scope, bot_id, created_at) WHERE superseded_by IS NULL;
CREATE INDEX memory_superseded_by ON memory(superseded_by) WHERE superseded_by IS NOT NULL;

CREATE VIRTUAL TABLE memory_fts USING fts5(
  search_text, content = 'memory', content_rowid = 'seq', tokenize = 'unicode61 remove_diacritics 2'
);
CREATE TRIGGER memory_fts_ai AFTER INSERT ON memory BEGIN
  INSERT INTO memory_fts(rowid, search_text) VALUES (new.seq, new.search_text);
END;
CREATE TRIGGER memory_fts_ad AFTER DELETE ON memory BEGIN
  INSERT INTO memory_fts(memory_fts, rowid, search_text) VALUES ('delete', old.seq, old.search_text);
END;
CREATE TRIGGER memory_fts_au AFTER UPDATE OF search_text ON memory BEGIN
  INSERT INTO memory_fts(memory_fts, rowid, search_text) VALUES ('delete', old.seq, old.search_text);
  INSERT INTO memory_fts(rowid, search_text) VALUES (new.seq, new.search_text);
END;

INSERT INTO memory (seq, id, scope, bot_id, text, search_text, source, created_at)
  SELECT seq, id, scope, bot_id, substr(text, 1, 500), lower(text),
    CASE WHEN source = 'extracted' THEN 'extracted' ELSE 'user' END, created_at
  FROM memory_v7_copy WHERE length(text) > 0;
UPDATE memory SET superseded_by = (
  SELECT c.superseded_by FROM memory_v7_copy c
  WHERE c.id = memory.id AND c.superseded_by IN (SELECT id FROM memory)
);
DROP TABLE memory_v7_copy;
`;

/** Back to the v1 table and triggers exactly; facts are dropped (callers back up first). */
const down = `
DROP TRIGGER memory_fts_ai;
DROP TRIGGER memory_fts_ad;
DROP TRIGGER memory_fts_au;
DROP TABLE memory_fts;
UPDATE memory SET superseded_by = NULL;
DROP TABLE memory;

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
`;

export const SCHEMA_V7: Migration = { version: 7, name: 'memory-store', up, down };
