import type { Migration } from './migrations.js';

/**
 * P12-B11: whether a job already asked its questions before planning, so it asks only once, also
 * across a restart. Existing jobs count as not asked. `down` drops it.
 */
const up = `
ALTER TABLE goal_job ADD COLUMN clarified INTEGER NOT NULL DEFAULT 0;
`;

const down = `
ALTER TABLE goal_job DROP COLUMN clarified;
`;

export const SCHEMA_V29: Migration = { version: 29, name: 'job-clarified', up, down };
