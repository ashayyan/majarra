import type { Migration } from './migrations.js';

/**
 * P6-B2: connector sign-ins. One row per MCP server the person connected.
 *
 * - `connection`: what is safe to show and to log: the server, the name the person sees, the
 *   OAuth resource, the authorization server's public metadata, the client id, the granted scope,
 *   when the access token ends, and whether it still works (`needs_sign_in` after a dead refresh).
 * - `connection_secret`: the access token, refresh token and any client secret, as one encrypted
 *   blob (the same OS encryption as the vault). Cascades with its connection, so a revoke leaves
 *   no ciphertext behind.
 *
 * Kept apart from `vault_index`/`vault`: those are labelled by the person and listed to the
 * renderer, and a sign-in must not be listable, overwritable or deletable as a plain secret.
 * Self-contained so it can be renumbered at merge. `down` drops both tables.
 */
const up = `
CREATE TABLE connection (
  id TEXT PRIMARY KEY,
  server_url TEXT NOT NULL UNIQUE CHECK (length(server_url) BETWEEN 1 AND 2000),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  resource TEXT NOT NULL CHECK (length(resource) BETWEEN 1 AND 2000),
  auth_server_json TEXT NOT NULL CHECK (length(auth_server_json) <= 8000),
  client_id TEXT NOT NULL CHECK (length(client_id) BETWEEN 1 AND 500),
  scope TEXT CHECK (scope IS NULL OR length(scope) <= 2000),
  expires_at INTEGER,
  status TEXT NOT NULL CHECK (status IN ('connected', 'needs_sign_in')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;
CREATE TABLE connection_secret (
  connection_id TEXT PRIMARY KEY REFERENCES connection(id) ON DELETE CASCADE,
  ciphertext BLOB NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;
`;

const down = `
DROP TABLE connection_secret;
DROP TABLE connection;
`;

export const SCHEMA_V18: Migration = { version: 18, name: 'connections', up, down };
