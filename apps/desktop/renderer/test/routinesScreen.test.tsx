import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RoutinesScreen } from '../src/routines/RoutinesScreen';
import { SAMPLE_BOTS, SAMPLE_ROOMS, SAMPLE_ROUTINES } from '../src/mockBridge';
import type { RoutineSummary } from '../src/bridge';
import { clockWords } from '../src/i18n/clock';
import en from '../src/i18n/en.json';

/** P5-F4: the next runs by day (docs/superpowers/specs, Screens). */
const [MORNING, WEEKLY, SERVERS] = SAMPLE_ROUTINES as unknown as [RoutineSummary, RoutineSummary, RoutineSummary];
// Friday 11 December 2026, 08:00 on the computer's clock.
const NOW = new Date(2026, 11, 11, 8, 0).getTime();
const on = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).toISOString();

const ALL: RoutineSummary[] = [
  { ...MORNING, id: 'morning', name: 'Morning summary', nextRunAt: on(12, 9) },
  { ...WEEKLY, id: 'weekly', name: 'Weekly launch report', nextRunAt: on(17, 16, 30) },
  { ...MORNING, id: 'sweep', name: 'Inbox sweep', nextRunAt: on(11, 8, 12) },
  { ...MORNING, id: 'early', name: 'Early check', nextRunAt: on(12, 7), lastStatus: 'refused' },
  { ...MORNING, id: 'far', name: 'Month end', nextRunAt: on(31, 8), lastStatus: 'missed' },
  { ...MORNING, id: 'orders', name: 'New orders', nextRunAt: null, schedule: { kind: 'event', source: 'slack', name: 'new-order' } },
  { ...MORNING, id: 'old', name: 'Old report', nextRunAt: null, botId: 'gone' },
  { ...SERVERS, id: 'servers', name: 'Server check', nextRunAt: on(11, 9) },
];
/** In this computer's own zone, so one clock says it all. */
const LIST = ALL.map((r) => ({ ...r, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }));

function show(over: Partial<Parameters<typeof RoutinesScreen>[0]> = {}) {
  const onEdit = vi.fn();
  const onClose = vi.fn();
  render(<RoutinesScreen routines={LIST} bots={SAMPLE_BOTS} rooms={SAMPLE_ROOMS} onEdit={onEdit} open={null} status="" onClose={onClose} {...over} />);
  return { onEdit, onClose, user: userEvent.setup() };
}
const rowOf = (name: string) => screen.getByTitle(name);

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
    expect(rowOf('Morning summary')).toHaveTextContent(clockWords(9, 0));
    expect(screen.getAllByRole('button', { name: new RegExp(` ${en.routineEdit}$`) })).toHaveLength(LIST.length);
  });

  it('a row is named by what stands in it: when, what, whom it wakes and how the last run went', () => {
    show();
    expect(rowOf('Morning summary')).toHaveAccessibleName(`${clockWords(9, 0)} Morning summary Researcher ${en.routineEdit}`);
    expect(rowOf('Inbox sweep')).toHaveAccessibleName(`${clockWords(8, 12)} Inbox sweep Researcher, in 12 minutes ${en.routineEdit}`);
    expect(rowOf('Weekly launch report')).toHaveAccessibleName(`${clockWords(16, 30)} Weekly launch report Starter room ${en.routineLastFailed} ${en.routineEdit}`);
    expect(rowOf('Weekly launch report').querySelector('.routine-row-mark svg')).not.toBeNull();
    expect(rowOf('Early check')).toHaveAccessibleName(expect.stringContaining(en.routineLastCapped));
    expect(rowOf('Month end')).toHaveAccessibleName(expect.stringContaining(en.routineLastMissed));
    expect(rowOf('New orders')).toHaveAccessibleName(`New orders Researcher. Each time Slack sends the "new-order" event ${en.routineEdit}`);
    expect(rowOf('Old report')).toHaveAccessibleName(`Old report ${en.routineTargetMissing}, ${en.routineNoNextRun} ${en.routineEdit}`);
    // Paused beats a next time main still holds.
    expect(rowOf('Server check')).toHaveAccessibleName(`Server check Computer operator, ${en.routinePaused} ${en.routineEdit}`);
    expect(rowOf('Server check')).toHaveAttribute('data-enabled', 'false');
  });

  it("a routine in another zone says its own time too", () => {
    show({ routines: [{ ...MORNING, id: 'far', name: 'Far away', nextRunAt: '2026-12-12T06:00:00.000Z', timezone: 'Asia/Riyadh', schedule: { kind: 'cron', expr: '0 9 * * *' } }] });
    expect(rowOf('Far away')).toHaveTextContent(`Researcher, ${clockWords(9, 0)} in Riyadh`);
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
