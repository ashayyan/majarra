/**
 * Local typed stub of the P1-B1 text_delta event (packages/shared/src/engine.ts in PR #11).
 * P1-F1b swaps this for the shared import once #11 merges; field names match exactly.
 */
export interface TextDeltaEvent {
  type: 'text_delta';
  runId: string;
  seq: number;
  text: string;
}

export interface StreamState {
  runId: string;
  /** The next seq to append. */
  nextSeq: number;
  text: string;
  /** Deltas that arrived early, waiting for the gap before them. */
  pending: ReadonlyMap<number, string>;
}

export function emptyStream(runId: string): StreamState {
  return { runId, nextSeq: 0, text: '', pending: new Map() };
}

/**
 * Append a delta in seq order. Duplicates and other runs are ignored, and the same object
 * comes back when nothing changed, so React skips the render.
 */
export function applyTextDelta(state: StreamState, event: TextDeltaEvent): StreamState {
  if (event.runId !== state.runId || event.seq < state.nextSeq || state.pending.has(event.seq)) return state;
  const pending = new Map(state.pending);
  pending.set(event.seq, event.text);
  let { nextSeq, text } = state;
  while (pending.has(nextSeq)) {
    text += (pending.get(nextSeq) ?? '');
    pending.delete(nextSeq);
    nextSeq++;
  }
  return { runId: state.runId, nextSeq, text, pending };
}
