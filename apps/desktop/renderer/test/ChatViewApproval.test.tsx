import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ChatView } from '../src/chat/ChatView';
import type { MajarraBridge, ThreadSummary } from '../src/bridge';
import { createMockBridge, SAMPLE_THREADS, type MockBridge } from '../src/mockBridge';

// P1-F2b: the approval card inside the chat view, wired to approval.decide.

const THREAD = SAMPLE_THREADS[0] as ThreadSummary;
const CARD = { name: 'البوت يستأذنك' };

const emit = (bridge: MockBridge, event: Record<string, unknown>) =>
  act(() => bridge.emit({ threadId: THREAD.id, event: { runId: 'run-1', ...event } }));

async function waitingOnApproval(options: Parameters<typeof createMockBridge>[0] = {}, gate?: Promise<void>) {
  const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual', ...options });
  // gate holds approval.decide answers back until the test lets them through.
  const view: MajarraBridge = gate
    ? {
        ...bridge,
        invoke: async (channel, payload) => {
          if (channel === 'approval.decide') await gate;
          return bridge.invoke(channel, payload);
        },
      }
    : bridge;
  render(<ChatView bridge={view} threadId={THREAD.id} />);
  const user = userEvent.setup();
  const box = await screen.findByRole('textbox', { name: 'رسالتك' });
  await waitFor(() => expect(screen.getByRole('status')).not.toHaveTextContent('نجيب'));
  await user.click(box);
  await user.keyboard('شغّل الأمر dir{Enter}');
  await waitFor(() => expect(bridge.sent).toHaveLength(1));
  emit(bridge, { type: 'text_delta', seq: 0, text: 'أحتاج إلى تشغيل أمر.' });
  emit(bridge, {
    type: 'approval_request',
    seq: 1,
    approvalId: 'ap-shell',
    toolCallId: 'tc-shell',
    tool: 'shell',
    summary: 'dir',
    risk: 'high',
  });
  const card = screen.getByRole('region', CARD);
  return { bridge, user, box, card };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('ChatView approvals (P1-F2b)', () => {
  it('shows the card with the tool, the command and the reason, and focuses Deny', async () => {
    const { card } = await waitingOnApproval();
    expect(within(card).getByText('shell')).toHaveAttribute('dir', 'ltr');
    expect(within(card).getByRole('region', { name: 'الخطوة' })).toHaveTextContent('dir');
    expect(within(card).getByText('يشغّل أمرًا على جهازك')).toHaveAttribute('data-risk', 'shell');
    expect(within(card).getByRole('button', { name: 'ارفض' })).toHaveFocus();
    expect(screen.getByRole('status')).toHaveTextContent('البوت يكتب');
    expect(screen.getByRole('button', { name: 'أرسل' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('Deny sends deny once, keeps the card in the thread marked denied, and puts focus back in the prompt', async () => {
    const { bridge, user, box, card } = await waitingOnApproval();
    await user.click(within(card).getByRole('button', { name: 'ارفض' }));
    await waitFor(() => expect(card).toHaveAttribute('data-decision', 'denied'));
    expect(bridge.decisions).toEqual([{ approvalId: 'ap-shell', decision: 'deny' }]);
    expect(within(card).getByRole('button', { name: 'ارفض' })).toHaveAttribute('aria-disabled', 'true');
    expect(within(card).getByRole('button', { name: 'اسمح' })).toHaveAttribute('aria-disabled', 'true');
    expect(within(card).getByText('رفضت هذه الخطوة، فلم تُنفَّذ.')).toBeInTheDocument();
    expect(box).toHaveFocus();

    emit(bridge, { type: 'text_delta', seq: 2, text: 'لم يُنفَّذ الأمر.' });
    emit(bridge, { type: 'result', seq: 3, status: 'completed' });
    expect(screen.getAllByRole('article').at(-1)).toHaveTextContent('أحتاج إلى تشغيل أمر.لم يُنفَّذ الأمر.');
    expect(screen.getByRole('status')).toHaveTextContent('وصل الرد');
    // Still there once the run is over, right after the reply it belongs to.
    const kept = screen.getByRole('region', CARD);
    expect(kept).toHaveAttribute('data-decision', 'denied');
    expect(kept.closest('li')?.previousElementSibling).toHaveTextContent('لم يُنفَّذ الأمر.');
  });

  it('a late click on a decided card sends nothing', async () => {
    const { bridge, user, card } = await waitingOnApproval();
    await user.click(within(card).getByRole('button', { name: 'ارفض' }));
    await waitFor(() => expect(card).toHaveAttribute('data-decision', 'denied'));
    await user.click(within(card).getByRole('button', { name: 'اسمح' }));
    expect(bridge.decisions).toHaveLength(1);
  });

  it('Approve sends approve and marks the card approved', async () => {
    const { bridge, user, card } = await waitingOnApproval();
    await user.click(within(card).getByRole('button', { name: 'اسمح' }));
    await waitFor(() => expect(card).toHaveAttribute('data-decision', 'approved'));
    expect(bridge.decisions).toEqual([{ approvalId: 'ap-shell', decision: 'approve' }]);
    expect(within(card).getByText('سمحت بهذه الخطوة.')).toBeInTheDocument();
  });

  it('when the decision does not go through, says so and lets the person decide again', async () => {
    const { bridge, user } = await waitingOnApproval({ fail: { 'approval.decide': 'UNAVAILABLE' } });
    await user.click(screen.getByRole('button', { name: 'ارفض' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('ما وصل قرارك. حاول مرة ثانية.');
    const deny = screen.getByRole('button', { name: 'ارفض' });
    expect(deny).not.toHaveAttribute('aria-disabled');
    expect(deny).toHaveFocus();
    expect(bridge.decisions).toEqual([]);
  });

  // P1-F2c, Reviewer MINOR 3 on #35: a failed decision does not remount the card or move focus.
  it('after a failed Approve, focus stays on Approve and the card is the same one', async () => {
    const { user, card } = await waitingOnApproval({ fail: { 'approval.decide': 'UNAVAILABLE' } });
    const approve = within(card).getByRole('button', { name: 'اسمح' });
    await user.click(approve);
    expect(await screen.findByRole('alert')).toHaveTextContent('ما وصل قرارك. حاول مرة ثانية.');
    expect(screen.getByRole('region', CARD)).toBe(card);
    expect(approve).not.toHaveAttribute('aria-disabled');
    expect(approve).toHaveFocus();
  });

  it('a failed decision does not pull focus back from the prompt', async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { user, box, card } = await waitingOnApproval({ fail: { 'approval.decide': 'UNAVAILABLE' } }, gate);
    await user.click(within(card).getByRole('button', { name: 'ارفض' }));
    await user.click(box);
    expect(box).toHaveFocus();
    await act(async () => release());
    expect(await screen.findByRole('alert')).toHaveTextContent('ما وصل قرارك. حاول مرة ثانية.');
    expect(box).toHaveFocus();
  });

  it('after a failed decision the person can decide again on the same card', async () => {
    // The mock reads this object on every call, so clearing it lets the next decision through.
    const fail: { 'approval.decide'?: string } = { 'approval.decide': 'UNAVAILABLE' };
    const { bridge, user, card } = await waitingOnApproval({ fail });
    await user.click(within(card).getByRole('button', { name: 'ارفض' }));
    await screen.findByRole('alert');
    delete fail['approval.decide'];
    await user.click(within(card).getByRole('button', { name: 'ارفض' }));
    await waitFor(() => expect(card).toHaveAttribute('data-decision', 'denied'));
    expect(bridge.decisions).toEqual([{ approvalId: 'ap-shell', decision: 'deny' }]);
  });

  // P1-F2c, Reviewer MINOR 2 on #35: a run with no reply text keeps its card in its own turn.
  it('a card whose run wrote no reply stays after its own prompt, above later turns', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' });
    render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    const user = userEvent.setup();
    const box = await screen.findByRole('textbox', { name: 'رسالتك' });
    await waitFor(() => expect(screen.getByRole('status')).not.toHaveTextContent('نجيب'));
    await user.click(box);
    await user.keyboard('شغّل الأمر dir{Enter}');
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
    await user.click(screen.getByRole('button', { name: 'ارفض' }));
    await waitFor(() => expect(screen.getByRole('region', CARD)).toHaveAttribute('data-decision', 'denied'));
    emit(bridge, { type: 'result', seq: 1, status: 'completed' });

    await user.click(box);
    await user.keyboard('شكرًا{Enter}');
    await waitFor(() => expect(bridge.sent).toHaveLength(2));
    act(() =>
      bridge.emit({ threadId: THREAD.id, event: { runId: 'run-2', type: 'text_delta', seq: 0, text: 'العفو.' } }),
    );
    act(() => bridge.emit({ threadId: THREAD.id, event: { runId: 'run-2', type: 'result', seq: 1, status: 'completed' } }));

    const row = screen.getByRole('region', CARD).closest('li');
    expect(row?.previousElementSibling).toHaveTextContent('شغّل الأمر dir');
    expect(row?.nextElementSibling).toHaveTextContent('شكرًا');
    expect(row?.parentElement?.lastElementChild).toHaveTextContent('العفو.');
  });

  it('a key pressed as the card appears decides nothing', async () => {
    const { bridge, user } = await waitingOnApproval();
    await user.keyboard(' ');
    await user.keyboard('{Enter}');
    expect(bridge.decisions).toEqual([]);
    expect(screen.getByRole('region', CARD)).toBeInTheDocument();
  });

  it('locks the card as expired when the run goes past the gate without a decision', async () => {
    const { bridge } = await waitingOnApproval();
    emit(bridge, { type: 'text_delta', seq: 2, text: 'لم يُنفَّذ الأمر.' });
    const card = screen.getByRole('region', CARD);
    expect(card).toHaveAttribute('data-decision', 'expired');
    expect(within(card).getByRole('button', { name: 'ارفض' })).toHaveAttribute('aria-disabled', 'true');
    expect(within(card).getByText('انتهى انتظار هذه الخطوة ولم تُنفَّذ.')).toBeInTheDocument();
  });

  it('keeps earlier cards when the next prompt goes out', async () => {
    const { bridge, user, box, card } = await waitingOnApproval();
    await user.click(within(card).getByRole('button', { name: 'ارفض' }));
    await waitFor(() => expect(card).toHaveAttribute('data-decision', 'denied'));
    emit(bridge, { type: 'text_delta', seq: 2, text: 'لم يُنفَّذ الأمر.' });
    emit(bridge, { type: 'result', seq: 3, status: 'completed' });
    await user.click(box);
    await user.keyboard('شكرًا{Enter}');
    await waitFor(() => expect(bridge.sent).toHaveLength(2));
    expect(screen.getByRole('region', CARD)).toHaveAttribute('data-decision', 'denied');
  });
});

describe('mock bridge approval script', () => {
  it('plays the FakeEngine approval script and continues on the decision', async () => {
    vi.useFakeTimers();
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'approval', stepMs: 10 });
    const seen: { type: string; seq: number }[] = [];
    bridge.onRunEvent((p) => {
      const e = (p as { event: { type: string; seq: number } }).event;
      seen.push({ type: e.type, seq: e.seq });
    });
    await bridge.invoke('thread.send', { threadId: THREAD.id, text: 'شغّل dir' });
    await vi.advanceTimersByTimeAsync(100);
    expect(seen.map((e) => e.type)).toEqual(['text_delta', 'tool_call', 'approval_request']);

    await expect(bridge.invoke('approval.decide', { approvalId: 'nope', decision: 'deny' })).resolves.toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
    await expect(bridge.invoke('approval.decide', { approvalId: 'ap-shell', decision: 'deny' })).resolves.toEqual({
      ok: true,
      data: { approvalId: 'ap-shell', decision: 'denied' },
    });
    await vi.advanceTimersByTimeAsync(100);
    expect(seen.map((e) => e.seq)).toEqual([0, 1, 2, 3, 4]);
    expect(seen.slice(3).map((e) => e.type)).toEqual(['text_delta', 'result']);
    expect(bridge.decisions).toEqual([{ approvalId: 'ap-shell', decision: 'deny' }]);
  });
});
