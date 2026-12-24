import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ChatView } from '../src/chat/ChatView';
import type { ThreadSummary } from '../src/bridge';
import { createMockBridge, SAMPLE_THREADS, type MockBridge } from '../src/mockBridge';
import en from '../src/i18n/en.json';
import { askOf, recordOf, yesTo } from './helpers';

// P1-F2b: the approval card inside the chat view, wired to approval.decide.

const THREAD = SAMPLE_THREADS[0] as ThreadSummary;
const CARD = { name: askOf('shell') };
const YES = { name: yesTo('shell') };
const RECORD = { denied: recordOf('shell', 'approvalDenied'), approved: recordOf('shell', 'approvalApproved'), expired: recordOf('shell', 'approvalExpired') };
/** The settled card, in the chat where it was asked. */
const record = (how: keyof typeof RECORD) => screen.findByRole('region', { name: RECORD[how] });

const emit = (bridge: MockBridge, event: Record<string, unknown>) =>
  act(() => bridge.emit({ threadId: THREAD.id, event: { runId: 'run-1', ...event } }));

/** Let one animation frame run: streamed text is committed once per frame (P1.5-F1). */
const nextFrame = () => act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));

async function waitingOnApproval(options: Parameters<typeof createMockBridge>[0] = {}) {
  const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual', ...options });
  render(<ChatView bridge={bridge} threadId={THREAD.id} />);
  const user = userEvent.setup();
  const box = await screen.findByRole('textbox', { name: en.chatPromptLabel });
  await waitFor(() => expect(screen.getByRole('status')).not.toHaveTextContent(en.chatLoading));
  await user.click(box);
  await user.keyboard('run the command dir{Enter}');
  await waitFor(() => expect(bridge.sent).toHaveLength(1));
  emit(bridge, { type: 'text_delta', seq: 0, text: 'I need to run a command.' });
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
  it('shows the card with the command and the reason, and leaves the cursor in the message box', async () => {
    const { card, box } = await waitingOnApproval();
    expect(within(card).getByRole('region', { name: en.approvalCommand })).toHaveTextContent('dir');
    expect(within(card).getByText(en.riskShell)).toHaveAttribute('data-risk', 'shell');
    expect(box).toHaveFocus();
    // UX-3: the run line says the bot is waiting on this card.
    expect(screen.getByRole('status')).toHaveTextContent(en.runWaiting);
    expect(screen.getByRole('button', { name: en.chatQueue })).toHaveAttribute('aria-disabled', 'true'); // P7-B1: a new message would wait
  });

  it('Deny sends deny once, keeps the card in the thread marked denied, and puts focus back in the prompt', async () => {
    const { bridge, user, box, card } = await waitingOnApproval();
    await user.click(within(card).getByRole('button', { name: en.approvalDeny }));
    const done = await record('denied');
    expect(done).toHaveAttribute('data-decision', 'denied');
    expect(bridge.decisions).toEqual([{ approvalId: 'ap-shell', decision: 'deny' }]);
    expect(within(done).queryByRole('button')).toBeNull();
    expect(card).not.toBeInTheDocument();
    expect(box).toHaveFocus();

    emit(bridge, { type: 'text_delta', seq: 2, text: 'The command did not run.' });
    emit(bridge, { type: 'result', seq: 3, status: 'completed' });
    expect(screen.getAllByRole('article').at(-1)).toHaveTextContent('I need to run a command.The command did not run.');
    expect(screen.getByRole('status')).toHaveTextContent(en.chatReplyDone);
    // Still there once the run is over, right after the reply it belongs to.
    const kept = await record('denied');
    expect(kept.closest('li')?.previousElementSibling).toHaveTextContent('The command did not run.');
  });

  it('a second click on a card being decided sends nothing', async () => {
    const { bridge, user, card } = await waitingOnApproval({ delayMs: { 'approval.decide': 80 } });
    await user.click(within(card).getByRole('button', { name: en.approvalDeny }));
    await user.click(within(card).getByRole('button', YES));
    await record('denied');
    expect(bridge.decisions).toHaveLength(1);
  });

  it('Approve sends approve and marks the card approved', async () => {
    const { bridge, user, card } = await waitingOnApproval();
    await user.click(within(card).getByRole('button', YES));
    expect(await record('approved')).toHaveTextContent('dir');
    expect(bridge.decisions).toEqual([{ approvalId: 'ap-shell', decision: 'approve' }]);
  });

  it('when the decision does not go through, says so and lets the person decide again', async () => {
    const { bridge, user } = await waitingOnApproval({ fail: { 'approval.decide': 'UNAVAILABLE' } });
    await user.click(screen.getByRole('button', { name: en.approvalDeny }));
    expect(await screen.findByRole('alert')).toHaveTextContent(en.approvalSendFailed);
    const deny = screen.getByRole('button', { name: en.approvalDeny });
    expect(deny).not.toHaveAttribute('aria-disabled');
    expect(deny).toHaveFocus();
    expect(bridge.decisions).toEqual([]);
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
    emit(bridge, { type: 'text_delta', seq: 2, text: 'The command did not run.' });
    await nextFrame();
    expect(await record('expired')).toHaveAttribute('data-decision', 'expired');
    expect(screen.queryByRole('region', CARD)).toBeNull();
  });

  it('keeps earlier cards when the next prompt goes out', async () => {
    const { bridge, user, box, card } = await waitingOnApproval();
    await user.click(within(card).getByRole('button', { name: en.approvalDeny }));
    await record('denied');
    emit(bridge, { type: 'text_delta', seq: 2, text: 'The command did not run.' });
    emit(bridge, { type: 'result', seq: 3, status: 'completed' });
    await user.click(box);
    await user.keyboard('thanks{Enter}');
    await waitFor(() => expect(bridge.sent).toHaveLength(2));
    expect(await record('denied')).toBeInTheDocument();
  });
});

describe('the question at the message box', () => {
  const guard = () => act(() => new Promise<void>((r) => setTimeout(r, 340)));
  const ask = { type: 'approval_request', approvalId: 'ap-shell', toolCallId: 'tc-shell', tool: 'shell', summary: 'dir', risk: 'high' };

  it('keeps the draft and the cursor when it arrives; with words in the box Ctrl+Enter sends them and allows nothing', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' });
    render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    const user = userEvent.setup();
    const box = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: en.chatPromptLabel });
    await waitFor(() => expect(screen.getByRole('status')).not.toHaveTextContent(en.chatLoading));
    await user.type(box, 'go{Enter}');
    await waitFor(() => expect(bridge.sent).toHaveLength(1));
    await user.type(box, 'wait, do not');
    box.setSelectionRange(4, 4);
    emit(bridge, { seq: 0, ...ask });
    expect(screen.getByRole('region', CARD)).toBeInTheDocument();
    expect(box).toHaveFocus();
    expect(box).toHaveValue('wait, do not');
    expect(box.selectionStart).toBe(4);
    await guard();
    await user.keyboard('{Shift>}{Enter}{/Shift}{Backspace}');
    await user.keyboard('{Control>}{Enter}{/Control}');
    // The words wait behind the run, as with Enter; the question still stands.
    expect(await within(await screen.findByTestId('chat-queue')).findByText('wait, do not')).toBeInTheDocument();
    expect(box).toHaveValue('');
    expect(bridge.decisions).toEqual([]);
    expect(screen.getByRole('region', CARD)).toBeInTheDocument();
    // The box is empty now: the same keys answer the question.
    await user.keyboard('{Control>}{Enter}{/Control}');
    await record('approved');
    expect(bridge.decisions).toEqual([{ approvalId: 'ap-shell', decision: 'approve' }]);
  });

  it('typing a sentence as it arrives keeps every letter and answers nothing', async () => {
    const { bridge, user, box } = await waitingOnApproval();
    await user.keyboard('yes ');
    await guard();
    await user.keyboard('run it');
    expect(box).toHaveValue('yes run it');
    expect(bridge.decisions).toEqual([]);
  });

  it('Esc in the message box denies the step', async () => {
    const { bridge, user, box } = await waitingOnApproval();
    await user.click(box);
    await guard();
    await user.keyboard('{Escape}');
    await record('denied');
    expect(bridge.decisions).toEqual([{ approvalId: 'ap-shell', decision: 'deny' }]);
  });

  it('a run this chat did not start still asks here, and the title says it needs you', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' });
    render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    await screen.findByRole('textbox', { name: en.chatPromptLabel });
    await waitFor(() => expect(screen.getByRole('status')).not.toHaveTextContent(en.chatLoading));
    emit(bridge, { seq: 0, ...ask });
    expect(await screen.findByRole('region', CARD)).toBeInTheDocument();
    expect(document.querySelector('.chat-head-state')).toHaveTextContent(en.botStateWaiting);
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
    await bridge.invoke('thread.send', { threadId: THREAD.id, text: 'run dir' });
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

describe('Always allow on the card (P12-L2)', () => {
  const SCOPE = { kind: 'command', tool: 'shell', value: 'dir' };

  it('offers Allow once and Always allow when main names a scope, and saves on Always allow', async () => {
    const { bridge, user, card } = await waitingOnApproval({ alwaysOffer: SCOPE });
    const always = await within(card).findByRole('button', { name: en.approvalAlwaysAllow });
    expect(always).toHaveAccessibleDescription(en.alwaysAllowCommand.replace('{value}', 'dir'));
    expect(within(card).getByRole('button', YES)).toBeVisible();
    await new Promise((r) => setTimeout(r, 350));
    await user.click(always);
    await waitFor(() => expect(bridge.decisions).toEqual([{ approvalId: 'ap-shell', decision: 'approve', always: true }]));
    expect(await record('approved')).toBeVisible();
  });

  it('keeps the plain card when main offers nothing', async () => {
    const { card } = await waitingOnApproval();
    await waitFor(() => expect(within(card).getByRole('button', YES)).toBeVisible());
    expect(within(card).queryByRole('button', { name: en.approvalAlwaysAllow })).toBeNull();
  });

  it('says so when the rule could not be saved, and the step is still allowed once', async () => {
    const full = Array.from({ length: 20 }, (_, i) => ({
      id: `00000000-0000-4000-8000-${String(100 + i).padStart(12, '0')}`,
      botId: null,
      scope: { kind: 'command', tool: 'shell', value: `c${i}` },
      effect: 'allow',
      createdAt: '2026-12-12T00:00:00.000Z',
    }));
    const { user, card } = await waitingOnApproval({ alwaysOffer: SCOPE, allowRules: full });
    const always = await within(card).findByRole('button', { name: en.approvalAlwaysAllow });
    await new Promise((r) => setTimeout(r, 350));
    await user.click(always);
    expect(within(await record('approved')).getByText(en.alwaysAllowNotSaved)).toBeVisible();
  });
});

describe('Public channel check on the card (P12-L9)', () => {
  it('lists the kinds of private data found, and Approve is described by them', async () => {
    const { card } = await waitingOnApproval({ privateCheck: ['email', 'phone'] });
    const note = await within(card).findByRole('note');
    expect(within(note).getByText(en.privateCheckTitle)).toBeVisible();
    expect(within(note).getByText(en.privateKindEmail)).toBeVisible();
    expect(within(note).getByText(en.privateKindPhone)).toBeVisible();
    expect(within(card).getByRole('button', YES)).toHaveAccessibleDescription(
      [en.privateCheckTitle, en.privateKindEmail, en.privateKindPhone].join(' '),
    );
  });

  it('shows nothing for an off-shape answer or when nothing was found', async () => {
    const { card } = await waitingOnApproval({ privateCheck: ['email', 'mother_maiden_name'] });
    await waitFor(() => expect(within(card).getByRole('button', YES)).toBeVisible());
    await new Promise((r) => setTimeout(r, 50));
    expect(within(card).queryByRole('note')).toBeNull();
  });
});
