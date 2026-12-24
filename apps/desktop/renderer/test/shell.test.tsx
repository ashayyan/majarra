import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import { EMPTY_GALAXY, type GalaxyView } from '../src/galaxy/model';
import { createMockBridge, SAMPLE_GALAXY, SAMPLE_THREADS } from '../src/mockBridge';
import { fakeWindow, one } from './helpers';
import en from '../src/i18n/en.json';

function renderShell(
  props: { galaxy?: GalaxyView; onStopAll?: () => void; bridge?: ReturnType<typeof createMockBridge> | null } = {},
) {
  return render(<App {...props} />);
}

const rail = () => screen.getByRole('navigation', { name: en.sideNav });

describe('shell structure', () => {
  it('is what acts on the whole PC, the sidebar, the main surface with its title bar, and the work panel, in that order', () => {
    const { container } = renderShell({ galaxy: SAMPLE_GALAXY });
    const shell = one(container, '.shell');
    expect(Array.from(shell.children).map((el) => el.className.split(' ')[0])).toEqual(['status-strip', 'side', 'content', 'work-panel']);
    expect(shell.children[1]).toContainElement(rail());
    const main = screen.getByRole('main');
    expect(shell.children[2]).toBe(main);
    expect(main.firstElementChild).toHaveClass('title-bar');
    // The panel is there and shut: no fake run, nothing to reach in it.
    const panel = screen.getByRole('complementary', { name: en.workPanel, hidden: true });
    expect(panel).toHaveAttribute('data-open', 'false');
    expect(panel).toHaveAttribute('inert');
    expect(panel.querySelector('.run-steps')).toBeNull();
  });

  it('paints nothing behind the app or its empty states: no starfield, dunes or band', () => {
    const { container } = renderShell();
    expect(container.querySelector('.sky, .sprite-starfield, .sprite-dunes, .sprite-sadu')).toBeNull();
  });

  it('animates at most one orbit on the screen', () => {
    const { container } = renderShell({ galaxy: SAMPLE_GALAXY });
    const turning = Array.from(container.querySelectorAll<HTMLElement>('[data-motion="orbit"]')).filter(
      (el) => el.style.animationName !== 'none',
    );
    expect(turning.length).toBeLessThanOrEqual(1);
  });

  it('shows the brand mark and wordmark at the top of the sidebar', () => {
    renderShell();
    const h1 = within(rail()).getByRole('heading', { level: 1 });
    expect(h1).toHaveTextContent(en.wordmark);
  });
});

describe('the plan line', () => {
  const line = () => within(rail()).getByRole('button', { name: /used|limit/i });

  it("says the daily cap's share in words, with the ring as a picture of it", () => {
    renderShell({ bridge: createMockBridge(), galaxy: { ...EMPTY_GALAXY, today: { tokens: 12_400, costUsd: 0.31, capUsd: 2 } } });
    expect(line()).toHaveTextContent(en.planLineUsed.replace('{name}', en.budgetLabel).replace('{percent}', '16'));
    expect(line()).toHaveTextContent(en.planLineMidnight);
    expect(line().querySelector('.plan-ring')).toHaveAttribute('aria-hidden', 'true');
    expect(line()).not.toHaveAttribute('data-full');
  });

  it('says a spent cap in words too, not by colour alone', async () => {
    const bridge = createMockBridge();
    renderShell({ bridge });
    await screen.findByText(/16/);
    act(() => bridge.emitUsageUpdated({ tokens: 90_000, costUsd: 2, backgroundCostUsd: 0, capUsd: 2 }));
    expect(line()).toHaveAttribute('data-full', 'true');
    expect(line()).toHaveTextContent(en.planLineFull.replace('{name}', en.budgetLabel));
  });
});

describe('sidebar lists', () => {
  it('lists bots as planets with name and state', () => {
    renderShell({ galaxy: SAMPLE_GALAXY });
    const items = Array.from(within(rail()).getByRole('list', { name: en.botsNav }).children) as HTMLElement[];
    expect(items).toHaveLength(SAMPLE_GALAXY.bots.length);
    SAMPLE_GALAXY.bots.forEach((bot, i) => {
      expect(items[i]).toHaveTextContent(bot.name);
      expect(items[i]).toHaveAttribute('data-state', bot.state);
      expect(items[i]?.querySelector('.planet')).toHaveAttribute('data-state', bot.state);
    });
  });

  it('says each state in words, not colour alone', () => {
    const galaxy: GalaxyView = {
      ...EMPTY_GALAXY,
      bots: [
        { id: 'a', name: 'A', color: 'sky', state: 'idle' },
        { id: 'b', name: 'B', color: 'oasis', state: 'thinking' },
        { id: 'c', name: 'C', color: 'rose', state: 'waiting' },
        { id: 'd', name: 'D', color: 'gold', state: 'error' },
        { id: 'e', name: 'E', color: 'ember', state: 'limit' },
        { id: 'f', name: 'F', color: 'violet', state: 'paused' },
      ],
    };
    renderShell({ galaxy });
    for (const [name, words] of [['A', en.botStateIdle], ['B', en.botStateThinking], ['C', en.botStateWaiting], ['D', en.botStateError], ['E', en.botStateLimit], ['F', en.botStatePaused]]) {
      expect(within(rail()).getByText(name as string, { selector: '.bot-name' }).closest('li')).toHaveTextContent(words as string);
    }
    // One word each: none can be taken for another.
    const words = [en.botStateIdle, en.botStateThinking, en.botStateWaiting, en.botStateError, en.botStateLimit, en.botStatePaused];
    expect(new Set(words).size).toBe(words.length);
  });

  it('shows rooms with their own mark and their members named', () => {
    renderShell({ galaxy: SAMPLE_GALAXY });
    const rooms = within(rail()).getByRole('list', { name: 'Rooms' });
    const items = within(rooms).getAllByRole('listitem');
    expect(items).toHaveLength(SAMPLE_GALAXY.rooms.length);
    const first = items[0] as HTMLElement;
    const [room] = SAMPLE_GALAXY.rooms;
    if (!room) throw new Error('sample galaxy has no room');
    expect(first).toHaveTextContent(room.name);
    expect(first.querySelector('.room-mark')).not.toBeNull();
    for (const id of room.botIds) {
      const bot = SAMPLE_GALAXY.bots.find((b) => b.id === id);
      expect(first).toHaveTextContent(bot?.name ?? id);
    }
  });

  it('keeps the recent chats in the sidebar, after the bots', async () => {
    renderShell({ galaxy: SAMPLE_GALAXY, bridge: createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' }) });
    const region = screen.getByRole('region', { name: en.threadsNav });
    expect(rail()).toContainElement(region);
    const list = await within(region).findByRole('list', { name: en.threadsNav });
    expect(within(list).getAllByRole('listitem')).toHaveLength(SAMPLE_THREADS.length);
    const bots = within(rail()).getByRole('list', { name: 'Bots' });
    expect(bots.compareDocumentPosition(region) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('no bots yet', () => {
  it('offers a starter team', () => {
    renderShell();
    const empty = within(rail()).getByRole('region', { name: 'Bots' });
    expect(empty).toHaveTextContent(en.galaxyNoBots);
    expect(within(rail()).queryByRole('list', { name: 'Bots' })).toBeNull();
  });

  it('has no rooms section without rooms', () => {
    renderShell({});
    expect(within(rail()).queryByRole('list', { name: 'Rooms' })).toBeNull();
  });
});

describe('Stop all bots (kill switch, UX.md §1.5)', () => {
  /** Work in any chat is what puts the button there. */
  const busy = (props: Parameters<typeof renderShell>[0] = {}) => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' });
    renderShell({ ...props, bridge });
    act(() => bridge.emit({ threadId: 'elsewhere', event: { runId: 'r', seq: 1, ts: '2026-12-24T10:00:00.000Z', type: 'text_delta', text: 'Hi' } }));
    return screen.getByRole('button', { name: en.stopAll });
  };

  it('is a red word button in the title bar with its hotkey', () => {
    const stop = busy();
    expect(stop.closest('.title-bar')).not.toBeNull();
    expect(stop).toHaveClass('btn-stop');
    expect(stop).toHaveAttribute('aria-keyshortcuts', 'Control+Shift+Period');
  });

  it('calls onStopAll from click and keyboard and shows no made-up result', async () => {
    const user = userEvent.setup();
    const onStopAll = vi.fn();
    const stop = busy({ onStopAll });
    await user.click(stop);
    stop.focus();
    await user.keyboard('{Enter}');
    expect(onStopAll).toHaveBeenCalledTimes(2);
    expect(within(screen.getByRole('main')).queryByRole('alert')).toBeNull();
  });

  it('also answers Ctrl+Shift+. from anywhere in the window', async () => {
    const onStopAll = vi.fn();
    renderShell({ onStopAll });
    // Shift+. types '>' on a US layout; the physical key (code) is what counts.
    fireEvent.keyDown(document.body, { key: '>', code: 'Period', ctrlKey: true, shiftKey: true });
    expect(onStopAll).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document.body, { key: '.', code: 'Period', ctrlKey: true });
    fireEvent.keyDown(document.body, { key: '>', code: 'Period', shiftKey: true });
    expect(onStopAll).toHaveBeenCalledTimes(1);
  });
});

describe('command palette button (UX-5)', () => {
  it('opens the palette, says its shortcut, and names it', () => {
    renderShell({});
    const button = within(rail()).getByRole('button', { name: en.railSearch });
    expect(button).toHaveAttribute('title', expect.stringContaining('Ctrl+K'));
    expect(button).toHaveAttribute('aria-keyshortcuts', 'Control+K');
    expect(button).not.toHaveAttribute('aria-disabled');
    expect(button).toHaveAttribute('aria-expanded', 'false');
  });
});

describe('responsive layout classes', () => {
  let win: ReturnType<typeof fakeWindow> | null = null;
  afterEach(() => {
    win?.restore();
    win = null;
  });

  it.each([
    [1280, 'wide'],
    [1100, 'wide'],
    [1099, 'compact'],
    [760, 'compact'],
    [759, 'narrow'],
    [360, 'narrow'],
  ])('%ipx is %s', (width, layout) => {
    win = fakeWindow(width);
    const { container } = renderShell({ galaxy: SAMPLE_GALAXY });
    expect(container.querySelector('.shell')).toHaveClass(`shell--${layout}`);
  });

  it('switches class when the window is resized', () => {
    win = fakeWindow(1280);
    const { container } = renderShell({ galaxy: SAMPLE_GALAXY });
    const shell = one(container, '.shell');
    expect(shell).toHaveClass('shell--wide');
    win.resize(800);
    expect(shell).toHaveClass('shell--compact');
    win.resize(360);
    expect(shell).toHaveClass('shell--narrow');
  });
});

describe('sidebar head and folds', () => {
  beforeEach(() => window.localStorage.clear());

  it('starts with search, which opens the palette, and New chat', async () => {
    const user = userEvent.setup();
    renderShell({ galaxy: SAMPLE_GALAXY, bridge: createMockBridge({ threads: SAMPLE_THREADS }) });
    const search = within(rail()).getByRole('button', { name: en.railSearch });
    expect(search).toHaveAttribute('aria-expanded', 'false');
    await user.click(search);
    expect(screen.getByRole('dialog', { name: en.paletteTitle })).toBeInTheDocument();
    expect(within(rail()).getByRole('button', { name: en.chatNew })).toBeInTheDocument();
  });

  it('folds a section from its title and remembers it on this device', async () => {
    const user = userEvent.setup();
    const { unmount } = renderShell({ galaxy: SAMPLE_GALAXY, bridge: createMockBridge({ threads: SAMPLE_THREADS }) });
    const fold = within(rail()).getByRole('button', { name: en.botsNav });
    expect(fold).toHaveAttribute('aria-expanded', 'true');
    await user.click(fold);
    expect(fold).toHaveAttribute('aria-expanded', 'false');
    expect(within(rail()).queryByRole('list', { name: en.botsNav })).toBeNull();
    unmount();
    renderShell({ galaxy: SAMPLE_GALAXY, bridge: createMockBridge({ threads: SAMPLE_THREADS }) });
    expect(within(rail()).getByRole('button', { name: en.botsNav })).toHaveAttribute('aria-expanded', 'false');
  });
});

describe('blocked storage', () => {
  it('renders the shell when reading localStorage itself throws', () => {
    const original = Object.getOwnPropertyDescriptor(window, 'localStorage');
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('denied', 'SecurityError');
      },
    });
    try {
      render(<App />);
      expect(screen.getByRole('main')).toBeInTheDocument();
    } finally {
      if (original) Object.defineProperty(window, 'localStorage', original);
    }
  });
});
