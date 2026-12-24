import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RoutinesScreen } from '../src/routines/RoutinesScreen';
import { SAMPLE_BOTS, SAMPLE_ROOMS, SAMPLE_ROUTINES } from '../src/mockBridge';
import type { RoutineSummary } from '../src/bridge';
import en from '../src/i18n/en.json';

/** P5-F4: the next runs by day (docs/superpowers/specs, Screens). */
const [MORNING, WEEKLY, SERVERS] = SAMPLE_ROUTINES as unknown as [RoutineSummary, RoutineSummary, RoutineSummary];
// Friday 11 December 2026, 08:00 on the computer's clock.
const NOW = new Date(2026, 11, 11, 8, 0).getTime();
const on = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).toISOString();

const LIST: RoutineSummary[] = [
  { ...MORNING, id: 'morning', name: 'Morning summary', nextRunAt: on(12, 9) },
  { ...WEEKLY, id: 'weekly', name: 'Weekly launch report', nextRunAt: on(17, 16, 30) },
  { ...MORNING, id: 'sweep', name: 'Inbox sweep', nextRunAt: on(11, 8, 12) },
  { ...MORNING, id: 'early', name: 'Early check', nextRunAt: on(12, 7), lastStatus: 'refused' },
  { ...MORNING, id: 'far', name: 'Month end', nextRunAt: on(31, 8), lastStatus: 'missed' },
  { ...MORNING, id: 'orders', name: 'New orders', nextRunAt: null, schedule: { kind: 'event', source: 'slack', name: 'new-order' } },
  { ...MORNING, id: 'old', name: 'Old report', nextRunAt: null, botId: 'gone' },
  { ...SERVERS, id: 'servers', name: 'Server check', nextRunAt: on(11, 9) },
];

function show(over: Partial<Parameters<typeof RoutinesScreen>[0]> = {}) {
  const onEdit = vi.fn();
  const onClose = vi.fn();
  render(<RoutinesScreen routines={LIST} bots={SAMPLE_BOTS} rooms={SAMPLE_ROOMS} onEdit={onEdit} open={null} status="" onClose={onClose} {...over} />);
  return { onEdit, onClose, user: userEvent.setup() };
}
const rowOf = (name: string) => screen.getByRole('button', { name: (words) => words.includes(name) });

describe('the routines page', () => {
  beforeEach(() => {
    vi.spyOn(Date, 'now').mockReturnValue(NOW);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('lists the next runs day by day, soonest first, then what waits, has nothing ahead or is paused', () => {
    show();
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      en.routineDayToday,
      en.routineDayTomorrow,
      'Thursday',
      'Thursday 31 Dec',
      en.routineGroupEvents,
      en.routineGroupNone,
      en.routineGroupPaused,
    ]);
    const tomorrow = screen.getByRole('list', { name: en.routineDayTomorrow });
    expect(within(tomorrow).getAllByRole('button').map((b) => b.getAttribute('title'))).toEqual(['Early check', 'Morning summary']);
    expect(rowOf('Morning summary')).toHaveTextContent('9:00');
    // Every routine stands once, under one of them.
    const rows = screen.getAllByRole('list').flatMap((list) => within(list).getAllByRole('button'));
    expect(rows.map((b) => b.getAttribute('title')).sort()).toEqual(LIST.map((r) => r.name).sort());
  });

  it('a row says whom it wakes, when, and how the last run went, without colour alone', () => {
    show();
    expect(rowOf('Morning summary')).toHaveAccessibleName('9:00 Morning summary Researcher Next run: tomorrow at 9:00');
    expect(rowOf('Inbox sweep')).toHaveAccessibleName('8:12 Inbox sweep Researcher, in 12 minutes');
    expect(rowOf('Weekly launch report')).toHaveAccessibleName(`16:30 Weekly launch report Starter team ${en.routineLastFailed} Next run: Thursday at 16:30`);
    expect(rowOf('Weekly launch report').querySelector('.routine-row-mark svg')).not.toBeNull();
    expect(rowOf('Early check')).toHaveAccessibleName(expect.stringContaining(en.routineLastCapped));
    expect(rowOf('Month end')).toHaveAccessibleName(expect.stringContaining(en.routineLastMissed));
    expect(rowOf('New orders')).toHaveAccessibleName('New orders Researcher. Each time Slack sends the "new-order" event');
    expect(rowOf('Old report')).toHaveAccessibleName(`Old report ${en.routineTargetMissing} ${en.routineNoNextRun}`);
    // Paused beats a next time main still holds.
    expect(rowOf('Server check')).toHaveAccessibleName(`Server check Computer operator ${en.routinePaused}`);
    expect(rowOf('Server check')).toHaveAttribute('data-enabled', 'false');
  });

  it('reads from its title, opens a routine or a new one, and Escape goes back', async () => {
    const { onEdit, onClose, user } = show({ open: 'morning', status: 'Saved changes to Morning summary.' });
    expect(screen.getByRole('heading', { level: 2, name: en.routinesNav })).toHaveFocus();
    expect(screen.getByRole('status')).toHaveTextContent('Saved changes to Morning summary.');
    expect(rowOf('Morning summary')).toHaveAttribute('aria-expanded', 'true');
    await user.click(rowOf('Morning summary'));
    expect(onEdit).toHaveBeenLastCalledWith(LIST[0]);
    await user.click(screen.getByRole('button', { name: en.routineNew }));
    expect(onEdit).toHaveBeenLastCalledWith(null);
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('with none it says what a routine is and keeps New routine', () => {
    show({ routines: [] });
    expect(screen.getByText(en.routinesEmpty)).toBeInTheDocument();
    expect(screen.queryByRole('list')).toBeNull();
    expect(screen.getByRole('button', { name: en.routineNew })).toBeInTheDocument();
  });
});
