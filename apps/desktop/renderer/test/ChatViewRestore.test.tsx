import { describe, expect, it } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ChatView } from '../src/chat/ChatView';
import { listPendingApprovals } from '../src/chat/api';
import type { BridgeChannel, MajarraBridge, ThreadSummary } from '../src/bridge';
import { createMockBridge, SAMPLE_THREADS, type MockBridge, type MockStoredTool } from '../src/mockBridge';
import { fillTemplate } from '../src/galaxy/model';
import en from '../src/i18n/en.json';
import { askOf, recordOf, yesTo } from './helpers';

// P1-F2c: pending approval cards come back after a thread switch or reload, and the two #35
// MINORs (card anchor when its run left no reply; focus after a failed decision).

const THREAD = SAMPLE_THREADS[0] as ThreadSummary;
const CARD = { name: askOf('shell') };
const RECORD = (how: Parameters<typeof recordOf>[1]) => ({ name: recordOf('shell', how) });
const STEP_MS = 5;

const settle = (ms = STEP_MS * 10) => act(() => new Promise<void>((r) => setTimeout(r, ms)));

/** Send in one view until the approval card shows, then close that view (thread switch). */
async function leaveWhileWaiting(options: Parameters<typeof createMockBridge>[0] = {}) {
  const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'approval', stepMs: STEP_MS, ...options });
  const first = render(<ChatView bridge={bridge} threadId={THREAD.id} />);
  const user = userEvent.setup();
  const box = await screen.findByRole('textbox', { name: en.chatPromptLabel });
  await waitFor(() => expect(screen.getByRole('status')).not.toHaveTextContent(en.chatLoading));
  await user.click(box);
  await user.keyboard('run the command dir{Enter}');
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
    expect(within(card).getByRole('region', { name: en.approvalCommand })).toHaveTextContent('dir');
    expect(screen.getByRole('status')).toHaveTextContent(en.runWaiting);
    expect(screen.getByRole('button', { name: en.chatQueue })).toHaveAttribute('aria-disabled', 'true'); // P7-B1: a new message would wait
    // Docked to the message box, not somewhere in the chat.
    expect(card.closest('.chat-dock')).toContainElement(screen.getByRole('textbox', { name: en.chatPromptLabel }));

    await settle(400); // past the card's key guard
    await user.click(within(card).getByRole('button', { name: en.approvalDeny }));
    // The record sits right after the prompt of its run until the reply is in.
    const record = await screen.findByRole('region', RECORD('approvalDenied'));
    expect(record.closest('li')).not.toBeNull();
    expect(screen.queryByRole('region', CARD)).toBeNull();
    expect(bridge.decisions).toEqual([{ approvalId: 'ap-shell', decision: 'deny' }]);
    // What the run says after the gate streams into the reopened view.
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(en.chatReplyDone));
    expect(screen.getAllByRole('article').at(-1)).toHaveTextContent('The command did not run.');
    expect(screen.queryByText('The command ran.')).not.toBeInTheDocument();
  });

  it('does not pull focus to a card shown again', async () => {
    const { bridge } = await leaveWhileWaiting();
    render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    const box = screen.getByRole('textbox', { name: en.chatPromptLabel });
    box.focus();
    const card = await screen.findByRole('region', CARD);
    expect(within(card).getByRole('button', { name: en.approvalDeny })).not.toHaveFocus();
    expect(box).toHaveFocus();
  });

  it('shows nothing extra for a thread with no pending approval', async () => {
    const bridge = createMockBridge({
      threads: SAMPLE_THREADS,
      reply: 'manual',
      messages: { [THREAD.id]: [{ role: 'user', text: 'hey' }] },
    });
    render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    await screen.findByRole('list', { name: en.chatMessages });
    await settle();
    expect(screen.queryByRole('region', CARD)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: en.chatSend })).toBeInTheDocument();
  });
});

const emit = (bridge: MockBridge, event: Record<string, unknown>) =>
  act(() => bridge.emit({ threadId: THREAD.id, event: { runId: 'run-1', ...event } }));

describe('#35 MINORs', () => {
  it('keeps a card whose run left no reply right after its prompt, above later turns', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' });
    render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    const user = userEvent.setup();
    const box = await screen.findByRole('textbox', { name: en.chatPromptLabel });
    await waitFor(() => expect(screen.getByRole('status')).not.toHaveTextContent(en.chatLoading));
    await user.click(box);
    await user.keyboard('first request{Enter}');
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
    await user.keyboard('second request{Enter}');
    await waitFor(() => expect(bridge.sent).toHaveLength(2));
    act(() =>
      bridge.emit({ threadId: THREAD.id, event: { runId: 'run-2', seq: 0, type: 'text_delta', text: 'second reply' } }),
    );
    act(() =>
      bridge.emit({ threadId: THREAD.id, event: { runId: 'run-2', seq: 1, type: 'result', status: 'completed' } }),
    );
    const record = screen.getByRole('region', RECORD('approvalExpired'));
    const row = record.closest('li') as HTMLElement;
    expect(row.previousElementSibling).toHaveTextContent('first request');
    expect(row.nextElementSibling).toHaveTextContent('second request');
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
    const box = await screen.findByRole('textbox', { name: en.chatPromptLabel });
    await waitFor(() => expect(screen.getByRole('status')).not.toHaveTextContent(en.chatLoading));
    await user.click(box);
    await user.keyboard('run it{Enter}');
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
    const deny = within(screen.getByRole('region', CARD)).getByRole('button', { name: en.approvalDeny });
    await user.click(deny);
    act(() => box.focus());
    expect(await screen.findByRole('alert')).toHaveTextContent(en.approvalSendFailed);
    expect(box).toHaveFocus();
    expect(within(screen.getByRole('region', CARD)).getByRole('button', { name: en.approvalDeny })).not.toHaveAttribute(
      'aria-disabled',
    );
  });
});

describe('a chat with words before the step that waits', () => {
  const LIVE = { runId: 'run-1', toolCallId: 'tc-shell' };
  const ASKS = { approvalId: 'ap-1', ...LIVE, tool: 'shell', summary: 'dir', risk: 'high' };
  /** Opened while the bot waits: main has the first words, with the step under them. */
  async function openWaiting(steps: readonly MockStoredTool[] = [{ name: 'shell', input: { command: 'dir' }, status: 'pending', live: LIVE }]) {
    const messages = { [THREAD.id]: [{ role: 'user' as const, text: 'look' }, { role: 'assistant' as const, text: 'I will look.', tools: steps }] };
    const mock = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual', messages });
    const invoke = ((channel: BridgeChannel, payload: unknown) =>
      channel === 'approval.listPending' ? Promise.resolve({ ok: true, data: { approvals: [ASKS] } }) : mock.invoke(channel, payload as never)) as MajarraBridge['invoke'];
    const view = render(<ChatView bridge={Object.create(mock, { invoke: { value: invoke } }) as MajarraBridge} threadId={THREAD.id} />);
    const card = await screen.findByRole('region', CARD);
    const emit = async (event: Record<string, unknown>) => {
      act(() => mock.emit({ threadId: THREAD.id, event: { runId: LIVE.runId, ...event } }));
      await settle(30);
    };
    return { card, emit, user: userEvent.setup(), view };
  }
  const steps = () => within(screen.getByRole('list', { name: en.toolsLabel })).getAllByRole('button').map((b) => b.textContent?.replace(/\s+/g, ' ').trim());

  it('says that the step needs the person, then how it went, in the one row', async () => {
    const { card, emit, user } = await openWaiting();
    expect(steps()).toEqual([`Wants to run this command dir ${en.toolWaiting}`]);
    expect(screen.queryByText(en.toolStopped)).toBeNull();
    await settle(400); // past the card's key guard
    await user.click(within(card).getByRole('button', { name: yesTo('shell') }));
    await waitFor(() => expect(steps()).toEqual([expect.stringMatching(/^Running a command dir/)]));
    await emit({ type: 'text_delta', seq: 9, text: 'There it is.' });
    expect(steps()).toEqual([`Ran a command dir ${en.stepApproved}`]);
    expect(screen.queryByRole('region', RECORD('approvalApproved'))).toBeNull();
  });

  const TWO: readonly MockStoredTool[] = [
    { name: 'shell', input: { command: 'dir A' }, status: 'pending', live: LIVE },
    { name: 'shell', input: { command: 'dir B' }, status: 'pending', live: { runId: 'run-1', toolCallId: 'tc-b' } },
  ];
  const openRows = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByRole('button', { name: new RegExp(fillTemplate(en.stepsCount, { n: '2' })) }));
    return steps();
  };

  it('a step asked for at the same time has not started until the one that waits is answered and the next is asked', async () => {
    const { card, emit, user } = await openWaiting(TWO);
    // The one line says the step it waits on, not the one after it.
    expect(screen.getByRole('button', { name: /dir A/ })).toHaveTextContent(en.toolWaiting);
    expect(await openRows(user)).toEqual([`Wants to run this command dir A ${en.toolWaiting}`, `A command dir B ${en.toolNotStarted}`]);
    await settle(400);
    await user.click(within(card).getByRole('button', { name: yesTo('shell') }));
    await waitFor(() => expect(steps()).toEqual([`Running a command dir A ${en.toolRunning}`, `A command dir B ${en.toolNotStarted}`]));
    await emit({ type: 'approval_request', seq: 9, approvalId: 'ap-2', toolCallId: 'tc-b', tool: 'shell', summary: 'dir B', risk: 'high' });
    expect(steps()).toEqual([`Ran a command dir A ${en.stepApproved}`, `Wants to run this command dir B ${en.toolWaiting}`]);
  });

  it('a step that was allowed already is not said to wait for its turn', async () => {
    const { user } = await openWaiting([TWO[0] as MockStoredTool, { ...(TWO[1] as MockStoredTool), status: 'approved' }]);
    expect((await openRows(user))[1]).toBe(`Ran a command dir B ${en.toolDone}`);
  });

  it('says that it was refused, once', async () => {
    const { card, emit, user } = await openWaiting();
    await settle(400);
    await user.click(within(card).getByRole('button', { name: en.approvalDeny }));
    await emit({ type: 'text_delta', seq: 9, text: 'Then I will not.' });
    expect(steps()).toEqual([expect.stringContaining(en.toolDenied)]);
    expect(screen.queryByRole('region', RECORD('approvalDenied'))).toBeNull();
  });

  it('says that nobody answered when the run went on without the person', async () => {
    const { emit } = await openWaiting();
    await emit({ type: 'text_delta', seq: 9, text: 'No answer came.' });
    expect(steps()).toEqual([expect.stringContaining(en.stepExpired)]);
  });
});

it('a step a rule stopped after the chat was opened says so in its row', async () => {
  const live = { runId: 'run-1', toolCallId: 'c1' };
  const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual', messages: { [THREAD.id]: [{ role: 'user', text: 'go' }, { role: 'assistant', text: 'I will.', tools: [{ name: 'Bash', input: { command: 'dir' }, status: 'pending', live }] }] } });
  render(<ChatView bridge={bridge} threadId={THREAD.id} />);
  await screen.findByText('I will.');
  act(() => bridge.emit({ threadId: THREAD.id, event: { runId: 'run-1', type: 'tool_refused', seq: 5, toolCallId: 'c1', never: { ruleId: null } } }));
  expect(await screen.findByText(en.toolNever)).toBeInTheDocument();
});

it('a step the bot is on when the chat is opened is shown once', async () => {
  const tool = { toolCallId: 'c7', name: 'Bash', input: { command: 'pnpm build' } };
  const tools: MockStoredTool[] = [{ name: 'Bash', input: tool.input, status: 'approved', live: { runId: 'run-9', toolCallId: 'c7' } }];
  const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual', messages: { [THREAD.id]: [{ role: 'user', text: 'build' }, { role: 'assistant', text: 'I will build.', tools }] } });
  render(<ChatView bridge={bridge} threadId={THREAD.id} liveRun={{ runId: 'run-9', threadId: THREAD.id, botId: null, doing: 'tool', act: 'running', line: 'pnpm build', tool, since: Date.now() }} />);
  await screen.findByText('I will build.');
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Running a command'));
  expect(screen.getAllByText('pnpm build')).toHaveLength(1);
});
