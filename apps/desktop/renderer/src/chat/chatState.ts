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

/**
 * Where one approval card stands (P1-F2b). pending: waiting on the person. sending: their choice
 * is on its way on approval.decide. approved/denied: what main recorded. expired: the run moved
 * past the gate without a decision from this card (timed out, ended, or main no longer holds it).
 */
export type ApprovalStatus = 'pending' | 'sending' | 'approved' | 'denied' | 'expired';

/** One approval_request, kept in the thread after it is settled so the outcome stays visible. */
export interface ApprovalEntry {
  runId: string;
  approvalId: string;
  toolCallId: string;
  tool: string;
  summary: string;
  risk: string;
  status: ApprovalStatus;
  /** approval.decide calls that did not go through; each one gives the person a fresh card. */
  failures: number;
  /** A later event of the run arrived, so the run is no longer stopped at this gate. */
  passed: boolean;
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
  /** Approval cards in this thread, oldest first. */
  approvals: readonly ApprovalEntry[];
  /**
   * The latest run whose text is on screen, streaming or finished; null until a run shows text.
   * The view reports that run's first paint to main once (P1.5-F1).
   */
  textRunId: string | null;
}

export type ChatAction =
  | { type: 'loaded'; messages: readonly ChatMessage[] }
  | { type: 'loadFailed' }
  | { type: 'reload' }
  | { type: 'created'; threadId: string }
  | { type: 'submit'; localId: string; text: string }
  | { type: 'sendFailed'; localId: string; code: string }
  | { type: 'event'; event: RunEvent }
  /** Events gathered over one animation frame, applied in arrival order (P1.5-F1). */
  | { type: 'events'; events: readonly RunEvent[] }
  | { type: 'deciding'; approvalId: string }
  | { type: 'decided'; approvalId: string; outcome: 'approved' | 'denied' }
  | { type: 'decideFailed'; approvalId: string; code: string };

export function initialChat(threadId: string | null): ChatState {
  return {
    threadId,
    load: threadId ? 'loading' : 'ready',
    messages: [],
    run: null,
    notice: null,
    runError: null,
    sendError: null,
    approvals: [],
    textRunId: null,
  };
}

/**
 * Mark the run's open gates as passed, except `keep`. A card still waiting on the person when
 * its gate passes is expired; one whose decision is on its way waits for main's answer.
 */
function passGates(approvals: readonly ApprovalEntry[], runId: string, keep?: string): readonly ApprovalEntry[] {
  if (!approvals.some((a) => a.runId === runId && !a.passed && a.approvalId !== keep)) return approvals;
  return approvals.map((a) =>
    a.runId !== runId || a.passed || a.approvalId === keep
      ? a
      : { ...a, passed: true, status: a.status === 'pending' ? 'expired' : a.status },
  );
}

function finish(state: ChatState, run: RunState, end: RunEvent, approvals: readonly ApprovalEntry[]): ChatState {
  const id = run.runId ?? end.runId;
  const messages = run.text ? [...state.messages, { id, role: 'assistant' as const, text: run.text }] : state.messages;
  const settled = passGates(approvals, end.runId);
  const textRunId = run.text ? id : state.textRunId;
  if (end.type === 'error')
    return { ...state, messages, run: null, notice: null, runError: end.code, approvals: settled, textRunId };
  const notice = end.type === 'result' && end.status === 'cancelled' ? 'cancelled' : 'done';
  return { ...state, messages, run: null, notice, approvals: settled, textRunId };
}

function applyEvent(state: ChatState, event: RunEvent): ChatState {
  const run = state.run;
  if (!run) return state;
  const runId = run.runId ?? event.runId;
  if (event.runId !== runId || event.seq < run.nextSeq || run.pending.has(event.seq)) return state;

  const pending = new Map(run.pending);
  pending.set(event.seq, event);
  let next: RunState = { ...run, runId, pending };
  let approvals = state.approvals;
  for (let e = pending.get(next.nextSeq); e; e = pending.get(next.nextSeq)) {
    pending.delete(next.nextSeq);
    if (e.type === 'result' || e.type === 'error') return finish(state, next, e, approvals);
    // Any event after a gate means the run is past it.
    approvals = passGates(approvals, runId, e.type === 'approval_request' ? e.approvalId : undefined);
    if (e.type === 'approval_request' && !approvals.some((a) => a.approvalId === e.approvalId)) {
      const { approvalId, toolCallId, tool, summary, risk } = e;
      approvals = [
        ...approvals,
        { runId, approvalId, toolCallId, tool, summary, risk, status: 'pending', failures: 0, passed: false },
      ];
    }
    next = { ...next, nextSeq: next.nextSeq + 1, text: e.type === 'text_delta' ? next.text + e.text : next.text };
  }
  const textRunId = next.text ? runId : state.textRunId;
  return { ...state, run: next, approvals, textRunId };
}

function settle(state: ChatState, approvalId: string, change: (a: ApprovalEntry) => ApprovalEntry): ChatState {
  if (!state.approvals.some((a) => a.approvalId === approvalId)) return state;
  return { ...state, approvals: state.approvals.map((a) => (a.approvalId === approvalId ? change(a) : a)) };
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
    case 'events':
      return action.events.reduce(applyEvent, state);
    case 'deciding':
      return settle(state, action.approvalId, (a) => (a.status === 'pending' ? { ...a, status: 'sending' } : a));
    case 'decided':
      return settle(state, action.approvalId, (a) => ({ ...a, status: action.outcome }));
    case 'decideFailed':
      return settle(state, action.approvalId, (a) => {
        if (a.status !== 'sending') return a;
        // Main no longer holds it, or the run already moved on: this card can't decide anything now.
        if (action.code === 'NOT_FOUND' || a.passed) return { ...a, status: 'expired' };
        return { ...a, status: 'pending', failures: a.failures + 1 };
      });
  }
}
