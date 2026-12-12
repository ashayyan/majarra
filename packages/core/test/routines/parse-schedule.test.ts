import { describe, expect, it } from 'vitest';
import { ScheduleParseError, checkSchedule, describeSchedule, parseScheduleText } from '../../src/routines/parse-schedule.js';

/**
 * P5-B1 (PLAN §1 step 6): one sentence, Arabic or English, becomes a structured schedule plus an
 * echo in both languages. Anything outside the known forms is a typed error, never a guess.
 */
// Friday 11 December 2026, 08:00 in Riyadh.
const NOW = Date.parse('2026-12-11T05:00:00Z');
const parse = (text: string, workWeek?: 'sun_thu' | 'mon_fri') =>
  parseScheduleText(text, { now: NOW, timezone: 'Asia/Riyadh', ...(workWeek && { workWeek }) });

describe('Arabic sentences (P5-B1)', () => {
  it.each([
    ['كل يوم الساعة 9', { kind: 'cron', expr: '0 9 * * *' }],
    ['كل يوم الساعة ٩', { kind: 'cron', expr: '0 9 * * *' }],
    ['كل يوم الساعه 9 الصبح', { kind: 'cron', expr: '0 9 * * *' }],
    ['يومياً الساعة 6:15 صباحاً', { kind: 'cron', expr: '15 6 * * *' }],
    ['كل ساعة', { kind: 'interval', minutes: 60 }],
    ['كل ساعتين', { kind: 'interval', minutes: 120 }],
    ['كل نص ساعة', { kind: 'interval', minutes: 30 }],
    ['كل ربع ساعة', { kind: 'interval', minutes: 15 }],
    ['كل 30 دقيقة', { kind: 'interval', minutes: 30 }],
    ['كل ١٠ دقائق', { kind: 'interval', minutes: 10 }],
    ['كل 3 ساعات', { kind: 'interval', minutes: 180 }],
    ['كل اثنين الساعة 8 ونص', { kind: 'cron', expr: '30 8 * * 1' }],
    ['كل يوم الإثنين الساعة 8 ونص', { kind: 'cron', expr: '30 8 * * 1' }],
    ['كل أحد وخميس الساعة 10 وربع', { kind: 'cron', expr: '15 10 * * 0,4' }],
    ['كل جمعة الساعة 9 إلا ربع', { kind: 'cron', expr: '45 8 * * 5' }],
    ['كل سبت الساعة 7 و20 دقيقة مساءً', { kind: 'cron', expr: '20 19 * * 6' }],
    ['كل يوم عمل الساعة 7 مساءً', { kind: 'cron', expr: '0 19 * * 0-4' }],
    ['أيام العمل الساعة 7 م', { kind: 'cron', expr: '0 19 * * 0-4' }],
    ['كل يوم الساعة 12 الظهر', { kind: 'cron', expr: '0 12 * * *' }],
    ['كل يوم الساعة 2 الظهر', { kind: 'cron', expr: '0 14 * * *' }],
    ['كل يوم الساعة 11 بالليل', { kind: 'cron', expr: '0 23 * * *' }],
    ['كل يوم الساعة 12 بالليل', { kind: 'cron', expr: '0 0 * * *' }],
    ['كل يوم الساعة 21:30', { kind: 'cron', expr: '30 21 * * *' }],
    ['الساعة 9 كل يوم', { kind: 'cron', expr: '0 9 * * *' }],
    ['بكرة الساعة 10', { kind: 'once', at: '2026-12-12T07:00:00.000Z' }],
    ['غداً الساعة 10 مساءً', { kind: 'once', at: '2026-12-12T19:00:00.000Z' }],
    ['اليوم الساعة 3 العصر', { kind: 'once', at: '2026-12-11T12:00:00.000Z' }],
  ])('%s', (text, schedule) => {
    expect(parse(text).schedule).toEqual(schedule);
  });

  it('a workday follows the configured week: Monday to Friday when set', () => {
    expect(parse('كل يوم عمل الساعة 7 مساءً', 'mon_fri').schedule).toEqual({ kind: 'cron', expr: '0 19 * * 1-5' });
  });
});

describe('English sentences (P5-B1)', () => {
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
    'كل يوم',
    'every day',
    'every monday',
    'tomorrow',
    'بكرة',
    'sometimes',
    'كل شوي',
    'every day at nine-ish',
    'every day at 9 or 10',
    'كل ساعة الساعة 9',
    'every hour at 9',
    'every 30',
    'every blue moon at 9',
    'remind me every day at 9',
    'كل يوم الساعة',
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
    'كل يوم الساعة 24',
    'every minute',
    'كل دقيقة',
    'every 2 minutes',
    'كل 3 دقائق',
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

describe('echo in both languages (P5-B1)', () => {
  it.each([
    ['كل يوم الساعة 9', 'Every day at 9:00 AM', 'كل يوم الساعة 9:00 صباحًا'],
    ['every weekday at 7pm', 'Every workday (Sunday to Thursday) at 7:00 PM', 'كل يوم عمل (من الأحد إلى الخميس) الساعة 7:00 مساءً'],
    ['كل اثنين الساعة 8 ونص', 'Every Monday at 8:30 AM', 'كل اثنين الساعة 8:30 صباحًا'],
    ['every mon, wed and fri at 5pm', 'Every Monday, Wednesday and Friday at 5:00 PM', 'كل اثنين وأربعاء وجمعة الساعة 5:00 مساءً'],
    ['كل ساعة', 'Every hour', 'كل ساعة'],
    ['every 2 hours', 'Every 2 hours', 'كل ساعتين'],
    ['every 30 minutes', 'Every 30 minutes', 'كل 30 دقيقة'],
    ['كل ١٠ دقائق', 'Every 10 minutes', 'كل 10 دقائق'],
    ['every 5 hours', 'Every 5 hours', 'كل 5 ساعات'],
    ['every day at noon', 'Every day at 12:00 PM', 'كل يوم الساعة 12:00 ظهرًا'],
    ['every day at midnight', 'Every day at 12:00 AM', 'كل يوم الساعة 12:00 منتصف الليل'],
    ['tomorrow at 10', 'Once, on Saturday 12 December 2026 at 10:00 AM', 'مرة واحدة، يوم السبت 12 ديسمبر 2026 الساعة 10:00 صباحًا'],
  ])('%s', (text, en, ar) => {
    expect(parse(text).echo).toEqual({ en, ar });
  });

  it('describes any stored schedule, including a free cron expression and a Monday-Friday week', () => {
    expect(describeSchedule({ kind: 'cron', expr: '0 19 * * 1-5' }, 'Asia/Riyadh')).toEqual({
      en: 'Every weekday (Monday to Friday) at 7:00 PM',
      ar: 'كل يوم عمل (من الاثنين إلى الجمعة) الساعة 7:00 مساءً',
    });
    expect(describeSchedule({ kind: 'cron', expr: '0 */2 1 * *' }, 'UTC')).toEqual({
      en: 'On the cron schedule "0 */2 1 * *"',
      ar: 'حسب جدول cron: 0 */2 1 * *',
    });
    expect(describeSchedule({ kind: 'interval', minutes: 90 }, 'UTC')).toEqual({ en: 'Every 90 minutes', ar: 'كل 90 دقيقة' });
    // The Arabic plural follows the last two digits: 103 like 3, 111 like 11.
    expect(describeSchedule({ kind: 'interval', minutes: 103 }, 'UTC').ar).toBe('كل 103 دقائق');
    expect(describeSchedule({ kind: 'interval', minutes: 111 }, 'UTC').ar).toBe('كل 111 دقيقة');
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
  it('checks an event name, tidies its case, and tells it back in both languages', () => {
    expect(checkSchedule({ kind: 'event', source: 'github', name: ' Deploy-Done ' })).toEqual({ kind: 'event', source: 'github', name: 'deploy-done' });
    expect(() => checkSchedule({ kind: 'event', source: 'github', name: 'deploy done' })).toThrow(ScheduleParseError);
    expect(() => checkSchedule({ kind: 'event', source: 'github', name: '9lives' })).toThrow(ScheduleParseError);
    expect(describeSchedule({ kind: 'event', source: 'github', name: 'deploy' }, 'Asia/Riyadh')).toEqual({
      en: 'Each time GitHub sends the "deploy" event',
      ar: 'في كل مرة يرسل فيها GitHub الحدث "deploy"',
    });
  });
});
