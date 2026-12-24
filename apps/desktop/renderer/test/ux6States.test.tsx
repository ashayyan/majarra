import { describe, expect, it } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ChatView } from '../src/chat/ChatView';
import type { ThreadSummary } from '../src/bridge';
import { createMockBridge, SAMPLE_THREADS, type MockBridge } from '../src/mockBridge';
import { ReducedMotionProvider } from '../src/motion/reducedMotion';
import { ThreadList } from '../src/ThreadList';
import { readSrc } from './helpers';

// UX-6: empty, loading and error states in Suhail's voice (docs/UX.md §4).

const THREAD = SAMPLE_THREADS[0] as ThreadSummary;

const COPY = {
  empty: 'Nothing here yet. Write the first message below.',
  starters: 'Or start from one of these',
  box: 'Your message',
  loading: 'Loading messages…',
  loadError: "I couldn't open this conversation.",
  retry: 'Try again',
  runFailed: 'The bot stopped: the connection dropped.',
  kept: 'What the bot wrote before it stopped is kept above.',
  threadsEmpty: 'No conversations yet. Your first message starts one.',
  threadsError: "I couldn't load your conversations.",
} as const;

describe('chat empty state', () => {
  it('greets with the bot it is with, one line and three starters', async () => {
    const bridge = createMockBridge({ reply: 'manual' });
    const { container } = render(<ChatView bridge={bridge} threadId={null} avatar="violet" />);
    expect(screen.getByRole('heading', { level: 3, name: COPY.empty })).toBeInTheDocument();
    expect(container.querySelector('.chat-empty .planet[data-color="violet"]')).not.toBeNull();
    const starters = screen.getByRole('group', { name: COPY.starters });
    expect(within(starters).getAllByRole('button')).toHaveLength(3);
  });

  it('fills the composer from a starter without sending it', async () => {
    const bridge = createMockBridge({ reply: 'manual' });
    render(<ChatView bridge={bridge} threadId={null} />);
    const user = userEvent.setup();
    const starter = within(screen.getByRole('group', { name: COPY.starters })).getAllByRole('button')[1] as HTMLElement;
    await user.click(starter);
    const box = screen.getByRole('textbox', { name: COPY.box });
    expect(box).toHaveValue(starter.textContent);
    expect(box).toHaveFocus();
    expect(bridge.sent).toEqual([]);
  });
});

describe('chat loading state', () => {
  it('shows stepped skeleton rows, says it is loading, and has no spinner', () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS });
    const { container } = render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    expect(screen.getByRole('status')).toHaveTextContent(COPY.loading);
    const skeleton = container.querySelector('.skeleton');
    expect(skeleton).toHaveAttribute('aria-hidden', 'true');
    expect(skeleton?.querySelectorAll('.skeleton-bar').length).toBeGreaterThanOrEqual(3);
    expect(container.querySelector('[class*="spinner"], [class*="spin"]')).toBeNull();
  });
});

describe('chat error states', () => {
  it('explains a thread that would not load and retries it', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, fail: { 'thread.get': 'INTERNAL' } });
    render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(COPY.loadError);
    expect(alert.querySelector('.suhail-note-mark')).not.toBeNull();
    expect(within(alert).getByRole('button', { name: COPY.retry })).toBeInTheDocument();
  });

  it('keeps the partial reply of a failed run and explains it without engine text', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' });
    render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    const user = userEvent.setup();
    const box = await screen.findByRole('textbox', { name: COPY.box });
    await waitFor(() => expect(screen.getByRole('status')).not.toHaveTextContent(COPY.loading));
    await user.click(box);
    await user.keyboard('go{Enter}');
    await waitFor(() => expect(bridge.sent).toHaveLength(1));
    const emit = (event: Record<string, unknown>) =>
      act(() => (bridge as MockBridge).emit({ threadId: THREAD.id, event: { runId: 'r', ...event } }));
    emit({ type: 'text_delta', seq: 0, text: 'partial answer' });
    emit({ type: 'error', seq: 1, code: 'NETWORK', message: 'ECONNRESET socket hang up', retryable: true });
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(COPY.runFailed);
    expect(alert).toHaveTextContent(COPY.kept);
    expect(alert).not.toHaveTextContent('ECONNRESET');
    expect(screen.getAllByRole('article').at(-1)).toHaveTextContent('partial answer');
  });
});

describe('thread list states', () => {
  it('shows skeleton rows while loading', () => {
    const { container } = render(<ThreadList bridge={createMockBridge()} />);
    expect(container.querySelector('.skeleton')).toHaveAttribute('aria-hidden', 'true');
  });

  it('says what to do when there are no conversations', async () => {
    render(<ThreadList bridge={createMockBridge()} />);
    expect(await screen.findByText(COPY.threadsEmpty)).toBeInTheDocument();
  });

  it('explains a list that would not load', async () => {
    render(<ThreadList bridge={createMockBridge({ fail: { 'thread.list': 'INTERNAL' } })} />);
    expect(await screen.findByRole('alert')).toHaveTextContent(COPY.threadsError);
  });
});

describe('skeleton motion', () => {
  it('breathes with opacity alone', () => {
    const css = readSrc('src/styles/states.css');
    const rule = css.match(/\.skeleton-bar\s*\{[^}]*\}/)?.[0] ?? '';
    expect(rule).toMatch(/animation:\s*skeleton-step [\d.]+s var\(--ease-in-out\) infinite/);
    const frames = css.match(/@keyframes skeleton-step\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';
    expect(new Set([...frames.matchAll(/([a-z-]+):/g)].map((m) => m[1]))).toEqual(new Set(['opacity']));
  });

  it('holds still under the in-app reduce motion setting', () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS });
    const { container } = render(
      <ReducedMotionProvider reduced>
        <ChatView bridge={bridge} threadId={THREAD.id} />
      </ReducedMotionProvider>,
    );
    expect(container.querySelector('.skeleton')).toHaveAttribute('data-motion', 'still');
  });
});
