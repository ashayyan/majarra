import type { Migration } from './migrations.js';

/**
 * P2-B1 / P2-B6: bots become editable. `name_key` is the name folded for comparison (NFC, lower
 * case, trimmed; BotStore writes it), unique among live bots only, so an archived bot's name can
 * be used again. `archived_at` marks a deleted bot that has history: its row stays so its threads,
 * runs and messages keep their bot. `app_meta` holds one-time app flags, such as whether the
 * starter team was ever created, inside the same database as the rows they guard.
 */
const up = `
ALTER TABLE bot ADD COLUMN name_key TEXT;
ALTER TABLE bot ADD COLUMN archived_at TEXT;
UPDATE bot SET name_key = lower(trim(name));
CREATE UNIQUE INDEX bot_name_key_live ON bot(name_key) WHERE archived_at IS NULL;
CREATE INDEX thread_bot ON thread(bot_id) WHERE bot_id IS NOT NULL;
CREATE INDEX run_bot ON run(bot_id) WHERE bot_id IS NOT NULL;
CREATE TABLE app_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;
`;

const down = `
DROP TABLE app_meta;
DROP INDEX run_bot;
DROP INDEX thread_bot;
DROP INDEX bot_name_key_live;
ALTER TABLE bot DROP COLUMN archived_at;
ALTER TABLE bot DROP COLUMN name_key;
`;

export const SCHEMA_V8: Migration = { version: 8, name: 'bots', up, down };
