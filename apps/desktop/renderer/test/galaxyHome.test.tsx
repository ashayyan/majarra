import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { translate } from '../src/i18n';
import { GalaxyHome, type GalaxyHomeProps } from '../src/galaxy/GalaxyHome';
import { fillTemplate, STATE_WORD, type BotView, type RoomView } from '../src/galaxy/model';
import type { LiveRun } from '../src/shell/liveRuns';
import { App } from '../src/App';
import { createMockBridge, SAMPLE_BOTS, SAMPLE_THREADS } from '../src/mockBridge';
import type { MajarraBridge, ThreadSummary } from '../src/bridge';

const BOTS: BotView[] = [
  { id: 'b1', name: 'General', color: 'sky', state: 'idle' },
  { id: 'b2', name: 'Researcher', color: 'oasis', state: 'thinking' },
  { id: 'b3', name: 'Computer operator', color: 'rose', state: 'waiting' },
];
const MEMORY = translate('memoryOpenYou');
const ROOMS: RoomView[] = [{ id: 'r1', name: 'Starter team', botIds: ['b2', 'b3'] }];

function renderHome(props: Partial<GalaxyHomeProps> = {}) {
  const handlers = {
    onOpenBot: vi.fn(),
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

const sky = () => screen.getByRole('list', { name: translate('galaxySkyLabel') });
const planet = (name: string) => within(sky()).getByRole('button', { name: new RegExp(`^${name}`) });
const HOLD = translate('galaxyHold');
const more = () => screen.getByRole('button', { name: translate('galaxyMore') });
const run = (botId: string, minutes: number): LiveRun => ({ runId: `run-${botId}`, threadId: 't', botId, doing: 'thinking', line: null, since: Date.now() - minutes * 60_000 });

afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});

describe('the sky on Home', () => {
  it('is a list of buttons: the Sun, then each bot with its state in words', () => {
    renderHome();
    const names = within(sky())
      .getAllByRole('button')
      .map((b) => b.getAttribute('aria-label'));
    expect(names).toEqual([MEMORY, 'General, Idle', 'Researcher, Working', `Computer operator, ${translate('botStateWaiting')}`]);
  });

  it('gives a name two lines before it cuts one', () => {
    const { container, rerender } = renderHome();
    expect(container.querySelector('.galaxy-sky')).not.toHaveAttribute('data-lines');
    const long = BOTS.map((b, i) => (i === 1 ? { ...b, name: 'Numbers and invoices for the studio' } : b));
    rerender(<GalaxyHome bots={long} rooms={[]} threads={[]} handoffs={[]} onOpenBot={vi.fn()} onOpenThread={vi.fn()} onChatBot={vi.fn()} onEditBot={vi.fn()} onChatRoom={vi.fn()} />);
    expect(container.querySelector('.galaxy-sky')).toHaveAttribute('data-lines', '2');
  });

  it('tells a screen reader who waits for you and who works', () => {
    renderHome();
    const said = screen.getByText('Computer operator is waiting for your approval. Researcher is working.');
    expect(said).toHaveAttribute('aria-live', 'polite');
    expect(said).toHaveClass('sr-only');
  });

  it('shows each bot’s state on its planet and in words under its name', () => {
    renderHome();
    for (const b of BOTS) {
      expect(planet(b.name).querySelector('.planet')).toHaveAttribute('data-state', b.state);
      expect(planet(b.name).querySelector('.galaxy-planet-state')).toHaveTextContent(translate(STATE_WORD[b.state]));
    }
  });

  it('says how long a bot has been working, from its first minute on', () => {
    const { rerender } = renderHome({ runs: [run('b2', 4)] });
    const words = fillTemplate(translate('galaxyWorkingFor'), { time: '4m' });
    expect(planet('Researcher').querySelector('.galaxy-planet-state')).toHaveTextContent(words);
    expect(planet('Researcher')).toHaveAccessibleName(`Researcher, ${words}`);
    rerender(<GalaxyHome bots={BOTS} rooms={[]} threads={[]} handoffs={[]} runs={[run('b2', 0)]} onOpenBot={vi.fn()} onOpenThread={vi.fn()} onChatBot={vi.fn()} onEditBot={vi.fn()} onChatRoom={vi.fn()} />);
    expect(planet('Researcher').querySelector('.galaxy-planet-state')).toHaveTextContent(translate('botStateThinking'));
  });

  it('gives a bot one moon per helper at work, and says how many', () => {
    renderHome({ bots: BOTS.map((b) => (b.id === 'b2' ? { ...b, helpers: 2 } : b.id === 'b3' ? { ...b, helpers: 1 } : b)) });
    expect(planet('Researcher').querySelector('.planet')).toHaveAttribute('data-moons', '2');
    expect(planet('Researcher')).toHaveAccessibleName('Researcher, Working, 2 helpers');
    expect(planet('Computer operator')).toHaveAccessibleName(`Computer operator, ${translate('botStateWaiting')}, 1 helper`);
    expect(planet('General').querySelector('.planet')).not.toHaveAttribute('data-moons');
  });

  it('one tab stop; arrows move in reading order, with Home and End', async () => {
    const user = userEvent.setup();
    renderHome();
    const buttons = within(sky()).getAllByRole('button');
    expect(buttons.filter((b) => b.tabIndex === 0)).toHaveLength(1);
    buttons[0]?.focus();
    await user.keyboard('{ArrowRight}');
    expect(planet('General')).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(planet('Researcher')).toHaveFocus();
    await user.keyboard('{ArrowLeft}');
    expect(planet('General')).toHaveFocus();
    await user.keyboard('{End}');
    expect(planet('Computer operator')).toHaveFocus();
    await user.keyboard('{Home}');
    expect(buttons[0]).toHaveFocus();
    expect(buttons[0]?.tabIndex).toBe(0);
  });

  it('a press on a planet, or Enter, opens its chat', async () => {
    const user = userEvent.setup();
    const { onOpenBot } = renderHome();
    await user.click(planet('Researcher'));
    expect(onOpenBot).toHaveBeenLastCalledWith('b2');
    planet('General').focus();
    await user.keyboard('{Enter}');
    expect(onOpenBot).toHaveBeenLastCalledWith('b1');
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('Alt and Down on a planet opens its menu, focus on the first item; arrows, Escape back to the planet', async () => {
    const user = userEvent.setup();
    const { onChatBot, onEditBot, onOpenBot } = renderHome();
    planet('General').focus();
    await user.keyboard('{Alt>}{ArrowDown}{/Alt}');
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
    expect(planet('General')).toHaveFocus();
    await user.keyboard('{Alt>}{ArrowDown}{/Alt}');
    await user.keyboard('{Enter}');
    expect(onChatBot).toHaveBeenCalledWith('b1');
    expect(screen.queryByRole('menu')).toBeNull();
    // A right click, and the menu key, come as the same event.
    fireEvent.contextMenu(planet('General'));
    await user.click(screen.getByRole('menuitem', { name: 'Edit General' }));
    expect(onEditBot).toHaveBeenCalledWith('b1');
    expect(onOpenBot).not.toHaveBeenCalled();
  });

  it('the menu offers the bot’s latest chat of its own, and says what it spent today', async () => {
    const user = userEvent.setup();
    const chat = (id: string, over: Partial<ThreadSummary>): ThreadSummary => ({ id, title: id, createdAt: '', updatedAt: '', botId: 'b1', ...over });
    const own = chat('t1', {});
    const { onOpenThread } = renderHome({ threads: [chat('room', { roomId: 'r1' }), chat('part', { parentThreadId: 'x' }), own], spend: new Map([['b1', 0.42]]) });
    fireEvent.contextMenu(planet('General'));
    expect(screen.getByText('Spent today: $0.42')).toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: translate('galaxyContinue') }));
    expect(onOpenThread).toHaveBeenCalledWith(own);
  });

  it('the Sun opens the memory panel', async () => {
    const user = userEvent.setup();
    const { onOpenMemory } = renderHome();
    await user.click(within(sky()).getAllByRole('button')[0] as HTMLElement);
    expect(onOpenMemory).toHaveBeenCalled();
  });

  it('More has a new bot and a chat in each room; a room’s line shows while its item has the focus', async () => {
    const user = userEvent.setup();
    const onAddBot = vi.fn();
    const { container, onChatRoom } = renderHome({ onAddBot });
    const link = () => container.querySelector('.galaxy-link');
    expect(link()).toBeNull();
    await user.click(more());
    const room = screen.getByRole('menuitem', { name: 'Starter team, room with Researcher and Computer operator' });
    act(() => room.focus());
    expect(link()?.getAttribute('d')).toMatch(/^(M[\d.]+ [\d.]+L[\d.]+ [\d.]+)+$/);
    await user.click(room);
    expect(onChatRoom).toHaveBeenCalledWith('r1');
    expect(link()).toBeNull();
    await user.click(more());
    await user.click(screen.getByRole('menuitem', { name: translate('botNew') }));
    expect(onAddBot).toHaveBeenCalled();
  });

  it('turns in steps with one timeout, holds while focus is in the sky or when the person holds it', () => {
    vi.useFakeTimers();
    renderHome();
    const at = () => (planet('General').closest('li') as HTMLElement).style.getPropertyValue('--x');
    const start = at();
    act(() => {
      vi.advanceTimersByTime(4_000);
    });
    expect(at()).not.toBe(start);
    // Focus in the sky: the targets hold still.
    act(() => {
      fireEvent.focus(planet('General'));
    });
    const held = at();
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(at()).toBe(held);
    act(() => {
      fireEvent.blur(planet('General'));
      fireEvent.click(more());
    });
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: HOLD, checked: false }));
    expect(localStorage.getItem('majarra.galaxy.hold')).toBe('1');
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(at()).toBe(held);
    fireEvent.click(more());
    expect(screen.getByRole('menuitemcheckbox', { name: HOLD })).toHaveAttribute('aria-checked', 'true');
  });

  it('reduced motion: planets still, nothing to hold, and a hand-off is a still comet', () => {
    vi.useFakeTimers();
    const handoffs = [{ id: 'h1', from: 'b2', to: 'b3', threadId: 't', at: Date.now() }];
    const { container } = renderHome({ reducedMotion: true, handoffs });
    const at = () => (planet('General').closest('li') as HTMLElement).style.getPropertyValue('--x');
    const start = at();
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(at()).toBe(start);
    for (const p of container.querySelectorAll('.planet')) expect(p).toHaveAttribute('data-still', 'true');
    expect(container.querySelector('.galaxy-comet')).toHaveAttribute('data-still', 'true');
    fireEvent.click(more());
    expect(screen.queryByRole('menuitemcheckbox')).toBeNull();
  });

  it('a comet flies between the two members in 12 steps along their room’s line, then leaves', () => {
    vi.useFakeTimers();
    const handoffs = [{ id: 'h1', from: 'b2', to: 'b3', threadId: 't', at: Date.now() }];
    const { container } = renderHome({ handoffs });
    const comet = () => container.querySelector<HTMLElement>('.galaxy-comet');
    const first = comet()?.style.getPropertyValue('--x');
    expect(container.querySelector('.galaxy-link')).not.toBeNull();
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
    expect(screen.getByText(translate('galaxySayNoBots'))).toBeInTheDocument();
    await user.click(within(sky()).getByRole('button', { name: 'Add your first bot' }));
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
    // The sample's first bot wears a badge, said after its state.
    const worn = translate('galaxyBadge').replace('{badge}', translate('rewardBadgeComet'));
    const main = screen.getByRole('main');
    await within(main).findByRole('button', { name: `${bot.name}, Idle, ${worn}` });
    act(() => {
      emit({
        threadId: '00000000-0000-4000-8000-000000000001',
        botId: bot.id,
        event: { type: 'text_delta', text: 'hi', runId: 'run-1', seq: 0 },
      });
    });
    expect(within(main).getByRole('button', { name: `${bot.name}, Working, ${worn}` })).toBeInTheDocument();
    act(() => {
      emit({
        threadId: '00000000-0000-4000-8000-000000000001',
        botId: bot.id,
        event: { type: 'approval_request', approvalId: 'a', toolCallId: 'c', tool: 'Bash', summary: 'ls', risk: 'low', runId: 'run-1', seq: 1 },
      });
    });
    expect(within(main).getByRole('button', { name: `${bot.name}, ${translate('botStateWaiting')}, ${worn}` })).toBeInTheDocument();
    // The rail reads the same live state.
    expect(within(screen.getByRole('navigation')).getAllByText(translate('botStateWaiting')).length).toBeGreaterThan(0);
  });

  it('a press on a planet opens the bot’s latest chat, or a new one when it has none', async () => {
    const user = userEvent.setup();
    const bot = SAMPLE_BOTS[0];
    if (!bot) throw new Error('no sample bot');
    const at = new Date().toISOString();
    const thread = { id: '00000000-0000-4000-8000-0000000000a1', title: 'Weekly plan', createdAt: at, updatedAt: at, botId: bot.id };
    const press = async (name: string) => user.click(await within(screen.getByRole('main')).findByRole('button', { name: new RegExp(`^${name}, `) }));
    const one = render(<App bridge={createMockBridge({ threads: [thread], reply: 'manual' })} />);
    await screen.findByRole('button', { name: /^Weekly plan/ });
    await press(bot.name);
    await waitFor(() => expect(within(screen.getByRole('main')).getByRole('heading', { name: 'Weekly plan' })).toBeInTheDocument());
    one.unmount();
    render(<App bridge={createMockBridge({ threads: [], reply: 'manual' })} />);
    await press(bot.name);
    const fresh = fillTemplate(translate('botChatWith'), { name: bot.name });
    await waitFor(() => expect(within(screen.getByRole('main')).getByRole('heading', { name: fresh })).toBeInTheDocument());
  });

  it('the palette’s Galaxy goes home from a thread and puts focus in the sky', async () => {
    const user = userEvent.setup();
    const { bridge } = liveBridge();
    render(
      <App bridge={bridge} />,
    );
    await user.click(await screen.findByRole('button', { name: /^Fix CI on Windows runner/ }));
    await waitFor(() => expect(screen.queryByRole('list', { name: translate('galaxySkyLabel') })).toBeNull());
    fireEvent.keyDown(document.body, { key: 'k', code: 'KeyK', ctrlKey: true });
    await user.type(screen.getByRole('combobox', { name: 'Commands' }), 'galaxy');
    await user.keyboard('{Enter}');
    const list = await screen.findByRole('list', { name: translate('galaxySkyLabel') });
    await waitFor(() => expect(within(list).getAllByRole('button')[0]).toHaveFocus());
  });
});
