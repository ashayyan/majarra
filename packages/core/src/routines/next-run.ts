import { Cron } from 'croner';
import { parseCron, type CronFields, type Schedule } from '@majarra/shared';
import { offsetMinutes, wallTimeOf } from './zoned-time.js';

/**
 * P5-B1: when a schedule fires next. No jitter: a routine due at 09:00 is due at 09:00.
 *
 * - cron: fields read as wall-clock time in the routine's zone, computed by croner (MIT). Once per
 *   wall time: a time the clocks repeat (fall back) runs at its first occurrence only; a time they
 *   skip (spring forward) runs right after the jump, even when the jump crosses midnight. Our own parser checks the
 *   expression; croner is handed the values it found, as plain lists, so both read it alike.
 * - interval: real minutes from the anchor (the last scheduled time, or when the schedule was
 *   set), so a late firing never drifts the series and a long gap yields the first time still
 *   ahead, never a burst.
 * - once: its instant, while it is still ahead.
 */

export interface NextRunInput {
  /** Strictly after this instant (ms since the epoch). */
  readonly after: number;
  /** interval only: the series' origin (the last scheduled time, or when the schedule was set). */
  readonly anchor: number;
  /** IANA zone the cron fields are read in. */
  readonly timezone: string;
}

const MINUTE = 60_000;
/** Cron objects kept for reuse, by zone and expression. */
const CRON_CACHE_MAX = 256;
const crons = new Map<string, Cron>();

/** The next firing strictly after `after`, in ms; null when there is none. */
export function nextRunAfter(schedule: Schedule, input: NextRunInput): number | null {
  switch (schedule.kind) {
    // P12-S6: an event routine has no clock time; it runs when its event comes in.
    case 'event':
      return null;
    case 'once': {
      const at = Date.parse(schedule.at);
      return Number.isFinite(at) && at > input.after ? at : null;
    }
    case 'interval': {
      const step = schedule.minutes * MINUTE;
      if (!(step > 0)) return null;
      const k = input.after < input.anchor ? 1 : Math.floor((input.after - input.anchor) / step) + 1;
      return input.anchor + k * step;
    }
    case 'cron': {
      const fields = parseCron(schedule.expr);
      return fields ? nextCronTime(fields, input.after, input.timezone) : null;
    }
  }
}

/**
 * The next `count` firings strictly after `now`, soonest first, for a schedule set now (an
 * interval counts from now, as a new or changed schedule does). Fewer when it runs out.
 */
export function upcomingRuns(schedule: Schedule, options: { now: number; timezone: string }, count: number): number[] {
  const out: number[] = [];
  let after = options.now;
  while (out.length < count) {
    const next = nextRunAfter(schedule, { after, anchor: options.now, timezone: options.timezone });
    if (next === null) break;
    out.push(next);
    after = next;
  }
  return out;
}

const list = (values: readonly number[]): string => values.join(',');

/**
 * The fields as a croner pattern. Minutes and hours are always lists, never `*` or a step, so
 * with fixedTimeRule 'no-wildcard' every routine is a fixed-time job: a repeated wall time runs
 * once and a skipped one runs after the jump, which is the once-per-wall-time rule above.
 * Day-of-month and day-of-week stay `*` when they were, so croner's OR (Vixie cron) applies only
 * when both are restricted, as in our parser.
 */
export function cronerPattern(fields: CronFields): string {
  return [
    list(fields.minutes),
    list(fields.hours),
    fields.anyDay ? '*' : list(fields.days),
    list(fields.months),
    fields.anyWeekday ? '*' : list(fields.weekdays),
  ].join(' ');
}

function cronFor(fields: CronFields, timezone: string): Cron {
  const pattern = cronerPattern(fields);
  const key = `${timezone} ${pattern}`;
  let cron = crons.get(key);
  if (!cron) {
    // No function, so croner schedules nothing; it only computes times.
    cron = new Cron(pattern, { timezone, mode: '5-part', fixedTimeRule: 'no-wildcard', domAndDow: false, paused: true });
    if (crons.size >= CRON_CACHE_MAX) crons.delete(crons.keys().next().value ?? '');
    crons.set(key, cron);
  }
  return cron;
}

/** The first instant after `after` whose wall time in the zone matches the fields. */
export function nextCronTime(fields: CronFields, after: number, timezone: string): number | null {
  try {
    const next = cronFor(fields, timezone).nextRun(new Date(after));
    if (!next) return null;
    return skippedAcrossMidnight(fields, after, next.getTime(), timezone) ?? next.getTime();
  } catch {
    // An unknown zone, or an expression croner refuses: no next run rather than a crash.
    return null;
  }
}

const DAY = 24 * 60 * MINUTE;

function dayMatches(fields: CronFields, year: number, month: number, day: number): boolean {
  if (!fields.months.includes(month)) return false;
  const byDay = fields.days.includes(day);
  const byWeekday = fields.weekdays.includes(new Date(Date.UTC(year, month - 1, day)).getUTCDay());
  if (fields.anyDay && fields.anyWeekday) return true;
  if (fields.anyDay) return byWeekday;
  if (fields.anyWeekday) return byDay;
  return byDay || byWeekday;
}

/**
 * Croner moves a skipped wall time to the jump only when the jump lands on the same date. Where
 * the clocks jump past midnight (America/Nuuk: 22:59 to 00:00 the next day), a time in the
 * skipped part of the old date would be lost; this finds that case between `after` and croner's
 * answer and gives the instant of the jump, as for any other skipped time.
 */
function skippedAcrossMidnight(fields: CronFields, after: number, until: number, timezone: string): number | null {
  let from = after;
  let fromOffset = offsetMinutes(from, timezone);
  while (from < until) {
    const to = Math.min(from + DAY, until);
    const toOffset = offsetMinutes(to, timezone);
    if (toOffset > fromOffset) {
      // The jump is in (from, to]: narrow it to within a minute. The midpoint is taken in
      // milliseconds so it always falls strictly between the bounds, whatever `after` is.
      let lo = from;
      let hi = to;
      while (hi - lo > MINUTE) {
        const mid = lo + Math.floor((hi - lo) / 2);
        if (offsetMinutes(mid, timezone) > fromOffset) hi = mid;
        else lo = mid;
      }
      const jump = Math.floor(hi / MINUTE) * MINUTE;
      const before = wallTimeOf(jump - MINUTE, timezone);
      const landed = wallTimeOf(jump, timezone);
      const crossed = landed.day !== before.day || landed.month !== before.month || landed.year !== before.year;
      if (crossed && jump > after && jump < until && dayMatches(fields, before.year, before.month, before.day)) {
        const lastShown = before.hour * 60 + before.minute;
        const skipped = fields.hours.some((h) => fields.minutes.some((m) => h * 60 + m > lastShown));
        if (skipped) return jump;
      }
    }
    from = to;
    fromOffset = toOffset;
  }
  return null;
}
