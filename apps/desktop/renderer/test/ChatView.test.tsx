import { describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ChatView } from '../src/chat/ChatView';
import type { ThreadSummary } from '../src/bridge';
import { createMockBridge, SAMPLE_THREADS, type MockBridge } from '../src/mockBridge';
import en from '../src/i18n/en.json';

const lastArticle = () => screen.getAllByRole('article').at(-1) as HTMLElement;

const THREAD = SAMPLE_THREADS[1] as ThreadSummary;
const OTHER = SAMPLE_THREADS[2] as ThreadSummary;
const PROMPT = 'Hello, how are you?';

function bridgeWithHistory(): MockBridge {
  return createMockBridge({
    threads: SAMPLE_THREADS,
    messages: {
      [THREAD.id]: [
        { role: 'user', text: 'What is the plan?' },
        { role: 'assistant', text: 'We start with **Electron** on Windows.' },
      ],
    },
    reply: 'manual',
  });
}

const emit = (bridge: MockBridge, event: Record<string, unknown>, threadId = THREAD.id) =>
  act(() => bridge.emit({ threadId, event: { runId: 'run-1', ...event } }));

/** Let one animation frame run: streamed text is committed once per frame (P1.5-F1). */
const nextFrame = () => act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));

async function sendFromKeyboard(text = PROMPT) {
  const user = userEvent.setup();
  const box = screen.getByRole('textbox', { name: en.chatPromptLabel });
  await user.click(box);
  await user.keyboard(text);
  await user.keyboard('{Enter}');
  return { user, box };
}

async function openThread(bridge: MockBridge) {
  render(<ChatView bridge={bridge} threadId={THREAD.id} />);
  await screen.findByRole('list', { name: en.chatMessages });
}

describe('ChatView', () => {
  it('loads the thread and shows its messages in order', async () => {
    render(<ChatView bridge={bridgeWithHistory()} threadId={THREAD.id} />);
    expect(screen.getByRole('status')).toHaveTextContent(en.chatLoading);
    const log = await screen.findByRole('list', { name: en.chatMessages });
    const items = within(log).getAllByRole('article');
    expect(items.map((a) => a.getAttribute('aria-label'))).toEqual([en.chatPromptLabel, en.msgFromBot]);
    expect(items[1]).toHaveTextContent('We start with Electron on Windows.');
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(THREAD.title);
  });

  it('streams the reply into one growing message, then marks it finished', async () => {
    const bridge = bridgeWithHistory();
    await openThread(bridge);
    const { box } = await sendFromKeyboard();

    expect(box).toHaveValue('');
    expect(box).toHaveFocus();
    await waitFor(() => expect(bridge.sent).toEqual([{ threadId: THREAD.id, text: PROMPT }]));
    expect(screen.getByText(PROMPT)).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(en.runThinking);

    emit(bridge, { type: 'text_delta', seq: 0, text: 'Hello! ' });
    emit(bridge, { type: 'text_delta', seq: 1, text: 'I am a test engine.' });
    await nextFrame();
    expect(screen.getByRole('status')).toHaveTextContent(en.chatWriting);
    const streaming = lastArticle();
    expect(streaming).toHaveAttribute('aria-busy', 'true');
    expect(streaming).toHaveTextContent('Hello! I am a test engine.');

    emit(bridge, { type: 'usage', seq: 2, inputTokens: 12, outputTokens: 9 });
    emit(bridge, { type: 'result', seq: 3, status: 'completed' });
    const finished = lastArticle();
    expect(finished).toHaveAttribute('aria-busy', 'false');
    expect(finished).toHaveTextContent('Hello! I am a test engine.');
    expect(screen.getAllByRole('article')).toHaveLength(4);
    expect(screen.getByRole('status')).toHaveTextContent(en.chatReplyDone);
  });

  it('ignores run events for another thread and malformed ones', async () => {
    const bridge = bridgeWithHistory();
    await openThread(bridge);
    await sendFromKeyboard();
    emit(bridge, { type: 'text_delta', seq: 0, text: 'stranger' }, OTHER.id);
    act(() => bridge.emit({ threadId: THREAD.id, event: { type: 'text_delta', seq: 'x', text: 'broken' } }));
    expect(screen.queryByText('stranger')).not.toBeInTheDocument();
    expect(screen.queryByText('broken')).not.toBeInTheDocument();
    expect(screen.getAllByRole('article')).toHaveLength(3);
  });

  it('Shift+Enter adds a line instead of sending, and an empty prompt sends nothing', async () => {
    const bridge = bridgeWithHistory();
    await openThread(bridge);
    const user = userEvent.setup();
    const box = screen.getByRole('textbox', { name: en.chatPromptLabel });
    await user.click(box);
    await user.keyboard('   {Enter}');
    expect(bridge.sent).toEqual([]);
    await user.clear(box);
    await user.keyboard('one{Shift>}{Enter}{/Shift}two');
    expect(box).toHaveValue('one\ntwo');
    expect(bridge.sent).toEqual([]);
    await user.click(screen.getByRole('button', { name: en.chatSend }));
    await waitFor(() => expect(bridge.sent).toEqual([{ threadId: THREAD.id, text: 'one\ntwo' }]));
  });

  it('lets the prompt pick its own direction and tells how to send', () => {
    render(<ChatView bridge={bridgeWithHistory()} threadId={THREAD.id} />);
    const box = screen.getByRole('textbox', { name: en.chatPromptLabel });
    expect(box).toHaveAttribute('dir', 'auto');
    expect(box).toHaveAccessibleDescription(/Shift\+Enter/);
  });

  it('holds the next prompt while a reply is still running: it waits in the queue (P7-B1)', async () => {
    const bridge = bridgeWithHistory();
    await openThread(bridge);
    const { user } = await sendFromKeyboard();
    expect(screen.getByRole('button', { name: en.chatQueue })).toHaveAttribute('aria-disabled', 'true');
    await user.keyboard('second{Enter}');
    expect(bridge.sent).toHaveLength(1);
    const queue = await screen.findByTestId('chat-queue');
    expect(within(queue).getByText('second')).toBeInTheDocument();
    await user.click(within(queue).getByRole('button', { name: en.chatQueueRemoveOne.replace('{text}', 'second') }));
    await waitFor(() => expect(screen.queryByTestId('chat-queue')).not.toBeInTheDocument());
    await user.click(screen.getByRole('textbox', { name: en.chatPromptLabel }));
    await user.keyboard('third');
    emit(bridge, { type: 'result', seq: 0, status: 'completed' });
    expect(await screen.findByRole('button', { name: en.chatSend })).toHaveAttribute('aria-disabled', 'false');
    expect(bridge.sent).toHaveLength(1);
  });

  it('explains BUSY from main and gives the prompt back', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, fail: { 'thread.send': 'BUSY' }, reply: 'manual' });
    render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    await screen.findByText(en.chatEmptyTitle);
    const { box } = await sendFromKeyboard();
    expect(await screen.findByRole('alert')).toHaveTextContent(en.chatBusy);
    expect(box).toHaveValue(PROMPT);
    expect(screen.queryAllByRole('article')).toHaveLength(0);
  });

  it('keeps a partial reply and explains a failed run without the engine text', async () => {
    const bridge = bridgeWithHistory();
    await openThread(bridge);
    await sendFromKeyboard();
    emit(bridge, { type: 'text_delta', seq: 0, text: 'One moment…' });
    emit(bridge, { type: 'error', seq: 1, code: 'RATE_LIMITED', message: 'HTTP 429 from vendor', retryable: true });
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(new RegExp(en.runWhyRateLimited.replace(/\.$/, ''), 'i'));
    expect(alert).not.toHaveTextContent('429');
    expect(lastArticle()).toHaveTextContent('One moment…');
  });

  it('starts a new thread from the first prompt and reports it', async () => {
    const bridge = createMockBridge({ reply: 'manual' });
    const onThreadCreated = vi.fn();
    render(<ChatView bridge={bridge} threadId={null} onThreadCreated={onThreadCreated} />);
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(en.chatNew);
    await sendFromKeyboard();
    await waitFor(() => expect(onThreadCreated).toHaveBeenCalledTimes(1));
    const id = onThreadCreated.mock.calls[0]?.[0] as string;
    await waitFor(() => expect(bridge.sent).toEqual([{ threadId: id, text: PROMPT }]));
    emit(bridge, { type: 'text_delta', seq: 0, text: 'hey' }, id);
    await nextFrame();
    expect(lastArticle()).toHaveTextContent('hey');
  });

  it('shows a retry when the thread cannot be loaded', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, fail: { 'thread.get': 'INTERNAL' } });
    render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(en.chatLoadError);
    expect(within(alert).getByRole('button', { name: en.retry })).toBeInTheDocument();
  });

  it('explains that chat needs the app when there is no bridge', () => {
    render(<ChatView bridge={null} threadId={null} />);
    expect(screen.getByText(en.chatUnavailable)).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('stops listening for run events when it closes', () => {
    const bridge = bridgeWithHistory();
    const { unmount } = render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    expect(bridge.listenerCount()).toBeGreaterThan(0);
    unmount();
    expect(bridge.listenerCount()).toBe(0);
  });
});
