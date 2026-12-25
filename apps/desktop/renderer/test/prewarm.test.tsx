import { describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ThreadSummary } from '../src/bridge';
import { ChatView } from '../src/chat/ChatView';
import { createPrewarmer, PREWARM_WINDOW_MS } from '../src/chat/prewarm';
import { createMockBridge, SAMPLE_THREADS } from '../src/mockBridge';

// P1.5-B4 wiring: engine.prewarm when a thread opens and when the person starts typing.

const THREAD = SAMPLE_THREADS[0] as ThreadSummary;

describe('createPrewarmer', () => {
  it('warms a thread at most once per window, each thread on its own', () => {
    let now = 1_000;
    const send = vi.fn(async () => ({ ok: true }));
    const warm = createPrewarmer(send, () => now);
    expect(warm('a')).toBe(true);
    expect(warm('a')).toBe(false);
    expect(warm('b')).toBe(true);
    now += PREWARM_WINDOW_MS - 1;
    expect(warm('a')).toBe(false);
    now += 1;
    expect(warm('a')).toBe(true);
    expect(send.mock.calls).toEqual([['a'], ['b'], ['a']]);
  });

  it('swallows a rejected or thrown call', async () => {
    const warm = createPrewarmer(() => Promise.reject(new Error('gone')));
    expect(warm('a')).toBe(true);
    const throwing = createPrewarmer(() => {
      throw new Error('boom');
    });
    expect(throwing('b')).toBe(true);
    await Promise.resolve();
  });
});

describe('ChatView prewarm', () => {
  it('warms the thread it opens, once, after it has loaded', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' });
    render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    await waitFor(() => expect(bridge.prewarmed).toEqual([THREAD.id]));
    // Typing right after opening stays inside the window: no second call.
    const user = userEvent.setup();
    await user.click(screen.getByRole('textbox', { name: 'Your message' }));
    await user.keyboard('hey');
    await new Promise((r) => setTimeout(r, 500));
    expect(bridge.prewarmed).toEqual([THREAD.id]);
  });

  it('warms on typing, never while the thread has a running turn, and not for a chat with no thread yet', async () => {
    const bridge = createMockBridge({ threads: [], reply: 'manual' });
    render(<ChatView bridge={bridge} threadId={null} />);
    const user = userEvent.setup();
    const box = screen.getByRole('textbox', { name: 'Your message' });
    await user.click(box);
    await user.keyboard('first');
    await new Promise((r) => setTimeout(r, 500));
    expect(bridge.prewarmed).toEqual([]);

    await user.keyboard('{Enter}');
    await waitFor(() => expect(bridge.sent).toHaveLength(1));
    const id = bridge.sent[0]?.threadId as string;
    // The run is live: typing the next prompt warms nothing.
    await user.keyboard('second');
    await new Promise((r) => setTimeout(r, 500));
    expect(bridge.prewarmed).toEqual([]);

    act(() => {
      bridge.emit({ threadId: id, event: { runId: 'r1', seq: 0, type: 'text_delta', text: 'done' } });
      bridge.emit({ threadId: id, event: { runId: 'r1', seq: 1, type: 'result', status: 'completed' } });
    });
    await user.keyboard('!');
    await waitFor(() => expect(bridge.prewarmed).toEqual([id]));
  });

  it('says nothing when main refuses the prewarm', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual', fail: { 'engine.prewarm': 'INTERNAL' } });
    render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    await waitFor(() => expect(screen.getByRole('status')).not.toHaveTextContent('Loading'));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
