import type { Migration } from './migrations.js';

/**
 * Local MCP servers (P6-B1, stdio): programs on the person's PC that offer tools to the bots.
 *
 * One row per server the person added and confirmed in settings: the name they see, the program,
 * its arguments (a JSON list, started without a shell), the names of the variables it gets from
 * the vault (a JSON list of names; each value sits in the vault under its own label, never here),
 * the folder it runs in (null: the home folder) and whether it is on. Self-contained so it can be
 * renumbered at merge. `down` drops the table.
 */
const up = `
CREATE TABLE local_mcp_server (
  id TEXT PRIMARY KEY CHECK (id GLOB 'local-[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]'),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  command TEXT NOT NULL CHECK (length(command) BETWEEN 1 AND 1000),
  args_json TEXT NOT NULL CHECK (json_valid(args_json) AND json_type(args_json) = 'array'),
  env_names_json TEXT NOT NULL CHECK (json_valid(env_names_json) AND json_type(env_names_json) = 'array'),
  cwd TEXT CHECK (cwd IS NULL OR length(cwd) BETWEEN 1 AND 1000),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;
`;

const down = `
DROP TABLE local_mcp_server;
`;

export const SCHEMA_V45: Migration = { version: 45, name: 'local-mcp-servers', up, down };
