import type { Migration } from './migrations.js';

/**
 * Per-chat mode and model, picked when a chat starts (owner, 2026-12-11).
 *
 * - `thread.mode`: the chat's own mode (Ask every time, Ask for risky steps, Full access). Null
 *   keeps the bot's level (or ask_risky for a plain chat). The never-auto floor holds in every mode.
 * - `thread.model`: the chat's own model id. Null keeps the bot's model (or the engine default).
 *
 * Self-contained so it can be renumbered at merge. `down` drops the two columns.
 */
const up = `
ALTER TABLE thread ADD COLUMN mode TEXT CHECK (mode IS NULL OR mode IN ('ask_always', 'ask_risky', 'full_access'));
ALTER TABLE thread ADD COLUMN model TEXT CHECK (model IS NULL OR (length(model) BETWEEN 1 AND 100 AND substr(model, 1, 1) <> '-'));
`;

const down = `
ALTER TABLE thread DROP COLUMN model;
ALTER TABLE thread DROP COLUMN mode;
`;

export const SCHEMA_V23: Migration = { version: 23, name: 'chat-mode', up, down };
