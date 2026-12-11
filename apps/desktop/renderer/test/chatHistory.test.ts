import { describe, expect, it } from 'vitest';
import { chatReducer, initialChat, type ChatMessage } from '../src/chat/chatState';

// P1.5-F2: a thread opens on its newest page; older pages are put in front as the person scrolls up.

const msgs = (from: number, to: number): ChatMessage[] =>
  Array.from({ length: to - from }, (_, i) => ({ id: `m${from + i}`, role: 'user' as const, text: `t${from + i}` }));

describe('chat history pages', () => {
  it('keeps whether older messages exist from the first page', () => {
    const s = chatReducer(initialChat('t1'), { type: 'loaded', messages: msgs(100, 200), hasMore: true });
    expect(s.history).toEqual({ hasMore: true, loading: false, failed: false });
    const none = chatReducer(initialChat('t1'), { type: 'loaded', messages: msgs(0, 5) });
    expect(none.history.hasMore).toBe(false);
  });

  it('puts an older page in front and keeps the newest order', () => {
    let s = chatReducer(initialChat('t1'), { type: 'loaded', messages: msgs(100, 200), hasMore: true });
    s = chatReducer(s, { type: 'olderLoading' });
    expect(s.history.loading).toBe(true);
    s = chatReducer(s, { type: 'olderLoaded', messages: msgs(0, 101), hasMore: false });
    expect(s.messages.map((m) => m.id)).toEqual(msgs(0, 200).map((m) => m.id));
    expect(s.history).toEqual({ hasMore: false, loading: false, failed: false });
  });

  it('marks a failed page so the view can offer a retry, and clears it on the next try', () => {
    let s = chatReducer(initialChat('t1'), { type: 'loaded', messages: msgs(100, 200), hasMore: true });
    s = chatReducer(chatReducer(s, { type: 'olderLoading' }), { type: 'olderFailed' });
    expect(s.history).toEqual({ hasMore: true, loading: false, failed: true });
    s = chatReducer(s, { type: 'olderLoading' });
    expect(s.history).toEqual({ hasMore: true, loading: true, failed: false });
  });
});
