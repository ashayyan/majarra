import { describe, expect, it } from 'vitest';
import { ScheduleParseError, checkSchedule, describeSchedule, parseScheduleText } from '../../src/routines/parse-schedule.js';

/**
 * P5-B1 (PLAN §1 step 6): one sentence becomes a structured schedule plus an echo in words.
 * Anything outside the known forms is a typed error, never a guess.
 */
// Friday 11 December 2026, 08:00 in Riyadh.
const NOW = Date.parse('2026-12-11T05:00:00Z');
const parse = (text: string, workWeek?: 'sun_thu' | 'mon_fri') =>
  parseScheduleText(text, { now: NOW, timezone: 'Asia/Riyadh', ...(workWeek && { workWeek }) });

describe('sentences (P5-B1)', () => {
  it.each([
    ['every day at 9', { kind: 'cron', expr: '0 9 * * *' }],
    ['Every day at 9:00', { kind: 'cron', expr: '0 9 * * *' }],
    ['daily at 6:45am', { kind: 'cron', expr: '45 6 * * *' }],
    ['every weekday at 7pm', { kind: 'cron', expr: '0 19 * * 0-4' }],
    ['every workday at 7 p.m.', { kind: 'cron', expr: '0 19 * * 0-4' }],
    ['weekdays at 8:30 AM', { kind: 'cron', expr: '30 8 * * 0-4' }],
    ['every 30 minutes', { kind: 'interval', minutes: 30 }],
    ['every 2 hours', { kind: 'interval', minutes: 120 }],
    ['every hour', { kind: 'interval', minutes: 60 }],
    ['hourly', { kind: 'interval', minutes: 60 }],
    ['every half hour', { kind: 'interval', minutes: 30 }],
    ['every quarter hour', { kind: 'interval', minutes: 15 }],
    ['every 10 mins', { kind: 'interval', minutes: 10 }],
    ['every 2 days', { kind: 'interval', minutes: 2880 }],
    ['every day at 21:30', { kind: 'cron', expr: '30 21 * * *' }],
    ['every monday at 8:30', { kind: 'cron', expr: '30 8 * * 1' }],
    ['every Monday and Thursday at 10am', { kind: 'cron', expr: '0 10 * * 1,4' }],
    ['every mon, wed and fri at 5pm', { kind: 'cron', expr: '0 17 * * 1,3,5' }],
    ['on sundays at noon', { kind: 'cron', expr: '0 12 * * 0' }],
    ['every day at midnight', { kind: 'cron', expr: '0 0 * * *' }],
    ['every day at 12am', { kind: 'cron', expr: '0 0 * * *' }],
    ['every day at 12pm', { kind: 'cron', expr: '0 12 * * *' }],
    ['at 9 every day', { kind: 'cron', expr: '0 9 * * *' }],
    ['tomorrow at 10', { kind: 'once', at: '2026-12-12T07:00:00.000Z' }],
    ['tomorrow at 10pm', { kind: 'once', at: '2026-12-12T19:00:00.000Z' }],
    ['today at 5pm', { kind: 'once', at: '2026-12-11T14:00:00.000Z' }],
  ])('%s', (text, schedule) => {
    expect(parse(text).schedule).toEqual(schedule);
  });

  it('every weekday means Monday to Friday when the week is set so', () => {
    expect(parse('every weekday at 7pm', 'mon_fri').schedule).toEqual({ kind: 'cron', expr: '0 19 * * 1-5' });
  });
});

describe('never a guess (P5-B1)', () => {
  it.each([
    'every day',
    'every monday',
    'tomorrow',
    'sometimes',
    'every day at nine-ish',
    'every day at 9 or 10',
    'every hour at 9',
    'every 30',
    'every blue moon at 9',
    'remind me every day at 9',
    'every day at',
  ])('%s → SCHEDULE_NOT_UNDERSTOOD', (text) => {
    expect(() => parse(text)).toThrow(ScheduleParseError);
    try {
      parse(text);
    } catch (error) {
      expect((error as ScheduleParseError).code).toBe('SCHEDULE_NOT_UNDERSTOOD');
    }
  });

  it.each([
    'every day at 25',
    'every day at 9:75',
    'every day at 13pm',
    'every day at 24',
    'every minute',
    'every 2 minutes',
    'every 45 days',
    'today at 5am',
  ])('%s → SCHEDULE_OUT_OF_RANGE', (text) => {
    try {
      parse(text);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ScheduleParseError);
      expect((error as ScheduleParseError).code).toBe('SCHEDULE_OUT_OF_RANGE');
    }
  });

  it('the error message never echoes the sentence', () => {
    try {
      parse('my password is hunter2 every day');
    } catch (error) {
      expect((error as Error).message).not.toContain('hunter2');
    }
  });
});

describe('echo (P5-B1)', () => {
  it.each([
    ['every day at 9', 'Every day at 9:00 AM'],
    ['every weekday at 7pm', 'Every workday (Sunday to Thursday) at 7:00 PM'],
    ['every monday at 8:30', 'Every Monday at 8:30 AM'],
    ['every mon, wed and fri at 5pm', 'Every Monday, Wednesday and Friday at 5:00 PM'],
    ['hourly', 'Every hour'],
    ['every 2 hours', 'Every 2 hours'],
    ['every 30 minutes', 'Every 30 minutes'],
    ['every day at noon', 'Every day at 12:00 PM'],
    ['every day at midnight', 'Every day at 12:00 AM'],
    ['tomorrow at 10', 'Once, on Saturday 12 December 2026 at 10:00 AM'],
  ])('%s', (text, echo) => {
    expect(parse(text).echo).toBe(echo);
  });

  it('describes any stored schedule, including a free cron expression and a Monday-Friday week', () => {
    expect(describeSchedule({ kind: 'cron', expr: '0 19 * * 1-5' }, 'Asia/Riyadh')).toBe('Every weekday (Monday to Friday) at 7:00 PM');
    expect(describeSchedule({ kind: 'cron', expr: '0 */2 1 * *' }, 'UTC')).toBe('On the cron schedule "0 */2 1 * *"');
    expect(describeSchedule({ kind: 'interval', minutes: 90 }, 'UTC')).toBe('Every 90 minutes');
  });
});

describe('checkSchedule (P5-F4: a schedule set directly in Advanced)', () => {
  const code = (fn: () => unknown): string | null => {
    try {
      fn();
      return null;
    } catch (error) {
      return error instanceof ScheduleParseError ? error.code : 'other';
    }
  };

  it('keeps a good schedule, tidying a cron\'s spacing', () => {
    expect(checkSchedule({ kind: 'cron', expr: '  30 7  * * 1-5 ' })).toEqual({ kind: 'cron', expr: '30 7 * * 1-5' });
    expect(checkSchedule({ kind: 'interval', minutes: 5 })).toEqual({ kind: 'interval', minutes: 5 });
    expect(checkSchedule({ kind: 'interval', minutes: 44_640 })).toEqual({ kind: 'interval', minutes: 44_640 });
    // A one-shot already past is kept: a stored one may have run; saving a new one is refused by the store.
    expect(checkSchedule({ kind: 'once', at: '2020-01-01T00:00:00.000Z' })).toEqual({ kind: 'once', at: '2020-01-01T00:00:00.000Z' });
  });

  it('a cron that does not read or can never fire is not understood; an interval out of range is out of range', () => {
    for (const expr of ['', '61 * * * *', '0 9 * *', '0 9 * * * *', '@daily', '0 0 31 2 *']) {
      expect(code(() => checkSchedule({ kind: 'cron', expr }))).toBe('SCHEDULE_NOT_UNDERSTOOD');
    }
    for (const minutes of [0, 4, 44_641]) expect(code(() => checkSchedule({ kind: 'interval', minutes }))).toBe('SCHEDULE_OUT_OF_RANGE');
  });
});

describe('event schedules (P12-S6)', () => {
  it('checks an event name, tidies its case, and tells it back in words', () => {
    expect(checkSchedule({ kind: 'event', source: 'github', name: ' Deploy-Done ' })).toEqual({ kind: 'event', source: 'github', name: 'deploy-done' });
    expect(() => checkSchedule({ kind: 'event', source: 'github', name: 'deploy done' })).toThrow(ScheduleParseError);
    expect(() => checkSchedule({ kind: 'event', source: 'github', name: '9lives' })).toThrow(ScheduleParseError);
    expect(describeSchedule({ kind: 'event', source: 'github', name: 'deploy' }, 'Asia/Riyadh')).toBe('Each time GitHub sends the "deploy" event');
  });
});
