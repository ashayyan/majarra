import { describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ChatView } from '../src/chat/ChatView';
import type { MajarraBridge, ThreadSummary } from '../src/bridge';
import { createMockBridge, SAMPLE_THREADS, type MockBridge } from '../src/mockBridge';
import en from '../src/i18n/en.json';

// P7-B1: edit from here. An edited prompt goes on in a new chat; the source chat stays as it was.
const THREAD = SAMPLE_THREADS[0] as ThreadSummary;
const FIRST = 'What is the plan?';
const SECOND = 'And then?';
const EDITED = 'What is the plan for one week?';

function bridgeWithHistory(extra: Parameters<typeof createMockBridge>[0] = {}): MockBridge {
  return createMockBridge({
    threads: SAMPLE_THREADS,
    messages: {
      [THREAD.id]: [
        { role: 'user', text: FIRST },
        { role: 'assistant', text: 'We start with Electron.' },
        { role: 'user', text: SECOND },
        { role: 'assistant', text: 'Then the tests.' },
      ],
    },
    reply: 'manual',
    ...extra,
  });
}

const nextFrame = () => act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
const editButtons = () => screen.queryAllByRole('button', { name: en.chatEditOne });
const texts = () => screen.getAllByRole('article').map((a) => a.textContent);

async function storedIds(bridge: MajarraBridge, threadId: string): Promise<{ id: string; text: string }[]> {
  const r = (await bridge.invoke('thread.get', { threadId })) as { ok: true; data: { messages: { id: string; text: string }[] } };
  return r.data.messages.map((m) => ({ id: m.id, text: m.text }));
}

async function open(bridge: MajarraBridge, onThreadCreated?: (id: string) => void) {
  render(<ChatView bridge={bridge} threadId={THREAD.id} onThreadCreated={onThreadCreated} />);
  await screen.findByRole('list', { name: en.chatMessages });
  return userEvent.setup();
}

async function editFirst(user: ReturnType<typeof userEvent.setup>) {
  await user.click(editButtons()[0] as HTMLElement);
  const box = screen.getByRole('textbox', { name: en.chatPromptLabel });
  expect(box).toHaveValue(FIRST);
  expect(box).toHaveFocus();
  await user.clear(box);
  await user.keyboard(EDITED);
  return box;
}

describe('ChatView: edit from here (P7-B1)', () => {
  it('the new chat keeps the source chat’s mode and model, and its composer says so', async () => {
    const bridge = bridgeWithHistory({ threads: [{ ...THREAD, mode: 'full_access', model: 'haiku' }, ...SAMPLE_THREADS.slice(1)] });
    const onThreadCreated = vi.fn();
    const user = await open(bridge, onThreadCreated);
    const chips = [`${en.chatModeLabel}: ${en.chatModeFull}`, `${en.chatModelLabel}: ${en.chatModelHaiku}`];
    for (const name of chips) expect(await screen.findByRole('button', { name })).toBeInTheDocument();
    await editFirst(user);
    await user.keyboard('{Enter}');
    await waitFor(() => expect(onThreadCreated).toHaveBeenCalledTimes(1));
    for (const name of chips) expect(screen.getByRole('button', { name })).toBeInTheDocument();
  });

  it('an edit the person left goes on as an edit, not as a new message', async () => {
    const bridge = bridgeWithHistory();
    const user = await open(bridge);
    await editFirst(user);
    cleanup();
    await open(bridge);
    expect(await screen.findByText(en.chatEditing)).toBeInTheDocument();
    const box = screen.getByRole('textbox', { name: en.chatPromptLabel });
    expect(box).toHaveValue(EDITED);
    await user.click(box);
    await user.keyboard('{Enter}');
    await waitFor(() => expect(bridge.forks.map((f) => f.text)).toEqual([EDITED]));
    expect(bridge.sent).toEqual([]);
    expect(texts()).toEqual([EDITED]);
  });

  it('sends the edited prompt into a new chat holding only what came before it', async () => {
    const bridge = bridgeWithHistory();
    const before = await storedIds(bridge, THREAD.id);
    const onThreadCreated = vi.fn();
    const user = await open(bridge, onThreadCreated);
    expect(editButtons()).toHaveLength(2);

    await editFirst(user);
    expect(screen.getByText(en.chatEditing)).toBeInTheDocument();
    // Dec 17 tidy-up: Attach lives in the "+" menu, and an edit offers no files there.
    await user.click(screen.getByRole('button', { name: en.chatPlusMenu }));
    expect(screen.queryByRole('menuitem', { name: en.chatAttachFiles })).toBeNull();
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('textbox', { name: en.chatPromptLabel }));
    await user.keyboard('{End}');
    await user.keyboard('{Enter}');

    await waitFor(() => expect(onThreadCreated).toHaveBeenCalledTimes(1));
    const fork = bridge.forks[0];
    expect(bridge.forks).toEqual([
      { threadId: THREAD.id, messageId: before[0]?.id, text: EDITED, newThreadId: expect.any(String) as string },
    ]);
    expect(onThreadCreated).toHaveBeenCalledWith(fork?.newThreadId);
    expect(bridge.sent).toEqual([]);
    expect(texts()).toEqual([EDITED]);
    expect(screen.queryByText(en.chatEditing)).not.toBeInTheDocument();

    // The reply streams under the new chat's id; the source chat is untouched.
    act(() => bridge.emit({ threadId: fork?.newThreadId, event: { runId: 'run-f', type: 'text_delta', seq: 0, text: 'One week is enough.' } }));
    await nextFrame();
    expect(screen.getByText('One week is enough.')).toBeInTheDocument();
    expect(await storedIds(bridge, THREAD.id)).toEqual(before);
    expect((await storedIds(bridge, fork?.newThreadId ?? '')).map((m) => m.text)).toEqual([EDITED]);
  });

  it('keeps the new chat’s first events that arrive before main answers', async () => {
    const mock = bridgeWithHistory();
    const bridge: MajarraBridge = {
      ...mock,
      invoke: (async (channel: string, payload: unknown) => {
        const r = (await mock.invoke(channel as 'thread.fork', payload as never)) as { ok: boolean; data?: { thread: { id: string } } };
        // Main starts the run before the reply to thread.fork arrives.
        if (channel === 'thread.fork' && r.ok && r.data) {
          mock.emit({ threadId: r.data.thread.id, event: { runId: 'run-f', type: 'text_delta', seq: 0, text: 'It came early. ' } });
        }
        return r;
      }) as MajarraBridge['invoke'],
    };
    const user = await open(bridge);
    await editFirst(user);
    await user.keyboard('{Enter}');
    await screen.findByText('It came early.', { exact: false });

    const fork = mock.forks[0];
    act(() => mock.emit({ threadId: fork?.newThreadId, event: { runId: 'run-f', type: 'text_delta', seq: 1, text: 'Then the rest.' } }));
    await nextFrame();
    expect(screen.getAllByRole('article').at(-1)).toHaveTextContent('It came early. Then the rest.');
  });

  it('Cancel edit leaves the chat as it was', async () => {
    const bridge = bridgeWithHistory();
    const user = await open(bridge);
    await user.click(editButtons()[1] as HTMLElement);
    expect(screen.getByRole('textbox', { name: en.chatPromptLabel })).toHaveValue(SECOND);
    await user.click(screen.getByRole('button', { name: en.chatEditCancel }));
    expect(screen.getByRole('textbox', { name: en.chatPromptLabel })).toHaveValue('');
    expect(screen.queryByText(en.chatEditing)).not.toBeInTheDocument();
    expect(editButtons()).toHaveLength(2);
    expect(bridge.forks).toEqual([]);
  });

  it('a refused edit brings the chat back with the edit still in the box', async () => {
    const bridge = bridgeWithHistory({ fail: { 'thread.fork': 'NOT_FOUND' } });
    const onThreadCreated = vi.fn();
    const user = await open(bridge, onThreadCreated);
    const shown = texts();
    const box = await editFirst(user);
    await user.keyboard('{Enter}');

    expect(await screen.findByRole('alert')).toHaveTextContent(en.chatSendFailed);
    expect(texts()).toEqual(shown);
    expect(box).toHaveValue(EDITED);
    expect(screen.getByText(en.chatEditing)).toBeInTheDocument();
    expect(onThreadCreated).not.toHaveBeenCalled();
  });

  it('offers no edit while a reply runs; a prompt sent here can be edited once it ends', async () => {
    const bridge = bridgeWithHistory();
    const user = await open(bridge);
    const box = screen.getByRole('textbox', { name: en.chatPromptLabel });
    await user.click(box);
    await user.keyboard('a new question{Enter}');
    await waitFor(() => expect(bridge.sent).toHaveLength(1));
    expect(editButtons()).toHaveLength(0);

    act(() => bridge.emit({ threadId: THREAD.id, event: { runId: 'run-1', type: 'result', seq: 0, status: 'completed' } }));
    await waitFor(() => expect(editButtons()).toHaveLength(3));
    const log = screen.getByRole('list', { name: en.chatMessages });
    const lastPrompt = within(log).getAllByRole('article').filter((a) => a.textContent === 'a new question');
    expect(lastPrompt).toHaveLength(1);
  });

  it('after an edit, the kept messages belong to the source chat and offer no edit', async () => {
    const bridge = bridgeWithHistory();
    const user = await open(bridge);
    await user.click(editButtons()[1] as HTMLElement);
    await user.keyboard(' And the budget?');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(bridge.forks).toHaveLength(1));
    expect(texts()).toEqual([FIRST, 'We start with Electron.', `${SECOND} And the budget?`]);

    const fork = bridge.forks[0];
    act(() => bridge.emit({ threadId: fork?.newThreadId, event: { runId: 'run-f', type: 'result', seq: 0, status: 'completed' } }));
    // Only the new prompt, stored in the new chat, can be edited from here.
    await waitFor(() => expect(editButtons()).toHaveLength(1));
  });
});
