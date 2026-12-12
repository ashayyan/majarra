import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider, type Locale, type MessageKey } from '../src/i18n';
import { RoutineEditor } from '../src/routines/RoutineEditor';
import { forecastText } from '../src/routines/RoutineForecastLine';
import type { RoutineForecastView } from '../src/routines/api';
import { createMockBridge, SAMPLE_BOTS, SAMPLE_ROOMS, SAMPLE_ROUTINES } from '../src/mockBridge';
import type { RoutineSummary } from '../src/bridge';
import ar from '../src/i18n/ar.json';
import en from '../src/i18n/en.json';

/** P5-B2: the fair-use line under a routine's cap, in both languages. */
const MORNING = SAMPLE_ROUTINES[0] as RoutineSummary;
const NOW = new Date(2026, 11, 11, 8, 0).getTime();
const tr = (locale: Locale) => (key: MessageKey) => (locale === 'ar' ? ar : en)[key];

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
    expect(forecastText(null, tr('en'), 'en')).toBe("No runs yet, so there's no cost estimate.");
    expect(forecastText({ ...over, avgCostUsd: null, runsAveraged: 0 }, tr('ar'), 'ar')).toBe('لا تشغيلات بعد، فلا تقدير للتكلفة.');
  });

  it('runs a day, the average, and the run that would pass the cap', () => {
    expect(forecastText(over, tr('en'), 'en')).toBe(
      'About 6 runs a day, about $0.40 each (last 30 days). It would pass its $2.00 daily cap today around run 5 from now.',
    );
    expect(forecastText(over, tr('ar'), 'ar')).toBe(
      'نحو 6 تشغيلات في اليوم، بنحو $0.40 للتشغيل (آخر 30 يومًا). قد تتجاوز حدّها اليومي $2.00 اليوم عند التشغيل رقم 5 تقريبًا من الآن.',
    );
  });

  it("the next run, the bot's budget, an event routine, and a subscription CLI", () => {
    const next = { ...over, passesAtRun: 1, cap: { source: 'bot' as const, capUsd: 1, spentUsd: 0.9 } };
    expect(forecastText(next, tr('en'), 'en')).toContain("its next run would pass the bot's $1.00 daily budget.");
    expect(forecastText(next, tr('ar'), 'ar')).toContain('سيتجاوز تشغيلها التالي الحد اليومي للبوت $1.00.');
    const event = { ...over, runsNext24h: null, runsLeftToday: null, overCap: false, passesAtRun: null, onPlan: true };
    expect(forecastText(event, tr('en'), 'en')).toBe(
      "About $0.40 a run (last 30 days). On a subscription these dollars are the vendor's estimate; the real limit is your plan's usage window.",
    );
    expect(forecastText(event, tr('ar'), 'ar')).toBe(
      'نحو $0.40 للتشغيل (آخر 30 يومًا). في الاشتراك تكون هذه المبالغ تقديرًا من المزوّد، والحد الفعلي هو نافذة الاستخدام في خطتك.',
    );
    // Arabic counts agree with the number.
    expect(forecastText({ ...over, runsNext24h: 2, overCap: false }, tr('ar'), 'ar')).toMatch(/^نحو تشغيلين في اليوم/);
  });
});

async function openEditor(locale: Locale, routine: RoutineSummary | null, forecasts: Record<string, RoutineForecastView> = {}) {
  const mock = createMockBridge({ routines: SAMPLE_ROUTINES, reply: 'manual', scheduleNow: () => NOW, routineForecasts: forecasts });
  const invoke = vi.fn(mock.invoke);
  const user = userEvent.setup();
  render(
    <I18nProvider locale={locale}>
      <RoutineEditor
        bridge={{ channels: mock.channels, invoke }}
        routine={routine}
        bots={SAMPLE_BOTS}
        rooms={SAMPLE_ROOMS}
        onDone={() => undefined}
        onClose={() => undefined}
        now={() => NOW}
      />
    </I18nProvider>,
  );
  const dialog = screen.getByRole('dialog');
  await user.click(within(dialog).getByRole('button', { name: locale === 'ar' ? 'متقدم' : 'Advanced' }));
  return { dialog, invoke };
}

describe('the routine editor shows the forecast under the cap (P5-B2)', () => {
  it('English: a stored routine reads routine.forecast once', async () => {
    const { dialog, invoke } = await openEditor('en', MORNING, { [MORNING.id]: over });
    expect(await within(dialog).findByTestId('routine-forecast')).toHaveTextContent('About 6 runs a day, about $0.40 each (last 30 days).');
    expect(invoke.mock.calls.filter(([c]) => c === 'routine.forecast')).toEqual([['routine.forecast', { routineId: MORNING.id }]]);
  });

  it('Arabic: a routine with no runs yet says so', async () => {
    const { dialog } = await openEditor('ar', MORNING);
    expect(await within(dialog).findByTestId('routine-forecast')).toHaveTextContent('لا تشغيلات بعد، فلا تقدير للتكلفة.');
  });

  it('a new routine has no runs, so no call', async () => {
    const { dialog, invoke } = await openEditor('en', null);
    expect(within(dialog).getByTestId('routine-forecast')).toHaveTextContent("No runs yet, so there's no cost estimate.");
    expect(invoke.mock.calls.some(([c]) => c === 'routine.forecast')).toBe(false);
  });
});
