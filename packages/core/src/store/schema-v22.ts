import type { Migration } from './migrations.js';

/**
 * P11-B8: what each step of a goal-mode job needs from the outside.
 *
 * - `goal_item.needs_json`: the connected apps the step names (a JSON array of app keys, `[]` for
 *   none). Before any work the runner asks the person to connect what is missing.
 * - `goal_item.pays`: 1 when the step books or buys something, so it waits for the person's yes
 *   to the exact purchase before it can go through.
 *
 * Self-contained so it can be renumbered at merge. `down` drops the two columns.
 */
const up = `
ALTER TABLE goal_item ADD COLUMN needs_json TEXT NOT NULL DEFAULT '[]' CHECK (length(needs_json) <= 1000);
ALTER TABLE goal_item ADD COLUMN pays INTEGER NOT NULL DEFAULT 0 CHECK (pays IN (0, 1));
`;

const down = `
ALTER TABLE goal_item DROP COLUMN pays;
ALTER TABLE goal_item DROP COLUMN needs_json;
`;

export const SCHEMA_V22: Migration = { version: 22, name: 'job-needs', up, down };
