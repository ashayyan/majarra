import type { DatabaseSync } from 'node:sqlite';
import type { Migration } from './migrations.js';

/**
 * P8-B1: the memory split (ROADMAP R3/R4, Hermes' USER.md + MEMORY.md).
 *
 * `memory.pinned`: the fact is always in context. Pinned facts about the person are the
 * profile (at most 1,500 characters), a bot's pinned facts are its notes (at most 2,500); the
 * caps are kept by MemoryStore. Every other fact is the archive, found by FTS5 as before.
 * `memory.outside`: the fact came from a chat that read outside content (a page, a mail, an app)
 * and the person kept it; the mark stays on it and on every later version.
 *
 * `learn_proposal` gains what the bots' `memory` tool suggests: `action` (add, replace a fact,
 * or archive one), `target_id` (the fact a replace or archive is about; no foreign key, keep
 * checks it is still current), `pinned` (meant for the always-read memory) and `outside`.
 *
 * `message_fts`: the `session_search` tool's index over chat messages, filled lazily by
 * SessionSearch from `message_fts_state.last_rowid` on, over a folded copy of the text (the same
 * folding as memory). A deleted message (a chat deleted, cascades included) leaves the index at
 * once by trigger. `down` drops all of it.
 *
 * Data: existing current facts are pinned newest first while they fit under their scope's cap,
 * so a small memory keeps being read in full.
 */
const up = `
ALTER TABLE memory ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1));
ALTER TABLE memory ADD COLUMN outside INTEGER NOT NULL DEFAULT 0 CHECK (outside IN (0, 1));
CREATE INDEX memory_pinned ON memory(scope, bot_id) WHERE pinned = 1 AND superseded_by IS NULL;
ALTER TABLE learn_proposal ADD COLUMN action TEXT NOT NULL DEFAULT 'add' CHECK (action IN ('add', 'replace', 'archive'));
ALTER TABLE learn_proposal ADD COLUMN target_id TEXT;
ALTER TABLE learn_proposal ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1));
ALTER TABLE learn_proposal ADD COLUMN outside INTEGER NOT NULL DEFAULT 0 CHECK (outside IN (0, 1));
CREATE VIRTUAL TABLE message_fts USING fts5(search_text, message_id UNINDEXED, tokenize = 'unicode61 remove_diacritics 2');
CREATE TABLE message_fts_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  last_rowid INTEGER NOT NULL CHECK (last_rowid >= 0)
) STRICT;
INSERT INTO message_fts_state (id, last_rowid) VALUES (1, 0);
CREATE TRIGGER message_fts_forget AFTER DELETE ON message BEGIN
  DELETE FROM message_fts WHERE rowid = old.rowid;
END;
`;

const down = `
DROP TRIGGER message_fts_forget;
DROP TABLE message_fts_state;
DROP TABLE message_fts;
ALTER TABLE learn_proposal DROP COLUMN outside;
ALTER TABLE learn_proposal DROP COLUMN pinned;
ALTER TABLE learn_proposal DROP COLUMN target_id;
ALTER TABLE learn_proposal DROP COLUMN action;
DROP INDEX memory_pinned;
ALTER TABLE memory DROP COLUMN outside;
ALTER TABLE memory DROP COLUMN pinned;
`;

/** Caps as of this migration; MemoryStore owns the live ones (same values). */
const CAPS = { user: 1500, bot: 2500 } as const;

function pinExisting(db: DatabaseSync): void {
  const rows = db
    .prepare(
      `SELECT id, scope, COALESCE(bot_id, '') AS owner, length(text) AS chars FROM memory
       WHERE superseded_by IS NULL ORDER BY created_at DESC, seq DESC`,
    )
    .all() as { id: string; scope: 'user' | 'bot'; owner: string; chars: number }[];
  const used = new Map<string, number>();
  const pin = db.prepare('UPDATE memory SET pinned = 1 WHERE id = ?');
  for (const r of rows) {
    const key = `${r.scope}:${r.owner}`;
    const now = used.get(key) ?? 0;
    if (now + r.chars > CAPS[r.scope]) continue;
    used.set(key, now + r.chars);
    pin.run(r.id);
  }
}

export const SCHEMA_V43: Migration = { version: 43, name: 'memory-split', up, down, data: pinExisting };
