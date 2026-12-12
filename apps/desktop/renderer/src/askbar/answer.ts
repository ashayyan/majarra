/**
 * The answer the ask bar shows (P12-B4): one run's events, folded into a state line and the text
 * so far. Events of any other run are ignored, so a chat open in Majarra's window never leaks in.
 */
import type { RunEvent } from '../chat/chatState';

export type AskBarPhase = 'thinking' | 'reading' | 'working' | 'approval' | 'writing' | 'done' | 'stopped' | 'failed';

export interface AskBarAnswer {
  readonly threadId: string;
  readonly runId: string;
  readonly phase: AskBarPhase;
  readonly text: string;
}

/** Longest answer the bar keeps; the rest is in Majarra's window. */
export const ASK_BAR_ANSWER_MAX = 20_000;

/** Tools that only look things up read as "doing some reading"; anything else as "digging around". */
const READING = /(read|search|fetch|get|list|find|query|look|browse|open)/i;

export function startAnswer(threadId: string, runId: string): AskBarAnswer {
  return { threadId, runId, phase: 'thinking', text: '' };
}

/** True once the run has ended, one way or another. */
export function answerEnded(answer: AskBarAnswer): boolean {
  return answer.phase === 'done' || answer.phase === 'stopped' || answer.phase === 'failed';
}

export function applyAnswerEvent(answer: AskBarAnswer, payload: { threadId: string; event: RunEvent }): AskBarAnswer {
  const { event } = payload;
  if (payload.threadId !== answer.threadId || event.runId !== answer.runId || answerEnded(answer)) return answer;
  switch (event.type) {
    case 'text_delta': {
      const text = `${answer.text}${event.text}`;
      return { ...answer, phase: 'writing', text: text.length > ASK_BAR_ANSWER_MAX ? `${text.slice(0, ASK_BAR_ANSWER_MAX - 1)}…` : text };
    }
    case 'tool_call':
      return { ...answer, phase: READING.test(event.name) ? 'reading' : 'working' };
    case 'approval_request':
      return { ...answer, phase: 'approval' };
    case 'result':
      return { ...answer, phase: event.status === 'completed' ? 'done' : 'stopped' };
    case 'error':
      return { ...answer, phase: 'failed' };
    default:
      return answer;
  }
}
