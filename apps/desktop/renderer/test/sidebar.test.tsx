import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import { createMockBridge, SAMPLE_BOTS, SAMPLE_ROOMS, SAMPLE_THREADS } from '../src/mockBridge';
import { MORE_PLACES, SIDE_PLACES } from '../src/shell/sidePlaces';
import { fakeWindow } from './helpers';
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
    expect(SIDE_PLACES.map((p) => p.id)).toEqual(['routines', 'connections', 'more', 'settings']);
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
    await user.click(apps);
    expect(apps).toHaveAttribute('aria-current', 'page');
  });
});

describe('sidebar: needs you', () => {
  it('is not there while nothing waits, and opens the chat that waits', async () => {
    const { bridge, user } = setup();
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
    expect(row).toHaveTextContent('prices.csv');
    expect(row).toHaveAttribute('aria-expanded', 'false');
    await user.click(row);
    expect(row).toHaveAttribute('aria-expanded', 'true');
    const chats = within(side()).getByRole('list', { name: en.sideChatsOf.replace('{name}', bot.name) });
    await user.click(within(chats).getByRole('button', { name: /Prices for the studio/ }));
    expect(await screen.findByRole('heading', { level: 2, name: 'Prices for the studio' })).toBeInTheDocument();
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
