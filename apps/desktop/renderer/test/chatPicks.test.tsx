import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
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

/** The composer's chip for one choice: its name says what is in force. */
const chip = (choice: string, current: string) => screen.getByRole('button', { name: `${choice}: ${current}` });
const ask = (current: string) => chip(en.chatModeLabel, current);

async function pick(user: ReturnType<typeof userEvent.setup>, choice: string, option: string) {
  await user.click(screen.getByRole('button', { name: new RegExp(`^${choice}: `) }));
  await user.click(screen.getByRole('menuitemradio', { name: option }));
}

describe("a new chat's mode and model", () => {
  it('a plain chat starts asking for risky steps, with the default model', async () => {
    render(<ChatView bridge={createMockBridge({ reply: 'manual' })} threadId={null} />);
    const user = userEvent.setup();
    expect(chip(en.chatModelLabel, en.chatModelDefault)).toHaveTextContent(en.chatModelDefault);
    await user.click(ask(en.chatModeAskRisky));
    expect(screen.getByRole('menu', { name: en.chatModeLabel })).toBeInTheDocument();
    expect(screen.getAllByRole('menuitemradio').map((o) => o.textContent)).toEqual([en.chatModeAskAlways, en.chatModeAskRisky, en.chatModeFull]);
    expect(screen.getByRole('menuitemradio', { name: en.chatModeAskRisky })).toBeChecked();
    expect(screen.queryByText(en.chatModeFullHint)).toBeNull();
  });

  it('the arrows move, Enter picks, Escape closes back to the chip and stops no reply', async () => {
    render(<ChatView bridge={createMockBridge({ reply: 'manual' })} threadId={null} />);
    const user = userEvent.setup();
    const escaped = vi.fn();
    window.addEventListener('keydown', escaped);
    ask(en.chatModeAskRisky).focus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitemradio', { name: en.chatModeAskRisky })).toHaveFocus();
    await user.keyboard('{Home}');
    expect(screen.getByRole('menuitemradio', { name: en.chatModeAskAlways })).toHaveFocus();
    await user.keyboard('{ArrowUp}');
    expect(screen.getByRole('menuitemradio', { name: en.chatModeFull })).toHaveFocus();
    escaped.mockClear();
    await user.keyboard('{Escape}');
    window.removeEventListener('keydown', escaped);
    expect(escaped).not.toHaveBeenCalled();
    expect(screen.queryByRole('menu')).toBeNull();
    expect(ask(en.chatModeAskRisky)).toHaveFocus();
    await user.keyboard('{Enter}{Home}{Enter}');
    expect(ask(en.chatModeAskAlways)).toHaveFocus();
  });

  it('sends the picked mode and model with the new chat, and says what Full access still asks', async () => {
    const bridge = createMockBridge({ reply: 'manual' });
    const onThreadCreated = vi.fn();
    render(<ChatView bridge={bridge} threadId={null} onThreadCreated={onThreadCreated} />);
    const user = userEvent.setup();
    await pick(user, en.chatModeLabel, en.chatModeFull);
    await user.click(screen.getByRole('button', { name: en.chatModeFullConfirm }));
    await user.click(ask(en.chatModeFull));
    expect(screen.getByRole('menu')).toHaveAccessibleDescription(en.chatModeFullHint);
    await user.keyboard('{Escape}');
    await pick(user, en.chatModelLabel, en.chatModelSonnet);
    await send();
    await waitFor(() => expect(onThreadCreated).toHaveBeenCalledTimes(1));
    const id = onThreadCreated.mock.calls[0]?.[0] as string;
    const made = (await listed(bridge)).find((t) => t.id === id);
    expect(made).toMatchObject({ mode: 'full_access', model: 'sonnet' });
    // The chat keeps them, and the chips still say so.
    expect(ask(en.chatModeFull)).toBeInTheDocument();
    expect(chip(en.chatModelLabel, en.chatModelSonnet)).toBeInTheDocument();
  });

  it('Full access shows a warning and needs a second press; until then the chat keeps its mode (P7-F2)', async () => {
    const bridge = createMockBridge({ reply: 'manual' });
    const onThreadCreated = vi.fn();
    render(<ChatView bridge={bridge} threadId={null} onThreadCreated={onThreadCreated} />);
    const user = userEvent.setup();
    await pick(user, en.chatModeLabel, en.chatModeAskAlways);
    await pick(user, en.chatModeLabel, en.chatModeFull);
    // Not on yet: the warning asks, the chip still says the mode in force.
    expect(ask(en.chatModeAskAlways)).toBeInTheDocument();
    expect(screen.getByRole('group', { name: en.chatModeFullWarning })).toBeInTheDocument();
    expect(screen.queryByText(en.chatModeFullHint)).toBeNull();
    expect(screen.getByRole('button', { name: en.chatModeFullConfirm })).toHaveFocus();
    // Cancel: nothing changes, and the menu is back on the mode in force.
    await user.click(screen.getByRole('button', { name: en.chatModeFullCancel }));
    expect(screen.queryByRole('group', { name: en.chatModeFullWarning })).toBeNull();
    expect(screen.getByRole('menuitemradio', { name: en.chatModeAskAlways })).toHaveFocus();
    // Esc steps back too, first to the menu and then out of it.
    await user.click(screen.getByRole('menuitemradio', { name: en.chatModeFull }));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('group', { name: en.chatModeFullWarning })).toBeNull();
    await user.keyboard('{Escape}');
    expect(ask(en.chatModeAskAlways)).toHaveFocus();
    await send();
    await waitFor(() => expect(onThreadCreated).toHaveBeenCalledTimes(1));
    const id = onThreadCreated.mock.calls[0]?.[0] as string;
    expect((await listed(bridge)).find((t) => t.id === id)).toMatchObject({ mode: 'ask_always' });
  });

  it('every other mode applies at once and reaches the new chat (P7-F2)', async () => {
    for (const [picked, sent] of [
      [en.chatModeAskAlways, 'ask_always'],
      [en.chatModeAskRisky, undefined],
    ] as const) {
      const bridge = createMockBridge({ reply: 'manual' });
      const onThreadCreated = vi.fn();
      const { unmount } = render(<ChatView bridge={bridge} threadId={null} onThreadCreated={onThreadCreated} />);
      const user = userEvent.setup();
      await pick(user, en.chatModeLabel, picked);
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
    const user = userEvent.setup();
    await pick(user, en.chatModeLabel, en.chatModeFull);
    expect(ask(en.chatModeBot)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: en.chatModeFullConfirm }));
    expect(ask(en.chatModeFull)).toBeInTheDocument();
    await pick(user, en.chatModeLabel, en.chatModeBot);
    expect(ask(en.chatModeBot)).toBeInTheDocument();
    expect(screen.queryByText(en.chatModeFullHint)).toBeNull();
  });

  it("a bot's chat keeps its bot's level and model unless one is picked", async () => {
    const bot = SAMPLE_BOTS[0] as (typeof SAMPLE_BOTS)[number];
    const bridge = createMockBridge({ reply: 'manual', bots: SAMPLE_BOTS });
    const botId = bot.id;
    const onThreadCreated = vi.fn();
    render(<ChatView bridge={bridge} threadId={null} bot={{ id: botId, name: bot.name }} onThreadCreated={onThreadCreated} />);
    expect(ask(en.chatModeBot)).toBeInTheDocument();
    expect(chip(en.chatModelLabel, en.chatModelBot)).toBeInTheDocument();
    await send();
    await waitFor(() => expect(onThreadCreated).toHaveBeenCalledTimes(1));
    const id = onThreadCreated.mock.calls[0]?.[0] as string;
    const thread = (await listed(bridge)).find((t) => t.id === id);
    expect(thread?.botId).toBe(botId);
    expect(thread?.mode).toBeUndefined();
    expect(thread?.model).toBeUndefined();
  });

  it("a plain chat runs on the plan, so its model shows no dollars, whatever the tool reported (P3-F1)", async () => {
    const engines = () => [
      { engine: 'claude', model: 'claude-sonnet-4-5', runs: 3, costedRuns: 3, costUsd: 0.3, costEstimated: false },
      { engine: 'claude', model: 'claude-opus-4-5', runs: 1, costedRuns: 1, costUsd: 0.9, costEstimated: false },
    ];
    const bridge = createMockBridge({ reply: 'manual', usage: { runs: {}, daily: () => [], engines } });
    render(<ChatView bridge={bridge} threadId={null} />);
    const user = userEvent.setup();
    await user.click(chip(en.chatModelLabel, en.chatModelDefault));
    await waitFor(() => expect(screen.getByRole('menu')).toHaveAccessibleDescription(en.runCostPlan));
    await user.click(screen.getByRole('menuitemradio', { name: en.chatModelSonnet }));
    await user.click(chip(en.chatModelLabel, en.chatModelSonnet));
    expect(screen.getByRole('menu')).toHaveAccessibleDescription(en.runCostPlan);
  });

  it("a bot's chat reads no cost: it is the bot's to pay", async () => {
    const bot = SAMPLE_BOTS[0] as (typeof SAMPLE_BOTS)[number];
    const mock = createMockBridge({ reply: 'manual', bots: SAMPLE_BOTS });
    const invoke = vi.fn((channel: Parameters<MajarraBridge['invoke']>[0], payload: unknown) => mock.invoke(channel, payload as never));
    const bridge: MajarraBridge = { ...mock, invoke: invoke as MajarraBridge['invoke'] };
    render(<ChatView bridge={bridge} threadId={null} bot={{ id: bot.id, name: bot.name }} />);
    await userEvent.setup().click(ask(en.chatModeBot));
    expect(invoke.mock.calls.some(([channel]) => channel === 'usage.engines')).toBe(false);
  });

  it('an open chat says its own mode and model on the same chips', async () => {
    const open = SAMPLE_THREADS[0] as (typeof SAMPLE_THREADS)[number];
    const bridge = createMockBridge({
      threads: SAMPLE_THREADS,
      messages: { [open.id]: [{ role: 'user', text: 'What is the plan?' }] },
    });
    render(<ChatView bridge={bridge} threadId={open.id} />);
    await screen.findByRole('list', { name: en.chatMessages });
    expect(ask(en.chatModeAskRisky)).toBeInTheDocument();
    expect(chip(en.chatModelLabel, en.chatModelDefault)).toBeInTheDocument();
  });

  it('the payload drops what does not apply', () => {
    const runs = (model: string) => ({ engine: null, model, effort: null });
    expect(picksPayload(initialPicks(false), false)).toEqual({});
    expect(picksPayload({ mode: 'ask_risky', choice: runs('opus') }, false)).toEqual({ model: 'opus' });
    expect(picksPayload(initialPicks(true), true)).toEqual({});
    expect(picksPayload({ mode: 'ask_always', choice: runs('opus') }, true)).toEqual({ mode: 'ask_always' });
    expect(picksPayload({ mode: 'full_access', choice: runs('haiku') }, false)).toEqual({ mode: 'full_access', model: 'haiku' });
    // Another engine is set on the new chat before its first run: its model says nothing to thread.create.
    expect(picksPayload({ mode: 'ask_risky', choice: { engine: 'codex', model: 'gpt-5', effort: null } }, false)).toEqual({});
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
