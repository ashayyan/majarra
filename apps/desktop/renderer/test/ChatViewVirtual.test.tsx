import { describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ChatView } from '../src/chat/ChatView';
import type { ThreadSummary } from '../src/bridge';
import { createMockBridge, SAMPLE_THREADS, type MockStoredTool } from '../src/mockBridge';
import en from '../src/i18n/en.json';

// P1.5-F2: a long thread mounts only the rows near the viewport, history comes in bounded pages,
// and a stored tool row fetches its input only when opened, once.

const THREAD = SAMPLE_THREADS[0] as ThreadSummary;

function longThread(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    role: i % 2 ? ('assistant' as const) : ('user' as const),
    text: `message ${i}`,
  }));
}

const rowsIn = (log: HTMLElement) => log.querySelectorAll(':scope > li.chat-row');

describe('ChatView virtualized log (P1.5-F2)', () => {
  it('renders at most 60 message rows for a 2,000-message thread', async () => {
    // The mock answers the whole thread when asked without a page, so this checks the window,
    // not the page size: every one of the 2,000 messages is in state.
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, messages: { [THREAD.id]: longThread(2000) } });
    const unpaged = {
      ...bridge,
      invoke: (c: Parameters<typeof bridge.invoke>[0], p: Record<string, unknown>) =>
        bridge.invoke(c, (c === 'thread.get' ? { threadId: p.threadId } : p) as never),
    } as typeof bridge;
    render(<ChatView bridge={unpaged} threadId={THREAD.id} />);
    const log = await screen.findByRole('list', { name: en.chatMessages });
    await waitFor(() => expect(log).toHaveTextContent('message 1999'));
    expect(rowsIn(log).length).toBeGreaterThan(0);
    expect(rowsIn(log).length).toBeLessThanOrEqual(60);
    expect(log.querySelectorAll('.msg').length).toBeLessThanOrEqual(60);
    // Screen readers still hear where a row sits in the whole thread.
    const last = Array.from(rowsIn(log)).at(-1) as HTMLElement;
    expect(last).toHaveAttribute('aria-setsize', '2000');
    expect(last).toHaveAttribute('aria-posinset', '2000');
  });

  it('opens on the newest page and asks for the older one when scrolled to the top', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, messages: { [THREAD.id]: longThread(250) } });
    const calls: unknown[] = [];
    const spy = {
      ...bridge,
      invoke: (c: Parameters<typeof bridge.invoke>[0], p: never) => {
        if (c === 'thread.get' && (p as { limit?: number }).limit !== 1) calls.push(p);
        return bridge.invoke(c, p);
      },
    } as typeof bridge;
    render(<ChatView bridge={spy} threadId={THREAD.id} />);
    const log = await screen.findByRole('list', { name: en.chatMessages });
    await waitFor(() => expect(log).toHaveTextContent('message 249'));
    expect(calls[0]).toEqual({ threadId: THREAD.id, limit: 100 });
    // Scrolled to the very top: the page before the oldest loaded message comes in front.
    await act(async () => {
      log.scrollTop = 0;
      fireEvent.scroll(log);
    });
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1]).toEqual({ threadId: THREAD.id, limit: 100, before: `${THREAD.id}-m150` });
    await waitFor(() => expect(Array.from(rowsIn(log)).at(-1)).toHaveAttribute('aria-setsize', '200'));
    // The last page holds the rest; then there is nothing older to ask for.
    await act(async () => {
      fireEvent.scroll(log);
    });
    await waitFor(() => expect(Array.from(rowsIn(log)).at(-1)).toHaveAttribute('aria-setsize', '250'));
    expect(calls[2]).toEqual({ threadId: THREAD.id, limit: 100, before: `${THREAD.id}-m50` });
    await act(async () => {
      fireEvent.scroll(log);
    });
    expect(calls).toHaveLength(3);
  });

  it('fetches a stored tool row’s input when it is opened, and only once', async () => {
    const tools: MockStoredTool[] = [{ name: 'Bash', input: { command: 'pnpm test', cwd: 'apps' }, status: 'done' }];
    const bridge = createMockBridge({
      threads: SAMPLE_THREADS,
      messages: { [THREAD.id]: [{ role: 'user', text: 'run tests' }, { role: 'assistant', text: 'passed', tools }] },
    });
    const user = userEvent.setup();
    render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    const toggle = await screen.findByRole('button', { name: /Ran a command/ });
    expect(toggle).toHaveTextContent('pnpm test');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(bridge.toolGets).toEqual([]);
    expect(document.querySelector('.tool-detail pre')).toBeNull();

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const panel = document.getElementById(toggle.getAttribute('aria-controls') as string) as HTMLElement;
    await waitFor(() => expect(within(panel).getByText(/"cwd": "apps"/)).toBeInTheDocument());
    expect(bridge.toolGets).toHaveLength(1);

    await user.click(toggle);
    await user.click(toggle);
    expect(within(panel).getByText(/"cwd": "apps"/)).toBeInTheDocument();
    expect(bridge.toolGets).toHaveLength(1);
  });

  it('offers a jump to the latest message once the person scrolls up, and follows again after it', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, messages: { [THREAD.id]: longThread(40) } });
    const user = userEvent.setup();
    render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    const log = await screen.findByRole('list', { name: en.chatMessages });
    await waitFor(() => expect(log).toHaveTextContent('message 39'));
    expect(screen.queryByRole('button', { name: en.chatJumpLatest })).toBeNull();
    Object.defineProperty(log, 'scrollHeight', { configurable: true, value: 5000 });
    Object.defineProperty(log, 'clientHeight', { configurable: true, value: 400 });
    await act(async () => {
      log.scrollTop = 1000;
      fireEvent.scroll(log);
    });
    const jump = await screen.findByRole('button', { name: en.chatJumpLatest });
    await user.click(jump);
    expect(log.scrollTop).toBe(5000);
    expect(screen.queryByRole('button', { name: en.chatJumpLatest })).toBeNull();
    expect(screen.getByRole('textbox', { name: en.chatPromptLabel })).toHaveFocus();
  });

  it('does not snap back to the end when something scrolls the log up before its scroll event', async () => {
    const tools: MockStoredTool[] = [{ name: 'Bash', input: { command: 'dir' }, status: 'done' }];
    const bridge = createMockBridge({
      threads: SAMPLE_THREADS,
      messages: { [THREAD.id]: [...longThread(30), { role: 'assistant', text: 'with a tool', tools }, ...longThread(9)] },
    });
    const view = render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    const log = await screen.findByRole('list', { name: en.chatMessages });
    Object.defineProperty(log, 'scrollHeight', { configurable: true, value: 5000 });
    Object.defineProperty(log, 'clientHeight', { configurable: true, value: 400 });
    const toggle = await screen.findByRole('button', { name: /Ran a command/ });
    // Any commit while pinned keeps the log at its end.
    view.rerender(<ChatView bridge={bridge} threadId={THREAD.id} title="t" />);
    expect(log.scrollTop).toBe(5000);
    // Focus scrolls the row into view (no scroll event yet) and commits: the log stays put.
    log.scrollTop = 3000;
    await act(async () => {
      toggle.focus();
    });
    expect(log.scrollTop).toBe(3000);
  });
});
