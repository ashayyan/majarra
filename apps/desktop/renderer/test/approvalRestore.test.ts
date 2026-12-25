import { describe, expect, it } from 'vitest';
import type { PendingApproval } from '../src/bridge';
import { chatReducer, initialChat, runPhase, type ChatState, type RunEvent } from '../src/chat/chatState';

// P1-F2c: a thread's pending approvals come back after a thread switch or reload
// (approval.listPending, P1-B9), merged into the chat state without duplicates.

const THREAD = 'thread-1';
const RUN = 'run-9';
const PENDING: PendingApproval = {
  approvalId: 'ap-shell',
  runId: RUN,
  toolCallId: 'tc-shell',
  tool: 'shell',
  summary: 'dir',
  risk: 'high',
};
const STORED = [
  { id: 'm1', role: 'user' as const, text: 'What is the plan?' },
  { id: 'm2', role: 'assistant' as const, text: 'We start.' },
  { id: 'm3', role: 'user' as const, text: 'run dir' },
];

const feed = (s: ChatState, ...events: RunEvent[]) =>
  events.reduce((acc, event) => chatReducer(acc, { type: 'event', event }), s);

const reopened = (pending: readonly PendingApproval[] = [PENDING]) =>
  chatReducer(initialChat(THREAD), { type: 'loaded', messages: STORED, pending });

describe('restoring pending approvals', () => {
  it('shows each pending approval as a live card, anchored after the prompt of its run', () => {
    const s = reopened();
    expect(s.approvals).toEqual([
      expect.objectContaining({ ...PENDING, status: 'pending', failures: 0, passed: false, promptId: 'm3' }),
    ]);
    // The run is still waiting on the person: the composer holds and the run line says so.
    expect(s.run).not.toBeNull();
    expect(runPhase(s)).toEqual({ kind: 'waiting' });
  });

  it('loads as before when nothing is pending', () => {
    const s = reopened([]);
    expect(s.approvals).toEqual([]);
    expect(s.run).toBeNull();
  });

  it('never duplicates a card already in the thread', () => {
    let s = reopened();
    s = chatReducer(s, { type: 'deciding', approvalId: 'ap-shell' });
    s = chatReducer(s, { type: 'reload' });
    s = chatReducer(s, { type: 'loaded', messages: STORED, pending: [PENDING] });
    expect(s.approvals).toHaveLength(1);
    expect(s.approvals[0]?.status).toBe('sending');
  });

  it('follows the rest of the waiting run from whatever seq comes next', () => {
    let s = reopened();
    s = chatReducer(s, { type: 'decided', approvalId: 'ap-shell', outcome: 'denied' });
    s = feed(
      s,
      { type: 'text_delta', runId: RUN, seq: 3, text: 'The command did not run.' },
      { type: 'result', runId: RUN, seq: 4, status: 'completed' },
    );
    expect(s.run).toBeNull();
    expect(s.notice).toBe('done');
    expect(s.messages.at(-1)).toMatchObject({ id: RUN, role: 'assistant', text: 'The command did not run.' });
    expect(s.approvals[0]?.status).toBe('denied');
  });

  it('ignores events of another run while it follows the waiting one', () => {
    const s = feed(reopened(), { type: 'text_delta', runId: 'other', seq: 0, text: 'x' });
    expect(s.run?.text).toBe('');
  });
});

describe('approval anchor (#35 MINOR)', () => {
  it('ties a live card to the prompt that started its run', () => {
    let s = chatReducer(initialChat(null), { type: 'loaded', messages: [] });
    s = chatReducer(s, { type: 'submit', localId: 'local-1', text: 'run dir' });
    s = feed(s, {
      type: 'approval_request',
      runId: RUN,
      seq: 0,
      approvalId: 'ap-1',
      toolCallId: 'tc-1',
      tool: 'shell',
      summary: 'dir',
      risk: 'high',
    });
    expect(s.approvals[0]?.promptId).toBe('local-1');
  });
});
