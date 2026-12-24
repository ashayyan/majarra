import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import type { MajarraBridge } from '../src/bridge';
import { createMockBridge, SAMPLE_BOTS, SAMPLE_THREADS } from '../src/mockBridge';
import { ActivityBlock, readRuns } from '../src/usage/ActivityBlock';
import { readUsageSeriesDay, USAGE_RANGE_DEFAULT, type UsageRange, type UsageSeriesDayView } from '../src/usage/api';
import { CALENDAR_KEY, readInitialCalendar } from '../src/usage/calendar';
import { formatDayLong, formatDayShort, periodWord, trendTakeaway } from '../src/usage/format';
import { sampleUsage } from '../src/usage/sampleUsage';
import { useLedger } from '../src/usage/useLedger';
import { UsageScreen } from '../src/usage/UsageScreen';
import en from '../src/i18n/en.json';

// P5-F1: what the bots did over 7, 30 or 90 days, one chart, read by pointer, by keyboard and as a table.
const NOW = new Date(2026, 11, 11, 18, 30);
const IDS = SAMPLE_THREADS.map((t) => t.id);
const BOT_IDS = SAMPLE_BOTS.map((b) => b.id);
const sample = () => sampleUsage(IDS, NOW, BOT_IDS);
const series = (days: number): UsageSeriesDayView[] => (sample().series?.(days) ?? []) as UsageSeriesDayView[];

function bridgeOf() {
  return createMockBridge({ threads: SAMPLE_THREADS, usage: sample() });
}

/** The sample bridge with its invoke watched (the mock's own is not writable). */
function spied(fail?: (channel: string) => boolean) {
  const real = bridgeOf();
  const invoke = vi.fn((channel: string, payload: unknown) => {
    if (fail?.(channel)) return Promise.resolve({ ok: false, error: { code: 'INTERNAL', message: '' } });
    return real.invoke(channel as never, payload as never);
  });
  return { bridge: { ...real, invoke } as unknown as MajarraBridge, invoke };
}

function Activity({ bridge }: { bridge: MajarraBridge }) {
  const [range, setRange] = useState<UsageRange>(USAGE_RANGE_DEFAULT);
  const runs = useLedger(bridge, readRuns);
  return <ActivityBlock bridge={bridge} range={range} onRange={setRange} runs={runs} />;
}

const renderActivity = (bridge: MajarraBridge) =>
  render(
    <main>
      <Activity bridge={bridge} />
    </main>,
  );

const TOKENS_30 = 'Tokens per day, last 30 days';
const daysOf = (figure: HTMLElement) => [...figure.querySelectorAll<HTMLElement>('.day-chart-day')];
const picked = (figure: HTMLElement) => [...figure.querySelectorAll<HTMLElement>('[data-picked]')].map((d) => d.dataset['day']);
const barsOf = (figure: HTMLElement) => [...figure.querySelectorAll<HTMLElement>('.day-chart-bar')];

afterEach(() => {
  window.localStorage.clear();
});

describe('usage series reader and format', () => {
  it('accepts the ledger shape and drops anything off it', () => {
    const day = series(1)[0];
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

  it('names the periods', () => {
    expect([7, 30, 90].map((n) => periodWord(n))).toEqual(['7 days', '30 days', '90 days']);
  });

  it('writes days in the Umm al-Qura calendar when asked', () => {
    expect(formatDayLong('2026-12-11')).toBe('Fri 11 Dec');
    expect(formatDayLong('2026-12-11', 'hijri')).toBe('Fri 2 Raj.');
    expect(formatDayShort('2026-11-12', 'hijri')).toBe('2 Jum. II');
  });

  it('sums each measure in its takeaway', () => {
    const days = series(30);
    const failed = days.reduce((s, d) => s + d.failedRuns, 0);
    expect(failed).toBeGreaterThan(0);
    expect(trendTakeaway(days, 'failures')).toMatch(new RegExp(`^Runs that ended in an error over the last 30 days: ${failed}\\. Most on `));
    expect(trendTakeaway(days, 'cache')).toMatch(/^Over the last 30 days, \d+% of input tokens were read from the cache\. Most on /);
    expect(trendTakeaway(days, 'tokens')).toMatch(/^Tokens over the last 30 days: [\d,]+ in total\. Most on /);
    const quiet = days.map((d) => ({ ...d, failedRuns: 0 }));
    expect(trendTakeaway(quiet, 'failures')).toBe('No run ended in an error over the last 30 days.');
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

describe('ActivityBlock', () => {
  it('opens on 30 days of tokens, oldest first, today picked, with the takeaway as its description', async () => {
    const { bridge, invoke } = spied();
    renderActivity(bridge);
    const figure = await screen.findByRole('figure', { name: TOKENS_30 });
    expect(invoke).toHaveBeenCalledWith('usage.series', { days: 30 });
    expect(screen.getByRole('button', { name: '30 days' })).toHaveAttribute('aria-pressed', 'true');
    expect(figure).toHaveAccessibleDescription(/^Tokens over the last 30 days: /);
    const days = series(30);
    expect(daysOf(figure).map((d) => d.dataset['day'])).toEqual(days.map((d) => d.day));
    expect(barsOf(figure)).toHaveLength(days.filter((d) => d.tokens > 0).length);
    expect(picked(figure)).toEqual(['2026-12-11']);
    const last = days.at(-1) as UsageSeriesDayView;
    const slider = within(figure).getByRole('slider', { name: TOKENS_30 });
    expect(slider).toHaveAttribute('aria-valuetext', expect.stringMatching(new RegExp(`^Today, Fri 11 Dec: .*${last.tokens.toLocaleString('en-US')}`)));
    // The day's own totals stand over its runs, so today reads without the chart.
    expect(screen.getByText(new RegExp(`^${last.tokens.toLocaleString('en-US')} tokens in ${last.runs} runs, \\d+% read from the cache`))).toBeInTheDocument();
    // The tallest day fills the plot no further than its scale.
    const heights = barsOf(figure).map((b) => Number(b.style.getPropertyValue('--h')));
    expect(Math.max(...heights)).toBeLessThanOrEqual(1);
    expect(Math.min(...heights)).toBeGreaterThan(0);
  });

  it('is one control: the arrows, Page up and down, Home and End pick the day, and so does a click', async () => {
    const user = userEvent.setup();
    renderActivity(bridgeOf());
    const figure = await screen.findByRole('figure', { name: TOKENS_30 });
    // No day is a target of its own: at 390 px a column is 11 px wide.
    expect(figure.querySelectorAll('.day-chart-plot :is(button, [tabindex])')).toHaveLength(1);
    const slider = within(figure).getByRole('slider');
    expect(slider).toHaveAttribute('aria-valuemax', '30');
    slider.focus();
    await user.keyboard('{ArrowRight}');
    expect(slider).toHaveAttribute('aria-valuenow', '30');
    await user.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(picked(figure)).toEqual(['2026-12-09']);
    expect(screen.getByRole('heading', { name: 'Runs on Wed 9 Dec' })).toBeInTheDocument();
    await user.keyboard('{PageDown}');
    expect(picked(figure)).toEqual(['2026-12-02']);
    await user.keyboard('{Home}');
    expect(slider).toHaveAttribute('aria-valuenow', '1');
    await user.keyboard('{End}');
    expect(slider).toHaveAttribute('aria-valuenow', '30');
    await user.click(daysOf(figure).at(-2) as HTMLElement);
    expect(picked(figure)).toEqual(['2026-12-10']);
  });

  it('shows the numbers of the day under the pointer', async () => {
    const user = userEvent.setup();
    renderActivity(bridgeOf());
    const figure = await screen.findByRole('figure', { name: TOKENS_30 });
    const wed = daysOf(figure).at(-3) as HTMLElement;
    await user.hover(wed);
    expect(wed).toHaveAttribute('data-shown');
    expect(figure.querySelectorAll('[data-shown]')).toHaveLength(1);
    expect(wed.querySelector('.day-chart-tip')).toHaveTextContent('Wed 9 Dec');
    await user.unhover(wed);
    expect(figure.querySelectorAll('[data-shown]')).toHaveLength(0);
  });

  it('switches the range and the measure, each measure in its own colour', async () => {
    const user = userEvent.setup();
    const { bridge, invoke } = spied();
    renderActivity(bridge);
    await screen.findByRole('figure', { name: TOKENS_30 });
    await user.click(screen.getByRole('button', { name: '7 days' }));
    const week = await screen.findByRole('figure', { name: 'Tokens per day, last 7 days' });
    expect(invoke).toHaveBeenCalledWith('usage.series', { days: 7 });
    expect(daysOf(week)).toHaveLength(7);
    const colors = new Set([week.querySelector('.day-chart-bar > span')?.getAttribute('data-c')]);
    for (const [label, name] of [
      [en.usageMeasureCache, /^From cache per day/],
      [en.usageMeasureFailures, /^Failed runs per day/],
    ] as const) {
      await user.click(screen.getByRole('button', { name: label }));
      const figure = screen.getByRole('figure', { name });
      colors.add(figure.querySelector('.day-chart-bar > span')?.getAttribute('data-c'));
    }
    expect(colors.size).toBe(3);
    // Failures: a bar for each day with a failed run.
    const figure = screen.getByRole('figure', { name: /^Failed runs per day/ });
    expect(barsOf(figure)).toHaveLength(series(7).filter((d) => d.failedRuns > 0).length);
    await user.click(screen.getByRole('button', { name: '90 days' }));
    expect(await screen.findByRole('figure', { name: 'Failed runs per day, last 90 days' })).toBeInTheDocument();
  });

  it('lists every day of the range, newest first, behind a fold', async () => {
    const user = userEvent.setup();
    renderActivity(bridgeOf());
    await screen.findByRole('figure', { name: TOKENS_30 });
    await user.click(screen.getByText(en.usageShowEachDay));
    const table = screen.getByRole('table', { name: 'Day by day, last 30 days' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(30);
    expect(within(rows[0] as HTMLElement).getByRole('rowheader')).toHaveTextContent('Fri 11 Dec');
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Day', 'Runs', 'Failed', 'Tokens', 'From cache']);
  });

  it("steps a day at a time through the runs, and stops at the range's ends", async () => {
    const user = userEvent.setup();
    renderActivity(bridgeOf());
    await screen.findByRole('table', { name: 'Runs on Fri 11 Dec' });
    expect(screen.getByRole('button', { name: en.usageDayAfter })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: en.usageDayBefore }));
    expect(screen.getByRole('heading', { name: 'Runs on Thu 10 Dec' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: en.usageDayAfter }));
    expect(screen.getByRole('table', { name: 'Runs on Fri 11 Dec' })).toBeInTheDocument();
  });

  it('says a quiet day had no runs, and a day whose runs are no longer listed', async () => {
    const user = userEvent.setup();
    const { unmount } = renderActivity(bridgeOf());
    const figure = await screen.findByRole('figure', { name: TOKENS_30 });
    const quiet = series(30).findIndex((d) => d.runs === 0);
    await user.click(daysOf(figure)[quiet] as HTMLElement);
    expect(await screen.findByText(/^No runs on .+\.$/)).toBeInTheDocument();
    unmount();
    renderActivity(createMockBridge({ threads: SAMPLE_THREADS, usage: { ...sample(), runs: {} } }));
    expect(await screen.findByText(/older chats, which this list leaves out/)).toBeInTheDocument();
  });

  it('says when the days cannot be read, and tries again', async () => {
    const user = userEvent.setup();
    let fail = true;
    const { bridge } = spied((c) => fail && c === 'usage.series');
    renderActivity(bridge);
    expect(await screen.findByRole('alert')).toHaveTextContent(en.usageError);
    fail = false;
    await user.click(screen.getByRole('button', { name: en.usageRetry }));
    expect(await screen.findByRole('figure', { name: TOKENS_30 })).toBeInTheDocument();
  });

  it('keeps the chart when only the runs cannot be read', async () => {
    const user = userEvent.setup();
    let fail = true;
    const { bridge } = spied((c) => fail && c === 'thread.list');
    renderActivity(bridge);
    expect(await screen.findByRole('figure', { name: TOKENS_30 })).toBeInTheDocument();
    expect(await screen.findByRole('alert')).toHaveTextContent(en.usageRunsError);
    fail = false;
    await user.click(screen.getByRole('button', { name: en.usageRetry }));
    expect(await screen.findByRole('table', { name: 'Runs on Fri 11 Dec' })).toBeInTheDocument();
  });
});

describe('the parts under the limits', () => {
  const renderScreen = (bridge: MajarraBridge) =>
    render(
      <main>
        <UsageScreen bridge={bridge} today={{ tokens: 1, costUsd: 0.01, capUsd: null }} onClose={vi.fn()} />
      </main>,
    );

  it('are one tab each, one shown at a time, and the limits stay above them', async () => {
    const user = userEvent.setup();
    renderScreen(bridgeOf());
    await screen.findByRole('table', { name: 'Runs on Fri 11 Dec' });
    expect(screen.getByRole('tablist', { name: en.usageGroups })).toBeInTheDocument();
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([en.usageGroupActivity, en.usageGroupBots, en.usageGroupSavings]);
    expect(screen.getByRole('group', { name: en.usagePlansTitle })).toBeVisible();
    await user.click(screen.getByRole('tab', { name: en.usageGroupSavings }));
    expect(screen.getByRole('tabpanel', { name: en.usageGroupSavings })).toBeVisible();
    expect(screen.queryByRole('table', { name: 'Runs on Fri 11 Dec' })).toBeNull();
    expect(screen.getByRole('group', { name: en.usagePlansTitle })).toBeVisible();
  });

  it('split by bot over the range picked in the activity', async () => {
    const user = userEvent.setup();
    const { bridge, invoke } = spied();
    renderScreen(bridge);
    await user.click(await screen.findByRole('button', { name: '7 days' }));
    await user.click(screen.getByRole('tab', { name: en.usageGroupBots }));
    expect(await screen.findByRole('heading', { name: 'Tokens by bot, last 7 days' })).toBeInTheDocument();
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('usage.bots', { days: 7 }));
  });

  it('write their dates in the calendar picked in Settings', async () => {
    window.localStorage.setItem(CALENDAR_KEY, 'hijri');
    renderScreen(bridgeOf());
    expect(await screen.findByRole('table', { name: 'Runs on Fri 2 Raj.' })).toBeInTheDocument();
  });
});
