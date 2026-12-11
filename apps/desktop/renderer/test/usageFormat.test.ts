import { describe, expect, it } from 'vitest';
import {
  barHeights,
  chartTakeaway,
  formatCount,
  formatDayLong,
  formatDayNumber,
  formatRunCost,
  formatRunTime,
  localDay,
  niceCeil,
  runsOnDay,
  totals,
} from '../src/usage/format';
import type { UsageDayView, UsageRunView } from '../src/usage/api';

// P1-F3: the usage screen's numbers. Latin digits in both languages (BRAND.md §4), like the header.

const day = (d: string, costUsd: number, tokens: number, runs = 1): UsageDayView => ({
  day: d,
  tokens,
  inputTokens: tokens,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  costUsd,
  backgroundCostUsd: 0,
  runs,
  costEstimated: false,
  uncostedRuns: 0,
});

describe('formatCount', () => {
  it('writes whole token counts in full with Latin digits in both languages', () => {
    expect(formatCount(1840, 'en')).toBe('1,840');
    expect(formatCount(1_234_567, 'en')).toBe('1,234,567');
    expect(formatCount(1840, 'ar')).toMatch(/^1.840$/);
    expect(formatCount(0, 'ar')).toBe('0');
    expect(formatCount(1840, 'ar')).not.toMatch(/[٠-٩]/);
  });
});

describe('formatRunCost', () => {
  it('keeps a fraction of a cent readable and says when no cost came in', () => {
    expect(formatRunCost(0.0186)).toBe('$0.019');
    expect(formatRunCost(0.31)).toBe('$0.31');
    expect(formatRunCost(1.2)).toBe('$1.20');
    expect(formatRunCost(0.0004)).toBe('<$0.001');
    expect(formatRunCost(0)).toBe('$0.00');
    expect(formatRunCost(null)).toBeNull();
  });
});

describe('dates', () => {
  it('reads the local day of a run from its ISO start time', () => {
    const at = new Date(2026, 11, 9, 23, 30);
    expect(localDay(at.toISOString())).toBe('2026-12-09');
    expect(localDay('not a date')).toBeNull();
  });

  it('writes the run time as 24-hour local time with Latin digits', () => {
    const at = new Date(2026, 11, 9, 7, 5).toISOString();
    expect(formatRunTime(at, 'en')).toBe('07:05');
    expect(formatRunTime(at, 'ar')).toBe('07:05');
    expect(formatRunTime('nope', 'en')).toBe('');
  });

  it('names a day in the UI language, digits Latin', () => {
    expect(formatDayLong('2026-12-09', 'en')).toBe('Wed 9 Dec');
    const ar = formatDayLong('2026-12-09', 'ar');
    expect(ar).toContain('9');
    expect(ar).toContain('ديسمبر');
    expect(ar).not.toMatch(/[٠-٩]/);
    expect(formatDayNumber('2026-12-09')).toBe('9');
  });
});

describe('chart scale', () => {
  it('rounds the top of the scale up to a clean number', () => {
    expect(niceCeil(0.52)).toBe(0.6);
    expect(niceCeil(0.31)).toBe(0.4);
    expect(niceCeil(48_200)).toBe(50_000);
    expect(niceCeil(1)).toBe(1);
    expect(niceCeil(0)).toBe(0);
  });

  it('draws bars in whole 4 px art pixels, at least one pixel for any use', () => {
    const { max, heights } = barHeights([0, 0.001, 0.3, 0.6], 160);
    expect(max).toBe(0.6);
    expect(heights).toEqual([0, 4, 80, 160]);
    for (const h of heights) expect(h % 4).toBe(0);
    expect(barHeights([0, 0], 160)).toEqual({ max: 0, heights: [0, 0] });
  });
});

describe('takeaway and totals', () => {
  const days = [day('2026-12-08', 0.2, 10_000, 2), day('2026-12-09', 0.52, 48_200, 6), day('2026-12-10', 0.31, 12_400, 3)];

  it('adds the days up', () => {
    expect(totals(days)).toEqual({ costUsd: 1.03, tokens: 70_600, runs: 11 });
  });

  it('states the total, the busiest day and today in words', () => {
    expect(chartTakeaway(days, 'cost', 'en', '2026-12-10')).toBe(
      'Cost over the last 3 days: $1.03 in total. Most on Wed 9 Dec: $0.52. Today: $0.31.',
    );
    expect(chartTakeaway(days, 'tokens', 'en', '2026-12-10')).toBe(
      'Tokens over the last 3 days: 70.6K in total. Most on Wed 9 Dec: 48.2K. Today: 12.4K.',
    );
    expect(chartTakeaway([day('2026-12-09', 0, 0, 0), day('2026-12-10', 0, 0, 0)], 'cost', 'en', '2026-12-10')).toBe(
      'Cost over the last 2 days: $0.00 in total. Nothing ran yet.',
    );
  });
});

describe('runsOnDay', () => {
  const run = (runId: string, startedAt: string): UsageRunView =>
    ({ runId, startedAt, threadId: 't', threadTitle: 'x', botName: null }) as unknown as UsageRunView;

  it('keeps the runs that started on that local day, newest first', () => {
    const a = run('a', new Date(2026, 11, 9, 8).toISOString());
    const b = run('b', new Date(2026, 11, 9, 20).toISOString());
    const c = run('c', new Date(2026, 11, 10, 1).toISOString());
    expect(runsOnDay([a, c, b], '2026-12-09').map((r) => r.runId)).toEqual(['b', 'a']);
  });
});
