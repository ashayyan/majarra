import type { Migration } from './migrations.js';

/**
 * P0-B5: the secret store's encrypted values. vault_index keeps the label, kind and site; vault
 * keeps only the safeStorage ciphertext for that row, never plaintext. STRICT makes the column a
 * real BLOB, so a string can never land in it by mistake. Deleting the index row deletes the value.
 */
const up = `
CREATE TABLE vault (
  id TEXT PRIMARY KEY REFERENCES vault_index(id) ON DELETE CASCADE,
  ciphertext BLOB NOT NULL CHECK (length(ciphertext) > 0),
  updated_at TEXT NOT NULL
) STRICT;
`;

const down = `
DROP TABLE vault;
`;

export const SCHEMA_V5: Migration = { version: 5, name: 'vault-ciphertext', up, down };
