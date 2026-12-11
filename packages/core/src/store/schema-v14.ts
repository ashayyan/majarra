import type { Migration } from './migrations.js';

/**
 * P5-B1: routines, the scheduler's runs, and routine kinds in the audit log.
 *
 * - `routine`: a prompt sent to a bot or a room (exactly one; no foreign key, so a deleted or
 *   archived target is found at firing time and the routine is disabled rather than silently
 *   removed) on a schedule (`schedule_json`: cron / interval / once, shared scheduleSchema) read in
 *   `timezone`. `cap_daily` is the routine's own daily cap (P2-B7 scope 'routine'). `catch_up`
 *   says what a time missed while the app was closed or the PC asleep gets: one run ('run_once')
 *   or none ('skip'). `thread_mode` 'same' reuses `thread_id` (SET NULL when that thread is
 *   deleted: the next firing opens a new one), 'new' opens a thread per firing. `next_run_at`
 *   is the next scheduled time (ISO UTC; NULL when disabled or a one-shot is spent), indexed for
 *   the scheduler's due query.
 * - `routine_run`: which runs a routine started (one row per run, a room firing has several), so
 *   UsageLedger.rollupDay fills cap_spend_daily's 'routine' rows. Cascades with the run or routine.
 * - `audit_event` is rebuilt with two more kinds, 'routine_change' and 'routine_run' (a CHECK
 *   cannot be altered in place). Every row and id is kept; the append-only triggers come back.
 *   DROP TABLE fires no DELETE trigger.
 *
 * Self-contained (two tables of its own plus the audit kind list) so it can be renumbered at
 * merge. `down` drops routines and their links, and drops routine rows from the audit log.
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

const OLD_KINDS = `'tool_call', 'approval_decision', 'run_stop', 'secret_put', 'secret_delete', 'bot_change', 'room_change'`;
const NEW_KINDS = `${OLD_KINDS}, 'routine_change', 'routine_run'`;
const COLUMNS = 'id, at, kind, thread_id, run_id, bot_id, room_id, summary';

const up = `
CREATE TABLE routine (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  bot_id TEXT,
  room_id TEXT,
  prompt TEXT NOT NULL CHECK (length(prompt) BETWEEN 1 AND 8000),
  schedule_json TEXT NOT NULL CHECK (json_valid(schedule_json)),
  timezone TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  cap_daily REAL CHECK (cap_daily IS NULL OR cap_daily >= 0),
  catch_up TEXT NOT NULL DEFAULT 'run_once' CHECK (catch_up IN ('skip', 'run_once')),
  thread_mode TEXT NOT NULL DEFAULT 'same' CHECK (thread_mode IN ('same', 'new')),
  thread_id TEXT REFERENCES thread(id) ON DELETE SET NULL,
  last_run_at TEXT,
  last_status TEXT CHECK (last_status IS NULL OR last_status IN
    ('running', 'done', 'error', 'cancelled', 'refused', 'skipped', 'missed')),
  next_run_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK ((bot_id IS NULL) <> (room_id IS NULL))
) STRICT;
CREATE INDEX routine_next_run ON routine(next_run_at) WHERE enabled = 1;

CREATE TABLE routine_run (
  run_id TEXT PRIMARY KEY REFERENCES run(id) ON DELETE CASCADE,
  routine_id TEXT NOT NULL REFERENCES routine(id) ON DELETE CASCADE,
  trigger TEXT NOT NULL CHECK (trigger IN ('schedule', 'catch_up', 'manual')),
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX routine_run_routine ON routine_run(routine_id);

${auditTable('audit_event_v14', NEW_KINDS)}
INSERT INTO audit_event_v14 (${COLUMNS}) SELECT ${COLUMNS} FROM audit_event ORDER BY id;
DROP TABLE audit_event;
ALTER TABLE audit_event_v14 RENAME TO audit_event;
${auditTail}
`;

const down = `
${auditTable('audit_event_v13', OLD_KINDS)}
INSERT INTO audit_event_v13 (${COLUMNS})
  SELECT ${COLUMNS} FROM audit_event WHERE kind NOT IN ('routine_change', 'routine_run') ORDER BY id;
DROP TABLE audit_event;
ALTER TABLE audit_event_v13 RENAME TO audit_event;
${auditTail}
DROP TABLE routine_run;
DROP TABLE routine;
`;

export const SCHEMA_V14: Migration = { version: 14, name: 'routines', up, down };
