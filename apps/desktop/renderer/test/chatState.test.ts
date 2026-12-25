import { describe, expect, it } from 'vitest';
import { chatReducer, initialChat, runPhase, type ChatState, type RunEvent } from '../src/chat/chatState';

const RUN = 'run-1';
const delta = (seq: number, text: string, runId = RUN): RunEvent => ({ type: 'text_delta', runId, seq, text });
const usage = (seq: number): RunEvent => ({ type: 'usage', runId: RUN, seq, inputTokens: 12, outputTokens: 9 });
const done = (seq: number, status: 'completed' | 'cancelled' = 'completed', runId = RUN): RunEvent => ({
  type: 'result',
  runId,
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

  // A routine, the ask bar or the phone can write in the chat that is open here.
  describe('a run this chat did not start', () => {
    const open = () => chatReducer(initialChat('t1'), { type: 'loaded', messages: [{ id: 'm1', role: 'user', text: 'Before' }] });
    const asks = (seq: number, runId = 'run-9'): RunEvent => ({
      type: 'approval_request', runId, seq, approvalId: 'a1', toolCallId: 'c1', tool: 'shell', summary: 'pnpm build', risk: 'high',
    });

    it('is followed from its first event to its end', () => {
      let s = feed(open(), delta(0, 'From a ', 'run-9'), delta(1, 'routine.', 'run-9'));
      expect(s.run).toMatchObject({ runId: 'run-9', text: 'From a routine.', adopted: true });
      s = feed(s, asks(2));
      expect(runPhase(s)).toEqual({ kind: 'waiting' });
      expect(s.approvals).toMatchObject([{ approvalId: 'a1', status: 'pending' }]);
      s = feed(s, done(3, 'completed', 'run-9'));
      expect(s.run).toBeNull();
      expect(s.messages.at(-1)).toMatchObject({ id: 'run-9', text: 'From a routine.' });
    });

    it('shows the prompt that started it once main hands it over, and nothing twice', () => {
      const stored = [{ id: 'm1', role: 'user' as const, text: 'Before' }, { id: 'm2', role: 'user' as const, text: 'Daily check' }];
      const running = feed(open(), delta(0, 'Hi', 'run-9'));
      const synced = chatReducer(running, { type: 'adopted', runId: 'run-9', messages: stored });
      expect(synced.messages).toEqual(stored);
      expect(synced.run).toMatchObject({ promptId: 'm2', text: 'Hi' });
      // The answer came after the run had ended: the reply on screen stays.
      const ended = feed(running, done(1, 'completed', 'run-9'));
      expect(chatReducer(ended, { type: 'adopted', runId: 'run-9', messages: stored })).toBe(ended);
    });

    it('that ends before main handed over its prompt has the chat read again, and one that has it does not', () => {
      const stored = [{ id: 'm1', role: 'user' as const, text: 'Before' }, { id: 'm2', role: 'user' as const, text: 'Daily check' }];
      const running = feed(open(), delta(0, 'Hi', 'run-9'));
      expect(feed(running, done(1, 'completed', 'run-9')).missed).toBe(running.missed + 1);
      const synced = chatReducer(running, { type: 'adopted', runId: 'run-9', messages: stored });
      expect(feed(synced, done(1, 'completed', 'run-9')).missed).toBe(running.missed);
    });

    it('seen part way through is followed from there: its words say they go on, and its question comes', () => {
      let s = feed(open(), delta(4, ' half a word', 'run-9'), delta(5, 's', 'run-9'));
      expect(s.run).toMatchObject({ runId: 'run-9', text: '… half a words', partial: true });
      expect(s.activity).toMatchObject({ runId: 'run-9', outcome: null });
      s = feed(s, asks(6));
      expect(runPhase(s)).toEqual({ kind: 'waiting' });
      // The rest was read by main only, so the chat is read again when it ends.
      expect(feed(s, done(7, 'completed', 'run-9'))).toMatchObject({ run: null, missed: s.missed + 1 });
    });

    it('that asks as its first event here goes on from there', () => {
      let s = feed(open(), asks(5));
      expect(runPhase(s)).toEqual({ kind: 'waiting' });
      s = feed(s, delta(6, 'Done.', 'run-9'));
      expect(s.approvals).toMatchObject([{ status: 'expired' }]);
      expect(s.run?.text).toBe('Done.');
    });

    it('is on screen before it says anything, from what the sidebar knows of it', () => {
      const tool = { toolCallId: 'c7', name: 'Bash', input: { command: 'pnpm build' } };
      const s = chatReducer(open(), { type: 'follow', runId: 'run-9', botId: null, doing: 'tool', tool, at: 500 });
      expect(runPhase(s)).toEqual({ kind: 'tool', name: 'Bash' });
      expect(s.activity).toMatchObject({ runId: 'run-9', startedAt: 500, steps: [{ kind: 'tool', open: true }] });
      // The next event is taken whatever its number, and nothing is shown twice.
      const next = feed(s, { type: 'tool_call', runId: 'run-9', seq: 12, ...tool }, delta(13, 'Built.', 'run-9'));
      expect(next.run).toMatchObject({ text: 'Built.', tools: [{ toolCallId: 'c7', state: 'done' }] });
      // Read again from main once it is over, and never woken by what the sidebar still says.
      const over = feed(next, done(14, 'completed', 'run-9'));
      expect(over).toMatchObject({ run: null, missed: s.missed + 1 });
      expect(chatReducer(over, { type: 'follow', runId: 'run-9', botId: null, doing: 'writing', at: 500 })).toBe(over);
      const unseen = feed(open(), done(3, 'completed', 'run-9'));
      expect(chatReducer(unseen, { type: 'follow', runId: 'run-9', botId: null, doing: 'writing', at: 500 })).toBe(unseen);
    });

    it('that the sidebar no longer has is over here too, and the chat is read again', () => {
      const s = chatReducer(open(), { type: 'follow', runId: 'run-9', botId: null, doing: 'thinking', at: 500 });
      expect(chatReducer(s, { type: 'lost', runId: 'run-9' })).toMatchObject({ run: null, activity: null, missed: s.missed + 1 });
      expect(chatReducer(s, { type: 'lost', runId: 'run-1' })).toBe(s);
      // One of this chat's own ends with its own events.
      const own = sending();
      expect(chatReducer(own, { type: 'lost', runId: RUN })).toBe(own);
    });

    it('asks for the chat again when a run it never saw ends, or one ends before the chat was read', () => {
      const s = open();
      const ended = feed(s, delta(7, 'x', 'run-9'), done(8, 'completed', 'run-9'));
      expect(ended).toMatchObject({ run: null, missed: s.missed + 1 });
      const early = feed(initialChat('t1'), delta(0, 'Hi', 'run-9'), done(1, 'completed', 'run-9'));
      expect(early).toMatchObject({ load: 'loading', missed: 1 });
    });

    it('does not wake for what arrives after a run of its own ended', () => {
      const s = { ...feed(sending(), delta(0, 'a'), done(1)), threadId: 't1' };
      expect(feed(s, asks(2, RUN))).toBe(s);
    });

    it('is the queued message main had already started, when its events come before the answer', () => {
      const s = feed(open(), delta(0, 'On it', 'run-9'));
      const told = chatReducer(s, { type: 'queuedSent', localId: 'sent:run-9', text: 'Next one' });
      expect(told.waiting).toEqual([]);
      expect(told.messages.at(-1)).toMatchObject({ role: 'user', text: 'Next one' });
      expect(told.run).toMatchObject({ runId: 'run-9', text: 'On it', promptId: 'sent:run-9' });
      // Over before the answer: nothing is waited for, the chat is read again.
      const over = feed(s, done(1, 'completed', 'run-9'));
      const late = chatReducer(over, { type: 'queuedSent', localId: 'sent:run-9', text: 'Next one' });
      expect(late).toMatchObject({ run: null, missed: over.missed + 1 });
    });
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
