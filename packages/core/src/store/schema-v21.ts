import type { Migration } from './migrations.js';

/**
 * P11-B1: goal-mode jobs in the audit log. `audit_event` is rebuilt with one more kind,
 * 'job_change' (a CHECK cannot be altered in place), the same way migration 14 added the routine
 * kinds. (Written as migration 17; renumbered 21 when it reached main after 18 to 20.) Every row and id is kept; the append-only triggers come back. DROP TABLE fires no
 * DELETE trigger. `down` drops the job rows from the log.
 */
const auditTable = (name: string, kinds: string): string => `
CREATE TABLE ${name} (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN (${kinds})),
  thread_id TEXT,
  run_id TEXT,
  bot_id TEXT,
  room_id TEXT,
  summary TEXT NOT NULL CHECK (length(summary) <= 500)
) STRICT;`;

const auditTail = `
CREATE INDEX audit_event_thread ON audit_event(thread_id) WHERE thread_id IS NOT NULL;
CREATE TRIGGER audit_event_no_update BEFORE UPDATE ON audit_event BEGIN
  SELECT RAISE(ABORT, 'audit_event is append-only');
END;
CREATE TRIGGER audit_event_no_delete BEFORE DELETE ON audit_event BEGIN
  SELECT RAISE(ABORT, 'audit_event is append-only');
END;`;

const OLD_KINDS = `'tool_call', 'approval_decision', 'run_stop', 'secret_put', 'secret_delete', 'bot_change', 'room_change', 'routine_change', 'routine_run'`;
const NEW_KINDS = `${OLD_KINDS}, 'job_change'`;
const COLUMNS = 'id, at, kind, thread_id, run_id, bot_id, room_id, summary';

const up = `
${auditTable('audit_event_v21', NEW_KINDS)}
INSERT INTO audit_event_v21 (${COLUMNS}) SELECT ${COLUMNS} FROM audit_event ORDER BY id;
DROP TABLE audit_event;
ALTER TABLE audit_event_v21 RENAME TO audit_event;
${auditTail}
`;

const down = `
${auditTable('audit_event_v20', OLD_KINDS)}
INSERT INTO audit_event_v20 (${COLUMNS})
  SELECT ${COLUMNS} FROM audit_event WHERE kind <> 'job_change' ORDER BY id;
DROP TABLE audit_event;
ALTER TABLE audit_event_v20 RENAME TO audit_event;
${auditTail}
`;

export const SCHEMA_V21: Migration = { version: 21, name: 'job-audit', up, down };
