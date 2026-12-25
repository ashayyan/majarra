import { describe, expect, it, vi } from 'vitest';
import { act, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { JobView, MajarraBridge, RoutineSummary, ThreadSummary } from '../src/bridge';
import { HomeLists, HOME_ROWS, type HomeListsProps } from '../src/galaxy/HomeLists';
import { fillTemplate, type BotView } from '../src/galaxy/model';
import { translate } from '../src/i18n';
import { SAMPLE_ROUTINES } from '../src/mockBridge';
import { formatWhen } from '../src/routines/schedule';
import { useNeedsYou, type NeedsYou } from '../src/shell/needsYou';

const BOTS: BotView[] = [
  { id: 'b1', name: 'General', color: 'sky', state: 'idle' },
  { id: 'b2', name: 'Operator', color: 'rose', state: 'waiting' },
];
const now = Date.now();
const need = (over: Partial<NeedsYou> = {}): NeedsYou => ({ threadId: 't1', botId: 'b2', line: 'Buy northlight.studio', kind: 'approval', wait: 'approval', since: now - 4 * 60_000, ...over });
const base = SAMPLE_ROUTINES[0] as RoutineSummary;
const routine = (over: Partial<RoutineSummary>): RoutineSummary => ({ ...base, enabled: true, botId: 'b1', roomId: null, ...over });
const inHours = (h: number) => new Date(now + h * 3_600_000).toISOString();

function show(props: Partial<HomeListsProps> = {}) {
  const on = { onOpenNeed: vi.fn(), onOpenRoutine: vi.fn(), onNewRoutine: vi.fn(), onAllRoutines: vi.fn(), onRetryRoutines: vi.fn() };
  render(<HomeLists bots={BOTS} rooms={[{ id: 'r1', name: 'Launch room', botIds: ['b1'] }]} threads={[]} needs={[]} routines={[]} {...on} {...props} />);
  return on;
}
const part = (key: 'sideNeedsYou' | 'homeComingUp') => within(screen.getByRole('region', { name: translate(key) }));

describe('Needs you on Home', () => {
  it('has the chat, who asks, what is asked and for how long; a press goes to the question', async () => {
    const one = need();
    const { onOpenNeed } = show({ needs: [one], threads: [{ id: 't1', title: 'The studio site', createdAt: '', updatedAt: '' }] });
    const row = part('sideNeedsYou').getByRole('button');
    expect(row).toHaveTextContent('The studio site Operator: Buy northlight.studio4m');
    await userEvent.setup().click(row);
    expect(onOpenNeed).toHaveBeenCalledWith(one);
  });

  it('names a plain chat by its title, and an ask without words by its state', () => {
    const thread = { id: 't9', title: 'Trip to Lisbon', createdAt: '', updatedAt: '' };
    show({ needs: [need({ threadId: 't9', botId: null, line: '' })], threads: [thread] });
    const row = part('sideNeedsYou').getByRole('button');
    expect(row).toHaveTextContent('Trip to Lisbon');
    expect(row).toHaveTextContent(translate('botStateWaiting'));
  });

  it('says so when nothing waits', () => {
    show();
    expect(part('sideNeedsYou').getByText(translate('homeNothing'))).toBeInTheDocument();
    expect(part('sideNeedsYou').queryByRole('button')).toBeNull();
  });

  it('ends a long list with one button that shows the rest, and the focus goes to the first of them', async () => {
    const user = userEvent.setup();
    show({ needs: Array.from({ length: HOME_ROWS + 3 }, (_, i) => need({ threadId: `t${i}`, line: `Ask ${i}` })) });
    const list = part('sideNeedsYou');
    expect(list.getAllByRole('listitem')).toHaveLength(HOME_ROWS);
    await user.click(list.getByRole('button', { name: fillTemplate(translate('homeShowMore'), { n: '3' }) }));
    expect(list.getAllByRole('listitem')).toHaveLength(HOME_ROWS + 3);
    expect(list.getByRole('button', { name: new RegExp(`Ask ${HOME_ROWS}`) })).toHaveFocus();
  });
});

describe('Coming up on Home', () => {
  it('has the next routines, soonest first, with when and whose; a press opens the routine', async () => {
    const soon = routine({ id: 'a', name: 'Invoice check', nextRunAt: inHours(2) });
    const later = routine({ id: 'b', name: 'Weekly notes', botId: null, roomId: 'r1', nextRunAt: inHours(50) });
    const off = routine({ id: 'c', name: 'Off', enabled: false, nextRunAt: inHours(1) });
    const never = routine({ id: 'd', name: 'On an event', nextRunAt: null });
    const { onOpenRoutine } = show({ routines: [later, never, off, soon] });
    const rows = part('homeComingUp').getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('Invoice check');
    const when = formatWhen(now + 2 * 3_600_000, now);
    expect(rows[0]).toHaveTextContent(new RegExp(`${when}, General`, 'i'));
    expect(rows[1]).toHaveTextContent('Launch room');
    await userEvent.setup().click(within(rows[0] as HTMLElement).getByRole('button'));
    expect(onOpenRoutine).toHaveBeenCalledWith(soon);
  });

  it('with nothing coming up says so and offers a new routine', async () => {
    const { onNewRoutine } = show();
    expect(part('homeComingUp').getByText(translate('homeNothingSoon'))).toBeInTheDocument();
    await userEvent.setup().click(part('homeComingUp').getByRole('button', { name: translate('routineNew') }));
    expect(onNewRoutine).toHaveBeenCalled();
  });

  it('shows the first few, and all of them in Routines', async () => {
    const { onAllRoutines } = show({ routines: Array.from({ length: HOME_ROWS + 2 }, (_, i) => routine({ id: `r${i}`, name: `Routine ${i}`, nextRunAt: inHours(i + 1) })) });
    expect(part('homeComingUp').getAllByRole('listitem')).toHaveLength(HOME_ROWS);
    await userEvent.setup().click(part('homeComingUp').getByRole('button', { name: translate('homeAllRoutines') }));
    expect(onAllRoutines).toHaveBeenCalled();
  });

  it('says when they could not be read, with a way to try again, and nothing before main answers', async () => {
    const { onRetryRoutines } = show({ routinesFailed: true });
    await userEvent.setup().click(part('homeComingUp').getByRole('button', { name: translate('retry') }));
    expect(onRetryRoutines).toHaveBeenCalled();
    expect(part('homeComingUp').queryByText(translate('homeNothingSoon'))).toBeNull();
  });

  it('is left out where there are no routines to have', () => {
    show({ routines: null });
    expect(screen.queryByRole('region', { name: translate('homeComingUp') })).toBeNull();
  });
});

describe('helpers at work', () => {
  it('counts the running helpers of each bot’s open plans, as main tells them', async () => {
    const thread: ThreadSummary = { id: 't1', title: 'Site', createdAt: '', updatedAt: '', botId: 'b1' };
    const helper = (status: string) => ({ title: 'x', status, threadId: 'h', costUsd: 0 });
    const job = (over: Partial<JobView>) => ({
      id: 'j', threadId: 't1', goal: 'Site', status: 'running', budgetUsd: null, block: null, items: [], spentUsd: 0, spentEstimated: false,
      usage: { inputTokens: 0, outputTokens: 0, workMs: 0, runs: 1 }, createdAt: inHours(0), updatedAt: inHours(0),
      helpers: [helper('running'), helper('running'), helper('done')], ...over,
    });
    let tell: (p: unknown) => void = () => undefined;
    const bridge = {
      channels: [],
      invoke: vi.fn(() => Promise.resolve({ ok: true, data: { job: null } })),
      onJobUpdated: (l: (p: unknown) => void) => ((tell = l), () => undefined),
    } as unknown as MajarraBridge;
    const threads = [thread];
    const runs: never[] = [];
    const { result } = renderHook(() => useNeedsYou(bridge, threads, runs));
    await waitFor(() => expect(bridge.invoke).toHaveBeenCalled());
    act(() => tell(job({})));
    expect([...result.current.helpers]).toEqual([['b1', 2]]);
    act(() => tell(job({ status: 'done' })));
    expect([...result.current.helpers]).toEqual([]);
  });

  it('a goal that stopped in an archived chat still waits, under the name of its chat', async () => {
    const block = { kind: 'decision', question: 'Which logo?' };
    const job = { id: 'j', threadId: 'a1', goal: 'Site', status: 'blocked', budgetUsd: null, block, items: [], spentUsd: 0, spentEstimated: false, usage: { inputTokens: 0, outputTokens: 0, workMs: 0, runs: 1 }, createdAt: inHours(0), updatedAt: inHours(0), helpers: [] };
    const invoke = vi.fn((_: string, p: { threadId?: string }) => Promise.resolve({ ok: true, data: p.threadId === 'a1' ? job : null }));
    const bridge = { channels: [], invoke } as unknown as MajarraBridge;
    const chat = (id: string, title: string): ThreadSummary => ({ id, title, createdAt: '', updatedAt: '', botId: 'b1' });
    const [threads, away, runs] = [[chat('t1', 'Site')], [chat('a1', 'The bakery')], [] as never[]];
    const { result } = renderHook(() => useNeedsYou(bridge, threads, runs, away));
    await waitFor(() => expect(result.current.needs).toMatchObject([{ threadId: 'a1', chat: 'The bakery', botId: 'b1', line: 'Which logo?' }]));
  });
});
