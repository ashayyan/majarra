import type { Migration } from './migrations.js';

/**
 * P8-B2: what the background review proposes after a run: a memory or a skill, kept only when the
 * person approves it. Deleting the thread or the run deletes its proposals. `down` drops it.
 */
const up = `
CREATE TABLE learn_proposal (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES thread(id) ON DELETE CASCADE,
  run_id TEXT NOT NULL REFERENCES run(id) ON DELETE CASCADE,
  bot_id TEXT REFERENCES bot(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('memory', 'skill')),
  scope TEXT CHECK (scope IN ('user', 'bot')),
  text TEXT NOT NULL,
  skill_name TEXT,
  skill_body TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'kept', 'discarded')),
  created_at TEXT NOT NULL,
  decided_at TEXT,
  CHECK ((kind = 'memory' AND scope IS NOT NULL AND skill_name IS NULL AND skill_body IS NULL)
      OR (kind = 'skill' AND scope IS NULL AND skill_name IS NOT NULL AND skill_body IS NOT NULL)),
  CHECK (scope IS NOT 'bot' OR bot_id IS NOT NULL)
) STRICT;
CREATE INDEX learn_proposal_status ON learn_proposal(status, created_at);
`;

const down = `
DROP TABLE learn_proposal;
`;

export const SCHEMA_V39: Migration = { version: 39, name: 'learn-proposal', up, down };
