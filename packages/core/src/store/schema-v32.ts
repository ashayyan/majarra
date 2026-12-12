import type { Migration } from './migrations.js';

/**
 * P12-S6: a routine's run can be started by an event, so routine_run.trigger takes 'event'.
 * SQLite cannot change a CHECK in place, so the table is copied. `down` drops event runs' rows
 * (their runs stay; only the link to the routine goes).
 */
const table = (name: string, triggers: string): string => `CREATE TABLE ${name} (
  run_id TEXT PRIMARY KEY REFERENCES run(id) ON DELETE CASCADE,
  routine_id TEXT NOT NULL REFERENCES routine(id) ON DELETE CASCADE,
  trigger TEXT NOT NULL CHECK (trigger IN (${triggers})),
  created_at TEXT NOT NULL
) STRICT;`;

const OLD = `'schedule', 'catch_up', 'manual'`;
const NEW = `${OLD}, 'event'`;

const up = `
${table('routine_run_v32', NEW)}
INSERT INTO routine_run_v32 (run_id, routine_id, trigger, created_at) SELECT run_id, routine_id, trigger, created_at FROM routine_run;
DROP TABLE routine_run;
ALTER TABLE routine_run_v32 RENAME TO routine_run;
CREATE INDEX routine_run_routine ON routine_run(routine_id);
`;

const down = `
${table('routine_run_v31', OLD)}
INSERT INTO routine_run_v31 (run_id, routine_id, trigger, created_at)
  SELECT run_id, routine_id, trigger, created_at FROM routine_run WHERE trigger <> 'event';
DROP TABLE routine_run;
ALTER TABLE routine_run_v31 RENAME TO routine_run;
CREATE INDEX routine_run_routine ON routine_run(routine_id);
`;

export const SCHEMA_V32: Migration = { version: 32, name: 'routine-event-trigger', up, down };
