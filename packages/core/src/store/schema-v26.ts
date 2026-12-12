import type { Migration } from './migrations.js';

/**
 * P11-B11: a helper remembers the run that handed it its part, so a job can list the helpers
 * its own runs started and count what they spent. Older rows keep NULL and belong to no job.
 * Self-contained so it can be renumbered at merge. `down` drops the column and its index.
 */
const up = `
ALTER TABLE delegate_task ADD COLUMN parent_run_id TEXT;
CREATE INDEX delegate_task_parent_run ON delegate_task(parent_run_id) WHERE parent_run_id IS NOT NULL;
`;

const down = `
DROP INDEX delegate_task_parent_run;
ALTER TABLE delegate_task DROP COLUMN parent_run_id;
`;

export const SCHEMA_V26: Migration = { version: 26, name: 'delegate-parent-run', up, down };
