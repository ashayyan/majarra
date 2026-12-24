import type { Migration } from './migrations.js';

/**
 * How often a goal tries one step (2026-12-24). NULL: the usual number. 0: no limit.
 */
const up = `
ALTER TABLE goal_job ADD COLUMN tries INTEGER CHECK (tries IS NULL OR tries BETWEEN 0 AND 1000);
`;

const down = `
ALTER TABLE goal_job DROP COLUMN tries;
`;

export const SCHEMA_V65: Migration = { version: 65, name: 'goal-tries', up, down };
