/**
 * The answer the ask bar shows (P12-B4): one run's events, folded into a state line and the text
 * so far. Events of any other run are ignored, so a chat open in Majarra's window never leaks in.
 */
import type { JobView } from '../bridge';
import type { RunEvent } from '../chat/chatState';

export type AskBarPhase =
  | 'thinking'
  | 'reading'
  | 'working'
  | 'approval'
  | 'writing'
  | 'planning'
  | 'blocked'
  | 'done'
  | 'stopped'
  | 'failed';

/**
 * P12-B5: the approval the run is stopped at, shown as a card in the bar. pending: waiting on the
 * person. sending: their choice is on its way. approved/denied: what main recorded. The card goes
 * away when the run moves past it some other way (decided in Majarra's window, timed out, ended),
 * because the bar cannot tell which.
 */
export interface AskBarApproval {
  readonly approvalId: string;
  readonly tool: string;
  readonly summary: string;
  readonly status: 'pending' | 'sending' | 'approved' | 'denied';
  /** approval.decide calls that did not go through; each one gives the person a fresh card. */
  readonly failures: number;
}

export interface AskBarAnswer {
  readonly threadId: string;
  readonly runId: string;
  readonly phase: AskBarPhase;
  readonly text: string;
  readonly approval: AskBarApproval | null;
  /** P12-B5: set when the bar started a job; its runs show in Majarra's window, not here. */
  readonly jobId: string | null;
}

/** Longest answer the bar keeps; the rest is in Majarra's window. */
export const ASK_BAR_ANSWER_MAX = 20_000;

/** Tools that only look things up read as "doing some reading"; anything else as "digging around". */
const READING = /(read|search|fetch|get|list|find|query|look|browse|open)/i;

export function startAnswer(threadId: string, runId: string): AskBarAnswer {
  return { threadId, runId, phase: 'thinking', text: '', approval: null, jobId: null };
}

/** True once the run has ended, one way or another. */
export function answerEnded(answer: AskBarAnswer): boolean {
  return answer.phase === 'done' || answer.phase === 'stopped' || answer.phase === 'failed';
}

/** A card still waiting is dropped once the run goes on without it; a decided one stays. */
function passGate(approval: AskBarApproval | null): AskBarApproval | null {
  return approval !== null && approval.status === 'pending' ? null : approval;
}

export function applyAnswerEvent(answer: AskBarAnswer, payload: { threadId: string; event: RunEvent }): AskBarAnswer {
  const { event } = payload;
  if (payload.threadId !== answer.threadId || event.runId !== answer.runId || answerEnded(answer)) return answer;
  if (event.type === 'approval_request') {
    if (answer.approval?.approvalId === event.approvalId) return answer;
    const { approvalId, tool, summary } = event;
    return { ...answer, phase: 'approval', approval: { approvalId, tool, summary, status: 'pending', failures: 0 } };
  }
  const moved = answer.approval === null ? answer : { ...answer, approval: passGate(answer.approval) };
  return applyRunStep(moved, event);
}

function applyRunStep(answer: AskBarAnswer, event: RunEvent): AskBarAnswer {
  switch (event.type) {
    case 'text_delta': {
      const text = `${answer.text}${event.text}`;
      return { ...answer, phase: 'writing', text: text.length > ASK_BAR_ANSWER_MAX ? `${text.slice(0, ASK_BAR_ANSWER_MAX - 1)}…` : text };
    }
    case 'tool_call':
      return { ...answer, phase: READING.test(event.name) ? 'reading' : 'working' };
    case 'result':
      return { ...answer, phase: event.status === 'completed' ? 'done' : 'stopped' };
    case 'error':
      return { ...answer, phase: 'failed' };
    default:
      return answer;
  }
}

/** The person chose on the bar's card: lock it while main records the choice. */
export function answerDeciding(answer: AskBarAnswer, approvalId: string): AskBarAnswer {
  const a = answer.approval;
  if (a?.approvalId !== approvalId || a.status !== 'pending') return answer;
  return { ...answer, approval: { ...a, status: 'sending' } };
}

/** Main recorded the choice: the card shows it, locked. */
export function answerDecided(answer: AskBarAnswer, approvalId: string, outcome: 'approved' | 'denied'): AskBarAnswer {
  const a = answer.approval;
  if (a?.approvalId !== approvalId) return answer;
  return { ...answer, approval: { ...a, status: outcome } };
}

/**
 * The choice did not go through. The card comes back for another try while the run still waits;
 * if the run already moved on, there is nothing left to decide.
 */
export function answerDecideFailed(answer: AskBarAnswer, approvalId: string): AskBarAnswer {
  const a = answer.approval;
  if (a?.approvalId !== approvalId || a.status !== 'sending') return answer;
  if (answer.phase !== 'approval') return { ...answer, approval: null };
  return { ...answer, approval: { ...a, status: 'pending', failures: a.failures + 1 } };
}

/** P12-B5: a job the bar started. Its state comes from job.updated, not from run events. */
export function startJobAnswer(threadId: string, jobId: string): AskBarAnswer {
  return { threadId, runId: '', phase: 'planning', text: '', approval: null, jobId };
}

const JOB_PHASE: Record<JobView['status'], AskBarPhase> = {
  planning: 'planning',
  running: 'working',
  blocked: 'blocked',
  done: 'done',
  failed: 'failed',
  cancelled: 'stopped',
};

/** A newer view of the bar's job; any other job is ignored. */
export function applyJobUpdate(answer: AskBarAnswer, job: JobView): AskBarAnswer {
  if (answer.jobId === null || job.id !== answer.jobId) return answer;
  const phase = JOB_PHASE[job.status];
  return phase === answer.phase ? answer : { ...answer, phase };
}
