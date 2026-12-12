import type { Migration } from './migrations.js';

/**
 * P7-B1 (part one): messages the person writes while a run is live, sent one by one after the
 * run ends. Deleting the thread deletes its queue. `down` drops it.
 */
const up = `
CREATE TABLE queued_message (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES thread(id) ON DELETE CASCADE,
  text TEXT NOT NULL CHECK (length(text) > 0),
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX queued_message_thread ON queued_message(thread_id, created_at);
`;

const down = `
DROP TABLE queued_message;
`;

export const SCHEMA_V40: Migration = { version: 40, name: 'queued-message', up, down };
