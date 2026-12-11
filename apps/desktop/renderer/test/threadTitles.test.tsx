import { describe, expect, it } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '../src/i18n';
import { readThreadUpdated, type ThreadSummary } from '../src/bridge';
import { ChatView } from '../src/chat/ChatView';
import { createMockBridge, SAMPLE_THREADS } from '../src/mockBridge';
import { ThreadList } from '../src/ThreadList';

// thread.updated (P1.5-B6): main pushes a generated title; the rail and the chat header follow.

const THREAD = SAMPLE_THREADS[0] as ThreadSummary;
const OTHER = SAMPLE_THREADS[1] as ThreadSummary;

describe('readThreadUpdated', () => {
  it('accepts { threadId, title } and drops anything else', () => {
    expect(readThreadUpdated({ threadId: THREAD.id, title: 'خطة' })).toEqual({ threadId: THREAD.id, title: 'خطة' });
    expect(readThreadUpdated({ threadId: THREAD.id, title: '' })).toBeNull();
    expect(readThreadUpdated({ threadId: '', title: 'x' })).toBeNull();
    expect(readThreadUpdated({ threadId: THREAD.id })).toBeNull();
    expect(readThreadUpdated(null)).toBeNull();
    expect(readThreadUpdated({ threadId: THREAD.id, title: 'x'.repeat(201) })).toBeNull();
  });
});

describe('thread titles follow thread.updated', () => {
  it('renames the thread in the rail and tells the shell the new list', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS });
    const loads: (readonly ThreadSummary[])[] = [];
    render(
      <I18nProvider locale="ar">
        <ThreadList bridge={bridge} onLoaded={(threads) => loads.push(threads)} />
      </I18nProvider>,
    );
    const list = await screen.findByRole('list', { name: 'المحادثات' });
    // The list can paint before its listener is in; a push before that is not this test's case.
    await waitFor(() => expect(bridge.titleListenerCount()).toBe(1));
    act(() => bridge.renameThread(OTHER.id, 'Windows CI fix'));
    expect(await within(list).findByText('Windows CI fix')).toBeInTheDocument();
    expect(within(list).queryByText(OTHER.title)).not.toBeInTheDocument();
    await waitFor(() => expect(loads.at(-1)?.find((t) => t.id === OTHER.id)?.title).toBe('Windows CI fix'));
  });

  it('ignores a malformed push or one for a thread the rail does not have', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS });
    render(
      <I18nProvider locale="ar">
        <ThreadList bridge={bridge} />
      </I18nProvider>,
    );
    const list = await screen.findByRole('list', { name: 'المحادثات' });
    act(() => bridge.emitThreadUpdated({ threadId: OTHER.id, title: '' }));
    act(() => bridge.emitThreadUpdated({ threadId: crypto.randomUUID(), title: 'غريب' }));
    expect(within(list).getByText(OTHER.title)).toBeInTheDocument();
    expect(within(list).queryByText('غريب')).not.toBeInTheDocument();
  });

  it('stops listening when the rail closes', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS });
    const { unmount } = render(
      <I18nProvider locale="ar">
        <ThreadList bridge={bridge} />
      </I18nProvider>,
    );
    await screen.findByRole('list', { name: 'المحادثات' });
    expect(bridge.titleListenerCount()).toBe(1);
    unmount();
    expect(bridge.titleListenerCount()).toBe(0);
  });

  it('updates the open chat header for its own thread only', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' });
    render(<ChatView bridge={bridge} threadId={THREAD.id} title={THREAD.title} />);
    const heading = screen.getByRole('heading', { level: 2 });
    await waitFor(() => expect(screen.getByRole('status')).not.toHaveTextContent('نجيب'));
    act(() => bridge.renameThread(OTHER.id, 'Another'));
    expect(heading).toHaveTextContent(THREAD.title);
    act(() => bridge.renameThread(THREAD.id, 'Launch plan v1'));
    expect(heading).toHaveTextContent('Launch plan v1');
  });

  it('updates the header of a chat started here once main names its new thread', async () => {
    const bridge = createMockBridge({ threads: [], reply: 'manual' });
    render(<ChatView bridge={bridge} threadId={null} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('textbox', { name: 'رسالتك' }));
    await user.keyboard('خطة الإطلاق؟{Enter}');
    await waitFor(() => expect(bridge.sent).toHaveLength(1));
    const id = bridge.sent[0]?.threadId as string;
    act(() => bridge.renameThread(id, 'خطة الإطلاق'));
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('خطة الإطلاق');
  });
});
