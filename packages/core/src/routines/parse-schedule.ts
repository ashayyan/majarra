import {
  ROUTINE_INTERVAL_MAX_MINUTES,
  ROUTINE_INTERVAL_MIN_MINUTES,
  scheduleSchema,
  type EventSource,
  type Schedule,
  type ScheduleDraft,
  type ScheduleEcho,
  type WorkWeek,
} from '@majarra/shared';
import { resolveWallTime, wallTimeOf } from './zoned-time.js';

/**
 * P5-B1 (PLAN §1 step 6): one sentence → a schedule.
 *
 * A closed grammar, matched against the whole sentence once its time of day is taken out:
 *   recurrence: every day · every workday (the configured week, Gulf Sunday-Thursday by default)
 *               · every <day>[ and <day>…] · every hour / N hours / N minutes / half or quarter
 *               hour / N days · tomorrow · today
 *   time:       at H[:MM] [am|pm] · H[:MM] am|pm · HH:MM · noon · midnight
 * Hours without am or pm are read on the 24-hour clock ("at 7" is 07:00; the echo says so).
 * Days and one-shot times need a time; intervals take none. Anything else throws
 * ScheduleParseError: SCHEDULE_NOT_UNDERSTOOD (no known form; never a guess) or
 * SCHEDULE_OUT_OF_RANGE (a known form with an impossible value: 25:00, every 2 minutes, a time
 * already past). Error messages never quote the sentence.
 */

export type ScheduleParseErrorCode = 'SCHEDULE_NOT_UNDERSTOOD' | 'SCHEDULE_OUT_OF_RANGE';

export class ScheduleParseError extends Error {
  override readonly name = 'ScheduleParseError';
  constructor(readonly code: ScheduleParseErrorCode) {
    super(code === 'SCHEDULE_NOT_UNDERSTOOD' ? 'The schedule was not understood' : 'The schedule is out of range');
  }
}

export interface ParseScheduleOptions {
  /** Now (ms), for "tomorrow" and "today". */
  readonly now: number;
  /** IANA zone the time of day is read in. */
  readonly timezone: string;
  /** Which days "every workday" means. Default 'sun_thu' (the Gulf week, weekend Friday-Saturday). */
  readonly workWeek?: WorkWeek;
}

export interface ParsedSchedule {
  readonly schedule: Schedule;
  readonly echo: ScheduleEcho;
}

const notUnderstood = (): never => {
  throw new ScheduleParseError('SCHEDULE_NOT_UNDERSTOOD');
};
const outOfRange = (): never => {
  throw new ScheduleParseError('SCHEDULE_OUT_OF_RANGE');
};

/**
 * A schedule set directly (Advanced cron or interval, or a stored one) → the schedule as saved, or
 * ScheduleParseError: SCHEDULE_NOT_UNDERSTOOD for a cron that does not read (or can never fire),
 * SCHEDULE_OUT_OF_RANGE for an interval outside 5 minutes to 31 days. A cron's spacing is tidied.
 * A one-shot already past is not refused here (a stored one may have run); saving one is.
 */
export function checkSchedule(draft: ScheduleDraft): Schedule {
  const candidate =
    draft.kind === 'cron'
      ? { kind: 'cron' as const, expr: draft.expr.trim().replace(/\s+/g, ' ') }
      : draft.kind === 'event'
        ? { ...draft, name: draft.name.trim().toLowerCase() }
        : draft;
  const parsed = scheduleSchema.safeParse(candidate);
  if (parsed.success) return parsed.data;
  return draft.kind === 'interval' ? outOfRange() : notUnderstood();
}

/** Lower case, "a.m." as "am", no punctuation, single spaces. */
function normalizeScheduleText(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\b([ap])\.m\.?/g, '$1m')
    .replace(/[,;!?.]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

type Period = 'am' | 'pm' | null;

interface TimeOfDay {
  hour: number;
  minute: number;
}

interface TimePattern {
  re: RegExp;
  read: (m: RegExpExecArray) => { hour: number; minute: number; period: Period };
}

const TIME_PATTERNS: readonly TimePattern[] = [
  {
    // at 9 / at 9:30 / at 7pm / at 7 o'clock
    re: /(?:^| )at (\d{1,2})(?::(\d{2}))?(?: ?(am|pm|o'?clock))?(?= |$)/,
    read: (m) => ({ hour: Number(m[1]), minute: m[2] !== undefined ? Number(m[2]) : 0, period: periodOf(m[3]) }),
  },
  {
    // 7pm / 8:30 am (no "at")
    re: /(?:^| )(\d{1,2})(?::(\d{2}))? ?(am|pm)(?= |$)/,
    read: (m) => ({ hour: Number(m[1]), minute: m[2] !== undefined ? Number(m[2]) : 0, period: periodOf(m[3]) }),
  },
  {
    re: /(?:^| )(?:at )?(noon|midday|midnight)(?= |$)/,
    read: (m) => ({ hour: m[1] === 'midnight' ? 0 : 12, minute: 0, period: null }),
  },
  {
    // 21:30 alone
    re: /(?:^| )(\d{1,2}):(\d{2})(?= |$)/,
    read: (m) => ({ hour: Number(m[1]), minute: Number(m[2]), period: null }),
  },
];

function periodOf(word: string | undefined): Period {
  if (word === 'am') return 'am';
  if (word === 'pm') return 'pm';
  return null;
}

/** 24-hour time from the words, or OUT_OF_RANGE. */
function toTimeOfDay(raw: { hour: number; minute: number; period: Period }): TimeOfDay {
  let { hour } = raw;
  const { minute, period } = raw;
  if (minute > 59) outOfRange();
  switch (period) {
    case null:
      if (hour > 23) outOfRange();
      break;
    case 'am':
      if (hour < 1 || hour > 12) outOfRange();
      hour %= 12;
      break;
    case 'pm':
      if (hour < 1 || hour > 12) outOfRange();
      hour = hour === 12 ? 12 : hour + 12;
      break;
  }
  return { hour, minute };
}

/** Take the one time of day out of the sentence. Two times, or a stray number left: not understood. */
function extractTime(text: string): { rest: string; time: { hour: number; minute: number; period: Period } | null } {
  for (const p of TIME_PATTERNS) {
    const m = p.re.exec(text);
    if (!m) continue;
    const rest = `${text.slice(0, m.index)} ${text.slice(m.index + m[0].length)}`.replace(/\s+/g, ' ').trim();
    // Recurrences that take a time have no digits of their own: a number left over is a second time.
    if (/\d/.test(rest)) notUnderstood();
    return { rest, time: p.read(m) };
  }
  return { rest: text, time: null };
}

type Recurrence =
  | { kind: 'daily' }
  | { kind: 'workdays' }
  | { kind: 'days'; days: number[] }
  | { kind: 'interval'; minutes: number }
  | { kind: 'once'; dayOffset: number };

const DAYS: readonly (readonly string[])[] = [
  ['sunday', 'sun'],
  ['monday', 'mon'],
  ['tuesday', 'tue', 'tues'],
  ['wednesday', 'wed'],
  ['thursday', 'thu', 'thur', 'thurs'],
  ['friday', 'fri'],
  ['saturday', 'sat'],
];

function dayOf(word: string): number | null {
  const w = word.endsWith('s') && word.length > 4 ? word.slice(0, -1) : word;
  const i = DAYS.findIndex((names) => names.includes(w));
  return i >= 0 ? i : null;
}

/** "mon wed and fri": day names, joined by "and" or not; null if anything else. */
function dayList(words: readonly string[]): number[] | null {
  const days: number[] = [];
  let expectDay = true;
  for (const word of words) {
    if (word === 'and') {
      if (expectDay) return null;
      expectDay = true;
      continue;
    }
    const d = dayOf(word);
    if (d === null) return null;
    days.push(d);
    expectDay = false;
  }
  if (days.length === 0 || expectDay) return null;
  return [...new Set(days)].sort((a, b) => a - b);
}

function interval(minutes: number): Recurrence {
  if (!Number.isInteger(minutes) || minutes < ROUTINE_INTERVAL_MIN_MINUTES || minutes > ROUTINE_INTERVAL_MAX_MINUTES) {
    return outOfRange();
  }
  return { kind: 'interval', minutes };
}

function recurrence(rest: string): Recurrence {
  let m: RegExpExecArray | null;
  if (/^(every ?day|daily|each day)$/.test(rest)) return { kind: 'daily' };
  if (/^(?:(?:every|on|each) )?(?:week ?days?|work ?days?|working days?|business days?)$/.test(rest)) return { kind: 'workdays' };
  if (/^(every hour|hourly|each hour)$/.test(rest)) return interval(60);
  if (/^every half (an )?hour$/.test(rest)) return interval(30);
  if (/^every quarter (of an )?hour$/.test(rest)) return interval(15);
  if (/^every minute$/.test(rest)) return interval(1);
  if ((m = /^every (\d{1,6}) (?:minutes?|mins?)$/.exec(rest))) return interval(Number(m[1]));
  if ((m = /^every (\d{1,4}) (?:hours?|hrs?)$/.exec(rest))) return interval(Number(m[1]) * 60);
  if ((m = /^every (\d{1,3}) days?$/.exec(rest))) return interval(Number(m[1]) * 1440);
  if (rest === 'tomorrow') return { kind: 'once', dayOffset: 1 };
  if (rest === 'today') return { kind: 'once', dayOffset: 0 };
  if ((m = /^(?:every|on|each) (.+)$/.exec(rest))) {
    const days = dayList(m[1]?.split(' ') ?? []);
    if (days) return { kind: 'days', days };
  }
  return notUnderstood();
}

const WORK_WEEK_CRON: Record<WorkWeek, string> = { sun_thu: '0-4', mon_fri: '1-5' };

/** One sentence → a schedule and its echo. Throws ScheduleParseError, never guesses. */
export function parseScheduleText(text: string, options: ParseScheduleOptions): ParsedSchedule {
  const normalized = normalizeScheduleText(text);
  if (normalized.length === 0) notUnderstood();
  const { rest, time } = extractTime(normalized);
  const rec = recurrence(rest);
  let schedule: Schedule;
  if (rec.kind === 'interval') {
    if (time) notUnderstood();
    schedule = { kind: 'interval', minutes: rec.minutes };
  } else {
    if (!time) return notUnderstood();
    const { hour, minute } = toTimeOfDay(time);
    if (rec.kind === 'once') {
      const today = wallTimeOf(options.now, options.timezone);
      const date = new Date(Date.UTC(today.year, today.month - 1, today.day + rec.dayOffset));
      const [instant] = resolveWallTime(
        { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate(), hour, minute },
        options.timezone,
      );
      if (instant === undefined || instant <= options.now) outOfRange();
      schedule = { kind: 'once', at: new Date(instant as number).toISOString() };
    } else {
      const dow =
        rec.kind === 'daily' ? '*' : rec.kind === 'workdays' ? WORK_WEEK_CRON[options.workWeek ?? 'sun_thu'] : rec.days.join(',');
      schedule = { kind: 'cron', expr: `${minute} ${hour} * * ${dow}` };
    }
  }
  return { schedule, echo: describeSchedule(schedule, options.timezone) };
}

// ---------------------------------------------------------------------------------------------
// Echo: a schedule told back in words.

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const two = (n: number): string => String(n).padStart(2, '0');
const h12 = (hour: number): number => (hour % 12 === 0 ? 12 : hour % 12);

function timeText(hour: number, minute: number): string {
  return `${h12(hour)}:${two(minute)} ${hour < 12 ? 'AM' : 'PM'}`;
}

function listText(items: readonly string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items.at(-1) ?? ''}`;
}

function describeInterval(minutes: number): ScheduleEcho {
  if (minutes % 60 !== 0) return `Every ${minutes} minutes`;
  return minutes === 60 ? 'Every hour' : `Every ${minutes / 60} hours`;
}

function describeCron(expr: string): ScheduleEcho {
  const m = /^(\d{1,2}) (\d{1,2}) \* \* (\*|0-4|1-5|[0-6](?:,[0-6])*)$/.exec(expr.trim().replace(/\s+/g, ' '));
  const minute = Number(m?.[1]);
  const hour = Number(m?.[2]);
  if (!m || minute > 59 || hour > 23) return `On the cron schedule "${expr}"`;
  const at = `at ${timeText(hour, minute)}`;
  const dow = m[3] ?? '*';
  if (dow === '*') return `Every day ${at}`;
  if (dow === '0-4') return `Every workday (Sunday to Thursday) ${at}`;
  if (dow === '1-5') return `Every weekday (Monday to Friday) ${at}`;
  const days = [...new Set(dow.split(',').map(Number))].sort((a, b) => a - b);
  return `Every ${listText(days.map((d) => DAY_NAMES[d] ?? ''))} ${at}`;
}

function describeOnce(at: string, timezone: string): ScheduleEcho {
  const w = wallTimeOf(Date.parse(at), timezone);
  const weekday = new Date(Date.UTC(w.year, w.month - 1, w.day)).getUTCDay();
  return `Once, on ${DAY_NAMES[weekday]} ${w.day} ${MONTHS[w.month - 1]} ${w.year} at ${timeText(w.hour, w.minute)}`;
}

/** Any schedule, told back in words (one-shot times in the routine's zone). */
export function describeSchedule(schedule: Schedule, timezone: string): ScheduleEcho {
  switch (schedule.kind) {
    case 'interval':
      return describeInterval(schedule.minutes);
    case 'cron':
      return describeCron(schedule.expr);
    case 'once':
      return describeOnce(schedule.at, timezone);
    case 'event':
      return describeEvent(schedule.source, schedule.name);
  }
}

const EVENT_SOURCE_NAMES: Record<EventSource, string> = {
  webhook: 'a local tool',
  github: 'GitHub',
  slack: 'Slack',
  teams: 'Microsoft Teams',
  linear: 'Linear',
  sentry: 'Sentry',
  pagerduty: 'PagerDuty',
  gmail: 'Gmail',
};

/** P12-S6: an event routine has no time; it is told by where its event comes from. */
function describeEvent(source: EventSource, name: string): ScheduleEcho {
  return `Each time ${EVENT_SOURCE_NAMES[source]} sends the "${name}" event`;
}
