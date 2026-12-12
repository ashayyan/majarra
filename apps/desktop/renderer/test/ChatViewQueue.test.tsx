import { describe, expect, it } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ChatView } from '../src/chat/ChatView';
import type { ThreadSummary } from '../src/bridge';
import { createMockBridge, SAMPLE_THREADS, type MockBridge } from '../src/mockBridge';
import ar from '../src/i18n/ar.json';

/** P7-B1 part two: the composer queues messages written while the bot answers. */

const THREAD = SAMPLE_THREADS[0] as ThreadSummary;

const emit = (bridge: MockBridge, runId: string, event: Record<string, unknown>) =>
  bridge.emit({ threadId: THREAD.id, event: { runId, ...event } });

const nextFrame = () => act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));

async function write(text: string) {
  const user = userEvent.setup();
  await user.click(screen.getByRole('textbox', { name: 'رسالتك' }));
  await user.keyboard(`${text}{Enter}`);
}

async function startRun() {
  const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' });
  render(<ChatView bridge={bridge} threadId={THREAD.id} />);
  await screen.findByText(ar.chatEmptyTitle);
  await write('سؤال أول');
  await waitFor(() => expect(bridge.sent).toHaveLength(1));
  act(() => emit(bridge, 'run-1', { type: 'text_delta', seq: 0, text: 'أكتب' }));
  await nextFrame();
  return bridge;
}

describe('ChatView queue (P7-B1)', () => {
  it('queues a message during a run and shows it going out once the run ends', async () => {
    const bridge = await startRun();
    expect(screen.getByRole('button', { name: ar.chatQueue })).toBeInTheDocument();

    await write('سؤال ثانٍ');
    const queue = await screen.findByTestId('chat-queue');
    expect(within(queue).getByText('سؤال ثانٍ')).toBeInTheDocument();
    expect(bridge.sent).toHaveLength(1);
    expect(screen.getByRole('textbox', { name: 'رسالتك' })).toHaveValue('');

    // Main sends the waiting message as the run ends done; its run streams into this view.
    act(() => emit(bridge, 'run-1', { type: 'result', seq: 1, status: 'completed' }));
    await nextFrame();
    expect(screen.queryByTestId('chat-queue')).not.toBeInTheDocument();
    act(() => {
      emit(bridge, 'run-2', { type: 'text_delta', seq: 0, text: 'الجواب الثاني' });
      emit(bridge, 'run-2', { type: 'result', seq: 1, status: 'completed' });
    });
    await nextFrame();
    const articles = screen.getAllByRole('article');
    expect(articles.at(-1)).toHaveTextContent('الجواب الثاني');
    expect(screen.getByText('سؤال ثانٍ')).toBeInTheDocument();
  });

  it('removes a waiting message', async () => {
    await startRun();
    await write('لا ترسلها');
    const queue = await screen.findByTestId('chat-queue');
    await userEvent.setup().click(within(queue).getByRole('button', { name: /لا ترسلها/ }));
    await waitFor(() => expect(screen.queryByTestId('chat-queue')).not.toBeInTheDocument());
  });

  it('holds the queue after a stop, and sends the next one on request', async () => {
    const bridge = await startRun();
    await write('بعد التوقف');
    await screen.findByTestId('chat-queue');
    act(() => emit(bridge, 'run-1', { type: 'result', seq: 1, status: 'cancelled' }));
    await nextFrame();
    const queue = screen.getByTestId('chat-queue');
    expect(within(queue).getByText(ar.chatQueueHeld)).toBeInTheDocument();

    await userEvent.setup().click(within(queue).getByRole('button', { name: ar.chatQueueSendNext }));
    await waitFor(() => expect(screen.queryByTestId('chat-queue')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: ar.chatQueue })).toBeInTheDocument();
    act(() => emit(bridge, 'mock-queue-run-2', { type: 'text_delta', seq: 0, text: 'رد بعد التوقف' }));
    await nextFrame();
    expect(screen.getAllByRole('article').at(-1)).toHaveTextContent('رد بعد التوقف');
  });

  it('puts the message back when main did not send it', async () => {
    const bridge = await startRun();
    await write('انتظرني');
    await screen.findByTestId('chat-queue');
    // The manual mock never sends it on its own: the view asks and finds it still waiting.
    act(() => emit(bridge, 'run-1', { type: 'result', seq: 1, status: 'completed' }));
    await nextFrame();
    expect(screen.queryByTestId('chat-queue')).not.toBeInTheDocument();
    const queue = await screen.findByTestId('chat-queue', {}, { timeout: 4000 });
    expect(within(queue).getByText('انتظرني')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: ar.chatSend })).toBeInTheDocument();
  });
});
