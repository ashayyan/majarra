import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MajarraBridge } from '../src/bridge';
import { I18nProvider, type Locale } from '../src/i18n';
import { createMockBridge, SAMPLE_BOTS, SAMPLE_THREADS } from '../src/mockBridge';
import { readUsageSeriesDay, USAGE_RANGE_DEFAULT, type UsageRange } from '../src/usage/api';
import { CALENDAR_KEY, readInitialCalendar } from '../src/usage/calendar';
import {
  formatDayLong,
  formatDayShort,
  periodWord,
  trendColumns,
  trendTakeaway,
  type TrendMeasure,
} from '../src/usage/format';
import { sampleUsage } from '../src/usage/sampleUsage';
import { UsageScreen } from '../src/usage/UsageScreen';
import { UsageTrend } from '../src/usage/UsageTrend';
import { useState } from 'react';

// P5-F1: the usage dashboard over 7, 30 or 90 days, its SVG chart and the Hijri toggle.
const NOW = new Date(2026, 11, 11, 18, 30);
const IDS = SAMPLE_THREADS.map((t) => t.id);
const BOT_IDS = SAMPLE_BOTS.map((b) => b.id);
const sample = () => sampleUsage(IDS, NOW, BOT_IDS);

function bridgeOf() {
  return createMockBridge({ threads: SAMPLE_THREADS, usage: sample() });
}

/** The sample bridge with its invoke watched (the mock's own is not writable). */
function spied(fail?: () => boolean) {
  const real = bridgeOf();
  const invoke = vi.fn((channel: string, payload: unknown) => {
    if (channel === 'usage.series' && fail?.()) return Promise.resolve({ ok: false, error: { code: 'INTERNAL', message: '' } });
    return real.invoke(channel as never, payload as never);
  });
  return { bridge: { ...real, invoke } as unknown as MajarraBridge, invoke };
}

function Trend({ bridge, start = USAGE_RANGE_DEFAULT }: { bridge: MajarraBridge; start?: UsageRange }) {
  const [range, setRange] = useState<UsageRange>(start);
  return <UsageTrend bridge={bridge} range={range} onRange={setRange} />;
}

function renderTrend(bridge: MajarraBridge, locale: Locale = 'en') {
  return render(
    <I18nProvider locale={locale}>
      <main>
        <Trend bridge={bridge} />
      </main>
    </I18nProvider>,
  );
}

const barsOf = (figure: HTMLElement) => [...figure.querySelectorAll<SVGRectElement>('rect.usage-trend-bar')];
const xOf = (rect: Element) => Number(rect.getAttribute('x'));

afterEach(() => {
  window.localStorage.clear();
});

describe('usage series reader and format', () => {
  it('accepts the ledger shape and drops anything off it', () => {
    const day = sample().series?.(1)[0];
    expect(readUsageSeriesDay(day)).toEqual(day);
    expect(readUsageSeriesDay({ ...day, cacheShare: null })?.cacheShare).toBeNull();
    for (const bad of [
      { ...day, cacheShare: 1.5 },
      { ...day, failedRuns: -1 },
      { ...day, failedRuns: undefined },
      { ...day, day: 'today' },
      { ...day, costEstimated: 'no' },
      null,
    ]) {
      expect(readUsageSeriesDay(bad)).toBeNull();
    }
  });

  it('names the periods with the right Arabic plural', () => {
    expect([7, 30, 90].map((n) => periodWord(n, 'ar'))).toEqual(['7 أيام', '30 يومًا', '90 يومًا']);
    expect([7, 30, 90].map((n) => periodWord(n, 'en'))).toEqual(['7 days', '30 days', '90 days']);
  });

  it('lets time flow with the reading direction', () => {
    const ltr = trendColumns(3, 300, false).map((c) => c.x);
    const rtl = trendColumns(3, 300, true).map((c) => c.x);
    expect(ltr[0]).toBeLessThan(ltr[2] ?? 0);
    expect(rtl[0]).toBeGreaterThan(rtl[2] ?? 0);
    expect(rtl).toEqual([...ltr].reverse());
  });

  it('writes days in the Umm al-Qura calendar when asked, Latin digits in Arabic', () => {
    expect(formatDayLong('2026-12-11', 'en')).toBe('Fri 11 Dec');
    expect(formatDayLong('2026-12-11', 'en', 'hijri')).toBe('Fri 2 Raj.');
    expect(formatDayLong('2026-12-11', 'ar', 'hijri')).toBe('الجمعة 2 رجب');
    expect(formatDayShort('2026-11-12', 'ar', 'hijri')).toBe('2 جمادى الآخرة');
    expect(formatDayLong('2026-12-11', 'ar', 'hijri')).not.toMatch(/[٠-٩]/);
  });

  it('sums each measure in its takeaway', () => {
    const days = sample().series?.(30) ?? [];
    const failed = days.reduce((s, d) => s + d.failedRuns, 0);
    expect(failed).toBeGreaterThan(0);
    expect(trendTakeaway(days, 'failures', 'en')).toMatch(new RegExp(`^Runs that ended in an error over the last 30 days: ${failed}\\. Most on `));
    expect(trendTakeaway(days, 'cache', 'en')).toMatch(/^Over the last 30 days, \d+% of input tokens were read from the cache\. Most on /);
    expect(trendTakeaway(days, 'cost', 'ar')).toMatch(/^إجمالي التكلفة في آخر 30 يومًا: /);
    const quiet = days.map((d) => ({ ...d, failedRuns: 0 }));
    expect(trendTakeaway(quiet, 'failures', 'en')).toBe('No run ended in an error over the last 30 days.');
  });

  it('reads the saved calendar, Gregorian when storage is empty, odd or blocked', () => {
    expect(readInitialCalendar({ getItem: () => 'hijri' })).toBe('hijri');
    expect(readInitialCalendar({ getItem: () => null })).toBe('gregory');
    expect(readInitialCalendar({ getItem: () => 'julian' })).toBe('gregory');
    expect(
      readInitialCalendar({
        getItem: () => {
          throw new Error('blocked');
        },
      }),
    ).toBe('gregory');
  });
});

describe('UsageTrend', () => {
  it('opens on 30 days of cost: one column per day with usage, today in gold, the numbers in a hidden table', async () => {
    const { bridge, invoke } = spied();
    renderTrend(bridge);
    const figure = await screen.findByRole('figure', { name: 'Cost per day, last 30 days' });
    expect(invoke).toHaveBeenCalledWith('usage.series', { days: 30 });
    expect(screen.getByRole('button', { name: '30 days' })).toHaveAttribute('aria-pressed', 'true');
    const days = sample().series?.(30) ?? [];
    expect(barsOf(figure)).toHaveLength(days.filter((d) => d.costUsd > 0).length);
    expect(figure.querySelectorAll('rect[data-today="true"]')).toHaveLength(1);
    expect(figure.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(figure).toHaveAccessibleDescription(/^Cost over the last 30 days: \$/);
    const table = within(figure).getByRole('table', { name: 'Cost per day, last 30 days' });
    expect(table).toHaveClass('sr-only');
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(30);
    // Oldest first, like the chart.
    expect(within(rows[29] as HTMLElement).getByRole('rowheader')).toHaveTextContent('Fri 11 Dec');
  });

  it('draws time left to right in English, oldest at the start', async () => {
    renderTrend(bridgeOf());
    const figure = await screen.findByRole('figure', { name: 'Cost per day, last 30 days' });
    const bars = barsOf(figure);
    const first = bars[0] as SVGRectElement;
    const last = bars.at(-1) as SVGRectElement;
    expect((first.getAttribute('data-day') ?? '') < (last.getAttribute('data-day') ?? '')).toBe(true);
    expect(xOf(first)).toBeLessThan(xOf(last));
    expect(last).toHaveAttribute('data-today', 'true');
  });

  it('marks estimated spend and distinguishes uncosted days from zero spend', async () => {
    const usage = sample();
    renderTrend(createMockBridge({
      usage: {
        ...usage,
        series: (n) => (usage.series?.(n) ?? []).map((day, i) => {
          if (i === 0) return { ...day, runs: 1, costUsd: 1, costEstimated: true, uncostedRuns: 0 };
          if (i === 1) return { ...day, runs: 1, costUsd: 0, costEstimated: false, uncostedRuns: 1 };
          if (i === 2) return { ...day, runs: 0, costUsd: 0, costEstimated: false, uncostedRuns: 0 };
          return day;
        }),
      },
    }));
    const figure = await screen.findByRole('figure', { name: 'Cost per day, last 30 days' });
    const cells = within(figure).getAllByRole('cell');
    expect(barsOf(figure)[0]).toHaveAttribute('data-estimated', 'true');
    expect(cells[0]).toHaveTextContent('$1.00 estimate');
    expect(cells[1]).toHaveTextContent('Not reported');
    expect(cells[2]).not.toHaveTextContent('Not reported');
  });

  it('draws time right to left in Arabic, with Arabic words and Latin digits', async () => {
    renderTrend(bridgeOf(), 'ar');
    const figure = await screen.findByRole('figure', { name: 'التكلفة لكل يوم، آخر 30 يومًا' });
    const bars = barsOf(figure);
    const oldest = bars[0] as SVGRectElement;
    const today = bars.at(-1) as SVGRectElement;
    expect(xOf(oldest)).toBeGreaterThan(xOf(today));
    expect(figure.textContent).not.toMatch(/[٠-٩]/);
    expect(screen.getByRole('button', { name: '7 أيام' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'تشغيلات تعثّرت' })).toBeInTheDocument();
  });

  it('switches the range and the measure', async () => {
    const user = userEvent.setup();
    const { bridge, invoke } = spied();
    renderTrend(bridge);
    await screen.findByRole('figure', { name: 'Cost per day, last 30 days' });
    await user.click(screen.getByRole('button', { name: '7 days' }));
    const week = await screen.findByRole('figure', { name: 'Cost per day, last 7 days' });
    expect(invoke).toHaveBeenCalledWith('usage.series', { days: 7 });
    expect(within(week).getAllByRole('row')).toHaveLength(8);

    const measures: [string, TrendMeasure, RegExp][] = [
      ['Tokens', 'tokens', /^Tokens per day/],
      ['Cache share', 'cache', /^Cache share per day/],
      ['Failed runs', 'failures', /^Failed runs per day/],
    ];
    for (const [label, measure, name] of measures) {
      await user.click(screen.getByRole('button', { name: label }));
      const figure = screen.getByRole('figure', { name });
      expect(figure).toHaveAttribute('data-measure', measure);
    }
    // Failures: a bar for each day with a failed run; cells are whole counts.
    const failed = (sample().series?.(7) ?? []).filter((d) => d.failedRuns > 0);
    const figure = screen.getByRole('figure', { name: /^Failed runs per day/ });
    expect(barsOf(figure).map((b) => b.getAttribute('data-day'))).toEqual(failed.map((d) => d.day));
    await user.click(screen.getByRole('button', { name: '90 days' }));
    expect(await screen.findByRole('figure', { name: 'Failed runs per day, last 90 days' })).toBeInTheDocument();
  });

  it('lists every day of the range, newest first, behind a toggle', async () => {
    const user = userEvent.setup();
    renderTrend(bridgeOf());
    await screen.findByRole('figure', { name: 'Cost per day, last 30 days' });
    await user.click(screen.getByText('Show each day'));
    const table = screen.getByRole('table', { name: 'Day by day, last 30 days' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(30);
    expect(within(rows[0] as HTMLElement).getByRole('rowheader')).toHaveTextContent('Fri 11 Dec');
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
      'Day',
      'Runs',
      'Failed',
      'Tokens',
      'Cache share',
      'Cost',
    ]);
  });

  it('says when the series cannot be read, and tries again', async () => {
    const user = userEvent.setup();
    let fail = true;
    const { bridge } = spied(() => fail);
    renderTrend(bridge);
    expect(await screen.findByText("I couldn't read the usage over time. Try again in a moment.")).toBeInTheDocument();
    fail = false;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('figure', { name: 'Cost per day, last 30 days' })).toBeInTheDocument();
  });
});

describe('the usage screen with the dashboard (P5-F1)', () => {
  function renderScreen(bridge: MajarraBridge, locale: Locale = 'en') {
    return render(
      <I18nProvider locale={locale}>
        <main>
          <UsageScreen bridge={bridge} today={{ tokens: 1, costUsd: 0.01, capUsd: null }} onClose={vi.fn()} />
        </main>
      </I18nProvider>,
    );
  }

  it('splits by bot over the chosen range', async () => {
    const user = userEvent.setup();
    const { bridge, invoke } = spied();
    renderScreen(bridge);
    await user.click(await screen.findByRole('tab', { name: 'Over time and by bot' }));
    expect(await screen.findByRole('heading', { name: 'Spend by bot, last 30 days' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '7 days' }));
    expect(await screen.findByRole('heading', { name: 'Spend by bot, last 7 days' })).toBeInTheDocument();
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('usage.bots', { days: 7 }));
  });

  it('keeps today on top and the rest in three groups, one shown at a time', async () => {
    const user = userEvent.setup();
    renderScreen(bridgeOf());
    await screen.findByRole('table', { name: 'Runs on Fri 11 Dec' });
    expect(screen.getByRole('tablist', { name: 'Usage views' })).toBeInTheDocument();
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Day by day', 'Over time and by bot', 'Plans and savings']);
    expect(screen.getByText('Spent today')).toBeVisible();
    expect(screen.queryByRole('figure', { name: 'Cost per day, last 30 days' })).toBeNull();
    await user.click(screen.getByRole('tab', { name: 'Plans and savings' }));
    expect(screen.getByRole('tabpanel', { name: 'Plans and savings' })).toBeVisible();
    expect(screen.queryByRole('table', { name: 'Runs on Fri 11 Dec' })).toBeNull();
    expect(screen.getByText('Spent today')).toBeVisible();
  });

  it('writes its dates in Hijri when the toggle is on, keeps the choice, and goes back to Gregorian', async () => {
    const user = userEvent.setup();
    const { unmount } = renderScreen(bridgeOf());
    await screen.findByRole('table', { name: 'Runs on Fri 11 Dec' });
    const toggle = screen.getByRole('button', { name: 'Hijri dates' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('table', { name: 'Runs on Fri 2 Raj.' })).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Over time and by bot' }));
    const trend = await screen.findByRole('figure', { name: 'Cost per day, last 30 days' });
    expect(within(trend).getAllByRole('rowheader').at(-1)).toHaveTextContent('Fri 2 Raj.');
    expect(window.localStorage.getItem(CALENDAR_KEY)).toBe('hijri');
    unmount();

    // Opened again: still Hijri, in Arabic too.
    renderScreen(bridgeOf(), 'ar');
    expect(await screen.findByRole('table', { name: 'تشغيلات الجمعة 2 رجب' })).toBeInTheDocument();
    const again = screen.getByRole('button', { name: 'التاريخ الهجري' });
    expect(again).toHaveAttribute('aria-pressed', 'true');
    await user.click(again);
    expect(screen.getByRole('table', { name: 'تشغيلات الجمعة 11 ديسمبر' })).toBeInTheDocument();
    expect(window.localStorage.getItem(CALENDAR_KEY)).toBe('gregory');
  });
});
