import type { Migration } from './migrations.js';

/**
 * P1.5-B6: who spent the tokens. `foreground` is a reply the user asked for; `background` is
 * small-model work off the critical path (thread titles now; summaries and memory later), which
 * has its own daily cap. Rows from before this migration were all replies.
 */
const up = `
ALTER TABLE usage_event ADD COLUMN purpose TEXT NOT NULL DEFAULT 'foreground'
  CHECK (purpose IN ('foreground', 'background'));
CREATE INDEX usage_event_purpose_created ON usage_event(purpose, created_at);
`;

const down = `
DROP INDEX usage_event_purpose_created;
ALTER TABLE usage_event DROP COLUMN purpose;
`;

export const SCHEMA_V3: Migration = { version: 3, name: 'usage-purpose', up, down };
