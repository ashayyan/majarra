import { describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MajarraBridge, ThreadSummary } from '../src/bridge';
import { ChatView } from '../src/chat/ChatView';
import { versionsOf } from '../src/chat/Versions';
import { WhyMark } from '../src/chat/WhyMark';
import { createMockBridge, SAMPLE_THREADS } from '../src/mockBridge';
import en from '../src/i18n/en.json';

vi.mock('../src/chat/ready', () => ({ CHAT_READY: true }));

const THREAD = SAMPLE_THREADS[1] as ThreadSummary;
const TALK = [
  { role: 'user' as const, text: 'First question' },
  { role: 'assistant' as const, text: 'First answer' },
  { role: 'user' as const, text: 'Second question' },
  { role: 'assistant' as const, text: 'Second answer' },
];
const fill = (template: string, values: Record<string, string>) => Object.entries(values).reduce((s, [k, v]) => s.replace(`{${k}}`, v), template);

async function open(extra: Partial<Parameters<typeof ChatView>[0]> = {}, messages: Parameters<typeof createMockBridge>[0] = {}) {
  const mock = createMockBridge({ threads: SAMPLE_THREADS.map((t) => ({ ...t })), messages: { [THREAD.id]: TALK }, reply: 'manual', ...messages });
  const invoke = vi.fn(mock.invoke);
  const onOpenThread = vi.fn();
  render(<ChatView bridge={{ ...mock, invoke } as MajarraBridge} threadId={THREAD.id} onOpenThread={onOpenThread} {...extra} />);
  await screen.findByText('Second answer');
  return { mock, invoke, onOpenThread, user: userEvent.setup(), forks: () => invoke.mock.calls.filter(([c]) => c === 'thread.fork').map(([, p]) => p) };
}
const reply = (text: string) => screen.getByText(text).closest('.chat-row') as HTMLElement;

describe('a reply can be asked for again, or gone on from', () => {
  it('asks the same question again in a new chat made before it, and opens that chat', async () => {
    const { user, forks, onOpenThread } = await open();
    await user.click(within(reply('First answer')).getByRole('button', { name: en.chatRetry }));
    await waitFor(() => expect(onOpenThread).toHaveBeenCalledTimes(1));
    expect(forks()).toEqual([{ threadId: THREAD.id, messageId: expect.any(String) as string, text: 'First question' }]);
  });

  it('goes on from a reply in a new chat, and sends nothing', async () => {
    const { user, forks, onOpenThread, invoke } = await open();
    await user.click(within(reply('First answer')).getByRole('button', { name: en.chatFork }));
    await waitFor(() => expect(onOpenThread).toHaveBeenCalledTimes(1));
    expect(forks()).toEqual([{ threadId: THREAD.id, messageId: expect.any(String) as string }]);
    const copy = (await invoke('thread.get', { threadId: onOpenThread.mock.calls[0]?.[0] as string })) as { data: { messages: { text: string }[] } };
    expect(copy.data.messages.map((m) => m.text)).toEqual(['First question', 'First answer']);
  });

  it('finds the stored reply of one that was just written here', async () => {
    const { user, mock, invoke, forks } = await open();
    await user.type(screen.getByRole('textbox', { name: en.chatPromptLabel }), 'Third question{Enter}');
    await waitFor(() => expect(mock.sent).toHaveLength(1));
    act(() => {
      mock.emit({ threadId: THREAD.id, event: { runId: 'run-1', type: 'text_delta', seq: 0, text: 'Third answer' } });
      mock.emit({ threadId: THREAD.id, event: { runId: 'run-1', type: 'result', seq: 1, status: 'completed' } });
    });
    await screen.findByText('Third answer');
    // Main keeps it under an id this view was never told.
    const stored = (await mock.invoke('thread.get', { threadId: THREAD.id })) as { ok: true; data: { messages: unknown[] } };
    stored.data.messages.push({ id: 'stored-reply', role: 'assistant', text: 'Third answer', createdAt: '2026-12-24T10:00:00.000Z' });
    invoke.mockImplementation(((channel: string, payload: unknown) => (channel === 'thread.get' ? Promise.resolve(stored) : mock.invoke(channel as never, payload as never))) as never);
    await user.click(within(reply('Third answer')).getByRole('button', { name: en.chatRetry }));
    await waitFor(() => expect(forks()).toHaveLength(1));
    expect(forks()[0]).toMatchObject({ text: 'Third question' });
  });

  it('says that what a reply changed stays, before it tries again', async () => {
    const changed = [...TALK.slice(0, 3), { role: 'assistant' as const, text: 'Second answer', tools: [{ name: 'Edit', input: { file_path: 'site/index.html' }, status: 'done' as const }] }];
    const { user, forks } = await open({}, { messages: { [THREAD.id]: changed } });
    await user.click(within(reply('Second answer')).getByRole('button', { name: en.chatRetry }));
    const dialog = await screen.findByRole('dialog', { name: en.chatRetry });
    expect(dialog).toHaveTextContent(en.chatRetryChanged);
    expect(forks()).toEqual([]);
    await user.click(within(dialog).getByRole('button', { name: en.chatRetry }));
    await waitFor(() => expect(forks()).toHaveLength(1));
  });

  it('says so when the new chat could not be made', async () => {
    const { user, invoke, onOpenThread } = await open();
    invoke.mockImplementationOnce(() => Promise.reject(new Error('gone')) as never);
    await user.click(within(reply('First answer')).getByRole('button', { name: en.chatFork }));
    expect(await screen.findByText(en.chatForkFailed)).toBeInTheDocument();
    expect(onOpenThread).not.toHaveBeenCalled();
  });
});

describe('versions', () => {
  const chat = (id: string, createdAt: string, from?: string): ThreadSummary => ({ id, title: id, createdAt, updatedAt: createdAt, ...(from && { forkedFrom: { threadId: from, messageId: 'm' } }) });
  const LINKED = [chat('c', '2026-12-03', 'b'), chat('other', '2026-12-01'), chat('b', '2026-12-02', 'a'), chat('a', '2026-12-01')];

  it('are the chats made from one another, oldest first', () => {
    expect(versionsOf(LINKED, 'b')).toEqual(['a', 'b', 'c']);
    expect(versionsOf(LINKED, 'other')).toEqual([]);
    expect(versionsOf(LINKED, null)).toEqual([]);
  });

  it('stay linked after the first chat was deleted, and a loop does not hang', () => {
    expect(versionsOf([chat('b', '2', 'a'), chat('c', '3', 'a')], 'b')).toEqual(['b', 'c']);
    expect(versionsOf([chat('b', '2', 'c'), chat('c', '3', 'b')], 'b')).toEqual(['b', 'c']);
  });

  it('can be walked from the chat', async () => {
    const { user, onOpenThread } = await open({ versions: ['first', THREAD.id, 'last'] });
    expect(screen.getByText(fill(en.chatVersion, { n: '2', total: '3' }))).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: en.chatVersionBefore }));
    await user.click(screen.getByRole('button', { name: en.chatVersionNext }));
    expect(onOpenThread.mock.calls).toEqual([['first'], ['last']]);
  });
});

describe('why another one answered', () => {
  it.each([
    [{ code: 'backup', detail: 'codex RATE_LIMITED' }, fill(en.chatWhyLimit, { engine: 'Codex' })],
    [{ code: 'backup', detail: 'claude AUTH_REQUIRED' }, fill(en.chatWhySignIn, { engine: 'Claude Code' })],
    [{ code: 'backup', detail: 'grok ENGINE_CRASHED' }, fill(en.chatWhyBackup, { engine: 'Grok Build' })],
    [{ code: 'plan_full', detail: 'codex' }, fill(en.chatWhyPlanFull, { engine: 'Codex' })],
    [{ code: 'short_message', detail: 'Reader' }, fill(en.chatWhyShort, { name: 'Reader' })],
    [{ code: 'room_match', detail: 'prices, shop' }, fill(en.chatWhyRoom, { words: 'prices, shop' })],
    [{ code: 'team', detail: 'Site team' }, fill(en.chatWhyTeam, { name: 'Site team' })],
  ] as const)('is said in plain words (%o)', (why, words) => {
    const { container } = render(<WhyMark why={why} />);
    expect(container.textContent?.replace(/[\u2068\u2069]/g, '')).toBe(words);
  });
});
