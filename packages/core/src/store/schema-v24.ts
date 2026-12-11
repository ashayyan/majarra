import type { Migration } from './migrations.js';

/**
 * P11-B10: the PC apps the person allowed for each bot, by program file (`notepad.exe`). Off by
 * default: a bot with no row here has no control of the PC. Password managers, banking apps and
 * security settings stay closed whatever is listed (core/pc/pc-control.ts).
 *
 * A row goes with its bot (ON DELETE CASCADE); an archived bot keeps none (BotStore.delete).
 * Self-contained so it can be renumbered at merge. `down` drops the table.
 */
const up = `
CREATE TABLE bot_pc_app (
  bot_id TEXT NOT NULL REFERENCES bot(id) ON DELETE CASCADE,
  exe TEXT NOT NULL CHECK (length(exe) BETWEEN 1 AND 100 AND exe = lower(exe) AND exe NOT GLOB '*[/\\:]*'),
  added_at TEXT NOT NULL,
  PRIMARY KEY (bot_id, exe)
) STRICT;
`;

const down = `
DROP TABLE bot_pc_app;
`;

export const SCHEMA_V24: Migration = { version: 24, name: 'bot-pc-apps', up, down };
