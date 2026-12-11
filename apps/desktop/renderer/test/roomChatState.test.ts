import { describe, expect, it } from 'vitest';
import { chatReducer, initialChat, type ChatState, type RunEvent } from '../src/chat/chatState';
import { activityView } from '../src/chat/activity';

/** P2-F2: one room message, members answering in turn; each reply keeps who wrote it. */
const ev = (runId: string, seq: number, botId: string | undefined, body: Record<string, unknown>) =>
  ({ runId, seq, ...(botId ? { botId } : {}), ...body }) as unknown as RunEvent;

function sendTo(route: string[]): ChatState {
  const s = chatReducer(initialChat('t1'), { type: 'loaded', messages: [] });
  return chatReducer(s, { type: 'submit', localId: 'p1', text: '@a @b hi', route, at: 0 });
}

describe('room turns in chatState', () => {
  it('starts on the first routed member and queues the rest', () => {
    const s = sendTo(['a', 'b']);
    expect(s.run?.botId).toBe('a');
    expect(s.queue).toEqual(['b']);
    expect(activityView(s)?.turn).toEqual({ botId: 'a', queued: ['b'] });
  });

  it('hands over after each result, labelling each reply with its bot', () => {
    let s = sendTo(['a', 'b']);
    s = chatReducer(s, { type: 'events', events: [ev('r1', 0, 'a', { type: 'text_delta', text: 'A says' }), ev('r1', 1, 'a', { type: 'result', status: 'completed' })] });
    expect(s.messages.at(-1)).toMatchObject({ id: 'r1', role: 'assistant', text: 'A says', botId: 'a' });
    expect(s.run).toMatchObject({ runId: null, botId: 'b' });
    expect(s.queue).toEqual([]);
    expect(s.notice).toBe('writing');
    expect(activityView(s)?.turn).toEqual({ botId: 'b', queued: [] });
    s = chatReducer(s, { type: 'events', events: [ev('r2', 0, 'b', { type: 'text_delta', text: 'B says' }), ev('r2', 1, 'b', { type: 'result', status: 'completed' })] });
    expect(s.messages.at(-1)).toMatchObject({ id: 'r2', text: 'B says', botId: 'b' });
    expect(s.run).toBeNull();
    expect(s.notice).toBe('done');
  });

  it('follows main when a queued member was skipped', () => {
    let s = sendTo(['a', 'b', 'c']);
    s = chatReducer(s, { type: 'event', event: ev('r1', 0, 'a', { type: 'result', status: 'completed' }) });
    s = chatReducer(s, { type: 'event', event: ev('r3', 0, 'c', { type: 'text_delta', text: 'C' }) });
    expect(s.run).toMatchObject({ runId: 'r3', botId: 'c' });
    expect(s.queue).toEqual([]);
  });

  it('a cancel stops the whole chain; a budget stop ends one member only', () => {
    let s = sendTo(['a', 'b']);
    s = chatReducer(s, { type: 'event', event: ev('r1', 0, 'a', { type: 'result', status: 'cancelled' }) });
    expect(s.run).toBeNull();
    expect(s.notice).toBe('cancelled');

    s = sendTo(['a', 'b']);
    const stop = { reason: 'budget', botId: 'a', capUsd: 1, spentUsd: 1.2 };
    s = chatReducer(s, { type: 'event', event: ev('r1', 0, 'a', { type: 'result', status: 'cancelled', stop }) });
    expect(s.budget).toMatchObject({ when: 'during', botId: 'a', capUsd: 1 });
    expect(s.run).toMatchObject({ botId: 'b' });
  });

  it('a room cap stop ends the whole message: no member after it starts', () => {
    let s = sendTo(['a', 'b', 'c']);
    const stop = { reason: 'cap', scope: 'room', scopeId: 'room-1', capUsd: 3, spentUsd: 3.1 };
    s = chatReducer(s, { type: 'event', event: ev('r1', 0, 'a', { type: 'text_delta', text: 'part' }) });
    s = chatReducer(s, { type: 'event', event: ev('r1', 1, 'a', { type: 'result', status: 'cancelled', stop }) });
    expect(s.messages.at(-1)).toMatchObject({ text: 'part', botId: 'a' });
    expect(s.run).toBeNull();
    expect(s.queue).toEqual([]);
    expect(s.chain).toBe(false);
    expect(s.notice).toBe('cap');
    expect(s.budget).toEqual({ when: 'during', capUsd: 3, spentUsd: 3.1, cap: { scope: 'room', scopeId: 'room-1' } });
  });

  it('a refused room message names the member at its budget, or the room at its cap', () => {
    let s = sendTo(['a', 'b']);
    s = chatReducer(s, { type: 'sendFailed', localId: 'p1', code: 'BOT_BUDGET_REACHED', budget: { capUsd: 1, spentUsd: 1, botId: 'b' } });
    expect(s.budget).toEqual({ when: 'before', capUsd: 1, spentUsd: 1, botId: 'b' });
    expect(s.queue).toEqual([]);
    s = sendTo(['a']);
    const cap = { scope: 'room', scopeId: 'room-1', capUsd: 2, spentUsd: 2 } as const;
    s = chatReducer(s, { type: 'sendFailed', localId: 'p1', code: 'ROOM_CAP_REACHED', cap });
    expect(s.budget).toEqual({ when: 'before', capUsd: 2, spentUsd: 2, cap: { scope: 'room', scopeId: 'room-1' } });
  });

  it('a late member run after the hand-over lapsed is still picked up', () => {
    let s = sendTo(['a', 'b']);
    s = chatReducer(s, { type: 'event', event: ev('r1', 0, 'a', { type: 'result', status: 'completed' }) });
    s = chatReducer(s, { type: 'handoffLapsed' });
    expect(s.run).toBeNull();
    s = chatReducer(s, { type: 'event', event: ev('r2', 0, 'b', { type: 'text_delta', text: 'late' }) });
    expect(s.run).toMatchObject({ runId: 'r2', botId: 'b', text: 'late' });
  });

  it('stored replies keep their botId', () => {
    const s = chatReducer(initialChat('t1'), {
      type: 'loaded',
      messages: [{ id: 'm1', role: 'assistant', text: 'x', botId: 'a' }],
    });
    expect(s.messages[0]?.botId).toBe('a');
  });

  it('a plain thread is unchanged: no route, no queue, events without botId', () => {
    let s = chatReducer(initialChat(null), { type: 'submit', localId: 'p', text: 'hi' });
    expect(s.queue).toEqual([]);
    s = chatReducer(s, { type: 'event', event: ev('r1', 0, undefined, { type: 'result', status: 'completed' }) });
    expect(s.run).toBeNull();
    s = chatReducer(s, { type: 'event', event: ev('r9', 0, undefined, { type: 'text_delta', text: 'stray' }) });
    expect(s.run).toBeNull();
  });
});
