import { describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ChatView } from '../src/chat/ChatView';
import type { ThreadSummary } from '../src/bridge';
import { createMockBridge, SAMPLE_THREADS, type MockBridge, type MockBridgeOptions } from '../src/mockBridge';
import ar from '../src/i18n/ar.json';
import en from '../src/i18n/en.json';

/** P7-B1 part three: a note handed to the live run from the composer, beside Queue. */

const THREAD = SAMPLE_THREADS[0] as ThreadSummary;

const emit = (bridge: MockBridge, runId: string, event: Record<string, unknown>) =>
  bridge.emit({ threadId: THREAD.id, event: { runId, ...event } });

const nextFrame = () => act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));

async function type(text: string, enter = false) {
  const user = userEvent.setup();
  await user.click(screen.getByRole('textbox', { name: 'رسالتك' }));
  await user.keyboard(enter ? `${text}{Enter}` : text);
}

async function startRun(steer?: MockBridgeOptions['steer']) {
  const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual', ...(steer && { steer }) });
  render(<ChatView bridge={bridge} threadId={THREAD.id} />);
  await screen.findByText(ar.chatEmptyTitle);
  await type('اكتب التقرير', true);
  await waitFor(() => expect(bridge.sent).toHaveLength(1));
  act(() => emit(bridge, 'run-1', { type: 'text_delta', seq: 0, text: 'أعمل عليه' }));
  await nextFrame();
  return bridge;
}

const steer = () => userEvent.setup().click(screen.getByRole('button', { name: ar.chatSteer }));

describe('ChatView steering (P7-B1)', () => {
  it('shows Steer only while a bot works, beside Queue', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' });
    render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    await screen.findByText(ar.chatEmptyTitle);
    expect(screen.queryByRole('button', { name: ar.chatSteer })).not.toBeInTheDocument();
    await type('سؤال', true);
    await waitFor(() => expect(bridge.sent).toHaveLength(1));
    act(() => emit(bridge, 'run-1', { type: 'text_delta', seq: 0, text: 'أكتب' }));
    await nextFrame();
    const steerButton = screen.getByRole('button', { name: ar.chatSteer });
    expect(steerButton).toHaveAttribute('title', ar.chatSteerHelp);
    expect(steerButton.parentElement).toContainElement(screen.getByRole('button', { name: ar.chatQueue }));
    // Nothing written yet: nothing to hand over.
    expect(steerButton).toHaveAttribute('aria-disabled', 'true');
  });

  it('hides Attach while a bot works (a waiting message takes no files) and brings it back after', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' });
    render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    await screen.findByText(ar.chatEmptyTitle);
    expect(screen.getByRole('button', { name: ar.chatPlusMenu })).toBeInTheDocument();
    await type('سؤال', true);
    await waitFor(() => expect(bridge.sent).toHaveLength(1));
    act(() => emit(bridge, 'run-1', { type: 'text_delta', seq: 0, text: 'أكتب' }));
    await nextFrame();
    expect(screen.getByRole('button', { name: ar.chatQueue })).toBeInTheDocument();
    // Dec 17 tidy-up: Attach lives in the "+" menu; while a bot works the menu offers no files.
    const attachOffered = () => {
      fireEvent.click(screen.getByRole('button', { name: ar.chatPlusMenu }));
      const offered = screen.queryByRole('menuitem', { name: ar.chatAttachFiles }) !== null;
      fireEvent.click(screen.getByRole('button', { name: ar.chatPlusMenu }));
      return offered;
    };
    expect(attachOffered()).toBe(false);
    act(() => emit(bridge, 'run-1', { type: 'result', seq: 1, status: 'completed' }));
    await nextFrame();
    await waitFor(() => expect(attachOffered()).toBe(true));
  });

  it('hands the note to the live run: it shows under the reply as a note and stays after the reply ends', async () => {
    const bridge = await startRun();
    await type('استعمل أرقام 2025');
    await steer();
    const label = await screen.findByText(ar.chatSteerNote);
    expect(label.closest('li')).toHaveTextContent('استعمل أرقام 2025');
    expect(screen.getByRole('textbox', { name: 'رسالتك' })).toHaveValue('');
    expect(screen.queryByTestId('chat-queue')).not.toBeInTheDocument();
    // Nothing new was sent: the run goes on.
    expect(bridge.sent).toHaveLength(1);
    act(() => {
      emit(bridge, 'run-1', { type: 'text_delta', seq: 1, text: ' بأرقام 2025.' });
      emit(bridge, 'run-1', { type: 'result', seq: 2, status: 'completed' });
    });
    await nextFrame();
    const rows = screen.getAllByRole('listitem').map((li) => li.textContent ?? '');
    const reply = rows.findIndex((t) => t.includes('أعمل عليه بأرقام 2025.'));
    const note = rows.findIndex((t) => t.includes(ar.chatSteerNote));
    expect(reply).toBeGreaterThan(-1);
    expect(note).toBeGreaterThan(reply);
    // A steering note is not offered for "edit from here".
    expect(within(screen.getByText(ar.chatSteerNote).closest('li') as HTMLElement).queryByRole('button', { name: ar.chatEditOne })).toBeNull();
  });

  it('an engine that reads notes only when it finishes: the note waits in the queue, and the view says so', async () => {
    await startRun('engine');
    await type('بعد أن تنتهي');
    await steer();
    expect(await screen.findByText(ar.chatSteerEngine)).toBeInTheDocument();
    const queue = screen.getByTestId('chat-queue');
    expect(within(queue).getByText('بعد أن تنتهي')).toBeInTheDocument();
    expect(screen.queryByText(ar.chatSteerNote)).not.toBeInTheDocument();
  });

  it('while an approval waits, nothing is done and the words stay in the box', async () => {
    await startRun('approval_pending');
    await type('نعم وافق');
    await steer();
    expect(await screen.findByText(ar.chatSteerApproval)).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'رسالتك' })).toHaveValue('نعم وافق');
    expect(screen.queryByText(ar.chatSteerNote)).not.toBeInTheDocument();
  });

  it('a stored steering note is marked when the chat opens again', async () => {
    const bridge = await startRun();
    await type('ملاحظة محفوظة');
    await steer();
    await screen.findByText(ar.chatSteerNote);
    act(() => emit(bridge, 'run-1', { type: 'result', seq: 1, status: 'completed' }));
    await nextFrame();
    cleanup();
    render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    const label = await screen.findByText(ar.chatSteerNote);
    expect(label.closest('li')).toHaveTextContent('ملاحظة محفوظة');
  });

  it('has the same strings in English', () => {
    expect(en.chatSteer).toBe('Steer');
    expect(en.chatSteerEngine).toBe('This engine reads it when it finishes.');
  });
});
