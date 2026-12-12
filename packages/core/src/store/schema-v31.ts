import type { Migration } from './migrations.js';

/**
 * P12-D1: when a job step that waits for mail or a named queue started waiting, so a restart
 * goes back to waiting instead of doing the step's work a second time. No time stored means the
 * step is not waiting. `down` drops the column.
 */
const up = `
ALTER TABLE goal_item ADD COLUMN wait_since TEXT;
`;

const down = `
ALTER TABLE goal_item DROP COLUMN wait_since;
`;

export const SCHEMA_V31: Migration = { version: 31, name: 'item-wait', up, down };
