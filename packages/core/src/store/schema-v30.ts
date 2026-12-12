import type { Migration } from './migrations.js';

/**
 * P12-H3: a room chat's owner bot, the member its untagged messages go to and who answers for the
 * work, and a log of every change of owner. No owner stored means the room's lead. A deleted bot
 * is not an owner any more: the store reads it as the lead. `down` drops both.
 */
const up = `
ALTER TABLE thread ADD COLUMN owner_bot_id TEXT;
CREATE TABLE room_owner_change (
  id INTEGER PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES thread(id) ON DELETE CASCADE,
  from_bot_id TEXT,
  to_bot_id TEXT NOT NULL,
  at TEXT NOT NULL
) STRICT;
CREATE INDEX room_owner_change_thread ON room_owner_change(thread_id, id DESC);
`;

const down = `
DROP INDEX room_owner_change_thread;
DROP TABLE room_owner_change;
ALTER TABLE thread DROP COLUMN owner_bot_id;
`;

export const SCHEMA_V30: Migration = { version: 30, name: 'room-owner', up, down };
