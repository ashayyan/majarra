import type { Migration } from './migrations.js';

/**
 * P12-B4: a thread that was handed outside text with its first message (the item the ask bar
 * read) stays untrusted for every later run, like a thread whose run read a web page. The column
 * holds when that happened; NULL for every other thread. `down` drops it.
 */
const up = `
ALTER TABLE thread ADD COLUMN untrusted_at TEXT;
`;

const down = `
ALTER TABLE thread DROP COLUMN untrusted_at;
`;

export const SCHEMA_V27: Migration = { version: 27, name: 'thread-untrusted-context', up, down };
