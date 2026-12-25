import type { DatabaseSync } from 'node:sqlite';

/** The last thing a run wrote down, or its start. */
export const LAST_SIGN = 'MAX(run.started_at, COALESCE((SELECT MAX(at) FROM run_event WHERE run_id = run.id), run.started_at))';

/**
 * The runs the app left running when it stopped without closing (a crash, a power cut). No engine
 * is behind them any more, so they end as cancelled, at the last thing they wrote down: the hours
 * the app was off are not theirs. Called once at the start, before any run begins and after
 * GodMode.restart(), which still needs to see which run was at work. Gives how many there were.
 *
 * A tool call such a run had announced keeps its state: nobody knows whether it ran, and the
 * policy counts it as a tool that was used.
 */
export function endCutShortRuns(db: DatabaseSync): number {
  db.prepare("UPDATE delegate_task SET status = 'cancelled' WHERE status = 'running'").run();
  return Number(db.prepare(`UPDATE run SET ended_at = ${LAST_SIGN}, status = 'cancelled' WHERE status IN ('queued', 'running')`).run().changes);
}
