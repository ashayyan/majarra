import type { Migration } from './migrations.js';

/**
 * God mode (2026-12-17) in the audit log. `audit_event` is rebuilt with one more kind, 'god_mode'
 * (a CHECK cannot be altered in place), the same way migration 21 added 'job_change': turned on
 * (scope, window, cap), turned off and why, and each purchase counted against the cap. Every row
 * and id is kept; the append-only triggers come back. DROP TABLE fires no DELETE trigger.
 * Self-contained so it can be renumbered at merge. `down` drops the God mode rows from the log.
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

const OLD_KINDS = `'tool_call', 'approval_decision', 'run_stop', 'secret_put', 'secret_delete', 'bot_change', 'room_change', 'routine_change', 'routine_run', 'job_change'`;
const NEW_KINDS = `${OLD_KINDS}, 'god_mode'`;
const COLUMNS = 'id, at, kind, thread_id, run_id, bot_id, room_id, summary';

const up = `
${auditTable('audit_event_v52', NEW_KINDS)}
INSERT INTO audit_event_v52 (${COLUMNS}) SELECT ${COLUMNS} FROM audit_event ORDER BY id;
DROP TABLE audit_event;
ALTER TABLE audit_event_v52 RENAME TO audit_event;
${auditTail}
`;

const down = `
${auditTable('audit_event_v51', OLD_KINDS)}
INSERT INTO audit_event_v51 (${COLUMNS})
  SELECT ${COLUMNS} FROM audit_event WHERE kind <> 'god_mode' ORDER BY id;
DROP TABLE audit_event;
ALTER TABLE audit_event_v51 RENAME TO audit_event;
${auditTail}
`;

export const SCHEMA_V52: Migration = { version: 52, name: 'god-mode-audit', up, down };
