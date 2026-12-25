import { QUEUE_MAX_PER_THREAD, type MajarraBridge } from '../bridge';

/**
 * P7-B1 (part two): the composer's queue. Messages written while a bot is answering wait in main
 * (thread.queue.*) and go out one by one, each after the run before it ends done. The renderer
 * only shows them and asks main to add, remove or send the next one.
 */

export interface WaitingMessage {
  id: string;
  text: string;
  /** It waits for the person: main does not send it by itself. */
  held?: true;
  /** It was its turn and main could not send it. */
  refused?: 'needs_you' | 'cap' | 'failed';
}

type Answer<T> = { ok: true; data: T } | { ok: false; code: string };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const isId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 100;

const isRefusal = (v: unknown): v is NonNullable<WaitingMessage['refused']> => v === 'needs_you' || v === 'cap' || v === 'failed';

function readWaiting(v: unknown): WaitingMessage[] | null {
  if (!Array.isArray(v) || v.length > QUEUE_MAX_PER_THREAD) return null;
  const out: WaitingMessage[] = [];
  for (const item of v) {
    if (!isRecord(item) || !isId(item.id) || typeof item.text !== 'string' || item.text === '') return null;
    out.push({ id: item.id, text: item.text, ...(item.held === true && { held: true as const }), ...(isRefusal(item.refused) && { refused: item.refused }) });
  }
  return out;
}

async function ask(run: () => Promise<unknown>): Promise<Answer<Record<string, unknown>>> {
  let answer: unknown;
  try {
    answer = await run();
  } catch {
    return { ok: false, code: 'UNAVAILABLE' };
  }
  if (!isRecord(answer) || typeof answer.ok !== 'boolean') return { ok: false, code: 'BAD_RESPONSE' };
  if (!answer.ok) {
    const code = isRecord(answer.error) && typeof answer.error.code === 'string' ? answer.error.code : 'BAD_RESPONSE';
    return { ok: false, code };
  }
  return isRecord(answer.data) ? { ok: true, data: answer.data } : { ok: false, code: 'BAD_RESPONSE' };
}

const runIdOf = (v: unknown): string | null | undefined => (v === null ? null : isId(v) ? v : undefined);

/** thread.queue.add: the queue after it, the run it started when the thread was idle, or 'full'. */
export async function queueMessage(
  bridge: MajarraBridge,
  threadId: string,
  text: string,
  secretOk = false,
): Promise<Answer<{ waiting: WaitingMessage[]; runId: string | null; full: boolean }>> {
  const r = await ask(() => bridge.invoke('thread.queue.add', { threadId, text, ...(secretOk && { secretOk }) }));
  if (!r.ok) return r;
  const waiting = readWaiting(r.data.queued);
  const runId = runIdOf(r.data.runId);
  if (!waiting || runId === undefined) return { ok: false, code: 'BAD_RESPONSE' };
  return { ok: true, data: { waiting, runId, full: r.data.problem === 'full' } };
}

/** thread.queue.list: the thread's waiting messages, oldest first. */
export async function listWaiting(bridge: MajarraBridge, threadId: string): Promise<Answer<WaitingMessage[]>> {
  const r = await ask(() => bridge.invoke('thread.queue.list', { threadId }));
  if (!r.ok) return r;
  const waiting = readWaiting(r.data.queued);
  return waiting ? { ok: true, data: waiting } : { ok: false, code: 'BAD_RESPONSE' };
}

/** thread.queue.remove: takes one out without sending it. */
export async function removeWaiting(bridge: MajarraBridge, threadId: string, id: string): Promise<Answer<WaitingMessage[]>> {
  const r = await ask(() => bridge.invoke('thread.queue.remove', { threadId, id }));
  if (!r.ok) return r;
  const waiting = readWaiting(r.data.queued);
  return waiting ? { ok: true, data: waiting } : { ok: false, code: 'BAD_RESPONSE' };
}

/** thread.queue.edit: new words for one that still waits; NOT_FOUND once it went out. */
export async function editWaiting(bridge: MajarraBridge, threadId: string, id: string, text: string, secretOk: boolean): Promise<Answer<WaitingMessage[]>> {
  const r = await ask(() => bridge.invoke('thread.queue.edit', { threadId, id, text, ...(secretOk && { secretOk }) }));
  if (!r.ok) return r;
  const waiting = readWaiting(r.data.queued);
  return waiting ? { ok: true, data: waiting } : { ok: false, code: 'BAD_RESPONSE' };
}

/** thread.queue.sendNext: sends the oldest now; runId null when a run is live or nothing waits. */
export async function sendNextWaiting(
  bridge: MajarraBridge,
  threadId: string,
): Promise<Answer<{ waiting: WaitingMessage[]; runId: string | null }>> {
  const r = await ask(() => bridge.invoke('thread.queue.sendNext', { threadId }));
  if (!r.ok) return r;
  const waiting = readWaiting(r.data.queued);
  const runId = runIdOf(r.data.runId);
  if (!waiting || runId === undefined) return { ok: false, code: 'BAD_RESPONSE' };
  return { ok: true, data: { waiting, runId } };
}

/** P7-B1 steering: what became of a note (packages/shared/src/queue.ts thread.queue.steer). */
export type SteerResult =
  | { outcome: 'steered'; note: { id: string; text: string }; waiting: WaitingMessage[] }
  | { outcome: 'queued'; reason: 'engine' | 'ending'; waiting: WaitingMessage[] }
  | { outcome: 'sent'; runId: string; waiting: WaitingMessage[] }
  | { outcome: 'approval_pending' | 'full'; waiting: WaitingMessage[] };

/** thread.queue.steer: a note for the live run, read at its next step; never an approval's answer. */
export async function steerMessage(bridge: MajarraBridge, threadId: string, text: string, secretOk = false): Promise<Answer<SteerResult>> {
  const r = await ask(() => bridge.invoke('thread.queue.steer', { threadId, text, ...(secretOk && { secretOk }) }));
  if (!r.ok) return r;
  const waiting = readWaiting(r.data.queued);
  if (!waiting) return { ok: false, code: 'BAD_RESPONSE' };
  const bad = { ok: false as const, code: 'BAD_RESPONSE' };
  switch (r.data.outcome) {
    case 'steered': {
      const note = r.data.note;
      if (!isRecord(note) || !isId(note.id) || typeof note.text !== 'string' || note.text === '') return bad;
      return { ok: true, data: { outcome: 'steered', note: { id: note.id, text: note.text }, waiting } };
    }
    case 'queued':
      if (r.data.reason !== 'engine' && r.data.reason !== 'ending') return bad;
      return { ok: true, data: { outcome: 'queued', reason: r.data.reason, waiting } };
    case 'sent':
      return isId(r.data.runId) ? { ok: true, data: { outcome: 'sent', runId: r.data.runId, waiting } } : bad;
    case 'approval_pending':
    case 'full':
      return { ok: true, data: { outcome: r.data.outcome, waiting } };
    default:
      return bad;
  }
}
