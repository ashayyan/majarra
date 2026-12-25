import { describe, expect, it } from 'vitest';
import { chatReducer, initialChat, type ChatState, type RunEvent } from '../src/chat/chatState';

/** P7-B1 part two: messages written during a run wait, and the next one shows as soon as main sends it. */

const delta = (runId: string, seq: number, text: string): RunEvent => ({ type: 'text_delta', runId, seq, text });
const done = (runId: string, seq: number, status: 'completed' | 'cancelled' = 'completed'): RunEvent => ({
  type: 'result',
  runId,
  seq,
  status,
});
const failed = (runId: string, seq: number): RunEvent => ({ type: 'error', runId, seq, code: 'ENGINE_CRASHED', message: 'x', retryable: false });

const feed = (s: ChatState, ...events: RunEvent[]) => events.reduce((acc, event) => chatReducer(acc, { type: 'event', event }), s);

function runningWithTwoWaiting(): ChatState {
  let s = chatReducer(initialChat('t-1'), { type: 'loaded', messages: [] });
  s = chatReducer(s, { type: 'submit', localId: 'local-1', text: 'first' });
  s = feed(s, delta('run-1', 0, 'answer'));
  return chatReducer(s, {
    type: 'waiting',
    waiting: [
      { id: 'q1', text: 'second' },
      { id: 'q2', text: 'third' },
    ],
  });
}

describe('composer queue (P7-B1)', () => {
  it('starts the next waiting message when the run ends done, and follows its run', () => {
    let s = feed(runningWithTwoWaiting(), done('run-1', 1));
    expect(s.messages.map((m) => m.id)).toEqual(['local-1', 'run-1', 'queued:q1']);
    expect(s.messages.at(-1)).toMatchObject({ role: 'user', text: 'second' });
    expect(s.run).toMatchObject({ runId: null, promptId: 'queued:q1' });
    expect(s.notice).toBe('writing');
    expect(s.waiting).toEqual([{ id: 'q2', text: 'third' }]);

    s = feed(s, delta('run-2', 0, 'second answer'), done('run-2', 1));
    expect(s.messages.map((m) => m.id)).toEqual(['local-1', 'run-1', 'queued:q1', 'run-2', 'queued:q2']);
    expect(s.messages.at(-2)).toMatchObject({ role: 'assistant', text: 'second answer' });
    expect(s.run).toMatchObject({ promptId: 'queued:q2' });
    expect(s.waiting).toEqual([]);
  });

  it('holds the queue after an error or a stop', () => {
    const errored = feed(runningWithTwoWaiting(), failed('run-1', 1));
    expect(errored.run).toBeNull();
    expect(errored.waiting).toHaveLength(2);

    const stopped = feed(runningWithTwoWaiting(), done('run-1', 1, 'cancelled'));
    expect(stopped.run).toBeNull();
    expect(stopped.notice).toBe('cancelled');
    expect(stopped.waiting).toHaveLength(2);
  });

  it('leaves a held message where it is when the run ends, and shows the one main sends', () => {
    const held = { id: 'held:q0', text: 'from the copy', held: true } as const;
    let s = chatReducer(runningWithTwoWaiting(), { type: 'waiting', waiting: [held, { id: 'q1', text: 'second' }] });
    s = feed(s, done('run-1', 1));
    expect(s.run).toMatchObject({ promptId: 'queued:q1' });
    expect(s.waiting).toEqual([held]);
    s = feed(s, delta('run-2', 0, 'answer'), done('run-2', 1));
    expect(s.run).toBeNull();
    expect(s.waiting).toEqual([held]);
  });

  it('does not show a message twice when main lists it after it went out', () => {
    let s = feed(runningWithTwoWaiting(), done('run-1', 1));
    s = chatReducer(s, {
      type: 'waiting',
      waiting: [
        { id: 'q1', text: 'second' },
        { id: 'q2', text: 'third' },
      ],
    });
    expect(s.waiting).toEqual([{ id: 'q2', text: 'third' }]);
  });

  it('puts the message back when main did not send it', () => {
    let s = feed(runningWithTwoWaiting(), done('run-1', 1));
    s = chatReducer(s, {
      type: 'queueLapsed',
      waiting: [
        { id: 'q1', text: 'second' },
        { id: 'q2', text: 'third' },
      ],
    });
    expect(s.run).toBeNull();
    expect(s.messages.map((m) => m.id)).toEqual(['local-1', 'run-1']);
    expect(s.waiting.map((w) => w.id)).toEqual(['q1', 'q2']);
    // A lapse for a run that already started changes nothing.
    const started = feed(feed(runningWithTwoWaiting(), done('run-1', 1)), delta('run-2', 0, 'b'));
    expect(chatReducer(started, { type: 'queueLapsed', waiting: [] })).toBe(started);
  });

  it('shows a message main sent at once, now or after the run on screen ends', () => {
    let idle = chatReducer(initialChat('t-1'), { type: 'loaded', messages: [] });
    idle = chatReducer(idle, { type: 'queuedSent', localId: 'sent:run-9', text: 'now' });
    expect(idle.messages).toEqual([{ id: 'sent:run-9', role: 'user', text: 'now' }]);
    expect(idle.run).toMatchObject({ runId: null, promptId: 'sent:run-9' });

    // The run on screen has not ended here yet; main's has. Even an error before it lets it show.
    let s = chatReducer(runningWithTwoWaiting(), { type: 'queuedSent', localId: 'sent:run-9', text: 'now' });
    s = chatReducer(s, { type: 'waiting', waiting: [] });
    expect(s.waiting).toEqual([{ id: 'sent:run-9', text: 'now' }]);
    s = feed(s, failed('run-1', 1));
    expect(s.run).toMatchObject({ promptId: 'sent:run-9' });
    expect(s.messages.at(-1)).toMatchObject({ id: 'sent:run-9', text: 'now' });
    expect(s.waiting).toEqual([]);
  });
});

describe('edit from here and the queue (P7-B1)', () => {
  it('a held queue stays with the source chat: the fork starts without it and a refusal brings it back', () => {
    // A stop holds the two waiting messages for the person.
    const held = feed(runningWithTwoWaiting(), done('run-1', 1, 'cancelled'));
    expect(held.run).toBeNull();
    expect(held.waiting.map((w) => w.id)).toEqual(['q1', 'q2']);

    const forked = chatReducer(held, { type: 'forkStart', editedId: 'local-1', localId: 'local-2', text: 'first, edited' });
    expect(forked.waiting).toEqual([]);
    expect(forked.messages.map((m) => m.id)).toEqual(['local-2']);

    const back = chatReducer(forked, {
      type: 'forkFailed',
      messages: held.messages,
      approvals: held.approvals,
      waiting: held.waiting,
      history: held.history,
      code: 'NOT_FOUND',
    });
    expect(back.waiting).toEqual(held.waiting);
    expect(back.messages).toEqual(held.messages);
    expect(back.run).toBeNull();
    expect(back.sendError).toBe('NOT_FOUND');
  });
});
