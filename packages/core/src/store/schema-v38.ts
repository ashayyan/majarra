import type { Migration } from './migrations.js';

/**
 * P3-B7 / P9-B8: a bot's light model: the model an API engine answers short messages with, and
 * every message once the bot's budget is nearly spent. Null: none. A subscription CLI never has
 * one (the bot store refuses it). `down` drops it.
 */
const up = `
ALTER TABLE bot ADD COLUMN light_model TEXT;
`;

const down = `
ALTER TABLE bot DROP COLUMN light_model;
`;

export const SCHEMA_V38: Migration = { version: 38, name: 'bot-light-model', up, down };
