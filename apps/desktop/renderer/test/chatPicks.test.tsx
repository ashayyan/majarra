import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ChatView } from '../src/chat/ChatView';
import { createThread } from '../src/chat/api';
import { initialPicks, picksPayload } from '../src/chat/ChatPicks';
import type { MajarraBridge } from '../src/bridge';
import { createMockBridge, SAMPLE_BOTS, SAMPLE_THREADS, type MockBridge } from '../src/mockBridge';
import en from '../src/i18n/en.json';

const PROMPT = 'build me a page';

async function listed(bridge: MockBridge) {
  const r = (await bridge.invoke('thread.list', {})) as { ok: boolean; data?: unknown };
  if (!r.ok) throw new Error('list failed');
  return r.data as { id: string; mode?: string; model?: string; botId?: string }[];
}

async function send(text = PROMPT) {
  const user = userEvent.setup();
  await user.click(screen.getByRole('textbox', { name: en.chatPromptLabel }));
  await user.keyboard(text);
  await user.keyboard('{Enter}');
}

/** Dec 17 tidy-up: a new chat's mode and model wait in the composer's "+" menu. */
function openPicks() {
  fireEvent.click(screen.getByRole('button', { name: en.chatPlusMenu }));
  fireEvent.click(screen.getByRole('menuitemcheckbox', { name: en.chatPicksMenu }));
}

describe("a new chat's mode and model", () => {
  it('a plain chat starts asking for risky steps, with the default model', () => {
    render(<ChatView bridge={createMockBridge({ reply: 'manual' })} threadId={null} />);
    openPicks();
    expect(screen.getByRole('combobox', { name: en.chatModeLabel })).toHaveValue('ask_risky');
    expect(screen.getByRole('combobox', { name: en.chatModelLabel })).toHaveValue('');
    expect(screen.queryByText(en.chatModeFullHint)).toBeNull();
  });

  it('sends the picked mode and model with the new chat, and says what Full access still asks', async () => {
    const bridge = createMockBridge({ reply: 'manual' });
    const onThreadCreated = vi.fn();
    render(<ChatView bridge={bridge} threadId={null} onThreadCreated={onThreadCreated} />);
    openPicks();
    const user = userEvent.setup();
    await user.selectOptions(screen.getByRole('combobox', { name: en.chatModeLabel }), 'full_access');
    await user.click(screen.getByRole('button', { name: en.chatModeFullConfirm }));
    expect(screen.getByText(en.chatModeFullHint)).toBeInTheDocument();
    await user.selectOptions(screen.getByRole('combobox', { name: en.chatModelLabel }), 'sonnet');
    await send();
    await waitFor(() => expect(onThreadCreated).toHaveBeenCalledTimes(1));
    const id = onThreadCreated.mock.calls[0]?.[0] as string;
    const made = (await listed(bridge)).find((t) => t.id === id);
    expect(made).toMatchObject({ mode: 'full_access', model: 'sonnet' });
    // Picked once: the chat keeps them, and the picker goes away.
    expect(screen.queryByRole('combobox', { name: en.chatModeLabel })).toBeNull();
  });

  it('Full access shows a warning and needs a second press; until then the chat keeps its mode (P7-F2)', async () => {
    const bridge = createMockBridge({ reply: 'manual' });
    const onThreadCreated = vi.fn();
    render(<ChatView bridge={bridge} threadId={null} onThreadCreated={onThreadCreated} />);
    openPicks();
    const user = userEvent.setup();
    const mode = screen.getByRole('combobox', { name: en.chatModeLabel });
    await user.selectOptions(mode, 'ask_always');
    await user.selectOptions(mode, 'full_access');
    // Not on yet: the warning asks, the picker still says the mode in force.
    expect(mode).toHaveValue('ask_always');
    const warning = screen.getByRole('group', { name: en.chatModeFullWarning });
    expect(warning).toBeInTheDocument();
    expect(screen.queryByText(en.chatModeFullHint)).toBeNull();
    const confirm = screen.getByRole('button', { name: en.chatModeFullConfirm });
    expect(confirm).toHaveFocus();
    // Cancel: nothing changes, focus goes back to the picker.
    await user.click(screen.getByRole('button', { name: en.chatModeFullCancel }));
    expect(screen.queryByRole('group', { name: en.chatModeFullWarning })).toBeNull();
    expect(mode).toHaveValue('ask_always');
    expect(mode).toHaveFocus();
    // Esc steps back too.
    await user.selectOptions(mode, 'full_access');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('group', { name: en.chatModeFullWarning })).toBeNull();
    await send();
    await waitFor(() => expect(onThreadCreated).toHaveBeenCalledTimes(1));
    const id = onThreadCreated.mock.calls[0]?.[0] as string;
    expect((await listed(bridge)).find((t) => t.id === id)).toMatchObject({ mode: 'ask_always' });
  });

  it('every other mode applies at once and reaches the new chat (P7-F2)', async () => {
    for (const [picked, sent] of [
      ['ask_always', 'ask_always'],
      ['ask_risky', undefined],
    ] as const) {
      const bridge = createMockBridge({ reply: 'manual' });
      const onThreadCreated = vi.fn();
      const { unmount } = render(<ChatView bridge={bridge} threadId={null} onThreadCreated={onThreadCreated} />);
      openPicks();
      const user = userEvent.setup();
      await user.selectOptions(screen.getByRole('combobox', { name: en.chatModeLabel }), picked);
      expect(screen.queryByRole('group', { name: en.chatModeFullWarning })).toBeNull();
      await send();
      await waitFor(() => expect(onThreadCreated).toHaveBeenCalledTimes(1));
      const id = onThreadCreated.mock.calls[0]?.[0] as string;
      expect((await listed(bridge)).find((t) => t.id === id)?.mode).toBe(sent);
      unmount();
    }
  });

  it("a bot's chat can turn Full access on only with the second press, and go back to the bot's level", async () => {
    const bot = SAMPLE_BOTS[0] as (typeof SAMPLE_BOTS)[number];
    const bridge = createMockBridge({ reply: 'manual', bots: SAMPLE_BOTS });
    render(<ChatView bridge={bridge} threadId={null} bot={{ id: bot.id, name: bot.name }} />);
    openPicks();
    const user = userEvent.setup();
    const mode = screen.getByRole('combobox', { name: en.chatModeLabel });
    await user.selectOptions(mode, 'full_access');
    expect(mode).toHaveValue('');
    await user.click(screen.getByRole('button', { name: en.chatModeFullConfirm }));
    expect(mode).toHaveValue('full_access');
    await user.selectOptions(mode, '');
    expect(mode).toHaveValue('');
    expect(screen.queryByText(en.chatModeFullHint)).toBeNull();
  });

  it("a bot's chat keeps its bot's level and model unless a mode is picked", async () => {
    const bot = SAMPLE_BOTS[0] as (typeof SAMPLE_BOTS)[number];
    const bridge = createMockBridge({ reply: 'manual', bots: SAMPLE_BOTS });
    const botId = bot.id;
    const onThreadCreated = vi.fn();
    render(<ChatView bridge={bridge} threadId={null} bot={{ id: botId, name: bot.name }} onThreadCreated={onThreadCreated} />);
    openPicks();
    expect(screen.getByRole('combobox', { name: en.chatModeLabel })).toHaveValue('');
    expect(screen.getByRole('option', { name: en.chatModeBot })).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: en.chatModelLabel })).toBeNull();
    await send();
    await waitFor(() => expect(onThreadCreated).toHaveBeenCalledTimes(1));
    const id = onThreadCreated.mock.calls[0]?.[0] as string;
    const thread = (await listed(bridge)).find((t) => t.id === id);
    expect(thread?.botId).toBe(botId);
    expect(thread?.mode).toBeUndefined();
    expect(thread?.model).toBeUndefined();
  });

  it('says what a run on the picked model really cost lately, and reads it only for a plain chat (P3-F1)', async () => {
    const engines = () => [
      { engine: 'claude', model: 'claude-sonnet-4-5', runs: 3, costedRuns: 3, costUsd: 0.3, costEstimated: false },
      { engine: 'claude', model: 'claude-opus-4-5', runs: 1, costedRuns: 1, costUsd: 0.9, costEstimated: false },
    ];
    const bridge = createMockBridge({ reply: 'manual', usage: { runs: {}, daily: () => [], engines } });
    render(<ChatView bridge={bridge} threadId={null} />);
    openPicks();
    const model = screen.getByRole('combobox', { name: en.chatModelLabel });
    await waitFor(() => expect(model).toHaveAccessibleDescription('About $0.30 a run, the average of 4 runs in the last 30 days.'));
    const user = userEvent.setup();
    await user.selectOptions(model, 'sonnet');
    expect(model).toHaveAccessibleDescription('About $0.10 a run, the average of 3 runs in the last 30 days.');
    await user.selectOptions(model, 'haiku');
    expect(model).toHaveAccessibleDescription(en.runCostNone);
  });

  it("a bot's chat reads no cost: its model is the bot's", async () => {
    const bot = SAMPLE_BOTS[0] as (typeof SAMPLE_BOTS)[number];
    const mock = createMockBridge({ reply: 'manual', bots: SAMPLE_BOTS });
    const invoke = vi.fn((channel: Parameters<MajarraBridge['invoke']>[0], payload: unknown) => mock.invoke(channel, payload as never));
    const bridge: MajarraBridge = { ...mock, invoke: invoke as MajarraBridge['invoke'] };
    render(<ChatView bridge={bridge} threadId={null} bot={{ id: bot.id, name: bot.name }} />);
    openPicks();
    await screen.findByRole('combobox', { name: en.chatModeLabel });
    expect(invoke.mock.calls.some(([channel]) => channel === 'usage.engines')).toBe(false);
  });

  it('an open chat shows no picker', async () => {
    const open = SAMPLE_THREADS[0] as (typeof SAMPLE_THREADS)[number];
    const bridge = createMockBridge({
      threads: SAMPLE_THREADS,
      messages: { [open.id]: [{ role: 'user', text: 'What is the plan?' }] },
    });
    render(<ChatView bridge={bridge} threadId={open.id} />);
    await screen.findByRole('list', { name: en.chatMessages });
    expect(screen.queryByRole('combobox', { name: en.chatModeLabel })).toBeNull();
  });

  it('the payload drops what does not apply', () => {
    expect(picksPayload(initialPicks(false), false)).toEqual({});
    expect(picksPayload({ mode: 'ask_risky', model: 'opus' }, false)).toEqual({ model: 'opus' });
    expect(picksPayload(initialPicks(true), true)).toEqual({});
    expect(picksPayload({ mode: 'ask_always', model: 'opus' }, true)).toEqual({ mode: 'ask_always' });
    expect(picksPayload({ mode: 'full_access', model: 'haiku' }, false)).toEqual({ mode: 'full_access', model: 'haiku' });
  });

  it('createThread never sends picks for a room', async () => {
    const invoke = vi.fn().mockResolvedValue({ ok: true, data: { id: '11111111-1111-4111-8111-111111111111' } });
    const bridge = { invoke } as unknown as MajarraBridge;
    await createThread(bridge, 'x', { roomId: 'r1' }, { mode: 'full_access', model: 'opus' });
    expect(invoke).toHaveBeenCalledWith('thread.create', { title: 'x', roomId: 'r1' });
    await createThread(bridge, 'y', undefined, { mode: 'ask_always', model: '' });
    expect(invoke).toHaveBeenLastCalledWith('thread.create', { title: 'y', mode: 'ask_always' });
  });
});
