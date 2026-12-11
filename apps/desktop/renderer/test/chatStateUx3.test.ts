import { describe, expect, it } from 'vitest';
import { chatReducer, initialChat, runPhase, type ChatState, type RunEvent } from '../src/chat/chatState';

const RUN = 'run-1';
const delta = (seq: number, text: string): RunEvent => ({ type: 'text_delta', runId: RUN, seq, text });
const tool = (seq: number, id: string, name = 'Bash', input: unknown = { command: 'pnpm test' }): RunEvent => ({
  type: 'tool_call',
  runId: RUN,
  seq,
  toolCallId: id,
  name,
  input,
});
const ask = (seq: number, toolCallId: string): RunEvent => ({
  type: 'approval_request',
  runId: RUN,
  seq,
  approvalId: `ap-${toolCallId}`,
  toolCallId,
  tool: 'shell',
  summary: 'dir',
  risk: 'high',
});
const end = (seq: number, status: 'completed' | 'cancelled' = 'completed'): RunEvent => ({
  type: 'result',
  runId: RUN,
  seq,
  status,
});

function sending(at?: number): ChatState {
  const s = chatReducer(initialChat(null), { type: 'loaded', messages: [] });
  return chatReducer(s, { type: 'submit', localId: 'local-1', text: 'go', ...(at === undefined ? {} : { at }) });
}

const feed = (s: ChatState, at: number | undefined, ...events: RunEvent[]) =>
  chatReducer(s, { type: 'events', events, ...(at === undefined ? {} : { at }) });

describe('run phase (UX-3 run state line)', () => {
  it('is thinking until anything arrives, then writing once text streams', () => {
    let s = sending();
    expect(runPhase(s)).toEqual({ kind: 'thinking' });
    s = feed(s, undefined, delta(0, 'Hi'));
    expect(runPhase(s)).toEqual({ kind: 'writing' });
  });

  it('names the tool while one runs, and goes back to writing after', () => {
    let s = feed(sending(), undefined, delta(0, 'Let me check.'), tool(1, 'tc-1'));
    expect(runPhase(s)).toEqual({ kind: 'tool', name: 'Bash' });
    s = feed(s, undefined, delta(2, ' Done.'));
    expect(runPhase(s)).toEqual({ kind: 'writing' });
  });

  it('is waiting while an approval card is open', () => {
    const s = feed(sending(), undefined, tool(0, 'tc-1', 'shell'), ask(1, 'tc-1'));
    expect(runPhase(s)).toEqual({ kind: 'waiting' });
  });

  it('is null when nothing runs', () => {
    expect(runPhase(initialChat(null))).toBeNull();
    expect(runPhase(feed(sending(), undefined, end(0)))).toBeNull();
  });
});

describe('tool calls (UX-3 tool rows)', () => {
  it('lists tool calls of the live run in order, the newest running', () => {
    const s = feed(sending(), undefined, tool(0, 'tc-1', 'Read', { file_path: 'a.ts' }), tool(1, 'tc-2'));
    expect(s.run?.tools.map((t) => [t.toolCallId, t.name, t.state])).toEqual([
      ['tc-1', 'Read', 'done'],
      ['tc-2', 'Bash', 'running'],
    ]);
  });

  it('keeps a tool running while its approval gate is open', () => {
    const s = feed(sending(), undefined, tool(0, 'tc-1', 'shell'), ask(1, 'tc-1'));
    expect(s.run?.tools[0]?.state).toBe('running');
  });

  it('moves the tools onto the stored reply when the run ends', () => {
    const s = feed(sending(), undefined, delta(0, 'Checking.'), tool(1, 'tc-1'), end(2));
    const reply = s.messages.at(-1);
    expect(reply?.tools?.map((t) => [t.name, t.state])).toEqual([['Bash', 'done']]);
  });

  it('marks a tool still running as stopped when the run is cancelled or fails', () => {
    const cancelled = feed(sending(), undefined, tool(0, 'tc-1'), end(1, 'cancelled'));
    expect(cancelled.messages.at(-1)?.tools?.[0]?.state).toBe('stopped');
    const failed = feed(sending(), undefined, tool(0, 'tc-1'), {
      type: 'error',
      runId: RUN,
      seq: 1,
      code: 'NETWORK',
      message: 'socket hang up',
      retryable: true,
    });
    expect(failed.messages.at(-1)?.tools?.[0]?.state).toBe('stopped');
  });

  it('keeps a reply that only used tools, with no text', () => {
    const s = feed(sending(), undefined, tool(0, 'tc-1'), end(1));
    expect(s.messages.at(-1)).toMatchObject({ role: 'assistant', text: '' });
    expect(s.messages.at(-1)?.tools).toHaveLength(1);
  });
});

describe('reply meta (UX-3 chips)', () => {
  it('adds up usage events and times the reply from send to the end', () => {
    let s = sending(1_000);
    s = feed(s, 1_200, delta(0, 'Hi'), { type: 'usage', runId: RUN, seq: 1, inputTokens: 100, outputTokens: 20, costUsd: 0.002 });
    s = feed(s, 3_000, { type: 'usage', runId: RUN, seq: 2, inputTokens: 50, outputTokens: 30, costUsd: 0.001 }, end(3));
    const meta = s.messages.at(-1)?.meta;
    expect(meta?.tokens).toBe(200);
    expect(meta?.costUsd).toBeCloseTo(0.003, 6);
    expect(meta?.ms).toBe(2_000);
  });

  it('leaves out what the engine did not report', () => {
    const s = feed(
      sending(),
      undefined,
      delta(0, 'Hi'),
      { type: 'usage', runId: RUN, seq: 1, inputTokens: 12, outputTokens: 9 },
      end(2),
    );
    expect(s.messages.at(-1)?.meta).toEqual({ tokens: 21 });
  });

  it('has no meta at all without usage or timing', () => {
    const s = feed(sending(), undefined, delta(0, 'Hi'), end(1));
    expect(s.messages.at(-1)?.meta).toBeUndefined();
  });

  it('does not time a run that was cancelled or failed', () => {
    const s = feed(sending(0), 5_000, delta(0, 'Hi'), end(1, 'cancelled'));
    expect(s.messages.at(-1)?.meta).toBeUndefined();
  });

  it('remembers whether a failed run left text on screen', () => {
    const err = (seq: number): RunEvent => ({
      type: 'error',
      runId: RUN,
      seq,
      code: 'NETWORK',
      message: 'x',
      retryable: true,
    });
    expect(feed(sending(), undefined, delta(0, 'partial'), err(1)).runErrorKept).toBe(true);
    expect(feed(sending(), undefined, err(0)).runErrorKept).toBe(false);
  });
});
