/**
 * Chat state for one thread (P1-F1b): stored messages, the prompt just sent and the reply
 * streaming in on run.event. Pure, so ordering and end-of-run rules are tested without React.
 *
 * Event shapes mirror RunEvent in @majarra/shared (packages/shared/src/run-event.ts).
 * seq counts every event of a run, so ordering is done across all types, not just text.
 */
export type EngineErrorCode =
  | 'AUTH_REQUIRED'
  | 'RATE_LIMITED'
  | 'NETWORK'
  | 'ENGINE_CRASHED'
  | 'INVALID_OUTPUT'
  | 'UNKNOWN';

interface Envelope {
  runId: string;
  seq: number;
}

export type RunEvent = Envelope &
  (
    | { type: 'text_delta'; text: string }
    | { type: 'tool_call'; toolCallId: string; name: string; input: unknown }
    | {
        type: 'approval_request';
        approvalId: string;
        toolCallId: string;
        tool: string;
        summary: string;
        risk: string;
      }
    | { type: 'usage'; inputTokens: number; outputTokens: number }
    | { type: 'result'; status: 'completed' | 'cancelled' }
    | { type: 'error'; code: EngineErrorCode; message: string; retryable: boolean }
  );

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
}

export interface RunState {
  /** Unknown until the first event arrives: thread.send answers before the run starts. */
  runId: string | null;
  nextSeq: number;
  text: string;
  /** Events that arrived ahead of their turn, keyed by seq. */
  pending: ReadonlyMap<number, RunEvent>;
}

export type Notice = 'writing' | 'done' | 'cancelled' | null;

export interface ChatState {
  threadId: string | null;
  load: 'loading' | 'ready' | 'error';
  messages: readonly ChatMessage[];
  run: RunState | null;
  notice: Notice;
  runError: EngineErrorCode | null;
  sendError: string | null;
}

export type ChatAction =
  | { type: 'loaded'; messages: readonly ChatMessage[] }
  | { type: 'loadFailed' }
  | { type: 'reload' }
  | { type: 'created'; threadId: string }
  | { type: 'submit'; localId: string; text: string }
  | { type: 'sendFailed'; localId: string; code: string }
  | { type: 'event'; event: RunEvent };

export function initialChat(threadId: string | null): ChatState {
  return {
    threadId,
    load: threadId ? 'loading' : 'ready',
    messages: [],
    run: null,
    notice: null,
    runError: null,
    sendError: null,
  };
}

function finish(state: ChatState, run: RunState, end: RunEvent): ChatState {
  const id = run.runId ?? end.runId;
  const messages = run.text ? [...state.messages, { id, role: 'assistant' as const, text: run.text }] : state.messages;
  if (end.type === 'error') return { ...state, messages, run: null, notice: null, runError: end.code };
  const notice = end.type === 'result' && end.status === 'cancelled' ? 'cancelled' : 'done';
  return { ...state, messages, run: null, notice };
}

function applyEvent(state: ChatState, event: RunEvent): ChatState {
  const run = state.run;
  if (!run) return state;
  const runId = run.runId ?? event.runId;
  if (event.runId !== runId || event.seq < run.nextSeq || run.pending.has(event.seq)) return state;

  const pending = new Map(run.pending);
  pending.set(event.seq, event);
  let next: RunState = { ...run, runId, pending };
  for (let e = pending.get(next.nextSeq); e; e = pending.get(next.nextSeq)) {
    pending.delete(next.nextSeq);
    if (e.type === 'result' || e.type === 'error') return finish(state, next, e);
    next = { ...next, nextSeq: next.nextSeq + 1, text: e.type === 'text_delta' ? next.text + e.text : next.text };
  }
  return { ...state, run: next };
}

export function chatReducer(state: ChatState, action: ChatAction): ChatState {
  switch (action.type) {
    case 'loaded':
      return { ...state, load: 'ready', messages: action.messages };
    case 'loadFailed':
      return { ...state, load: 'error' };
    case 'reload':
      return { ...state, load: 'loading' };
    case 'created':
      return { ...state, threadId: action.threadId };
    case 'submit':
      return {
        ...state,
        messages: [...state.messages, { id: action.localId, role: 'user', text: action.text }],
        run: { runId: null, nextSeq: 0, text: '', pending: new Map() },
        notice: 'writing',
        runError: null,
        sendError: null,
      };
    case 'sendFailed':
      return {
        ...state,
        messages: state.messages.filter((m) => m.id !== action.localId),
        run: null,
        notice: null,
        sendError: action.code,
      };
    case 'event':
      return applyEvent(state, action.event);
  }
}
