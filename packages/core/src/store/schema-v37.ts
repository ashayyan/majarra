import type { Migration } from './migrations.js';

/**
 * P3-B7: a bot's backups, tried in order when its engine fails before answering: a JSON array of
 * `{ engine, model }`, at most BOT_FALLBACKS_MAX. Existing bots get none. `down` drops it.
 */
const up = `
ALTER TABLE bot ADD COLUMN fallbacks TEXT NOT NULL DEFAULT '[]';
`;

const down = `
ALTER TABLE bot DROP COLUMN fallbacks;
`;

export const SCHEMA_V37: Migration = { version: 37, name: 'bot-fallbacks', up, down };
