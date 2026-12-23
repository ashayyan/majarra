import { describe, expect, it, vi } from 'vitest';
import type { MajarraBridge } from '../src/bridge';
import { riskClassFor } from '../src/approval/riskClass';
import { decideApproval } from '../src/chat/api';
import { chatReducer, initialChat, type ChatState, type RunEvent } from '../src/chat/chatState';

// P1-F2b state and IPC rules, without React.

const RUN = 'run-1';
const delta = (seq: number, text: string): RunEvent => ({ type: 'text_delta', runId: RUN, seq, text });
const toolCall = (seq: number): RunEvent => ({
  type: 'tool_call',
  runId: RUN,
  seq,
  toolCallId: 'tc-shell',
  name: 'shell',
  input: { command: 'dir' },
});
const ask = (seq: number, approvalId = 'ap-shell'): RunEvent => ({
  type: 'approval_request',
  runId: RUN,
  seq,
  approvalId,
  toolCallId: 'tc-shell',
  tool: 'shell',
  summary: 'dir',
  risk: 'high',
});
const done = (seq: number): RunEvent => ({ type: 'result', runId: RUN, seq, status: 'completed' });

function sending(): ChatState {
  let s = chatReducer(initialChat(null), { type: 'loaded', messages: [] });
  s = chatReducer(s, { type: 'submit', localId: 'local-1', text: 'run dir' });
  return s;
}

const feed = (s: ChatState, ...events: RunEvent[]) =>
  events.reduce((acc, event) => chatReducer(acc, { type: 'event', event }), s);

const card = (s: ChatState, approvalId = 'ap-shell') => s.approvals.find((a) => a.approvalId === approvalId);

describe('chatReducer approvals (P1-F2b)', () => {
  it('adds a pending card for the approval the run waits on, after the text before it', () => {
    const s = feed(sending(), delta(0, 'I need to run a command.'), toolCall(1), ask(2));
    expect(s.run?.text).toBe('I need to run a command.');
    expect(s.approvals).toEqual([
      {
        runId: RUN,
        approvalId: 'ap-shell',
        toolCallId: 'tc-shell',
        tool: 'shell',
        summary: 'dir',
        risk: 'high',
        status: 'pending',
        failures: 0,
        passed: false,
        promptId: 'local-1',
        restored: false,
      },
    ]);
  });

  it('shows an approval that arrived early only once the events before it are in', () => {
    let s = feed(sending(), delta(0, 'a'), ask(2));
    expect(s.approvals).toEqual([]);
    s = feed(s, toolCall(1));
    expect(card(s)?.status).toBe('pending');
  });

  it('locks the card while the decision is on its way', () => {
    let s = feed(sending(), delta(0, 'a'), toolCall(1), ask(2));
    s = chatReducer(s, { type: 'deciding', approvalId: 'ap-shell' });
    expect(card(s)?.status).toBe('sending');
  });

  it('keeps the card in the thread, marked with the outcome main recorded', () => {
    let s = feed(sending(), delta(0, 'a'), toolCall(1), ask(2));
    s = chatReducer(s, { type: 'deciding', approvalId: 'ap-shell' });
    s = feed(s, delta(3, 'The command did not run.'));
    expect(card(s)?.status).toBe('sending');
    s = chatReducer(s, { type: 'decided', approvalId: 'ap-shell', outcome: 'denied' });
    s = feed(s, done(4));
    expect(s.run).toBeNull();
    expect(card(s)).toMatchObject({ status: 'denied', passed: true });
  });

  it('ignores a decision for an approval it does not hold', () => {
    let s = feed(sending(), delta(0, 'a'), toolCall(1), ask(2));
    s = chatReducer(s, { type: 'decided', approvalId: 'ap-other', outcome: 'approved' });
    expect(s.approvals.map((a) => a.status)).toEqual(['pending']);
  });

  it('unlocks the card and counts the failure when the decision did not go through', () => {
    let s = feed(sending(), delta(0, 'a'), toolCall(1), ask(2));
    s = chatReducer(s, { type: 'deciding', approvalId: 'ap-shell' });
    s = chatReducer(s, { type: 'decideFailed', approvalId: 'ap-shell', code: 'UNAVAILABLE' });
    expect(card(s)).toMatchObject({ status: 'pending', failures: 1 });
  });

  it('marks the card expired when main no longer holds that approval', () => {
    let s = feed(sending(), delta(0, 'a'), toolCall(1), ask(2));
    s = chatReducer(s, { type: 'deciding', approvalId: 'ap-shell' });
    s = chatReducer(s, { type: 'decideFailed', approvalId: 'ap-shell', code: 'NOT_FOUND' });
    expect(card(s)?.status).toBe('expired');
  });

  it('marks the card expired when the run moves past the gate without a decision (timed out)', () => {
    const s = feed(sending(), delta(0, 'a'), toolCall(1), ask(2), delta(3, 'The command did not run.'));
    expect(card(s)).toMatchObject({ status: 'expired', passed: true });
  });

  it('marks the card expired when the run ends while it is waiting', () => {
    const s = feed(sending(), delta(0, 'a'), toolCall(1), ask(2), done(3));
    expect(s.run).toBeNull();
    expect(card(s)?.status).toBe('expired');
  });

  it('a failed send after the run moved on leaves the card expired, not live again', () => {
    let s = feed(sending(), delta(0, 'a'), toolCall(1), ask(2));
    s = chatReducer(s, { type: 'deciding', approvalId: 'ap-shell' });
    s = feed(s, delta(3, 'b'));
    s = chatReducer(s, { type: 'decideFailed', approvalId: 'ap-shell', code: 'UNAVAILABLE' });
    expect(card(s)?.status).toBe('expired');
  });

  it('a new prompt keeps earlier cards in the thread', () => {
    let s = feed(sending(), delta(0, 'a'), toolCall(1), ask(2));
    s = chatReducer(s, { type: 'deciding', approvalId: 'ap-shell' });
    s = chatReducer(s, { type: 'decided', approvalId: 'ap-shell', outcome: 'approved' });
    s = feed(s, done(3));
    s = chatReducer(s, { type: 'submit', localId: 'local-2', text: 'And then?' });
    expect(s.approvals.map((a) => a.status)).toEqual(['approved']);
  });
});

describe('riskClassFor', () => {
  it.each([
    ['shell', 'shell'],
    ['Bash', 'shell'],
    ['PowerShell', 'shell'],
    ['Write', 'file_write'],
    ['Edit', 'file_write'],
    ['file_write', 'file_write'],
    ['password', 'password'],
    ['payment', 'payment'],
    ['app_launch', 'app_launch'],
  ])('maps the %s tool to the %s class', (tool, risk) => {
    expect(riskClassFor(tool)).toBe(risk);
  });

  it('gives no class for a tool it does not know, rather than guessing one', () => {
    expect(riskClassFor('WebFetch')).toBeNull();
    expect(riskClassFor('')).toBeNull();
  });
});

function bridgeAnswering(answer: unknown, reject = false) {
  const invoke = vi.fn(async () => {
    if (reject) throw new Error('secret detail');
    return answer;
  });
  return { bridge: { channels: [], invoke } as unknown as MajarraBridge, invoke };
}

describe('decideApproval', () => {
  const req = { approvalId: 'ap-shell', decision: 'deny' } as const;

  it('sends the approval id and the decision on approval.decide, and returns what main recorded', async () => {
    const { bridge, invoke } = bridgeAnswering({ ok: true, data: { approvalId: 'ap-shell', decision: 'denied' } });
    await expect(decideApproval(bridge, req)).resolves.toEqual({ ok: true, outcome: 'denied' });
    // main's schema is strict: no runId, main finds the run from the approval id.
    expect(invoke).toHaveBeenCalledWith('approval.decide', { approvalId: 'ap-shell', decision: 'deny' });
  });

  it('treats an answer about another approval, or an unknown outcome, as a bad response', async () => {
    const other = bridgeAnswering({ ok: true, data: { approvalId: 'ap-other', decision: 'denied' } });
    await expect(decideApproval(other.bridge, req)).resolves.toEqual({ ok: false, code: 'BAD_RESPONSE' });
    const odd = bridgeAnswering({ ok: true, data: { approvalId: 'ap-shell', decision: 'maybe' } });
    await expect(decideApproval(odd.bridge, req)).resolves.toEqual({ ok: false, code: 'BAD_RESPONSE' });
  });

  it('passes on only the error code', async () => {
    const { bridge } = bridgeAnswering({ ok: false, error: { code: 'NOT_FOUND', message: 'secret' } });
    await expect(decideApproval(bridge, req)).resolves.toEqual({ ok: false, code: 'NOT_FOUND' });
  });

  it('never throws when the bridge rejects', async () => {
    const { bridge } = bridgeAnswering(null, true);
    await expect(decideApproval(bridge, req)).resolves.toEqual({ ok: false, code: 'UNAVAILABLE' });
  });
});
