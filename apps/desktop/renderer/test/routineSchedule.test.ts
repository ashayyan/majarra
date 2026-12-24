import { describe, expect, it } from 'vitest';
import { clockWords } from '../src/i18n/clock';
import { countWords, formatThere, formatWhen, parseMinutes } from '../src/routines/schedule';
import { describeSchedule, nextRuns, parseCron } from '../src/mock/scheduleMirror';
import { readSchedule } from '../src/routines/api';

// P5-F4: the renderer's mirror of shared cron.ts and core next-run.ts, and the plain words.

const local = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime();
// Friday 11 December 2026, 08:00 on the computer's clock.
const NOW = local(2026, 12, 11, 8, 0);

describe('cron mirror', () => {
  it('reads the 5-field grammar like main and refuses what can never fire', () => {
    expect(parseCron('0 9 * * *')).toMatchObject({ minutes: [0], hours: [9], anyDay: true, anyWeekday: true });
    expect(parseCron('30 8 * * mon-fri')).toMatchObject({ weekdays: [1, 2, 3, 4, 5], anyWeekday: false });
    expect(parseCron('0 9 * * 7')?.weekdays).toEqual([0]);
    expect(parseCron('*/15 * * * *')?.minutes).toEqual([0, 15, 30, 45]);
    for (const bad of ['', '0 9 * *', '60 9 * * *', '0 24 * * *', '0 9 31 2 *', '0 9 * * 8', 'a b c d e', '0 9 * * * *']) {
      expect(parseCron(bad), bad).toBeNull();
    }
  });

  it('interval minutes are whole numbers from 5 to 44640', () => {
    expect(parseMinutes('30')).toBe(30);
    for (const bad of ['4', '44641', '2.5', '', 'ten']) expect(parseMinutes(bad), bad).toBeNull();
  });
});

describe('next runs', () => {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  it('cron: the next three wall times in the zone', () => {
    expect(nextRuns({ kind: 'cron', expr: '0 9 * * *' }, zone, NOW)).toEqual([
      local(2026, 12, 11, 9),
      local(2026, 12, 12, 9),
      local(2026, 12, 13, 9),
    ]);
    // Gulf work week: Sunday to Thursday. Friday morning → Sunday, Monday, Tuesday.
    expect(nextRuns({ kind: 'cron', expr: '0 19 * * 0-4' }, zone, NOW)).toEqual([
      local(2026, 12, 13, 19),
      local(2026, 12, 14, 19),
      local(2026, 12, 15, 19),
    ]);
  });

  it('cron is read in the routine zone, not the computer’s', () => {
    const [first] = nextRuns({ kind: 'cron', expr: '0 9 * * *' }, 'Asia/Riyadh', Date.UTC(2026, 11, 11, 0, 0));
    expect(first).toBe(Date.UTC(2026, 11, 11, 6, 0));
  });

  it('interval: from now; once: only while ahead', () => {
    expect(nextRuns({ kind: 'interval', minutes: 30 }, zone, NOW)).toEqual([NOW + 30 * 60_000, NOW + 60 * 60_000, NOW + 90 * 60_000]);
    expect(nextRuns({ kind: 'once', at: new Date(NOW + 3_600_000).toISOString() }, zone, NOW)).toEqual([NOW + 3_600_000]);
    expect(nextRuns({ kind: 'once', at: new Date(NOW - 1).toISOString() }, zone, NOW)).toEqual([]);
    expect(nextRuns({ kind: 'cron', expr: 'junk' }, zone, NOW)).toEqual([]);
  });
});

describe('plain words', () => {
  it('says when in words relative to now', () => {
    const cases: [number, string][] = [
      [NOW + 30_000, 'in under a minute'],
      [NOW + 12 * 60_000, 'in 12 minutes'],
      [NOW + 5 * 60_000, 'in 5 minutes'],
      [NOW + 2 * 60_000, 'in 2 minutes'],
      [local(2026, 12, 11, 9), `today at ${clockWords(9, 0)}`],
      [local(2026, 12, 12, 9), `tomorrow at ${clockWords(9, 0)}`],
      [local(2026, 12, 13, 19, 30), `Sunday at ${clockWords(19, 30)}`],
    ];
    for (const [at, words] of cases) expect(formatWhen(at, NOW)).toBe(words);
    expect(formatWhen(local(2027, 2, 3, 9), NOW)).toBe(`3 Feb 2027 at ${clockWords(9, 0)}`);
    expect(formatWhen(local(2026, 12, 25, 9), NOW)).toBe(`25 Dec at ${clockWords(9, 0)}`);
  });

  it("says the time on the routine's own clock only where it differs from this computer's", () => {
    const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const at = Date.parse('2026-12-11T06:00:00Z');
    expect(formatThere(at, here)).toBeNull();
    expect(formatThere(at, 'no/zone')).toBeNull();
    // The suite runs in UTC: 6:00 here is 9:00 in Riyadh, and 22:30 here is already Saturday there.
    expect(formatThere(Date.UTC(2026, 11, 11, 6), 'Asia/Riyadh')).toBe(`${clockWords(9, 0)} in Riyadh`);
    expect(formatThere(Date.UTC(2026, 11, 11, 22, 30), 'Asia/Riyadh')).toBe(`Saturday at ${clockWords(1, 30)} in Riyadh`);
    expect(formatThere(Date.UTC(2026, 11, 11, 6), 'America/New_York')).toBe(`${clockWords(1, 0)} in New York`);
  });

  it('counts with the singular and plural forms', () => {
    expect(countWords('routineEveryHours', 1)).toBe('Every hour');
    expect(countWords('routineEveryMinutes', 45)).toBe('Every 45 minutes');
  });

  it('describes a stored schedule (main keeps no sentence)', () => {
    expect(describeSchedule({ kind: 'cron', expr: '0 9 * * *' }, NOW)).toBe(`Every day at ${clockWords(9, 0)}`);
    expect(describeSchedule({ kind: 'cron', expr: '30 8 * * 1-5' }, NOW)).toBe(`Every weekday (Monday to Friday) at ${clockWords(8, 30)}`);
    expect(describeSchedule({ kind: 'cron', expr: '0 10 * * 1,4' }, NOW)).toBe(`Every Monday and Thursday at ${clockWords(10, 0)}`);
    expect(describeSchedule({ kind: 'cron', expr: '*/5 9-17 * * *' }, NOW)).toBe('On the cron schedule */5 9-17 * * *');
    expect(describeSchedule({ kind: 'interval', minutes: 30 }, NOW)).toBe('Every 30 minutes');
    expect(describeSchedule({ kind: 'once', at: new Date(local(2026, 12, 12, 10)).toISOString() }, NOW)).toBe(`Once, tomorrow at ${clockWords(10, 0)}`);
  });
});

describe('event schedules (P12-S6)', () => {
  it('are told back and have no next times', () => {
    const event = { kind: 'event', source: 'pagerduty', name: 'incident' } as const;
    expect(describeSchedule(event, Date.now())).toBe('Each time PagerDuty sends the "incident" event');
    expect(nextRuns(event, 'Asia/Riyadh', Date.now())).toEqual([]);
  });

  it('are read from main by readSchedule, and a bad one is refused', () => {
    expect(readSchedule({ kind: 'event', source: 'github', name: 'deploy' })).toEqual({ kind: 'event', source: 'github', name: 'deploy' });
    expect(readSchedule({ kind: 'event', source: 'jenkins', name: 'deploy' })).toBeNull();
    expect(readSchedule({ kind: 'event', source: 'github', name: 'Deploy Now' })).toBeNull();
  });
});
