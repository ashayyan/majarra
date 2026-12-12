import { describe, expect, it } from 'vitest';
import { parseCron } from '@majarra/shared';
import { nextRunAfter, upcomingRuns } from '../../src/routines/next-run.js';
import { resolveWallTime, wallTimeOf } from '../../src/routines/zoned-time.js';

/**
 * P5-B1: when a routine fires next, on a fake clock. Cron fields are read in the routine's time
 * zone; interval and one-shot schedules are real time. DST: a wall time the clocks skip runs right
 * after the jump, a wall time they repeat runs once (the first time).
 */
const iso = (ms: number | null): string | null => (ms === null ? null : new Date(ms).toISOString());
const at = (s: string): number => Date.parse(s);
const cron = (expr: string) => ({ kind: 'cron', expr }) as const;

/** Every firing in [from, until), following nextRunAfter from each fire time, as the scheduler does. */
function fires(schedule: Parameters<typeof nextRunAfter>[0], tz: string, from: string, until: string, anchor = from): string[] {
  const out: string[] = [];
  let after = at(from);
  let a = at(anchor);
  for (;;) {
    const next = nextRunAfter(schedule, { after, anchor: a, timezone: tz });
    if (next === null || next >= at(until)) return out;
    out.push(new Date(next).toISOString());
    after = next;
    a = next;
  }
}

describe('zoned wall time (P5-B1)', () => {
  it('reads an instant as wall time in a zone', () => {
    expect(wallTimeOf(at('2026-12-11T06:00:00Z'), 'Asia/Riyadh')).toMatchObject({ year: 2026, month: 12, day: 11, hour: 9, minute: 0 });
    expect(wallTimeOf(at('2026-12-31T22:30:00Z'), 'Asia/Dubai')).toMatchObject({ year: 2027, month: 1, day: 1, hour: 2, minute: 30 });
    expect(wallTimeOf(at('2026-07-01T00:00:00Z'), 'America/New_York')).toMatchObject({ day: 30, hour: 20 });
  });

  it('a wall time is one instant, two in a repeated hour, and the shifted one in a skipped hour', () => {
    expect(resolveWallTime({ year: 2026, month: 12, day: 11, hour: 9, minute: 0 }, 'Asia/Riyadh').map((x) => iso(x))).toEqual([
      '2026-12-11T06:00:00.000Z',
    ]);
    // Berlin, 25 Oct 2026: 03:00 CEST → 02:00 CET, so 02:30 happens twice.
    expect(resolveWallTime({ year: 2026, month: 10, day: 25, hour: 2, minute: 30 }, 'Europe/Berlin').map((x) => iso(x))).toEqual([
      '2026-10-25T00:30:00.000Z',
      '2026-10-25T01:30:00.000Z',
    ]);
    // Berlin, 29 Mar 2026: 02:00 CET → 03:00 CEST, so 02:30 never happens: 03:30 CEST instead.
    expect(resolveWallTime({ year: 2026, month: 3, day: 29, hour: 2, minute: 30 }, 'Europe/Berlin').map((x) => iso(x))).toEqual([
      '2026-03-29T01:30:00.000Z',
    ]);
  });
});

describe('cron schedules (P5-B1)', () => {
  it('every day at 09:00 Riyadh time is 06:00 UTC', () => {
    expect(fires(cron('0 9 * * *'), 'Asia/Riyadh', '2026-12-11T05:00:00Z', '2026-12-14T00:00:00Z')).toEqual([
      '2026-12-11T06:00:00.000Z',
      '2026-12-12T06:00:00.000Z',
      '2026-12-13T06:00:00.000Z',
    ]);
  });

  it('the same expression follows the zone', () => {
    const after = at('2026-12-11T00:00:00Z');
    const next = (tz: string) => iso(nextRunAfter(cron('0 9 * * *'), { after, anchor: after, timezone: tz }));
    expect(next('UTC')).toBe('2026-12-11T09:00:00.000Z');
    expect(next('Asia/Dubai')).toBe('2026-12-11T05:00:00.000Z');
    expect(next('America/New_York')).toBe('2026-12-11T14:00:00.000Z');
  });

  it('never returns the instant it was asked after', () => {
    const after = at('2026-12-11T06:00:00Z');
    expect(iso(nextRunAfter(cron('0 9 * * *'), { after, anchor: after, timezone: 'Asia/Riyadh' }))).toBe('2026-12-12T06:00:00.000Z');
  });

  it('the Gulf work week: Sunday to Thursday at 19:00 (Fri 11 Dec 2026 is a weekend)', () => {
    expect(fires(cron('0 19 * * 0-4'), 'Asia/Riyadh', '2026-12-11T00:00:00Z', '2026-12-19T00:00:00Z')).toEqual([
      '2026-12-13T16:00:00.000Z', // Sun
      '2026-12-14T16:00:00.000Z',
      '2026-12-15T16:00:00.000Z',
      '2026-12-16T16:00:00.000Z',
      '2026-12-17T16:00:00.000Z', // Thu
    ]);
  });

  it('day-of-month and day-of-week both restricted: either matches (Vixie cron)', () => {
    // The 1st of each month, and every Monday, at 08:00 UTC: Mon 4 Jan 2027, Fri 1 Jan 2027, Mon 11 Jan.
    expect(fires(cron('0 8 1 * 1'), 'UTC', '2026-12-31T12:00:00Z', '2027-01-12T00:00:00Z')).toEqual([
      '2027-01-01T08:00:00.000Z',
      '2027-01-04T08:00:00.000Z',
      '2027-01-11T08:00:00.000Z',
    ]);
  });

  it('29 February waits for a leap year', () => {
    const after = at('2026-03-01T00:00:00Z');
    expect(iso(nextRunAfter(cron('0 12 29 2 *'), { after, anchor: after, timezone: 'UTC' }))).toBe('2028-02-29T12:00:00.000Z');
  });

  it('every 15 minutes inside an hour', () => {
    expect(fires(cron('*/15 9 * * *'), 'UTC', '2026-12-11T09:05:00Z', '2026-12-11T10:00:00Z')).toEqual([
      '2026-12-11T09:15:00.000Z',
      '2026-12-11T09:30:00.000Z',
      '2026-12-11T09:45:00.000Z',
    ]);
  });
});

describe('DST transitions (P5-B1)', () => {
  it('spring forward (Berlin 29 Mar 2026): 02:30 daily runs at 03:00 CEST that day, once (Vixie cron)', () => {
    expect(fires(cron('30 2 * * *'), 'Europe/Berlin', '2026-03-28T00:00:00Z', '2026-03-31T00:00:00Z')).toEqual([
      '2026-03-28T01:30:00.000Z', // 02:30 CET
      '2026-03-29T01:00:00.000Z', // 03:00 CEST, right after the jump
      '2026-03-30T00:30:00.000Z', // 02:30 CEST
    ]);
  });

  it('spring forward: times in the skipped hour and the time right after it run once together', () => {
    expect(fires(cron('0,30 2,3 29 3 *'), 'Europe/Berlin', '2026-03-29T00:00:00Z', '2026-03-29T03:00:00Z')).toEqual([
      '2026-03-29T01:00:00.000Z', // 02:00, 02:30 and 03:00 CEST
      '2026-03-29T01:30:00.000Z', // 03:30 CEST
    ]);
  });

  it('fall back (Berlin 25 Oct 2026): 02:30 daily runs once, at the first 02:30', () => {
    expect(fires(cron('30 2 * * *'), 'Europe/Berlin', '2026-10-24T00:00:00Z', '2026-10-27T00:00:00Z')).toEqual([
      '2026-10-24T00:30:00.000Z',
      '2026-10-25T00:30:00.000Z', // first 02:30 (CEST); the repeat at 01:30Z does not fire
      '2026-10-26T01:30:00.000Z', // 02:30 CET
    ]);
  });

  it('a daily 09:00 keeps 09:00 local across New York DST (UTC time moves by an hour)', () => {
    expect(fires(cron('0 9 * * *'), 'America/New_York', '2026-03-07T00:00:00Z', '2026-03-10T00:00:00Z')).toEqual([
      '2026-03-07T14:00:00.000Z',
      '2026-03-08T13:00:00.000Z',
      '2026-03-09T13:00:00.000Z',
    ]);
  });

  it('hourly through fall back: one run per wall-clock hour, none twice', () => {
    const runs = fires(cron('0 * * * *'), 'Europe/Berlin', '2026-10-24T23:30:00Z', '2026-10-25T03:30:00Z');
    expect(runs).toEqual([
      '2026-10-25T00:00:00.000Z', // 02:00 CEST
      '2026-10-25T02:00:00.000Z', // 03:00 CET (02:00 CET, a repeated wall hour, is not run again)
      '2026-10-25T03:00:00.000Z',
    ]);
    expect(new Set(runs).size).toBe(runs.length);
  });
});

describe('interval and one-shot schedules (P5-B1)', () => {
  it('every 30 minutes from the anchor, in real time, without drift', () => {
    expect(fires({ kind: 'interval', minutes: 30 }, 'Asia/Riyadh', '2026-12-11T09:07:00Z', '2026-12-11T10:40:00Z')).toEqual([
      '2026-12-11T09:37:00.000Z',
      '2026-12-11T10:07:00.000Z',
      '2026-12-11T10:37:00.000Z',
    ]);
  });

  it('after a long gap the next interval time is the first one still ahead (no burst)', () => {
    const anchor = at('2026-12-11T09:00:00Z');
    const after = at('2026-12-11T13:10:00Z');
    expect(iso(nextRunAfter({ kind: 'interval', minutes: 60 }, { after, anchor, timezone: 'UTC' }))).toBe('2026-12-11T14:00:00.000Z');
  });

  it('interval ignores DST: 60 minutes is 60 real minutes through fall back', () => {
    expect(fires({ kind: 'interval', minutes: 60 }, 'Europe/Berlin', '2026-10-24T23:00:00Z', '2026-10-25T03:00:00Z')).toEqual([
      '2026-10-25T00:00:00.000Z',
      '2026-10-25T01:00:00.000Z',
      '2026-10-25T02:00:00.000Z',
    ]);
  });

  it('a one-shot fires once, and never once its time passed', () => {
    const once = { kind: 'once', at: '2026-12-12T10:00:00+03:00' } as const;
    expect(fires(once, 'Asia/Riyadh', '2026-12-11T00:00:00Z', '2027-01-01T00:00:00Z')).toEqual(['2026-12-12T07:00:00.000Z']);
    const after = at('2026-12-12T07:00:00Z');
    expect(nextRunAfter(once, { after, anchor: after, timezone: 'UTC' })).toBeNull();
  });

  it('a cron that cannot parse has no next run', () => {
    const after = at('2026-12-11T00:00:00Z');
    expect(nextRunAfter(cron('nope'), { after, anchor: after, timezone: 'UTC' })).toBeNull();
  });
});

describe('upcomingRuns (P5-F4: the editor\'s next times, from main)', () => {
  const now = at('2026-12-11T05:00:00Z'); // Friday, 08:00 in Riyadh
  const list = (schedule: Parameters<typeof upcomingRuns>[0], tz = 'Asia/Riyadh', count = 3) =>
    upcomingRuns(schedule, { now, timezone: tz }, count).map((ms) => iso(ms));

  it('follows nextRunAfter from now: cron in the zone, an interval from now, a one-shot once', () => {
    expect(list(cron('0 19 * * 0-4'))).toEqual(['2026-12-13T16:00:00.000Z', '2026-12-14T16:00:00.000Z', '2026-12-15T16:00:00.000Z']);
    expect(list(cron('0 19 * * 0-4'), 'UTC', 2)).toEqual(['2026-12-13T19:00:00.000Z', '2026-12-14T19:00:00.000Z']);
    expect(list({ kind: 'interval', minutes: 30 })).toEqual(['2026-12-11T05:30:00.000Z', '2026-12-11T06:00:00.000Z', '2026-12-11T06:30:00.000Z']);
    expect(list({ kind: 'once', at: '2026-12-12T07:00:00.000Z' })).toEqual(['2026-12-12T07:00:00.000Z']);
  });

  it('is empty for a one-shot already past and for no count', () => {
    expect(list({ kind: 'once', at: '2026-12-01T07:00:00.000Z' })).toEqual([]);
    expect(list(cron('0 9 * * *'), 'UTC', 0)).toEqual([]);
  });
});

describe('croner reads our cron expressions as our parser does (P5-B1)', () => {
  /** A tiny seeded generator, so a failure always reproduces. */
  function rng(seed: number): () => number {
    let x = seed >>> 0;
    return () => {
      x = (x * 1664525 + 1013904223) >>> 0;
      return x / 2 ** 32;
    };
  }
  const pick = <T,>(r: () => number, items: readonly T[]): T => items[Math.floor(r() * items.length)] as T;
  const FIELD_CHOICES = [
    ['*', '0', '15', '*/15', '5/20', '0,30', '10-20', '10-40/10', '59'],
    ['*', '0', '9', '*/6', '8-18', '9,13,17', '23', '3/7'],
    ['*', '1', '15', '31', '1-7', '*/10', '1,15,28', '29'],
    ['*', '1', '2', 'jan-mar', '*/3', '6,12', 'feb', 'dec'],
    ['*', '0', '7', 'mon-fri', 'sun-thu', '1,3,5', 'sat', '*/2'],
  ] as const;

  /** Fixed offsets, in minutes, of zones without DST since long before 2026. */
  const FIXED: Record<string, number> = { 'Asia/Riyadh': 180, 'Asia/Kolkata': 330, UTC: 0, 'Asia/Tokyo': 540 };

  /**
   * The reference: in a zone without DST, where every wall time is one instant, walk day by day
   * and try every listed hour and minute of a matching day in order.
   */
  function bruteNext(expr: string, after: number, tz: string): number | null {
    const fields = parseCron(expr);
    if (!fields) return null;
    const offset = (FIXED[tz] ?? 0) * 60_000;
    const first = Math.floor(after / 60_000) * 60_000 + 60_000;
    const DAY_MS = 24 * 60 * 60_000;
    let dayStart = Math.floor((first + offset) / DAY_MS) * DAY_MS;
    const hours = [...fields.hours].sort((a, b) => a - b);
    const minutes = [...fields.minutes].sort((a, b) => a - b);
    for (let i = 0; i < 5 * 366; i++, dayStart += DAY_MS) {
      const w = new Date(dayStart);
      if (!fields.months.includes(w.getUTCMonth() + 1)) continue;
      const byDay = fields.days.includes(w.getUTCDate());
      const byWeekday = fields.weekdays.includes(w.getUTCDay());
      const dayOk = fields.anyDay && fields.anyWeekday ? true : fields.anyDay ? byWeekday : fields.anyWeekday ? byDay : byDay || byWeekday;
      if (!dayOk) continue;
      for (const h of hours) {
        for (const m of minutes) {
          const t = dayStart + (h * 60 + m) * 60_000 - offset;
          if (t >= first) return t;
        }
      }
    }
    return null;
  }

  it('matches a day-by-day search for 300 random expressions and instants', () => {
    const r = rng(20261212);
    let checked = 0;
    for (let n = 0; n < 300; n++) {
      const expr = FIELD_CHOICES.map((choices) => pick(r, choices)).join(' ');
      if (!parseCron(expr)) continue;
      const tz = pick(r, Object.keys(FIXED));
      const after = Date.UTC(2026, 0, 1) + Math.floor(r() * 3 * 365 * 24 * 60) * 60_000 + Math.floor(r() * 60) * 1000;
      expect(nextRunAfter(cron(expr), { after, anchor: after, timezone: tz }), `${expr} in ${tz} after ${new Date(after).toISOString()}`).toBe(
        bruteNext(expr, after, tz),
      );
      checked++;
    }
    expect(checked).toBeGreaterThan(200);
  });

  it('runs a time skipped by a jump past midnight at the jump, then on its usual days', () => {
    // Nuuk, 28 March 2026: the clocks go from 22:59 straight to 00:00 on the 29th, so 23:30 on the 28th never shows.
    const runs = upcomingRuns(cron('30 23 * * *'), { now: Date.UTC(2026, 2, 27, 12), timezone: 'America/Nuuk' }, 3);
    expect(runs.map((t) => new Date(t).toISOString())).toEqual([
      '2026-03-28T01:30:00.000Z',
      '2026-03-29T01:00:00.000Z',
      '2026-03-30T00:30:00.000Z',
    ]);
    // A routine at 22:30 is not in the skipped hour, and is left alone.
    expect(nextRunAfter(cron('30 22 * * *'), { after: Date.UTC(2026, 2, 28, 12), anchor: 0, timezone: 'America/Nuuk' })).toBe(
      Date.UTC(2026, 2, 29, 0, 30),
    );
  });

  it('finds the next run from a time that is not on a whole minute, when that run is on a clock jump', () => {
    // Berlin, 28 March 2027: 02:00 CET jumps to 03:00 CEST at 01:00Z, which is when a daily 03:00 runs.
    // A tick a millisecond past the hour used to leave the jump search stuck between two bounds.
    expect(nextRunAfter(cron('0 3 * * *'), { after: Date.UTC(2027, 2, 27, 2, 0, 0, 1), anchor: 0, timezone: 'Europe/Berlin' })).toBe(
      Date.UTC(2027, 2, 28, 1),
    );
    expect(nextRunAfter(cron('30 23 * * *'), { after: Date.UTC(2026, 2, 27, 12, 0, 0, 1), anchor: 0, timezone: 'America/Nuuk' })).toBe(
      Date.UTC(2026, 2, 28, 1, 30),
    );
  });

  it('gives no next run, rather than throwing, for a zone the runtime does not know', () => {
    expect(nextRunAfter(cron('0 9 * * *'), { after: Date.UTC(2026, 0, 1), anchor: 0, timezone: 'Not/AZone' })).toBeNull();
  });
});
