import type { Migration } from './migrations.js';

/**
 * Machines (owner, 2026-12-19): the places a bot can work besides this PC.
 *
 * - `machine`: a WSL distro, a server over SSH or a Docker container. Only what builds the command
 *   line: never a password and never a key's contents (an SSH machine keeps its key file's path).
 * - `bot_machine`: the machine a bot works on; no row means this PC.
 * - `thread_machine`: a chat's own pick, which wins over its bot's; no row means the bot's.
 *
 * Removing a machine drops its picks (ON DELETE CASCADE): those bots and chats go back to this PC.
 * Version 57, not 56: the open PR #279 adds 56. Self-contained so it can be renumbered at merge.
 * `down` drops all three tables.
 */
const up = `
CREATE TABLE machine (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('wsl', 'ssh', 'docker')),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
  distro TEXT CHECK (distro IS NULL OR length(distro) BETWEEN 1 AND 64),
  host TEXT CHECK (host IS NULL OR length(host) BETWEEN 1 AND 253),
  port INTEGER CHECK (port IS NULL OR port BETWEEN 1 AND 65535),
  user TEXT CHECK (user IS NULL OR length(user) BETWEEN 1 AND 32),
  key_file TEXT CHECK (key_file IS NULL OR length(key_file) BETWEEN 1 AND 260),
  os TEXT CHECK (os IS NULL OR os IN ('linux', 'windows')),
  container TEXT CHECK (container IS NULL OR length(container) BETWEEN 1 AND 128),
  context TEXT CHECK (context IS NULL OR length(context) BETWEEN 1 AND 128),
  workdir TEXT CHECK (workdir IS NULL OR length(workdir) BETWEEN 1 AND 260),
  position INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  CHECK (kind <> 'wsl' OR distro IS NOT NULL),
  CHECK (kind <> 'ssh' OR (host IS NOT NULL AND port IS NOT NULL AND user IS NOT NULL AND os IS NOT NULL AND workdir IS NOT NULL)),
  CHECK (kind <> 'docker' OR (container IS NOT NULL AND workdir IS NOT NULL))
) STRICT;
CREATE TABLE bot_machine (
  bot_id TEXT PRIMARY KEY REFERENCES bot(id) ON DELETE CASCADE,
  machine_id TEXT NOT NULL REFERENCES machine(id) ON DELETE CASCADE,
  updated_at TEXT NOT NULL
) STRICT;
CREATE INDEX bot_machine_machine ON bot_machine(machine_id);
CREATE TABLE thread_machine (
  thread_id TEXT PRIMARY KEY REFERENCES thread(id) ON DELETE CASCADE,
  machine_id TEXT NOT NULL REFERENCES machine(id) ON DELETE CASCADE,
  updated_at TEXT NOT NULL
) STRICT;
CREATE INDEX thread_machine_machine ON thread_machine(machine_id);
`;

const down = `
DROP INDEX thread_machine_machine;
DROP TABLE thread_machine;
DROP INDEX bot_machine_machine;
DROP TABLE bot_machine;
DROP TABLE machine;
`;

export const SCHEMA_V57: Migration = { version: 57, name: 'machines', up, down };
