import { describe, expect, it } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import { fillTemplate } from '../src/galaxy/model';
import { createMockBridge, SAMPLE_THREADS, type MockBridge } from '../src/mockBridge';
import en from '../src/i18n/en.json';

const CHAT = SAMPLE_THREADS[1] as (typeof SAMPLE_THREADS)[number];

it('a message in an archived chat brings it back while its run still waits: the notice goes, and Needs you says its name', async () => {
  const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' });
  render(<App bridge={bridge} />);
  const user = userEvent.setup();
  const row = () => document.querySelector<HTMLElement>(`.thread-pick[data-thread="${CHAT.id}"]`);
  await waitFor(() => expect(row()).not.toBeNull());
  await user.click(row() as HTMLElement);
  await screen.findByRole('heading', { level: 2, name: CHAT.title });
  await user.click(screen.getByRole('button', { name: fillTemplate(en.chatRowMore, { name: CHAT.title }) }));
  await user.click(screen.getByRole('menuitem', { name: en.chatArchive }));
  await screen.findByRole('region', { name: en.chatGoneLabel });
  await waitFor(() => expect(row()).toBeNull());

  // An archived chat is still found by its name.
  await user.keyboard('{Control>}k{/Control}');
  await user.type(screen.getByRole('combobox'), CHAT.title);
  await user.click(await screen.findByRole('option', { name: new RegExp(CHAT.title) }));
  await screen.findByRole('heading', { level: 2, name: CHAT.title });
  await user.type(screen.getByRole('textbox', { name: en.chatPromptLabel }), 'Look again{Enter}');
  await waitFor(() => expect(bridge.sent).toMatchObject([{ threadId: CHAT.id }]));
  bridge.emit({ threadId: CHAT.id, event: { type: 'approval_request', runId: 'run-1', seq: 1, approvalId: 'a-1', toolCallId: 'tc-1', tool: 'Bash', summary: 'dir', risk: 'high' } });

  const needs = await screen.findByRole('list', { name: en.sideNeedsYou });
  await waitFor(() => expect(within(needs).getByText(CHAT.title)).toBeInTheDocument());
  await waitFor(() => expect(row()).not.toBeNull());
  await waitFor(() => expect(screen.queryByRole('region', { name: en.chatGoneLabel })).toBeNull());
});

describe('a chat that is put away while its bot waits for the person', () => {
  const ASKS = { type: 'approval_request', runId: 'run-1', seq: 1, approvalId: 'a-1', toolCallId: 'tc-1', tool: 'Bash', summary: 'dir', risk: 'high' };
  const row = () => document.querySelector<HTMLElement>(`.thread-pick[data-thread="${CHAT.id}"]`);
  const inSidebar = () => within(screen.getByRole('list', { name: en.sideNeedsYou })).getByRole('button', { name: /dir/ });
  const onHome = () => within(screen.getByRole('region', { name: en.sideNeedsYou })).getByRole('button', { name: /dir/ });
  const pick = async (user: ReturnType<typeof userEvent.setup>, item: string) => {
    await user.click(screen.getByRole('button', { name: fillTemplate(en.chatRowMore, { name: CHAT.title }) }));
    await user.click(screen.getByRole('menuitem', { name: item }));
  };
  async function waiting(bridge: MockBridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' })) {
    render(<App bridge={bridge} />);
    await waitFor(() => expect(row()).not.toBeNull());
    act(() => bridge.emit({ threadId: CHAT.id, event: ASKS }));
    await waitFor(() => expect(inSidebar()).toHaveTextContent(CHAT.title));
    return { bridge, user: userEvent.setup() };
  }

  it('is still named in the sidebar and on Home when it is archived, and by its new name when it gets one', async () => {
    const { bridge, user } = await waiting();
    await pick(user, en.chatArchive);
    await waitFor(() => expect(row()).toBeNull());
    expect(inSidebar()).toHaveTextContent(CHAT.title);
    expect(onHome()).toHaveTextContent(CHAT.title);
    // A name main gives it, and one the person does.
    act(() => bridge.renameThread(CHAT.id, 'Named by main'));
    await waitFor(() => expect(inSidebar()).toHaveTextContent('Named by main'));
    await act(() => bridge.invoke('thread.rename', { threadId: CHAT.id, title: 'Named by me' }));
    await waitFor(() => expect(inSidebar()).toHaveTextContent('Named by me'));
    expect(onHome()).toHaveTextContent('Named by me');
    // The row leads to the chat, which has its name as well.
    await user.click(inSidebar());
    expect(await screen.findByRole('heading', { level: 2, name: 'Named by me' })).toBeInTheDocument();
  });

  it('is still named, and still waits, when the app opens and it was archived before', async () => {
    const mock = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' });
    await mock.invoke('thread.archive', { threadId: CHAT.id, on: true });
    const asks = { approvalId: 'a-1', runId: 'run-1', toolCallId: 'tc-1', tool: 'Bash', summary: 'dir', risk: 'high' };
    const invoke = ((channel: Parameters<MockBridge['invoke']>[0], payload: { threadId?: string }) =>
      channel === 'approval.listPending' && payload.threadId === CHAT.id ? Promise.resolve({ ok: true, data: { approvals: [asks] } }) : mock.invoke(channel, payload as never)) as MockBridge['invoke'];
    render(<App bridge={Object.create(mock, { invoke: { value: invoke } }) as MockBridge} />);
    await waitFor(() => expect(inSidebar()).toHaveTextContent(CHAT.title));
    expect(onHome()).toHaveTextContent(CHAT.title);
  });

  it('is never called a new chat while it is being deleted, and is no longer asked about once its run stopped', async () => {
    const { bridge, user } = await waiting();
    await pick(user, en.chatDelete);
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: en.chatDeleteYes }));
    await waitFor(() => expect(row()).toBeNull());
    expect(inSidebar()).toHaveTextContent(CHAT.title);
    act(() => bridge.emit({ threadId: CHAT.id, event: { type: 'result', runId: 'run-1', seq: 2, status: 'cancelled' } }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /dir/ })).toBeNull());
  });
});
