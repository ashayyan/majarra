import { parseCron, type CronFields, type Schedule } from '@majarra/shared';
import { resolveWallTime, wallTimeOf, type WallTime } from './zoned-time.js';

/**
 * P5-B1: when a schedule fires next. No jitter: a routine due at 09:00 is due at 09:00.
 *
 * - cron: fields read as wall-clock time in the routine's zone. Once per wall time: a time the
 *   clocks repeat (fall back) runs at its first occurrence only; a time they skip (spring forward)
 *   runs right after the jump. Searched day by day for up to 8 years (29 February, a weekday).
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
const DAY = 24 * 60 * MINUTE;
/** Long enough for 29 February on a given weekday. */
const MAX_SEARCH_DAYS = 8 * 366 + 2;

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

function dayMatches(fields: CronFields, day: number, weekday: number): boolean {
  const byDay = fields.days.includes(day);
  const byWeekday = fields.weekdays.includes(weekday);
  if (fields.anyDay && fields.anyWeekday) return true;
  if (fields.anyDay) return byWeekday;
  if (fields.anyWeekday) return byDay;
  return byDay || byWeekday;
}

/** The first instant after `after` whose wall time in the zone matches the fields. */
export function nextCronTime(fields: CronFields, after: number, timezone: string): number | null {
  const start = wallTimeOf(after, timezone);
  const startDay = Date.UTC(start.year, start.month - 1, start.day);
  for (let i = 0; i < MAX_SEARCH_DAYS; i++) {
    const date = new Date(startDay + i * DAY);
    const year = date.getUTCFullYear();
    const month = date.getUTCMonth() + 1;
    const day = date.getUTCDate();
    if (!fields.months.includes(month) || !dayMatches(fields, day, date.getUTCDay())) continue;
    for (const hour of fields.hours) {
      if (i === 0 && hour < start.hour) continue;
      for (const minute of fields.minutes) {
        // Once per wall time: the start minute itself is the one just fired (or being lived).
        if (i === 0 && hour === start.hour && minute <= start.minute) continue;
        const wall: WallTime = { year, month, day, hour, minute };
        const instant = resolveWallTime(wall, timezone).find((t) => t > after);
        if (instant !== undefined) return instant;
      }
    }
  }
  return null;
}
