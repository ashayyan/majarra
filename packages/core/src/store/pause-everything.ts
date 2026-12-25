import type { DatabaseSync } from 'node:sqlite';
import { NOT_KNOWN } from '../policy/god-store.js';
import { setMark } from './file-marks.js';
import { holdQueued } from './queued-messages.js';

/**
 * Pauses all that would go on by itself in a database put back from a copy: another Majarra may
 * have done that work already, or may still be doing it. The person turns on again what they want.
 *
 * It looks at which tables and columns there are, because a copy can be of an older version and
 * later versions add more: triggers, waits, tasks and hooks (v66), pull request watches and actions
 * on new copies (v67), and `goal_job.held` (v68).
 */

/** What a paused goal asks where `goal_job.held` is not there yet (before v68). Any answer lets a goal go on, so it is no yes or no question. */
const GOAL_QUESTION =
  'Your data was opened from an older copy, so this goal is paused. Some of its work may be done already. To let it go on, say what is done or what to do next. To end it, press Stop this goal.';

export interface Paused {
  readonly routines: number;
  readonly jobs: number;
  /** Messages that waited in a chat's queue: they stay there until the person sends them. */
  readonly messages: number;
}

export function pauseEverything(db: DatabaseSync, now: () => Date = () => new Date()): Paused {
  const at = now().toISOString();
  const has = (table: string, ...columns: string[]): boolean => {
    const there = new Set((db.prepare('SELECT name FROM pragma_table_info(?)').all(table) as { name: string }[]).map((c) => c.name));
    return there.size > 0 && columns.every((c) => there.has(c));
  };
  const run = (sql: string, ...values: string[]): number => Number(db.prepare(sql).run(...values).changes);

  db.exec('SAVEPOINT pause_everything');
  try {
    const routines = has('routine', 'enabled', 'next_run_at')
      ? run('UPDATE routine SET enabled = 0, next_run_at = NULL, updated_at = ? WHERE enabled = 1', at)
      : 0;
    let jobs = 0;
    if (has('goal_job', 'held')) {
      jobs = run("UPDATE goal_job SET held = 'restored', updated_at = ? WHERE status IN ('planning', 'running', 'blocked') AND held IS NOT 'restored'", at);
    } else if (has('goal_job', 'block_json')) {
      // A goal that waits for the person's answer does nothing by itself, and its own question must stay.
      // An answer that no turn has used yet stays too: `JobStore.answer` adds it to the next one.
      const block = JSON.stringify({ kind: 'decision', question: GOAL_QUESTION });
      jobs = run("UPDATE goal_job SET status = 'blocked', block_json = ?, updated_at = ? WHERE status IN ('planning', 'running')", block, at);
      // These go on without an answer, once an app is connected or God mode is on. What the steps wait for stays under the question.
      jobs += run(
        `UPDATE goal_job SET block_json = json_set(block_json, '$.kind', 'decision', '$.question', ?), updated_at = ?
         WHERE status = 'blocked' AND json_extract(block_json, '$.kind') IN ('parked', 'god_over')`,
        GOAL_QUESTION,
        at,
      );
    }
    // The seal no longer fits, and an ended session needs none.
    if (has('god_session', 'status', 'ended')) run("UPDATE god_session SET status = 'ended', ended = 'app_closed', ended_at = ? WHERE status <> 'ended'", at);
    // Whether a purchase that was under way went through is known to nobody now.
    if (has('god_entry', 'fingerprint', 'why')) run("UPDATE god_entry SET why = ? WHERE kind = 'bought' AND fingerprint IS NOT NULL AND why IS NULL", NOT_KNOWN);
    if (has('routine_trigger', 'enabled')) run('UPDATE routine_trigger SET enabled = 0');
    // A hook runs only as the person confirmed it, so without that it is off.
    if (has('hook', 'confirmed_hash')) run('UPDATE hook SET confirmed_hash = NULL');
    if (has('chat_pull', 'watching', 'fix')) run('UPDATE chat_pull SET watching = 0, fix = 0');
    if (has('project_action', 'on_copy')) run('UPDATE project_action SET on_copy = 0');
    if (has('limit_wait')) run('DELETE FROM limit_wait');
    if (has('task', 'turn_at')) run('UPDATE task SET turn_at = NULL');
    const messages = has('queued_message') ? holdQueued(db) : 0;
    setMark(db, 'pause', false);
    db.exec('RELEASE pause_everything');
    return { routines, jobs, messages };
  } catch (error) {
    db.exec('ROLLBACK TO pause_everything');
    db.exec('RELEASE pause_everything');
    throw error;
  }
}
