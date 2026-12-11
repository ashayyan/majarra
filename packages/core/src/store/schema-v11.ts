import type { Migration } from './migrations.js';

/**
 * P2-B2: rooms route messages. `room.lead_bot_id` is the member an untagged message goes to (no
 * foreign key, so the column can be dropped again; RoomStore treats a lead that is not a live
 * member as "first member"). `room_member.position` keeps the member order. `room.archived_at`
 * marks a deleted room that still has threads: its row stays so those threads keep routing.
 * Rooms written before this get their members in bot creation order and the first as lead (the
 * starter team: General).
 *
 * Self-contained (adds and drops its own columns and indexes) so it can be renumbered at merge.
 */
const up = `
ALTER TABLE room ADD COLUMN lead_bot_id TEXT;
ALTER TABLE room ADD COLUMN updated_at TEXT;
ALTER TABLE room ADD COLUMN archived_at TEXT;
ALTER TABLE room_member ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
UPDATE room SET updated_at = created_at;
UPDATE room_member SET position = (
  SELECT COUNT(*) FROM room_member m2
  JOIN bot b2 ON b2.id = m2.bot_id
  JOIN bot b1 ON b1.id = room_member.bot_id
  WHERE m2.room_id = room_member.room_id
    AND (b2.created_at < b1.created_at OR (b2.created_at = b1.created_at AND b2.rowid < b1.rowid))
);
UPDATE room SET lead_bot_id = (
  SELECT bot_id FROM room_member WHERE room_id = room.id ORDER BY position LIMIT 1
);
CREATE INDEX room_member_bot ON room_member(bot_id);
CREATE INDEX thread_room ON thread(room_id) WHERE room_id IS NOT NULL;
`;

const down = `
DROP INDEX thread_room;
DROP INDEX room_member_bot;
ALTER TABLE room_member DROP COLUMN position;
ALTER TABLE room DROP COLUMN archived_at;
ALTER TABLE room DROP COLUMN updated_at;
ALTER TABLE room DROP COLUMN lead_bot_id;
`;

export const SCHEMA_V11: Migration = { version: 11, name: 'rooms', up, down };
