import type { Migration } from './migrations.js';

/**
 * Routines: `notify` 1 (the default, so every existing routine keeps telling) says each firing in
 * the app; 0 says only a failed or refused one. Self-contained so it can be renumbered at merge.
 * `down` drops the column.
 */
const up = `
ALTER TABLE routine ADD COLUMN notify INTEGER NOT NULL DEFAULT 1 CHECK (notify IN (0, 1));
`;

const down = `
ALTER TABLE routine DROP COLUMN notify;
`;

export const SCHEMA_V48: Migration = { version: 48, name: 'routine-notify', up, down };
