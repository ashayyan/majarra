import { describe, expect, it } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ChatView } from '../src/chat/ChatView';
import { listPendingApprovals } from '../src/chat/api';
import type { MajarraBridge, ThreadSummary } from '../src/bridge';
import { createMockBridge, SAMPLE_THREADS, type MockBridge } from '../src/mockBridge';
import ar from '../src/i18n/ar.json';

// P1-F2c: pending approval cards come back after a thread switch or reload, and the two #35
// MINORs (card anchor when its run left no reply; focus after a failed decision).

const THREAD = SAMPLE_THREADS[0] as ThreadSummary;
const CARD = { name: ar.approvalTitle };
const STEP_MS = 5;

const settle = (ms = STEP_MS * 10) => act(() => new Promise<void>((r) => setTimeout(r, ms)));

/** Send in one view until the approval card shows, then close that view (thread switch). */
async function leaveWhileWaiting(options: Parameters<typeof createMockBridge>[0] = {}) {
  const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'approval', stepMs: STEP_MS, ...options });
  const first = render(<ChatView bridge={bridge} threadId={THREAD.id} />);
  const user = userEvent.setup();
  const box = await screen.findByRole('textbox', { name: 'رسالتك' });
  await waitFor(() => expect(screen.getByRole('status')).not.toHaveTextContent('نجيب'));
  await user.click(box);
  await user.keyboard('شغّل الأمر dir{Enter}');
  await screen.findByRole('region', CARD);
  first.unmount();
  return { bridge, user };
}

describe('listPendingApprovals', () => {
  it('reads the approvals main lists for the thread', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' });
    await expect(listPendingApprovals(bridge, THREAD.id)).resolves.toEqual([]);
  });

  it('answers none when main fails or answers off-shape', async () => {
    const failing = createMockBridge({ fail: { 'approval.listPending': 'NOT_FOUND' } });
    await expect(listPendingApprovals(failing, THREAD.id)).resolves.toEqual([]);
    const odd = (data: unknown): MajarraBridge => ({ channels: [], invoke: async () => ({ ok: true, data }) });
    await expect(listPendingApprovals(odd({ approvals: [{ approvalId: 'a' }] }), THREAD.id)).resolves.toEqual([]);
    await expect(listPendingApprovals(odd(null), THREAD.id)).resolves.toEqual([]);
    const rejecting: MajarraBridge = { channels: [], invoke: () => Promise.reject(new Error('x')) };
    await expect(listPendingApprovals(rejecting, THREAD.id)).resolves.toEqual([]);
  });
});

describe('ChatView pending approvals after a thread switch (P1-F2c)', () => {
  it('shows the waiting card again, holds the composer, and Deny still blocks', async () => {
    const { bridge, user } = await leaveWhileWaiting();
    render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    const card = await screen.findByRole('region', CARD);
    expect(screen.getAllByRole('region', CARD)).toHaveLength(1);
    expect(within(card).getByRole('region', { name: 'الخطوة' })).toHaveTextContent('dir');
    expect(screen.getByRole('status')).toHaveTextContent('البوت ينتظر موافقتك');
    expect(screen.getByRole('button', { name: 'أضِف للانتظار' })).toHaveAttribute('aria-disabled', 'true'); // P7-B1: a new message would wait
    // The card sits right after the prompt of its run.
    expect(card.closest('li')?.previousElementSibling).toHaveTextContent('شغّل الأمر dir');

    await settle(400); // past the card's key guard
    await user.click(within(card).getByRole('button', { name: 'ارفض' }));
    await waitFor(() => expect(card).toHaveAttribute('data-decision', 'denied'));
    expect(bridge.decisions).toEqual([{ approvalId: 'ap-shell', decision: 'deny' }]);
    // What the run says after the gate streams into the reopened view.
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('وصل الرد'));
    expect(screen.getAllByRole('article').at(-1)).toHaveTextContent('لم يُنفَّذ الأمر.');
    expect(screen.queryByText('تم تنفيذ الأمر.')).not.toBeInTheDocument();
  });

  it('does not pull focus to a card shown again', async () => {
    const { bridge } = await leaveWhileWaiting();
    render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    const box = screen.getByRole('textbox', { name: 'رسالتك' });
    box.focus();
    const card = await screen.findByRole('region', CARD);
    expect(within(card).getByRole('button', { name: 'ارفض' })).not.toHaveFocus();
    expect(box).toHaveFocus();
  });

  it('shows nothing extra for a thread with no pending approval', async () => {
    const bridge = createMockBridge({
      threads: SAMPLE_THREADS,
      reply: 'manual',
      messages: { [THREAD.id]: [{ role: 'user', text: 'هلا' }] },
    });
    render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    await screen.findByRole('list', { name: 'الرسائل' });
    await settle();
    expect(screen.queryByRole('region', CARD)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'أرسل' })).toBeInTheDocument();
  });
});

const emit = (bridge: MockBridge, event: Record<string, unknown>) =>
  act(() => bridge.emit({ threadId: THREAD.id, event: { runId: 'run-1', ...event } }));

describe('#35 MINORs', () => {
  it('keeps a card whose run left no reply right after its prompt, above later turns', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' });
    render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    const user = userEvent.setup();
    const box = await screen.findByRole('textbox', { name: 'رسالتك' });
    await waitFor(() => expect(screen.getByRole('status')).not.toHaveTextContent('نجيب'));
    await user.click(box);
    await user.keyboard('أول طلب{Enter}');
    await waitFor(() => expect(bridge.sent).toHaveLength(1));
    emit(bridge, {
      type: 'approval_request',
      seq: 0,
      approvalId: 'ap-1',
      toolCallId: 'tc-1',
      tool: 'shell',
      summary: 'dir',
      risk: 'high',
    });
    emit(bridge, { type: 'result', seq: 1, status: 'cancelled' });
    await user.click(box);
    await user.keyboard('ثاني طلب{Enter}');
    await waitFor(() => expect(bridge.sent).toHaveLength(2));
    act(() =>
      bridge.emit({ threadId: THREAD.id, event: { runId: 'run-2', seq: 0, type: 'text_delta', text: 'رد ثاني' } }),
    );
    act(() =>
      bridge.emit({ threadId: THREAD.id, event: { runId: 'run-2', seq: 1, type: 'result', status: 'completed' } }),
    );
    const card = screen.getByRole('region', CARD);
    const row = card.closest('li') as HTMLElement;
    expect(row.previousElementSibling).toHaveTextContent('أول طلب');
    expect(row.nextElementSibling).toHaveTextContent('ثاني طلب');
  });

  it('a failed decision gives a fresh card but leaves focus in the composer if the person went there', async () => {
    const bridge = createMockBridge({
      threads: SAMPLE_THREADS,
      reply: 'manual',
      fail: { 'approval.decide': 'UNAVAILABLE' },
      delayMs: { 'approval.decide': 100 },
    });
    render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    const user = userEvent.setup();
    const box = await screen.findByRole('textbox', { name: 'رسالتك' });
    await waitFor(() => expect(screen.getByRole('status')).not.toHaveTextContent('نجيب'));
    await user.click(box);
    await user.keyboard('شغّل{Enter}');
    await waitFor(() => expect(bridge.sent).toHaveLength(1));
    emit(bridge, {
      type: 'approval_request',
      seq: 0,
      approvalId: 'ap-1',
      toolCallId: 'tc-1',
      tool: 'shell',
      summary: 'dir',
      risk: 'high',
    });
    // Mouse click on Deny, then straight back to the composer before the answer lands.
    const deny = within(screen.getByRole('region', CARD)).getByRole('button', { name: 'ارفض' });
    await user.click(deny);
    act(() => box.focus());
    expect(await screen.findByRole('alert')).toHaveTextContent(ar.approvalSendFailed);
    expect(box).toHaveFocus();
    expect(within(screen.getByRole('region', CARD)).getByRole('button', { name: 'ارفض' })).not.toHaveAttribute(
      'aria-disabled',
    );
  });
});
