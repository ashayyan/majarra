import { describe, expect, it } from 'vitest';
import { chatReducer, initialChat, type ChatState, type RunEvent } from '../src/chat/chatState';

const RUN = 'run-1';
const delta = (seq: number, text: string, runId = RUN): RunEvent => ({ type: 'text_delta', runId, seq, text });
const usage = (seq: number): RunEvent => ({ type: 'usage', runId: RUN, seq, inputTokens: 12, outputTokens: 9 });
const done = (seq: number, status: 'completed' | 'cancelled' = 'completed'): RunEvent => ({
  type: 'result',
  runId: RUN,
  seq,
  status,
});

function sending(text = 'Hello, how are you?'): ChatState {
  let s = chatReducer(initialChat(null), { type: 'loaded', messages: [] });
  s = chatReducer(s, { type: 'submit', localId: 'local-1', text });
  return s;
}

const feed = (s: ChatState, ...events: RunEvent[]) =>
  events.reduce((acc, event) => chatReducer(acc, { type: 'event', event }), s);

describe('chatReducer', () => {
  it('shows the prompt at once and waits for the reply', () => {
    const s = sending();
    expect(s.messages).toEqual([{ id: 'local-1', role: 'user', text: 'Hello, how are you?' }]);
    expect(s.run).toMatchObject({ text: '', runId: null });
    expect(s.notice).toBe('writing');
  });

  it('appends text deltas in seq order, holding one that arrives early', () => {
    let s = feed(sending(), delta(1, 'I am an engine'));
    expect(s.run?.text).toBe('');
    s = feed(s, delta(0, 'Hello! '));
    expect(s.run?.text).toBe('Hello! I am an engine');
  });

  it('counts seq across every event type, not only text', () => {
    const s = feed(sending(), delta(0, 'a'), usage(1), delta(2, 'b'));
    expect(s.run?.text).toBe('ab');
  });

  it('ignores duplicates and events from another run', () => {
    const s = feed(sending(), delta(0, 'a'), delta(0, 'a'), delta(1, 'X', 'run-other'), delta(1, 'b'));
    expect(s.run?.text).toBe('ab');
  });

  it('turns the streamed text into a stored reply when the run completes', () => {
    const s = feed(sending(), delta(0, 'Hello'), usage(1), done(2));
    expect(s.run).toBeNull();
    expect(s.messages.at(-1)).toEqual({ id: RUN, role: 'assistant', text: 'Hello', meta: { tokens: 21 } });
    expect(s.notice).toBe('done');
    expect(s.runError).toBeNull();
  });

  it('keeps the partial reply and records the code when the run fails', () => {
    const s = feed(sending(), delta(0, 'One moment…'), {
      type: 'error',
      runId: RUN,
      seq: 1,
      code: 'RATE_LIMITED',
      message: 'slow down',
      retryable: true,
    });
    expect(s.run).toBeNull();
    expect(s.messages.at(-1)).toEqual({ id: RUN, role: 'assistant', text: 'One moment…' });
    expect(s.runError).toBe('RATE_LIMITED');
    expect(s.notice).toBeNull();
  });

  it('says so when a run is cancelled', () => {
    const s = feed(sending(), done(0, 'cancelled'));
    expect(s.messages).toHaveLength(1);
    expect(s.notice).toBe('cancelled');
  });

  it('ignores events that arrive after the run ended, or when nothing is running', () => {
    const ended = feed(sending(), delta(0, 'a'), done(1));
    expect(feed(ended, delta(2, 'zzz'))).toBe(ended);
    const idle = chatReducer(initialChat(null), { type: 'loaded', messages: [] });
    expect(feed(idle, delta(0, 'zzz'))).toBe(idle);
  });

  it('takes the prompt back out of the thread when the send fails', () => {
    const s = chatReducer(sending('text'), { type: 'sendFailed', localId: 'local-1', code: 'BUSY' });
    expect(s.messages).toEqual([]);
    expect(s.run).toBeNull();
    expect(s.sendError).toBe('BUSY');
  });

  it('clears an old error when the next prompt goes out', () => {
    let s = chatReducer(sending(), { type: 'sendFailed', localId: 'local-1', code: 'BUSY' });
    s = chatReducer(s, { type: 'submit', localId: 'local-2', text: 'second' });
    expect(s.sendError).toBeNull();
  });
});

describe('chatReducer frame batches (P1.5-F1)', () => {
  it('applies a batch of events in one step, the same as one by one', () => {
    const events = [delta(1, 'b'), delta(0, 'a'), usage(2), delta(3, 'c')];
    const batched = chatReducer(sending(), { type: 'events', events });
    expect(batched.run?.text).toBe('abc');
    expect(batched).toEqual(feed(sending(), ...events));
  });

  it('names the run whose text is on screen, only once it has text', () => {
    let s = chatReducer(sending(), { type: 'events', events: [delta(0, ''), usage(1)] });
    expect(s.textRunId).toBeNull();
    s = chatReducer(s, { type: 'events', events: [delta(2, 'hey')] });
    expect(s.textRunId).toBe(RUN);
    s = feed(s, done(3));
    expect(s.textRunId).toBe(RUN);
  });

  it('names a run that ends in the same batch as its first text', () => {
    const s = chatReducer(sending(), { type: 'events', events: [delta(0, 'done'), done(1)] });
    expect(s.run).toBeNull();
    expect(s.textRunId).toBe(RUN);
  });

  it('names no run when it ends without text', () => {
    const s = chatReducer(sending(), { type: 'events', events: [usage(0), done(1)] });
    expect(s.textRunId).toBeNull();
  });
});
