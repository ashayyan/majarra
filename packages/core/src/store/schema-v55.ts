import type { Migration } from './migrations.js';

/**
 * Agents (owner, 2026-12-19): helpers without the fixed cap, plans as trees, and Goal mode.
 *
 * - `thread.helpers_per_task` / `helpers_parallel`: how many helpers one delegate call of this chat
 *   may start and how many run at once. Null: the defaults (16 and 3).
 * - `goal_item.parent`: the position of the task a step is a subtask of; null for a top-level task.
 *   A task proved by its subtasks keeps `evidence_json` as `null`.
 * - `goal_item.by_who`: planned for the bot itself (`self`) or for its helpers (`helpers`).
 * - `goal_job.persist`: started with the composer's Goal mode, so a failing step keeps getting new
 *   tries instead of asking the person.
 *
 * Self-contained so it can be renumbered at merge. `down` drops every column.
 */
const up = `
ALTER TABLE thread ADD COLUMN helpers_per_task INTEGER CHECK (helpers_per_task IS NULL OR helpers_per_task BETWEEN 1 AND 50);
ALTER TABLE thread ADD COLUMN helpers_parallel INTEGER CHECK (helpers_parallel IS NULL OR helpers_parallel BETWEEN 1 AND 8);
ALTER TABLE goal_item ADD COLUMN parent INTEGER CHECK (parent IS NULL OR parent >= 0);
ALTER TABLE goal_item ADD COLUMN by_who TEXT CHECK (by_who IS NULL OR by_who IN ('self', 'helpers'));
ALTER TABLE goal_job ADD COLUMN persist INTEGER NOT NULL DEFAULT 0 CHECK (persist IN (0, 1));
`;

const down = `
ALTER TABLE goal_job DROP COLUMN persist;
ALTER TABLE goal_item DROP COLUMN by_who;
ALTER TABLE goal_item DROP COLUMN parent;
ALTER TABLE thread DROP COLUMN helpers_parallel;
ALTER TABLE thread DROP COLUMN helpers_per_task;
`;

export const SCHEMA_V55: Migration = { version: 55, name: 'agents-tasks', up, down };
