import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import { EMPTY_GALAXY, type GalaxyView } from '../src/galaxy/model';
import { createMockBridge, SAMPLE_GALAXY, SAMPLE_THREADS } from '../src/mockBridge';
import { one } from './sprites/helpers';
import en from '../src/i18n/en.json';

function renderShell(
  props: { galaxy?: GalaxyView; onStopAll?: () => void; bridge?: ReturnType<typeof createMockBridge> | null } = {},
) {
  return render(<App {...props} />);
}

const rail = () => screen.getByRole('navigation', { name: 'Galaxy' });

describe('UX-1 shell structure (UX.md §2)', () => {
  it('has the header, the galaxy rail on the inline-start side, the thread and the run slot', () => {
    const { container } = renderShell({ galaxy: SAMPLE_GALAXY });
    const shell = one(container, '.shell');
    const kids = Array.from(shell.children).filter((el) => !el.classList.contains('sky'));
    expect(kids.map((el) => el.tagName.toLowerCase())).toEqual(['header', 'nav', 'main', 'div']);
    expect(screen.getByRole('banner')).toHaveClass('topbar');
    expect(rail()).toHaveClass('rail');
    // UX-4: the run panel fills the slot; with no thread open it is Suhail's empty note, no fake run.
    const slot = container.querySelector('[data-slot="run-panel"]');
    expect(slot).not.toBeNull();
    // No run yet: the panel waits as a folded strip (the chat gets the width).
    expect(slot?.querySelector('.run-panel[data-mode="collapsible"] .run-fold-toggle')).not.toBeNull();
    expect(slot?.querySelector('.run-steps')).toBeNull();
  });

  it('paints a decorative starfield behind the app, hidden from assistive tech', () => {
    const { container } = renderShell();
    const sky = one(container, '.shell > .sky');
    expect(sky).toHaveAttribute('aria-hidden', 'true');
    expect(sky.querySelector('.sprite-starfield')).not.toBeNull();
  });

  it('keeps the Sadu band to empty states, out of the header (BRAND.md v0.2)', () => {
    const { container } = renderShell({ galaxy: SAMPLE_GALAXY });
    for (const band of container.querySelectorAll('.sprite-sadu')) {
      expect(band.closest('.galaxy-empty, .empty, .run-empty')).not.toBeNull();
    }
    expect(container.querySelector('header .sprite-sadu')).toBeNull();
  });

  it('animates at most one orbit on the screen', () => {
    const { container } = renderShell({ galaxy: SAMPLE_GALAXY });
    const turning = Array.from(container.querySelectorAll<HTMLElement>('[data-motion="orbit"]')).filter(
      (el) => el.style.animationName !== 'none',
    );
    expect(turning.length).toBeLessThanOrEqual(1);
  });

  it('shows the brand mark and wordmark in the header', () => {
    renderShell();
    const h1 = screen.getByRole('heading', { level: 1 });
    expect(h1).toHaveTextContent('MAJARRA');
  });
});

describe("title bar: today's cost (DESIGN.md F3)", () => {
  it("shows today's cost as one chip, with the cap's share in words and no tokens or bar", () => {
    renderShell({ galaxy: { ...EMPTY_GALAXY, today: { tokens: 12_400, costUsd: 0.31, capUsd: 2 } } });
    const kpi = screen.getByRole('group', { name: 'Today' });
    const cost = within(kpi).getByText('$0.31');
    expect(cost).toHaveClass('kpi-cost');
    expect(cost).not.toHaveClass('num-pixel');
    expect(within(kpi).queryByText('12.4K')).toBeNull();
    expect(within(kpi).queryByRole('meter')).toBeNull();
    expect(within(kpi).getByText(en.budgetUsed.replace('{percent}', '16').replace('{cap}', '$2.00'))).toBeInTheDocument();
    expect(kpi).not.toHaveAttribute('data-near-cap');
  });

  it('turns ember near the cap and says so in words', () => {
    renderShell({ galaxy: { ...EMPTY_GALAXY, today: { tokens: 90_000, costUsd: 1.8, capUsd: 2 } } });
    const kpi = screen.getByRole('group', { name: 'Today' });
    expect(kpi).toHaveAttribute('data-near-cap', 'true');
    expect(within(kpi).getByText(/near the cap/i)).toBeInTheDocument();
  });

  it('with no cap set, shows only the cost', () => {
    renderShell({});
    const kpi = screen.getByRole('group', { name: 'Today' });
    expect(within(kpi).getByText('$0.00')).toBeInTheDocument();
    expect(within(kpi).queryByText('No daily cap')).toBeNull();
  });

  it('keeps only Commands and Stop all in the title bar (Settings and the palette hold the rest)', () => {
    renderShell();
    const header = one<HTMLElement>(document, 'header.topbar');
    expect(within(header).queryByRole('switch')).toBeNull();
    expect(within(header).getByRole('button', { name: en.stopAll })).toBeInTheDocument();
  });
});

describe('galaxy rail', () => {
  it('puts the user as the Sun at the top, then bots as planets with name and state', () => {
    renderShell({ galaxy: SAMPLE_GALAXY });
    const nav = rail();
    const sun = within(nav).getByText('You');
    expect(sun.closest('.rail-sun')?.querySelector('.sprite-suhail')).not.toBeNull();

    const bots = within(nav).getByRole('list', { name: 'Bots' });
    const items = within(bots).getAllByRole('listitem');
    expect(items).toHaveLength(SAMPLE_GALAXY.bots.length);
    SAMPLE_GALAXY.bots.forEach((bot, i) => {
      const item = items[i] as HTMLElement;
      expect(item).toHaveTextContent(bot.name);
      const planet = item.querySelector('.sprite-planet');
      expect(planet).toHaveClass(`sprite-planet--${bot.color}`);
      expect(planet).toHaveAttribute('data-state', bot.state);
      expect(item).toHaveAttribute('data-state', bot.state);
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
      ],
    };
    renderShell({ galaxy });
    const list = within(rail()).getByRole('list', { name: 'Bots' });
    const words = within(list)
      .getAllByRole('listitem')
      .map((li) => li.querySelector('.bot-state')?.textContent);
    expect(words).toEqual(['Idle', 'Working', 'Waiting for you', 'Stopped on an error']);
  });

  it('shows rooms as small constellations with their members named', () => {
    renderShell({ galaxy: SAMPLE_GALAXY });
    const rooms = within(rail()).getByRole('list', { name: 'Rooms' });
    const items = within(rooms).getAllByRole('listitem');
    expect(items).toHaveLength(SAMPLE_GALAXY.rooms.length);
    const first = items[0] as HTMLElement;
    const [room] = SAMPLE_GALAXY.rooms;
    if (!room) throw new Error('sample galaxy has no room');
    expect(first).toHaveTextContent(room.name);
    const stars = first.querySelectorAll('.constellation [data-star]');
    expect(stars.length).toBeGreaterThanOrEqual(2);
    expect(stars.length).toBeLessThanOrEqual(6);
    for (const id of room.botIds) {
      const bot = SAMPLE_GALAXY.bots.find((b) => b.id === id);
      expect(first).toHaveTextContent(bot?.name ?? id);
    }
  });

  it('keeps the thread list in the rail, after the galaxy', async () => {
    renderShell({ galaxy: SAMPLE_GALAXY, bridge: createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' }) });
    const region = screen.getByRole('region', { name: 'Conversations' });
    expect(region.closest('nav.rail')).not.toBeNull();
    const list = await within(region).findByRole('list', { name: 'Conversations' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(SAMPLE_THREADS.length);
    const bots = within(rail()).getByRole('list', { name: 'Bots' });
    expect(bots.compareDocumentPosition(region) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('no bots yet: Suhail speaks (UX.md §4)', () => {
  it('says Suhail can make a starter team', () => {
    renderShell();
    const empty = within(rail()).getByRole('region', { name: 'Bots' });
    expect(empty).toHaveTextContent(en.galaxyNoBots);
    expect(empty.querySelector('.sprite-sadu')).not.toBeNull();
    expect(within(rail()).queryByRole('list', { name: 'Bots' })).toBeNull();
  });

  it('has no rooms section without rooms', () => {
    renderShell({});
    expect(within(rail()).queryByRole('list', { name: 'Rooms' })).toBeNull();
  });
});

describe('Stop all bots (kill switch, UX.md §1.5)', () => {
  it('is an ember button in the header with its hotkey', () => {
    renderShell();
    const stop = within(screen.getByRole('banner')).getByRole('button', { name: en.stopAll });
    expect(stop).toHaveClass('btn-stop');
    expect(stop).toHaveAttribute('aria-keyshortcuts', 'Control+Shift+Period');
  });

  it("is reachable by keyboard right after Commands, the title bar's first stop", async () => {
    const user = userEvent.setup();
    renderShell();
    await user.tab();
    expect(screen.getByRole('button', { name: /Commands/ })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Stop all bots' })).toHaveFocus();
  });

  it('calls onStopAll from click and keyboard and shows no made-up result', async () => {
    const user = userEvent.setup();
    const onStopAll = vi.fn();
    renderShell({ onStopAll });
    const stop = screen.getByRole('button', { name: 'Stop all bots' });
    await user.click(stop);
    stop.focus();
    await user.keyboard('{Enter}');
    expect(onStopAll).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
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

  it('works with no handler given (backend stop lands with P1-B7)', async () => {
    const user = userEvent.setup();
    renderShell();
    await user.click(screen.getByRole('button', { name: 'Stop all bots' }));
    expect(screen.getByRole('banner')).toBeInTheDocument();
  });
});

describe('command palette button (UX-5)', () => {
  it('opens the palette, shows its shortcut in key caps, and names it', () => {
    renderShell({});
    const button = screen.getByRole('button', { name: /Commands/ });
    expect(button).toHaveTextContent('CtrlK');
    expect(button).toHaveAttribute('aria-keyshortcuts', 'Control+K');
    expect(button).not.toHaveAttribute('aria-disabled');
    expect(button).toHaveAttribute('aria-expanded', 'false');
  });
});

describe('responsive layout classes', () => {
  const original = window.matchMedia;
  afterEach(() => {
    window.matchMedia = original;
  });

  /** A fake matchMedia for a window `width` px wide that can be resized. */
  function fakeWindow(width: number) {
    let current = width;
    const lists: Array<{ query: string; listeners: Set<() => void>; mql: MediaQueryList }> = [];
    const matches = (query: string) => {
      const min = /min-width:\s*(\d+)px/.exec(query);
      const max = /max-width:\s*(\d+(?:\.\d+)?)px/.exec(query);
      return (!min || current >= Number(min[1])) && (!max || current <= Number(max[1]));
    };
    window.matchMedia = ((query: string) => {
      const listeners = new Set<() => void>();
      const mql = {
        get matches() {
          return matches(query);
        },
        media: query,
        addEventListener: (_: string, l: () => void) => listeners.add(l),
        removeEventListener: (_: string, l: () => void) => listeners.delete(l),
      } as unknown as MediaQueryList;
      lists.push({ query, listeners, mql });
      return mql;
    }) as typeof window.matchMedia;
    return {
      resize(next: number) {
        current = next;
        act(() => lists.forEach((l) => l.listeners.forEach((fn) => fn())));
      },
    };
  }

  it.each([
    [1280, 'wide'],
    [1024, 'wide'],
    [1000, 'compact'],
    [600, 'compact'],
    [360, 'narrow'],
  ])('%ipx is %s', (width, layout) => {
    fakeWindow(width);
    const { container } = renderShell({ galaxy: SAMPLE_GALAXY });
    expect(container.querySelector('.shell')).toHaveClass(`shell--${layout}`);
  });

  it('switches class when the window is resized', () => {
    const win = fakeWindow(1280);
    const { container } = renderShell({ galaxy: SAMPLE_GALAXY });
    const shell = one(container, '.shell');
    expect(shell).toHaveClass('shell--wide');
    win.resize(800);
    expect(shell).toHaveClass('shell--compact');
    win.resize(360);
    expect(shell).toHaveClass('shell--narrow');
  });

  it('keeps bot names for screen readers when the rail shows planets only', () => {
    fakeWindow(800);
    renderShell({ galaxy: SAMPLE_GALAXY });
    const list = within(rail()).getByRole('list', { name: 'Bots' });
    for (const bot of SAMPLE_GALAXY.bots) expect(within(list).getByText(bot.name)).toBeInTheDocument();
  });
});

describe('UX-9 rail head, folds and foot (DESIGN.md §4, F11)', () => {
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

  it('ends with Usage, Trophies, Connected apps and Settings; the open one is marked', async () => {
    const user = userEvent.setup();
    renderShell({ galaxy: SAMPLE_GALAXY, bridge: createMockBridge({ threads: SAMPLE_THREADS }) });
    const places = within(rail()).getByRole('list', { name: en.railPlacesNav });
    expect(within(places).getAllByRole('button').map((b) => b.textContent)).toEqual([
      en.usageTitle,
      en.trophiesTitle,
      en.connTitle,
      en.settingsTitle,
    ]);
    await user.click(within(places).getByRole('button', { name: en.settingsTitle }));
    expect(within(places).getByRole('button', { name: en.settingsTitle })).toHaveAttribute('aria-current', 'page');
  });

  it('folds a section from its title and remembers it on this device', async () => {
    const user = userEvent.setup();
    const { unmount } = renderShell({ galaxy: SAMPLE_GALAXY, bridge: createMockBridge({ threads: SAMPLE_THREADS }) });
    const fold = within(rail()).getByRole('button', { name: en.botsNav });
    expect(fold).toHaveAttribute('aria-expanded', 'true');
    await user.click(fold);
    expect(fold).toHaveAttribute('aria-expanded', 'false');
    expect(fold.closest('section')).toHaveAttribute('data-folded', 'true');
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
