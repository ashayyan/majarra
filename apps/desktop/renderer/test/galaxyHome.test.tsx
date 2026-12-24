import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { translate } from '../src/i18n';
import { GalaxyHome, type GalaxyHomeProps } from '../src/galaxy/GalaxyHome';
import type { BotView, RoomView } from '../src/galaxy/model';
import { App } from '../src/App';
import { createMockBridge, SAMPLE_BOTS, SAMPLE_THREADS } from '../src/mockBridge';
import type { MajarraBridge } from '../src/bridge';

const BOTS: BotView[] = [
  { id: 'b1', name: 'General', color: 'sky', state: 'idle' },
  { id: 'b2', name: 'Researcher', color: 'oasis', state: 'thinking' },
  { id: 'b3', name: 'Computer operator', color: 'rose', state: 'waiting' },
];
const MEMORY = translate('memoryOpenYou');
const ROOMS: RoomView[] = [{ id: 'r1', name: 'Starter team', botIds: ['b2', 'b3'] }];

function renderHome(props: Partial<GalaxyHomeProps> = {}) {
  const handlers = {
    onOpenThread: vi.fn(),
    onChatBot: vi.fn(),
    onEditBot: vi.fn(),
    onChatRoom: vi.fn(),
    onOpenMemory: vi.fn(),
  };
  const view = render(
    <GalaxyHome bots={BOTS} rooms={ROOMS} threads={[]} handoffs={[]} {...handlers} {...props} />,
  );
  return { ...handlers, ...view };
}

const sky = () =>
  screen.getByRole('list', { name: 'Your sky: you, your bots and your rooms' });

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
      MEMORY,
      'General, Idle',
      'Researcher, Working',
      `Computer operator, ${translate('botStateWaiting')}`,
      'Starter team, room with Researcher and Computer operator',
    ]);
    expect(screen.getByRole('button', { name: 'Researcher, Working' })).toHaveAttribute('aria-haspopup', 'menu');
  });

  it('says in Suhail’s voice who waits for you and who works', () => {
    renderHome({ greeting: 'Good evening.' });
    expect(screen.getByText('Good evening. Computer operator is waiting for your approval. Researcher is working.')).toHaveAttribute(
      'aria-live',
      'polite',
    );
  });

  it('shows each bot’s state on its planet, and says it in words unless it is idle', () => {
    const { container } = renderHome();
    const planet = (id: string) => container.querySelector(`[data-bot="${id}"]`);
    for (const b of BOTS) expect(planet(b.id)?.querySelector('.planet')).toHaveAttribute('data-state', b.state);
    expect(planet('b2')?.querySelector('.galaxy-planet-state')).toHaveTextContent(translate('botStateThinking'));
    expect(planet('b3')?.querySelector('.galaxy-planet-state')).toHaveTextContent(translate('botStateWaiting'));
    expect(planet('b1')?.querySelector('.galaxy-planet-state')).toBeNull();
  });

  it('one tab stop; arrows move in reading order, with Home and End', async () => {
    const user = userEvent.setup();
    renderHome();
    const buttons = within(sky()).getAllByRole('button');
    expect(buttons.filter((b) => b.tabIndex === 0)).toHaveLength(1);
    buttons[0]?.focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('button', { name: 'General, Idle' })).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('button', { name: 'Researcher, Working' })).toHaveFocus();
    await user.keyboard('{ArrowLeft}');
    expect(screen.getByRole('button', { name: 'General, Idle' })).toHaveFocus();
    await user.keyboard('{End}');
    expect(screen.getByRole('button', { name: /^Starter team/ })).toHaveFocus();
    await user.keyboard('{Home}');
    expect(buttons[0]).toHaveFocus();
    expect(buttons[0]?.tabIndex).toBe(0);
  });

  it('Enter on a planet opens its menu, focus on the first item; arrows, Escape back to the planet', async () => {
    const user = userEvent.setup();
    const { onChatBot, onEditBot } = renderHome();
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
    const { onOpenThread } = renderHome({ threads: [thread], spend: new Map([['b1', 0.42]]) });
    await user.click(screen.getByRole('button', { name: 'General, Idle' }));
    expect(screen.getByText('Spent today: $0.42')).toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: 'Continue the last chat' }));
    expect(onOpenThread).toHaveBeenCalledWith(thread);
  });

  it('the Sun opens the memory panel, a room opens its chat', async () => {
    const user = userEvent.setup();
    const { onOpenMemory, onChatRoom } = renderHome();
    await user.click(within(sky()).getAllByRole('button')[0] as HTMLElement);
    expect(onOpenMemory).toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: /^Starter team/ }));
    expect(onChatRoom).toHaveBeenCalledWith('r1');
  });

  it('draws a room as lines between its members, lit while its name has focus', () => {
    const { container } = renderHome();
    const link = container.querySelector('.galaxy-link[data-room="r1"]');
    expect(link?.getAttribute('d')).toMatch(/^(M[\d.]+ [\d.]+L[\d.]+ [\d.]+)+$/);
    fireEvent.focus(screen.getByRole('button', { name: /^Starter team/ }));
    expect(link).toHaveAttribute('data-lit', 'true');
  });

  it('turns in steps with one timeout, holds while focus is in the sky or when the person holds it', () => {
    vi.useFakeTimers();
    const { container } = renderHome();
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

  it('reduced motion: no orbit, planets still, no hold button, and a hand-off is a still comet', () => {
    vi.useFakeTimers();
    const handoffs = [{ id: 'h1', from: 'b2', to: 'b3', threadId: 't', at: Date.now() }];
    const { container } = renderHome({ reducedMotion: true, handoffs });
    const at = () => (container.querySelector('[data-bot="b1"]')?.closest('li') as HTMLElement).style.getPropertyValue('--x');
    const start = at();
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(at()).toBe(start);
    expect(vi.getTimerCount()).toBe(0);
    expect(screen.queryByRole('button', { name: 'Hold the sky' })).toBeNull();
    for (const planet of container.querySelectorAll('.planet')) expect(planet).toHaveAttribute('data-still', 'true');
    expect(container.querySelector('.galaxy-comet')).toHaveAttribute('data-still', 'true');
  });

  it('a comet flies between the two members in 12 steps, then leaves', () => {
    vi.useFakeTimers();
    const handoffs = [{ id: 'h1', from: 'b2', to: 'b3', threadId: 't', at: Date.now() }];
    const { container } = renderHome({ handoffs });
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
    renderHome({ bots: [], rooms: [], onAddBot });
    expect(screen.getByText('Your sky is empty. Add your first bot and it becomes the first planet around you.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add your first bot' }));
    expect(onAddBot).toHaveBeenCalled();
  });
});

describe('P2-F1 galaxy home in the shell', () => {
  function liveBridge(): { bridge: MajarraBridge; emit: (p: unknown) => void } {
    const base = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' });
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
      <App bridge={bridge} />,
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
    expect(within(main).getByRole('button', { name: `${bot.name}, Working` })).toBeInTheDocument();
    act(() => {
      emit({
        threadId: '00000000-0000-4000-8000-000000000001',
        botId: bot.id,
        event: { type: 'approval_request', approvalId: 'a', toolCallId: 'c', tool: 'Bash', summary: 'ls', risk: 'low', runId: 'run-1', seq: 1 },
      });
    });
    expect(within(main).getByRole('button', { name: `${bot.name}, ${translate('botStateWaiting')}` })).toBeInTheDocument();
    // The rail reads the same live state.
    expect(within(screen.getByRole('navigation')).getAllByText(translate('botStateWaiting')).length).toBeGreaterThan(0);
  });

  it('the palette’s Galaxy goes home from a thread and puts focus in the sky', async () => {
    const user = userEvent.setup();
    const { bridge } = liveBridge();
    render(
      <App bridge={bridge} />,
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
