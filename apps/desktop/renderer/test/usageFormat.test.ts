import { describe, expect, it } from 'vitest';
import {
  formatCount,
  formatDayLong,
  formatRunCost,
  formatRunTime,
  localDay,
  niceCeil,
  runsOnDay,
} from '../src/usage/format';
import type { UsageRunView } from '../src/usage/api';

// P1-F3: the usage screen's numbers, written like the header's (BRAND.md §4).

describe('formatCount', () => {
  it('writes whole token counts in full in full', () => {
    expect(formatCount(1840)).toBe('1,840');
    expect(formatCount(1_234_567)).toBe('1,234,567');
    expect(formatCount(1840)).toMatch(/^1.840$/);
    expect(formatCount(0)).toBe('0');
    expect(formatCount(41.6)).toBe('42');
    expect(formatCount(Number.NaN)).toBe('0');
    expect(formatCount(Number.POSITIVE_INFINITY)).toBe('0');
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

  it('writes the run time as 24-hour local time in full', () => {
    const at = new Date(2026, 11, 9, 7, 5).toISOString();
    expect(formatRunTime(at)).toBe('07:05');
    expect(formatRunTime('nope')).toBe('');
  });

  it('names a day', () => {
    expect(formatDayLong('2026-12-09')).toBe('Wed 9 Dec');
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
