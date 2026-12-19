import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider, translate, type Locale } from '../src/i18n';
import { GalaxyHome, type GalaxyHomeProps } from '../src/galaxy/GalaxyHome';
import type { BotView, RoomView } from '../src/galaxy/model';
import { App } from '../src/App';
import { createMockBridge, SAMPLE_BOTS, SAMPLE_THREADS } from '../src/mockBridge';
import type { MajarraBridge } from '../src/bridge';
import ar from '../src/i18n/ar.json';

const BOTS: BotView[] = [
  { id: 'b1', name: 'General', color: 'sky', state: 'idle' },
  { id: 'b2', name: 'الباحث', color: 'oasis', state: 'thinking' },
  { id: 'b3', name: 'Computer operator', color: 'rose', state: 'waiting' },
];
const MEMORY_AR = translate('ar', 'memoryOpenYou');
const ROOMS: RoomView[] = [{ id: 'r1', name: 'فريق البداية', botIds: ['b2', 'b3'] }];

function renderHome(locale: Locale = 'ar', props: Partial<GalaxyHomeProps> = {}) {
  const handlers = {
    onOpenThread: vi.fn(),
    onChatBot: vi.fn(),
    onEditBot: vi.fn(),
    onChatRoom: vi.fn(),
    onOpenMemory: vi.fn(),
  };
  const view = render(
    <I18nProvider locale={locale}>
      <GalaxyHome bots={BOTS} rooms={ROOMS} threads={[]} handoffs={[]} {...handlers} {...props} />
    </I18nProvider>,
  );
  return { ...handlers, ...view };
}

const sky = (locale: Locale = 'ar') =>
  screen.getByRole('list', { name: locale === 'ar' ? ar.galaxySkyLabel : 'Your sky: you, your bots and your rooms' });

afterEach(() => {
  vi.useRealTimers();
});

describe('P2-F1 galaxy home', () => {
  it('is a list of buttons: the Sun, then each bot with its state in words, then the rooms', () => {
    renderHome();
    const names = within(sky())
      .getAllByRole('button')
      .map((b) => b.getAttribute('aria-label'));
    expect(names).toEqual([
      MEMORY_AR,
      'General، ساكن',
      'الباحث، يعمل',
      'Computer operator، ينتظرك',
      'فريق البداية، غرفة تضم الباحث وComputer operator',
    ]);
    expect(screen.getByRole('button', { name: 'الباحث، يعمل' })).toHaveAttribute('aria-haspopup', 'menu');
  });

  it('says in Suhail’s voice who waits for you and who works', () => {
    renderHome('en', { greeting: 'Good evening.' });
    expect(screen.getByText('Good evening. Computer operator is waiting for your approval. الباحث is working.')).toHaveAttribute(
      'aria-live',
      'polite',
    );
  });

  it('marks states: travelling beads while working, a gold ring and a "your turn" mark while waiting', () => {
    const { container } = renderHome();
    const planet = (id: string) => container.querySelector(`[data-bot="${id}"]`);
    expect(planet('b2')?.querySelector('[data-motion="orbit"]')).not.toBeNull();
    expect(planet('b3')?.querySelector('.sprite-planet--waiting')).not.toBeNull();
    expect(planet('b3')?.querySelector('.galaxy-wait')).not.toBeNull();
    expect(planet('b1')?.querySelector('.galaxy-wait')).toBeNull();
  });

  it('one tab stop; arrows move in reading order, mirrored in Arabic, with Home and End', async () => {
    const user = userEvent.setup();
    renderHome('ar');
    const buttons = within(sky()).getAllByRole('button');
    expect(buttons.filter((b) => b.tabIndex === 0)).toHaveLength(1);
    buttons[0]?.focus();
    await user.keyboard('{ArrowLeft}');
    expect(screen.getByRole('button', { name: 'General، ساكن' })).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('button', { name: 'الباحث، يعمل' })).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('button', { name: 'General، ساكن' })).toHaveFocus();
    await user.keyboard('{End}');
    expect(screen.getByRole('button', { name: /^فريق البداية/ })).toHaveFocus();
    await user.keyboard('{Home}');
    expect(buttons[0]).toHaveFocus();
    expect(buttons[0]?.tabIndex).toBe(0);
  });

  it('in English the right arrow goes forward', async () => {
    const user = userEvent.setup();
    renderHome('en');
    within(sky('en')).getAllByRole('button')[0]?.focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('button', { name: 'General, Idle' })).toHaveFocus();
  });

  it('Enter on a planet opens its menu, focus on the first item; arrows, Escape back to the planet', async () => {
    const user = userEvent.setup();
    const { onChatBot, onEditBot } = renderHome('en');
    const planet = screen.getByRole('button', { name: 'General, Idle' });
    planet.focus();
    await user.keyboard('{Enter}');
    expect(planet).toHaveAttribute('aria-expanded', 'true');
    const menu = screen.getByRole('menu', { name: /General/ });
    const items = within(menu).getAllByRole('menuitem');
    expect(items.map((i) => i.textContent)).toEqual(['New chat with General', 'Edit General']);
    expect(items[0]).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(items[1]).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(items[0]).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(planet).toHaveFocus();
    await user.keyboard('{Enter}');
    await user.keyboard('{Enter}');
    expect(onChatBot).toHaveBeenCalledWith('b1');
    expect(screen.queryByRole('menu')).toBeNull();
    await user.click(planet);
    await user.click(screen.getByRole('menuitem', { name: 'Edit General' }));
    expect(onEditBot).toHaveBeenCalledWith('b1');
  });

  it('offers to continue the bot’s latest chat when it has one, and says what it spent today', async () => {
    const user = userEvent.setup();
    const thread = { id: 't1', title: 'Plan', createdAt: '', updatedAt: '', botId: 'b1' };
    const { onOpenThread } = renderHome('en', { threads: [thread], spend: new Map([['b1', 0.42]]) });
    await user.click(screen.getByRole('button', { name: 'General, Idle' }));
    expect(screen.getByText('Spent today: $0.42')).toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: 'Continue the last chat' }));
    expect(onOpenThread).toHaveBeenCalledWith(thread);
  });

  it('a waiting bot opens the run’s own thread, never a stale "latest" chat', async () => {
    const user = userEvent.setup();
    // The bot's newest thread is a plain chat; the pending approval lives on an older one.
    const stale = { id: 't-new', title: 'A newer chat', createdAt: '', updatedAt: '', botId: 'b3' };
    const pending = { id: 't-old', title: 'The pending approval', createdAt: '', updatedAt: '', botId: 'b3' };
    const today = { tokens: 10, costUsd: 0.1, capUsd: null };
    const { onOpenThread } = renderHome('en', {
      threads: [stale, pending],
      activeThreads: new Map([['b3', 't-old']]),
      today,
    });
    const needs = screen.getByRole('group', { name: 'Today at a glance' });
    await user.click(within(needs).getByRole('button', { name: /Computer operator.*Review/ }));
    expect(onOpenThread).toHaveBeenCalledWith(pending);
    expect(onOpenThread).not.toHaveBeenCalledWith(stale);
  });

  it('a waiting bot whose thread we cannot name is a note, not a misleading link', async () => {
    // activeThreads names a thread that is not in the rail list at all.
    const stale = { id: 't-new', title: 'A newer chat', createdAt: '', updatedAt: '', botId: 'b3' };
    const today = { tokens: 10, costUsd: 0.1, capUsd: null };
    renderHome('en', { threads: [stale], activeThreads: new Map([['b3', 't-gone']]), today });
    const needs = screen.getByRole('group', { name: 'Today at a glance' });
    expect(within(needs).queryByRole('button', { name: /Computer operator/ })).toBeNull();
    expect(within(needs).getByText('Computer operator')).toBeInTheDocument();
  });

  it('the Sun opens the memory panel, a room opens its chat', async () => {
    const user = userEvent.setup();
    const { onOpenMemory, onChatRoom } = renderHome('en');
    await user.click(within(sky('en')).getAllByRole('button')[0] as HTMLElement);
    expect(onOpenMemory).toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: /^فريق البداية/ }));
    expect(onChatRoom).toHaveBeenCalledWith('r1');
  });

  it('draws a room as dotted lines between its members, lit while its name has focus', () => {
    const { container } = renderHome('en');
    const link = container.querySelector('.galaxy-link[data-room="r1"]');
    expect(link?.getAttribute('d')).toMatch(/^(M\d+ \d+h1v1h-1z)+$/);
    fireEvent.focus(screen.getByRole('button', { name: /^فريق البداية/ }));
    expect(link).toHaveAttribute('data-lit', 'true');
  });

  it('turns in steps with one timeout, holds while focus is in the sky or when the person holds it', () => {
    vi.useFakeTimers();
    const { container } = renderHome('en');
    const at = () => (container.querySelector('[data-bot="b1"]')?.closest('li') as HTMLElement).style.getPropertyValue('--x');
    const start = at();
    act(() => {
      vi.advanceTimersByTime(4_000);
    });
    expect(at()).not.toBe(start);
    // Focus in the sky: the targets hold still.
    act(() => {
      fireEvent.focus(screen.getByRole('button', { name: 'General, Idle' }));
    });
    const held = at();
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(at()).toBe(held);
    act(() => {
      fireEvent.blur(screen.getByRole('button', { name: 'General, Idle' }));
      fireEvent.click(screen.getByRole('button', { name: 'Hold the sky' }));
    });
    expect(screen.getByRole('button', { name: 'Hold the sky' })).toHaveAttribute('aria-pressed', 'true');
    expect(localStorage.getItem('majarra.galaxy.hold')).toBe('1');
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(at()).toBe(held);
  });

  it('reduced motion: no orbit, no pulse, no hold button, and a hand-off is a still comet', () => {
    vi.useFakeTimers();
    const handoffs = [{ id: 'h1', from: 'b2', to: 'b3', threadId: 't', at: Date.now() }];
    const { container } = renderHome('en', { reducedMotion: true, handoffs });
    const at = () => (container.querySelector('[data-bot="b1"]')?.closest('li') as HTMLElement).style.getPropertyValue('--x');
    const start = at();
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(at()).toBe(start);
    expect(vi.getTimerCount()).toBe(0);
    expect(screen.queryByRole('button', { name: 'Hold the sky' })).toBeNull();
    const beads = container.querySelector<SVGElement>('[data-motion="orbit"]');
    expect(beads?.style.animationName).toBe('none');
    expect(container.querySelector('.galaxy-comet')).toHaveAttribute('data-still', 'true');
  });

  it('a comet flies between the two members in 12 steps, then leaves', () => {
    vi.useFakeTimers();
    const handoffs = [{ id: 'h1', from: 'b2', to: 'b3', threadId: 't', at: Date.now() }];
    const { container } = renderHome('en', { handoffs });
    const comet = () => container.querySelector<HTMLElement>('.galaxy-comet');
    const first = comet()?.style.getPropertyValue('--x');
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(comet()?.style.getPropertyValue('--x')).not.toBe(first);
    act(() => {
      vi.advanceTimersByTime(2_500);
    });
    expect(comet()).toBeNull();
  });

  it('with no bots the Sun is alone and offers the first bot', async () => {
    const user = userEvent.setup();
    const onAddBot = vi.fn();
    renderHome('en', { bots: [], rooms: [], onAddBot });
    expect(screen.getByText('Your sky is empty. Add your first bot and it becomes the first planet around you.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add your first bot' }));
    expect(onAddBot).toHaveBeenCalled();
  });
});

describe('P2-F1 galaxy home in the shell', () => {
  function liveBridge(): { bridge: MajarraBridge; emit: (p: unknown) => void } {
    const base = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual', locale: 'en' });
    const listeners = new Set<(p: unknown) => void>();
    const bridge: MajarraBridge = {
      ...base,
      channels: base.channels,
      invoke: base.invoke.bind(base),
      onRunEvent: (l) => {
        listeners.add(l);
        return () => listeners.delete(l);
      },
    };
    return { bridge, emit: (p) => listeners.forEach((l) => l(p)) };
  }

  it('is the home when no thread is open; a run of a room member lights its planet live', async () => {
    const { bridge, emit } = liveBridge();
    render(
      <I18nProvider locale="en">
        <App bridge={bridge} />
      </I18nProvider>,
    );
    const bot = SAMPLE_BOTS[0];
    if (!bot) throw new Error('no sample bot');
    const main = screen.getByRole('main');
    await within(main).findByRole('button', { name: `${bot.name}, Idle` });
    act(() => {
      emit({
        threadId: '00000000-0000-4000-8000-000000000001',
        botId: bot.id,
        event: { type: 'text_delta', text: 'hi', runId: 'run-1', seq: 0 },
      });
    });
    // Streaming text reads as writing, finer than the plain "working" state.
    expect(within(main).getByRole('button', { name: `${bot.name}, Writing` })).toBeInTheDocument();
    act(() => {
      emit({
        threadId: '00000000-0000-4000-8000-000000000001',
        botId: bot.id,
        event: { type: 'approval_request', approvalId: 'a', toolCallId: 'c', tool: 'Bash', summary: 'ls', risk: 'low', runId: 'run-1', seq: 1 },
      });
    });
    expect(within(main).getByRole('button', { name: `${bot.name}, Waiting for you` })).toBeInTheDocument();
    // The rail reads the same live state.
    expect(within(screen.getByRole('navigation')).getByText('Waiting for you')).toBeInTheDocument();
  });

  it('the palette’s Galaxy goes home from a thread and puts focus in the sky', async () => {
    const user = userEvent.setup();
    const { bridge } = liveBridge();
    render(
      <I18nProvider locale="en">
        <App bridge={bridge} />
      </I18nProvider>,
    );
    await user.click(await screen.findByRole('button', { name: /Fix CI on Windows runner/ }));
    await waitFor(() => expect(screen.queryByRole('list', { name: /Your sky/ })).toBeNull());
    fireEvent.keyDown(document.body, { key: 'k', code: 'KeyK', ctrlKey: true });
    await user.type(screen.getByRole('combobox', { name: 'Commands' }), 'galaxy');
    await user.keyboard('{Enter}');
    const list = await screen.findByRole('list', { name: 'Your sky: you, your bots and your rooms' });
    await waitFor(() => expect(within(list).getAllByRole('button')[0]).toHaveFocus());
  });
});
