import type { EngineEvent } from '@majarra/shared';
import type { EngineAdapter, EngineRunRequest } from '../engines/types.js';

/** Longest a turn waits for its chat's copy to be snapshotted before the engine starts anyway. */
export const TURN_SNAPSHOT_WAIT_MS = 3_000;

export interface TurnSnapshots {
  turnStarted(threadId: string, runId: string): Promise<void>;
}

/**
 * P7-B4: wraps the engine so a chat with its own worktree has the copy snapshotted before the
 * engine starts its turn, so the turn's diff holds only what the turn changed (not the person's
 * own edits since the last reply). A chat with no copy pays nothing but a database read. The wait
 * is bounded, and a failing snapshot never stops the turn.
 */
export function withWorktreeTurns(engine: EngineAdapter, snapshots: TurnSnapshots, waitMs = TURN_SNAPSHOT_WAIT_MS): EngineAdapter {
  async function* start(request: EngineRunRequest, signal: AbortSignal): AsyncGenerator<EngineEvent> {
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      snapshots.turnStarted(request.threadId, request.runId).catch(() => undefined),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, waitMs);
        timer.unref?.();
      }),
    ]);
    clearTimeout(timer);
    yield* engine.start(request, signal);
  }
  const wrapped: EngineAdapter = {
    id: engine.id,
    detect: () => engine.detect(),
    start,
    send: (runId, input) => engine.send(runId, input),
  };
  if (engine.closeAll) wrapped.closeAll = () => (engine.closeAll as () => Promise<void>)();
  if (engine.prewarm) wrapped.prewarm = (request) => (engine.prewarm as NonNullable<EngineAdapter['prewarm']>)(request);
  if (engine.engineIdFor) wrapped.engineIdFor = (id) => (engine.engineIdFor as NonNullable<EngineAdapter['engineIdFor']>)(id);
  if (engine.forgetThread) wrapped.forgetThread = (threadId) => (engine.forgetThread as NonNullable<EngineAdapter['forgetThread']>)(threadId);
  return wrapped;
}
