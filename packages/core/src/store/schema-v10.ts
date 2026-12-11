import type { Migration } from './migrations.js';

/**
 * P2-B5: why the app stopped a run. NULL for runs that ended on their own, failed, or were
 * cancelled by the person (run.status says which). 'budget': the bot's daily budget was reached
 * mid-run (P2-B5). 'cap': a room or routine cap (P2-B7). Written with the run's final status.
 *
 * Self-contained (one column on run) so it can be renumbered at merge.
 */
const up = `
ALTER TABLE run ADD COLUMN stopped_by TEXT CHECK (stopped_by IS NULL OR stopped_by IN ('budget', 'cap'));
`;

const down = `
ALTER TABLE run DROP COLUMN stopped_by;
`;

export const SCHEMA_V10: Migration = { version: 10, name: 'run-stopped-by', up, down };
