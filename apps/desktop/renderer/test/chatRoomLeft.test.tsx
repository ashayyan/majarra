import { describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MajarraBridge, ThreadSummary } from '../src/bridge';
import { ChatView } from '../src/chat/ChatView';
import { createMockBridge, SAMPLE_THREADS } from '../src/mockBridge';
import en from '../src/i18n/en.json';

vi.mock('../src/chat/ready', () => ({ CHAT_READY: true }));

const THREAD = SAMPLE_THREADS[1] as ThreadSummary;
const fill = (template: string, values: Record<string, string>) => Object.entries(values).reduce((s, [k, v]) => s.replace(`{${k}}`, v), template);
const context = (over: Record<string, unknown>) => ({ ok: true, data: { engine: 'claude', usedTokens: 64_000, windowTokens: 200_000, compactedAt: null, summed: 0, compacting: false, ...over } });

async function open(answers: Record<string, () => unknown> = {}) {
  const mock = createMockBridge({ threads: SAMPLE_THREADS.map((t) => ({ ...t })), reply: 'manual' });
  const invoke = vi.fn((channel: string, payload: unknown) => {
    const own = answers[channel]?.();
    return own === undefined ? mock.invoke(channel as never, payload as never) : Promise.resolve(own);
  });
  render(<ChatView bridge={{ ...mock, invoke } as unknown as MajarraBridge} threadId={THREAD.id} />);
  const user = userEvent.setup();
  const box = await screen.findByRole('textbox', { name: en.chatPromptLabel });
  return { mock, invoke, user, box };
}
async function openRoom(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: en.chatMore }));
  await user.click(await screen.findByRole('menuitem', { name: new RegExp(en.chatRoom) }));
  return screen.findByRole('dialog', { name: en.chatRoom });
}

describe('how much of a chat fits', () => {
  it('is in the chat menu, in tokens and as a share, and not on the composer while there is room', async () => {
    const { user } = await open();
    const dialog = await openRoom(user);
    expect(dialog).toHaveTextContent(fill(en.chatRoomUsed, { used: '64,000', total: '200,000' }));
    expect(within(dialog).getByRole('meter')).toHaveAttribute('aria-valuenow', '32');
    expect(screen.queryByRole('button', { name: fill(en.chatRoomFull, { percent: '32%' }) })).not.toBeInTheDocument();
  });

  it('never guesses a share for an engine that does not say how much fits', async () => {
    const { user } = await open({ 'thread.context': () => context({ usedTokens: 84_000, windowTokens: null }) });
    const dialog = await openRoom(user);
    expect(dialog).toHaveTextContent('About 84,000 tokens used. This engine does not say how much fits.');
    expect(dialog).not.toHaveTextContent('%');
    expect(within(dialog).queryByRole('meter')).not.toBeInTheDocument();
  });

  it('comes on the composer from 80 percent', async () => {
    let used = 159_000;
    const { mock } = await open({ 'thread.context': () => context({ usedTokens: used }) });
    await waitFor(() => expect(screen.getByRole('button', { name: en.chatMore })).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /full$/ })).not.toBeInTheDocument();
    used = 160_000;
    await act(async () => void (await mock.invoke('thread.compact', { threadId: THREAD.id } as never)));
    expect(await screen.findByRole('button', { name: fill(en.chatRoomFull, { percent: '80%' }) })).toBeInTheDocument();
  });

  it('sums up the older messages, and says what the bot has of them', async () => {
    const { user } = await open();
    const dialog = await openRoom(user);
    await user.click(within(dialog).getByRole('button', { name: en.chatCompact }));
    expect(await within(dialog).findByText(fill(en.chatRoomSummed, { n: '12' }))).toBeInTheDocument();
    expect(within(dialog).getByRole('meter')).toHaveAttribute('aria-valuenow', '9');
  });

  it.each([
    ['started', en.chatCompactStarted],
    ['nothing', en.chatCompactNothing],
    ['busy', en.chatCompactBusy],
    ['unavailable', en.chatCompactNone],
  ])('/compact says what came of it (%s)', async (status, words) => {
    const { user, box } = await open({ 'thread.compact': () => ({ ok: true, data: { status } }) });
    await user.type(box, '/compact{Enter}');
    expect(await screen.findByText(words)).toBeInTheDocument();
    expect(box).toHaveValue('');
  });

  it('/plan turns plan mode on and leaves the words after it in the box', async () => {
    const { user, box, invoke } = await open();
    await user.type(box, '/plan Build a site{Enter}');
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('plan.setMode', { threadId: THREAD.id, on: true }));
    expect(box).toHaveValue('Build a site');
    expect(invoke.mock.calls.some(([c]) => c === 'thread.send')).toBe(false);
  });
});
