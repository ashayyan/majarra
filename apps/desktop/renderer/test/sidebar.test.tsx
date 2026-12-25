import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import { createMockBridge, SAMPLE_BOTS, SAMPLE_ROOMS, SAMPLE_THREADS } from '../src/mockBridge';
import { MORE_PLACES, SIDE_PLACES } from '../src/shell/sidePlaces';
import { askOf, fakeWindow, yesTo } from './helpers';
import en from '../src/i18n/en.json';

let win: ReturnType<typeof fakeWindow> | null = null;
afterEach(() => {
  win?.restore();
  win = null;
});

const side = () => screen.getByRole('navigation', { name: en.sideNav });
const setup = (over: Parameters<typeof createMockBridge>[0] = {}) => {
  const bridge = createMockBridge({ threads: SAMPLE_THREADS, bots: SAMPLE_BOTS, rooms: SAMPLE_ROOMS, reply: 'manual', ...over });
  return { bridge, user: userEvent.setup(), ...render(<App bridge={bridge} />) };
};
const ready = () => within(side()).findByRole('list', { name: en.threadsNav });
const runEvent = (threadId: string, event: object) => ({
  threadId,
  event: { runId: 'live-1', seq: 1, ts: '2026-12-24T10:00:00.000Z', ...event },
});

describe('sidebar: order and names', () => {
  it('goes from what you start to where you go: chats, bots, rooms, recent, then places and the plan', async () => {
    setup();
    await ready();
    const order = [
      screen.getByRole('heading', { level: 1, name: en.wordmark }),
      within(side()).getByRole('button', { name: en.railSearch }),
      within(side()).getByRole('button', { name: en.chatNew }),
      within(side()).getByRole('heading', { name: en.botsNav }),
      within(side()).getByRole('heading', { name: en.roomsNav }),
      within(side()).getByRole('heading', { name: en.threadsNav }),
      within(side()).getByRole('button', { name: en.routinesNav }),
      within(side()).getByRole('button', { name: en.connTitle }),
      within(side()).getByRole('button', { name: en.sideMore }),
      within(side()).getByRole('button', { name: en.settingsTitle }),
      within(side()).getByRole('button', { name: /% used/ }),
    ];
    order.slice(1).forEach((el, i) => {
      expect((order[i] as HTMLElement).compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING, el.textContent ?? '').toBeTruthy();
    });
  });

  it('keeps its places and the More list as data, so a new one is one line', () => {
    expect(SIDE_PLACES.map((p) => p.id)).toEqual(['routines', 'boards', 'library', 'connections', 'more', 'settings']);
    expect(MORE_PLACES.map((p) => p.id)).toEqual(['memory', 'skills', 'team', 'logbook', 'trophies']);
  });

  it('More opens a menu with the five places, by keyboard too', async () => {
    const { user } = setup();
    await ready();
    const more = within(side()).getByRole('button', { name: en.sideMore });
    act(() => more.focus());
    await user.keyboard('{Enter}');
    const menu = screen.getByRole('menu', { name: en.sideMore });
    expect(within(menu).getAllByRole('menuitem').map((i) => i.textContent)).toEqual(MORE_PLACES.map((p) => en[p.name]));
    expect(within(menu).getAllByRole('menuitem')[0]).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(more).toHaveFocus();
  });

  it('marks the place on show', async () => {
    const { user } = setup();
    await ready();
    const apps = within(side()).getByRole('button', { name: en.connTitle });
    expect(apps).not.toHaveAttribute('aria-current');
    // At Home it is New chat, which is where it leads.
    const newChat = within(side()).getByRole('button', { name: en.chatNew });
    expect(newChat).toHaveAttribute('aria-current', 'page');
    await user.click(apps);
    expect(apps).toHaveAttribute('aria-current', 'page');
    expect(newChat).not.toHaveAttribute('aria-current');
    // A place under More marks More, since its own row is not on screen.
    const more = within(side()).getByRole('button', { name: en.sideMore });
    expect(more).not.toHaveAttribute('aria-current');
    await user.click(more);
    await user.click(screen.getByRole('menuitem', { name: en.sideLogbook }));
    expect(more).toHaveAttribute('aria-current', 'true');
    expect(apps).not.toHaveAttribute('aria-current');
  });

  it('gives a cut chat title in full as a tooltip', async () => {
    setup();
    const list = await ready();
    const [thread] = SAMPLE_THREADS;
    expect(within(list).getByRole('button', { name: new RegExp(`^${thread?.title ?? ''}`) })).toHaveAttribute('title', thread?.title);
  });
});

describe('sidebar: needs you', () => {
  it('is not there while nothing waits, and opens the chat that waits', async () => {
    // Without the sample chat whose plan waits.
    const { bridge, user } = setup({ threads: SAMPLE_THREADS.slice(1) });
    await ready();
    expect(within(side()).queryByRole('heading', { name: en.sideNeedsYou })).toBeNull();
    const thread = SAMPLE_THREADS[1];
    if (!thread) throw new Error('no sample chat');
    act(() =>
      bridge.emit(
        runEvent(thread.id, { type: 'approval_request', approvalId: 'a1', toolCallId: 'c1', tool: 'Bash', summary: 'Buy the domain?', risk: 'high' }),
      ),
    );
    const list = within(side()).getByRole('list', { name: en.sideNeedsYou });
    const row = within(list).getByRole('button', { name: /Buy the domain\?/ });
    await user.click(row);
    expect(await screen.findByRole('heading', { level: 2, name: thread.title })).toBeInTheDocument();
    act(() => bridge.emit(runEvent(thread.id, { type: 'result', status: 'completed', seq: 2 })));
    expect(within(side()).queryByRole('heading', { name: en.sideNeedsYou })).toBeNull();
  });

  const ask = { type: 'approval_request', approvalId: 'a1', toolCallId: 'c1', tool: 'Bash', summary: 'Buy the domain?', risk: 'high' };

  it('lists a bot that waits once, with what it asks, since when and its buttons', async () => {
    const [bot] = SAMPLE_BOTS;
    if (!bot) throw new Error('no sample bot');
    const [thread] = SAMPLE_THREADS;
    const { bridge } = setup({ threads: [{ ...thread, id: 'bot-chat', title: 'Prices', botId: bot.id }] as never });
    await ready();
    await within(side()).findByText(bot.name, { selector: '.bot-name' });
    act(() => bridge.emit(runEvent('bot-chat', ask)));
    const list = within(side()).getByRole('list', { name: en.sideNeedsYou });
    expect(within(side()).getAllByText(bot.name, { exact: true })).toHaveLength(1);
    expect(within(list).getByText(bot.name)).toBeInTheDocument();
    expect(list).toHaveTextContent(en.sideNow);
    expect(within(list).getByRole('button', { name: en.botChatWith.replace('{name}', bot.name) })).toBeInTheDocument();
    expect(within(list).getByRole('button', { name: `${bot.name}, ${en.botStateWaiting}: edit` })).toBeInTheDocument();
    // Answered: back among the bots.
    act(() => bridge.emit(runEvent('bot-chat', { type: 'text_delta', text: 'Bought.', seq: 2 })));
    expect(within(within(side()).getByRole('list', { name: en.botsNav })).getByText(bot.name)).toBeInTheDocument();
  });

  it('stops saying so as soon as the person has answered, before the run says anything more', async () => {
    const [bot] = SAMPLE_BOTS;
    const [thread] = SAMPLE_THREADS;
    if (!bot || !thread) throw new Error('no sample bot or chat');
    const { bridge, user } = setup({ threads: [{ ...thread, id: 'bot-chat', title: 'Prices', botId: bot.id }] as never });
    await user.click(within(await ready()).getByRole('button', { name: /^Prices/ }));
    await waitFor(() => expect(screen.getByRole('main').querySelector('.chat')).toHaveAttribute('aria-busy', 'false'));
    act(() => bridge.emit(runEvent('bot-chat', ask)));
    expect(within(side()).getByRole('list', { name: en.sideNeedsYou })).toBeInTheDocument();
    expect(within(side()).getByRole('button', { name: `${bot.name}, ${en.botStateWaiting}: edit` })).toBeInTheDocument();
    // Allowed here. The step runs for minutes and sends nothing meanwhile.
    const card = await screen.findByRole('region', { name: askOf('Bash', bot.name) });
    await user.click(within(card).getByRole('button', { name: yesTo('Bash') }));
    await waitFor(() => expect(within(side()).queryByRole('heading', { name: en.sideNeedsYou })).toBeNull());
    expect(within(side()).queryByText(en.botStateWaiting)).toBeNull();
    expect(within(side()).queryByRole('button', { name: `${bot.name}, ${en.botStateWaiting}: edit` })).toBeNull();
  });

  it('stops saying so when the answer came from the ask bar or the phone: main tells of it in the log', async () => {
    const [bot] = SAMPLE_BOTS;
    const [thread] = SAMPLE_THREADS;
    if (!bot || !thread) throw new Error('no sample bot or chat');
    const { bridge } = setup({ threads: [{ ...thread, id: 'bot-chat', title: 'Prices', botId: bot.id }] as never });
    await ready();
    act(() => bridge.emit(runEvent('bot-chat', ask)));
    expect(within(side()).getByRole('list', { name: en.sideNeedsYou })).toBeInTheDocument();
    act(() => void bridge.appendAudit({ kind: 'approval_decision', threadId: 'bot-chat', runId: 'live-1', botId: bot.id, roomId: null, summary: 'Bash: approved by user' }));
    await waitFor(() => expect(within(side()).queryByRole('heading', { name: en.sideNeedsYou })).toBeNull());
  });

  it('on the open chat it goes to the question and keeps what is being written', async () => {
    const [thread] = SAMPLE_THREADS;
    if (!thread) throw new Error('no sample chat');
    const { bridge, user } = setup();
    await user.click(within(await ready()).getByRole('button', { name: new RegExp(`^${thread.title}`) }));
    await screen.findByRole('heading', { level: 2, name: thread.title });
    const box = () => screen.getByRole('textbox', { name: en.chatPromptLabel });
    await waitFor(() => expect(screen.getByRole('main').querySelector('.chat')).toHaveAttribute('aria-busy', 'false'));
    act(() => bridge.emit(runEvent(thread.id, ask)));
    await screen.findByRole('region', { name: askOf('Bash') });
    await user.type(box(), 'Half a thought');
    const row = within(within(side()).getByRole('list', { name: en.sideNeedsYou })).getByRole('button', { name: /Buy the domain/ });
    expect(row).toHaveAttribute('aria-current', 'true');
    // One place at a time is marked: its row in Recent is the same chat.
    expect(side().querySelectorAll('.side-scroll [aria-current]')).toHaveLength(1);
    await user.click(row);
    expect(box()).toHaveValue('Half a thought');
    expect(screen.getByRole('button', { name: en.approvalDeny })).toHaveFocus();
    // From another screen too.
    await user.click(within(side()).getByRole('button', { name: en.settingsTitle }));
    await user.click(row);
    expect(box()).toHaveValue('Half a thought');
    await waitFor(() => expect(screen.getByRole('button', { name: en.approvalDeny })).toHaveFocus());
    // And from its own row in Recent.
    await user.click(within(await ready()).getByRole('button', { name: new RegExp(`^${thread.title}`) }));
    expect(box()).toHaveValue('Half a thought');
  });
});

describe('sidebar: every row under Needs you has one shape', () => {
  const [general, researcher] = SAMPLE_BOTS;
  const at = '2026-12-20T08:00:00.000Z';
  const chat = (id: string, title: string, botId?: string) => ({ id, title, createdAt: at, updatedAt: at, ...(botId && { botId }) });

  it('is the bot’s planet, the chat, the bot and what is wanted, also for a chat its bot only now began', async () => {
    const { bridge } = setup({ threads: [chat('one', 'Delete the old invoices', researcher?.id)] });
    await ready();
    act(() => bridge.emit(runEvent('one', { type: 'approval_request', approvalId: 'a', toolCallId: 'c', tool: 'Bash', summary: 'dir', risk: 'high' })));
    const row = within(within(side()).getByRole('list', { name: en.sideNeedsYou })).getByRole('button', { name: /^Delete the old invoices/ });
    expect(row.querySelector('.planet')).not.toBeNull();
    expect(row).toHaveTextContent(`${researcher?.name}: Wants to run dir`);
  });

  it('tells two chats of one bot apart by their names', async () => {
    const job = (threadId: string, question: string) => ({
      id: threadId, threadId, goal: threadId, status: 'blocked', budgetUsd: null, block: { kind: 'decision', question }, items: [], spentUsd: 0, spentEstimated: false,
      usage: { inputTokens: 0, outputTokens: 0, workMs: 0, runs: 1 }, createdAt: at, updatedAt: at, helpers: [],
    });
    const { bridge } = setup({ threads: [chat('one', 'Launch plan', general?.id), chat('two', 'Menu', general?.id)] });
    await ready();
    act(() => {
      bridge.emitJobUpdated(job('one', 'Which day?') as never);
      bridge.emitJobUpdated(job('two', 'Which font?') as never);
    });
    const rows = within(within(side()).getByRole('list', { name: en.sideNeedsYou })).getAllByRole('button', { name: /Which/ });
    expect(rows.map((r) => r.querySelector('.side-cut')?.textContent)).toEqual(['Launch plan', 'Menu']);
    // Home says what kind of thing is waited for.
    expect(screen.getByText(new RegExp(`^${general?.name} is waiting for your answer\\.`))).toBeInTheDocument();
  });
});

describe('sidebar: a short window', () => {
  it('keeps More, Settings and the plan, and has the other places first under More', async () => {
    const tall = window.innerHeight;
    Object.assign(window, { innerHeight: 800 });
    try {
      const { user } = setup();
      await ready();
      expect(within(side()).queryByRole('button', { name: en.libraryTitle })).toBeNull();
      expect(within(side()).getByRole('button', { name: en.settingsTitle })).toBeInTheDocument();
      const more = within(side()).getByRole('button', { name: en.sideMore });
      await user.click(more);
      const items = screen.getAllByRole('menuitem').map((i) => i.textContent);
      expect(items).toEqual([en.routinesNav, en.boardTitle, en.libraryTitle, en.connTitle, ...MORE_PLACES.map((p) => en[p.name])]);
      await user.click(screen.getByRole('menuitem', { name: en.libraryTitle }));
      expect(await screen.findByRole('heading', { name: en.libraryTitle })).toBeInTheDocument();
      expect(more).toHaveAttribute('aria-current', 'true');
    } finally {
      Object.assign(window, { innerHeight: tall });
    }
  });
});

describe('sidebar: the chats of a team’s roles', () => {
  const at = (m: number) => new Date(Date.UTC(2026, 11, 20, 8, m)).toISOString();
  const [bot] = SAMPLE_BOTS;
  const threads = [
    { id: 'top', title: 'Launch plan', createdAt: at(0), updatedAt: at(1), botId: bot?.id ?? '' },
    { id: 'r1', title: 'Reviewer (for Launch plan)', createdAt: at(0), updatedAt: at(9), botId: bot?.id ?? '', parentThreadId: 'top' },
    { id: 'r2', title: 'Builder (for Launch plan)', createdAt: at(0), updatedAt: at(8), botId: bot?.id ?? '', parentThreadId: 'top' },
    { id: 'other', title: 'Other chat', createdAt: at(0), updatedAt: at(0) },
  ];

  it('take no number, no place in the palette and no line of the bot: only their chat does', async () => {
    const { user } = setup({ threads });
    await ready();
    expect(within(side()).getByText(bot?.name ?? '', { selector: '.bot-name' }).closest('button')).toHaveTextContent('Launch plan');
    await user.keyboard('{Control>}2{/Control}');
    expect(await screen.findByRole('heading', { level: 2, name: 'Other chat' })).toBeInTheDocument();
    await user.keyboard('{Control>}k{/Control}');
    const recent = within(screen.getByRole('listbox')).getByRole('group', { name: en.threadsNav });
    expect(within(recent).getAllByRole('option').map((o) => o.querySelector('bdi')?.textContent)).toEqual(['Launch plan', 'Other chat']);
  });

  it('stepping on from a role’s chat goes to the chat after its own', async () => {
    const { user } = setup({ threads });
    const list = await ready();
    await user.click(within(list).getByRole('button', { name: '2 role chats' }));
    await user.click(within(list).getByRole('button', { name: /^Builder/ }));
    await user.keyboard('{Control>}{Tab}{/Control}');
    expect(await screen.findByRole('heading', { level: 2, name: 'Other chat' })).toBeInTheDocument();
  });
});

describe('sidebar: a bot', () => {
  it('says its live action, then its last chat, and opens to its recent chats', async () => {
    const [bot] = SAMPLE_BOTS;
    if (!bot) throw new Error('no sample bot');
    const threads = [
      { id: 'bot-chat', title: 'Prices for the studio', createdAt: '2026-12-20T08:00:00.000Z', updatedAt: '2026-12-20T08:00:00.000Z', botId: bot.id },
      ...SAMPLE_THREADS.map((t) => ({ id: t.id, title: t.title, createdAt: t.createdAt, updatedAt: t.updatedAt })),
    ];
    const { bridge, user } = setup({ threads });
    await ready();
    // Its name is what it shows, with the state in words.
    const row = within(side()).getByText(bot.name, { selector: '.bot-name' }).closest('button');
    if (!row) throw new Error('no bot row');
    expect(row).toHaveTextContent(en.botStateIdle);
    expect(row).toHaveTextContent('Prices for the studio');
    act(() => bridge.emit(runEvent('bot-chat', { type: 'tool_call', toolCallId: 'c', name: 'Read', input: { file_path: 'prices.csv' } })));
    expect(row).toHaveTextContent('Reading prices.csv');
    // Its state in words, for a screen reader, before what it does.
    expect(row).toHaveTextContent(en.botStateThinking);
    expect(row).toHaveAttribute('aria-expanded', 'false');
    await user.click(row);
    expect(row).toHaveAttribute('aria-expanded', 'true');
    const chats = within(side()).getByRole('list', { name: en.sideChatsOf.replace('{name}', bot.name) });
    await user.click(within(chats).getByRole('button', { name: /^Prices for the studio/ }));
    expect(await screen.findByRole('heading', { level: 2, name: 'Prices for the studio' })).toBeInTheDocument();
  });

  it('says its limit in its own words, not as an error', async () => {
    const [bot] = SAMPLE_BOTS;
    if (!bot) throw new Error('no sample bot');
    const { bridge } = setup({ threads: [{ ...SAMPLE_THREADS[0], id: 'bot-chat', botId: bot.id }] as never });
    await ready();
    const row = (await within(side()).findByText(bot.name, { selector: '.bot-name' })).closest('li');
    act(() => bridge.emit(runEvent('bot-chat', { type: 'text_delta', text: 'Hi' })));
    act(() => bridge.emit(runEvent('bot-chat', { type: 'error', code: 'RATE_LIMITED', message: 'x', retryable: true, seq: 2 })));
    expect(row).toHaveTextContent(en.botStateLimit);
    expect(row).toHaveAttribute('data-state', 'limit');
    expect(row?.querySelector('.planet')).toHaveAttribute('data-state', 'error');
  });

  it('keeps its new chat and edit buttons beside it', async () => {
    const [bot] = SAMPLE_BOTS;
    setup();
    await ready();
    expect(within(side()).getByRole('button', { name: en.botChatWith.replace('{name}', bot?.name ?? '') })).toBeInTheDocument();
    expect(within(side()).getByRole('button', { name: `${bot?.name}, ${en.botStateIdle}: edit` })).toBeInTheDocument();
  });
});

describe('Stop all', () => {
  const stopButton = () => screen.queryByRole('button', { name: en.stopAll });

  it('is in the title bar only while something runs, and stops everything', async () => {
    const mock = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' });
    const invoke = vi.fn(mock.invoke);
    const bridge = { ...mock, invoke: invoke as typeof mock.invoke };
    const user = userEvent.setup();
    render(<App bridge={bridge} />);
    await ready();
    expect(stopButton()).toBeNull();
    act(() => bridge.emit(runEvent('some-plain-chat', { type: 'text_delta', text: 'Hi' })));
    const stop = stopButton();
    expect(stop).toHaveAttribute('aria-keyshortcuts', 'Control+Shift+Period');
    await user.click(stop as HTMLElement);
    expect(invoke.mock.calls.filter(([channel]) => channel === 'run.stopAll')).toHaveLength(1);
    act(() => bridge.emit(runEvent('some-plain-chat', { type: 'result', status: 'cancelled', seq: 2 })));
    await waitFor(() => expect(stopButton()).toBeNull());
  });

  it('Ctrl+Shift+. works with nothing running and no button on screen', () => {
    const onStopAll = vi.fn();
    render(<App onStopAll={onStopAll} />);
    expect(stopButton()).toBeNull();
    fireEvent.keyDown(document.body, { key: '>', code: 'Period', ctrlKey: true, shiftKey: true });
    expect(onStopAll).toHaveBeenCalledTimes(1);
  });
});

describe('sidebar: under 760 px it is a drawer', () => {
  it('opens from Menu, takes the focus, closes on Esc and gives it back', async () => {
    win = fakeWindow(390);
    const { user } = setup();
    const menu = screen.getByRole('button', { name: en.railMenu });
    expect(menu).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('dialog', { name: en.railMenu })).toBeNull();
    await user.click(menu);
    const drawer = screen.getByRole('dialog', { name: en.railMenu });
    expect(drawer).toHaveAttribute('aria-modal', 'true');
    expect(drawer.contains(document.activeElement)).toBe(true);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: en.railMenu })).toBeNull();
    expect(menu).toHaveFocus();
  });

  it('closes when it took you somewhere, and stays the same list all along', async () => {
    win = fakeWindow(390);
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: en.railMenu }));
    const list = await ready();
    await user.click(within(list).getAllByRole('button')[0] as HTMLElement);
    expect(screen.queryByRole('dialog', { name: en.railMenu })).toBeNull();
    expect(list.isConnected).toBe(true);
    win.resize(1440);
    expect(list.isConnected).toBe(true);
    expect(screen.queryByRole('button', { name: en.railMenu })).toBeNull();
  });
});

describe('sidebar: helpers', () => {
  it('gives a bot’s planet one moon per helper at work, and says how many', async () => {
    const at = new Date().toISOString();
    const bot = SAMPLE_BOTS[0];
    if (!bot) throw new Error('no sample bot');
    const thread = { id: '00000000-0000-4000-8000-0000000000b1', title: 'Site', createdAt: at, updatedAt: at, botId: bot.id };
    const { bridge } = setup({ threads: [thread] });
    await ready();
    const row = within(side()).getByText(bot.name).closest('li') as HTMLElement;
    expect(row.querySelector('[data-moons]')).toBeNull();
    const helper = (n: number, status: string) => ({ title: `Part ${n}`, status, threadId: `h${n}`, costUsd: 0 });
    act(() =>
      bridge.emitJobUpdated({
        id: 'j1', threadId: thread.id, goal: 'Site', status: 'running', budgetUsd: null, block: null, items: [], spentUsd: 0, spentEstimated: false,
        usage: { inputTokens: 0, outputTokens: 0, workMs: 0, runs: 1 }, createdAt: at, updatedAt: at,
        helpers: [helper(1, 'running'), helper(2, 'running'), helper(3, 'done')],
      }),
    );
    expect(row.querySelector('.planet')).toHaveAttribute('data-moons', '2');
    expect(within(row).getByText(en.galaxyHelpersOther.replace('{n}', '2'))).toBeInTheDocument();
  });
});
