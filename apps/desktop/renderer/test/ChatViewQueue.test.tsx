import { describe, expect, it } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ChatView } from '../src/chat/ChatView';
import type { ThreadSummary } from '../src/bridge';
import { createMockBridge, SAMPLE_THREADS, type MockBridge } from '../src/mockBridge';
import en from '../src/i18n/en.json';

/** P7-B1 part two: the composer queues messages written while the bot answers. */

const THREAD = SAMPLE_THREADS[0] as ThreadSummary;

const emit = (bridge: MockBridge, runId: string, event: Record<string, unknown>) =>
  bridge.emit({ threadId: THREAD.id, event: { runId, ...event } });

const nextFrame = () => act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));

async function write(text: string) {
  const user = userEvent.setup();
  await user.click(screen.getByRole('textbox', { name: en.chatPromptLabel }));
  await user.keyboard(`${text}{Enter}`);
}

async function startRun() {
  const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' });
  render(<ChatView bridge={bridge} threadId={THREAD.id} />);
  await screen.findByText(en.chatEmptyTitle);
  await write('first question');
  await waitFor(() => expect(bridge.sent).toHaveLength(1));
  act(() => emit(bridge, 'run-1', { type: 'text_delta', seq: 0, text: 'Writing' }));
  await nextFrame();
  return bridge;
}

describe('ChatView queue (P7-B1)', () => {
  it('queues a message during a run and shows it going out once the run ends', async () => {
    const bridge = await startRun();
    expect(screen.getByRole('button', { name: en.chatQueue })).toBeInTheDocument();

    await write('second question');
    const queue = await screen.findByTestId('chat-queue');
    expect(within(queue).getByText('second question')).toBeInTheDocument();
    expect(bridge.sent).toHaveLength(1);
    expect(screen.getByRole('textbox', { name: en.chatPromptLabel })).toHaveValue('');

    // Main sends the waiting message as the run ends done; its run streams into this view.
    act(() => emit(bridge, 'run-1', { type: 'result', seq: 1, status: 'completed' }));
    await nextFrame();
    expect(screen.queryByTestId('chat-queue')).not.toBeInTheDocument();
    act(() => {
      emit(bridge, 'run-2', { type: 'text_delta', seq: 0, text: 'the second answer' });
      emit(bridge, 'run-2', { type: 'result', seq: 1, status: 'completed' });
    });
    await nextFrame();
    const articles = screen.getAllByRole('article');
    expect(articles.at(-1)).toHaveTextContent('the second answer');
    expect(screen.getByText('second question')).toBeInTheDocument();
  });

  it('removes a waiting message', async () => {
    await startRun();
    await write('do not send this');
    const queue = await screen.findByTestId('chat-queue');
    await userEvent.setup().click(within(queue).getByRole('button', { name: en.chatQueueRemoveOne.replace('{text}', 'do not send this') }));
    await waitFor(() => expect(screen.queryByTestId('chat-queue')).not.toBeInTheDocument());
  });

  it('holds the queue after a stop, and sends the next one on request', async () => {
    const bridge = await startRun();
    await write('after the stop');
    await screen.findByTestId('chat-queue');
    act(() => emit(bridge, 'run-1', { type: 'result', seq: 1, status: 'cancelled' }));
    await nextFrame();
    const queue = screen.getByTestId('chat-queue');
    expect(within(queue).getByText(en.chatQueueHeld)).toBeInTheDocument();

    await userEvent.setup().click(within(queue).getByRole('button', { name: en.chatQueueSendNext }));
    await waitFor(() => expect(screen.queryByTestId('chat-queue')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: en.chatQueue })).toBeInTheDocument();
    act(() => emit(bridge, 'mock-queue-run-2', { type: 'text_delta', seq: 0, text: 'reply after the stop' }));
    await nextFrame();
    expect(screen.getAllByRole('article').at(-1)).toHaveTextContent('reply after the stop');
  });

  it('says why a message from the copy that was opened does not go out by itself', async () => {
    const mock = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' });
    const held = { id: 'held:q1', text: 'send the invoice', createdAt: '2026-12-24T10:00:00.000Z', held: true };
    const invoke: typeof mock.invoke = (channel, payload) =>
      channel === 'thread.queue.list' ? Promise.resolve({ ok: true, data: { queued: [held] } }) : mock.invoke(channel, payload);
    render(<ChatView bridge={{ ...mock, invoke }} threadId={THREAD.id} />);
    const queue = await screen.findByTestId('chat-queue');
    expect(within(queue).getByText('send the invoice')).toBeInTheDocument();
    expect(within(queue).getByText(en.chatQueueFromCopy)).toBeInTheDocument();
    expect(within(queue).queryByText(en.chatQueueHeld)).not.toBeInTheDocument();
    expect(within(queue).getByRole('button', { name: en.chatQueueSendNext })).toBeInTheDocument();
  });

  it.each([['needs_you', en.chatQueueNeedsYou], ['cap', en.chatQueueCap], ['failed', en.chatQueueRefused]])('says why a message whose turn it was did not go: %s', async (refused, words) => {
    const mock = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' });
    const waits = { id: 'q1', text: 'send the invoice', createdAt: '2026-12-24T10:00:00.000Z', refused };
    const invoke: typeof mock.invoke = (channel, payload) =>
      channel === 'thread.queue.list' ? Promise.resolve({ ok: true, data: { queued: [waits] } }) : mock.invoke(channel, payload);
    render(<ChatView bridge={{ ...mock, invoke }} threadId={THREAD.id} />);
    const queue = await screen.findByTestId('chat-queue');
    expect(within(queue).getByText(words)).toBeInTheDocument();
    expect(within(queue).queryByText(en.chatQueueHeld)).not.toBeInTheDocument();
    expect(within(queue).getByRole('button', { name: en.chatQueueSendNext })).toBeInTheDocument();
  });

  it('puts the message back when main did not send it', async () => {
    const bridge = await startRun();
    await write('wait for me');
    await screen.findByTestId('chat-queue');
    // The manual mock never sends it on its own: the view asks and finds it still waiting.
    act(() => emit(bridge, 'run-1', { type: 'result', seq: 1, status: 'completed' }));
    await nextFrame();
    expect(screen.queryByTestId('chat-queue')).not.toBeInTheDocument();
    const queue = await screen.findByTestId('chat-queue', {}, { timeout: 4000 });
    expect(within(queue).getByText('wait for me')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: en.chatSend })).toBeInTheDocument();
  });
});
