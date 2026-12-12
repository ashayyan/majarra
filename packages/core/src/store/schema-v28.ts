import type { Migration } from './migrations.js';

/**
 * P12-B12: a bot's short description of itself, apart from its role prompt. Existing bots get an
 * empty one. `down` drops it.
 */
const up = `
ALTER TABLE bot ADD COLUMN description TEXT NOT NULL DEFAULT '';
`;

const down = `
ALTER TABLE bot DROP COLUMN description;
`;

export const SCHEMA_V28: Migration = { version: 28, name: 'bot-description', up, down };
