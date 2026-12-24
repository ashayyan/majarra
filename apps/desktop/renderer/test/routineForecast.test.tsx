import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { type MessageKey } from '../src/i18n';
import { RoutineEditor } from '../src/routines/RoutineEditor';
import { forecastText } from '../src/routines/RoutineForecastLine';
import type { RoutineForecastView } from '../src/routines/api';
import { createMockBridge, SAMPLE_BOTS, SAMPLE_ROOMS, SAMPLE_ROUTINES } from '../src/mockBridge';
import type { RoutineSummary } from '../src/bridge';
import en from '../src/i18n/en.json';

/** P5-B2: the line that says how often a routine runs and what that costs. */
const MORNING = SAMPLE_ROUTINES[0] as RoutineSummary;
const NOW = new Date(2026, 11, 11, 8, 0).getTime();
const tr = () => (key: MessageKey) => en[key];

const over: RoutineForecastView = {
  routineId: MORNING.id,
  runsNext24h: 6,
  runsLeftToday: 6,
  avgCostUsd: 0.4,
  runsAveraged: 20,
  cap: { source: 'routine', capUsd: 2, spentUsd: 0 },
  projectedUsd: 2.4,
  overCap: true,
  passesAtRun: 5,
  onPlan: false,
};

describe('forecastText (P5-B2)', () => {
  it('no runs yet: says there is no estimate', () => {
    expect(forecastText(null, tr())).toBe("No runs yet, so there's no cost estimate.");
    expect(forecastText({ ...over, avgCostUsd: null, runsAveraged: 0 }, tr())).toBe("No runs yet, so there's no cost estimate.");
  });

  it('runs a day, the average, and the run that would pass the cap', () => {
    expect(forecastText(over, tr())).toBe(
      'About 6 runs a day, about $0.40 each (last 30 days). It would pass its $2.00 daily cap today around run 5 from now.',
    );
  });

  it("the next run, the bot's budget, and an event routine", () => {
    const next = { ...over, passesAtRun: 1, cap: { source: 'bot' as const, capUsd: 1, spentUsd: 0.9 } };
    expect(forecastText(next, tr())).toContain("its next run would pass the bot's $1.00 daily budget.");
    const event = { ...over, runsNext24h: null, runsLeftToday: null, overCap: false, passesAtRun: null };
    expect(forecastText(event, tr())).toBe('About $0.40 a run (last 30 days).');
  });

  it('a plan has limits, not prices: how often it runs, and where its runs count', () => {
    const plan = { ...over, overCap: false, passesAtRun: null, onPlan: true };
    expect(forecastText(plan, tr())).toBe(`About 6 runs a day. ${en.routineForecastPlan}`);
    expect(forecastText({ ...plan, runsNext24h: null, avgCostUsd: null }, tr())).toBe(en.routineForecastPlan);
    for (const text of [forecastText(plan, tr()), en.routineForecastPlan]) expect(text).not.toMatch(/\$/);
    // A cap set before still holds, so passing it is still said.
    expect(forecastText({ ...plan, overCap: true, passesAtRun: 5 }, tr())).toContain('$2.00 daily cap');
  });

  it('nothing it wakes costs money: nothing is said about a cost', () => {
    expect(forecastText(null, tr(), false)).toBeNull();
    expect(forecastText({ ...over, avgCostUsd: null }, tr(), false)).toBeNull();
  });
});

const KEYED = SAMPLE_BOTS.map((b) => ({ ...b, engine: 'openai' as const }));

async function openEditor(routine: RoutineSummary | null, forecasts: Record<string, RoutineForecastView> = {}) {
  const mock = createMockBridge({ routines: SAMPLE_ROUTINES, reply: 'manual', scheduleNow: () => NOW, routineForecasts: forecasts });
  const invoke = vi.fn(mock.invoke);
  render(
    <RoutineEditor
        bridge={{ channels: mock.channels, invoke }}
        routine={routine}
        bots={KEYED}
        rooms={SAMPLE_ROOMS}
        onDone={() => undefined}
        onClose={() => undefined}
        now={() => NOW}
      />,
  );
  const dialog = screen.getByRole('dialog');
  return { dialog, invoke };
}

describe('the routine editor shows the forecast without opening a fold (P5-B2)', () => {
  it('a stored routine reads routine.forecast once', async () => {
    const { dialog, invoke } = await openEditor(MORNING, { [MORNING.id]: over });
    expect(await within(dialog).findByTestId('routine-forecast')).toHaveTextContent('About 6 runs a day, about $0.40 each (last 30 days).');
    expect(invoke.mock.calls.filter(([c]) => c === 'routine.forecast')).toEqual([['routine.forecast', { routineId: MORNING.id }]]);
  });

  it('a routine with no runs yet says so', async () => {
    const { dialog } = await openEditor(MORNING, { [MORNING.id]: { ...over, avgCostUsd: null, runsAveraged: 0, overCap: false } });
    expect(await within(dialog).findByTestId('routine-forecast')).toHaveTextContent("No runs yet, so there's no cost estimate.");
  });

  it('a new routine has no runs, so no call', async () => {
    const { dialog, invoke } = await openEditor(null);
    // No bot is picked yet, so there is nothing to say about a cost either.
    expect(within(dialog).queryByTestId('routine-forecast')).toBeNull();
    expect(invoke.mock.calls.some(([c]) => c === 'routine.forecast')).toBe(false);
  });
});
