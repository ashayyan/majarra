/**
 * The mock bridge's stand-in for main's schedule rules (dev page and tests only; the app itself
 * asks main). It mirrors the 5-field cron grammar (packages/shared/src/cron.ts), the next-run rules
 * (packages/core/src/routines/next-run.ts, zoned-time.ts) and the echo of a schedule set directly,
 * so routine.parseSchedule, routine.previewSchedule and nextRunAt answer as main would.
 */
import type { RoutineSchedule } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { translate, type Locale, type MessageKey } from '../i18n';
import { countWords, EVENT_SOURCE_TEXT, formatTime, formatWhen, isIntervalMinutes, isTimeZone } from '../routines/schedule';

const WEEKDAY: Record<Locale, Intl.DateTimeFormat> = {
  ar: new Intl.DateTimeFormat('ar-u-nu-latn', { weekday: 'long' }),
  en: new Intl.DateTimeFormat('en-GB', { weekday: 'long' }),
};
const LIST: Record<Locale, Intl.ListFormat> = {
  ar: new Intl.ListFormat('ar', { type: 'conjunction', style: 'long' }),
  en: new Intl.ListFormat('en', { type: 'conjunction', style: 'long' }),
};

// ---------- Cron (mirror of shared cron.ts) ----------

export interface CronFields {
  readonly minutes: readonly number[];
  readonly hours: readonly number[];
  readonly days: readonly number[];
  readonly months: readonly number[];
  /** 0 = Sunday … 6 = Saturday. */
  readonly weekdays: readonly number[];
  readonly anyDay: boolean;
  readonly anyWeekday: boolean;
}

const MONTH_NAMES = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAY_NAMES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const MONTH_DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

interface FieldSpec {
  min: number;
  max: number;
  names?: readonly string[];
  nameBase?: number;
}

const FIELDS: readonly FieldSpec[] = [
  { min: 0, max: 59 },
  { min: 0, max: 23 },
  { min: 1, max: 31 },
  { min: 1, max: 12, names: MONTH_NAMES, nameBase: 1 },
  { min: 0, max: 7, names: DAY_NAMES, nameBase: 0 },
];

function cronValue(token: string, spec: FieldSpec): number | null {
  if (/^\d{1,2}$/.test(token)) {
    const n = Number(token);
    return n >= spec.min && n <= spec.max ? n : null;
  }
  const i = spec.names?.indexOf(token.toLowerCase()) ?? -1;
  return i >= 0 ? i + (spec.nameBase ?? 0) : null;
}

function cronField(text: string, spec: FieldSpec): { values: number[]; any: boolean } | null {
  const out = new Set<number>();
  let any = false;
  for (const part of text.split(',')) {
    const m = /^([^/]+)(?:\/(\d{1,2}))?$/.exec(part);
    if (!m) return null;
    const [, base = '', stepText] = m;
    const step = stepText === undefined ? 1 : Number(stepText);
    if (step < 1) return null;
    let from: number;
    let to: number;
    if (base === '*') {
      from = spec.min;
      to = spec.max;
      if (step === 1 && text === '*') any = true;
    } else if (base.includes('-')) {
      const bounds = base.split('-');
      if (bounds.length !== 2) return null;
      const a = cronValue(bounds[0] ?? '', spec);
      const b = cronValue(bounds[1] ?? '', spec);
      if (a === null || b === null || a > b) return null;
      from = a;
      to = b;
    } else {
      const v = cronValue(base, spec);
      if (v === null) return null;
      from = v;
      to = stepText === undefined ? v : spec.max;
    }
    for (let v = from; v <= to; v += step) out.add(v);
  }
  return { values: [...out].sort((a, b) => a - b), any };
}

/** A 5-field cron expression, or null when it is malformed or can never fire (as main reads it). */
export function parseCron(expr: string): CronFields | null {
  if (typeof expr !== 'string' || expr.length > 100) return null;
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) return null;
  const [minutes, hours, days, months, weekdays] = parts.map((p, i) => cronField(p, FIELDS[i] as FieldSpec));
  if (!minutes || !hours || !days || !months || !weekdays) return null;
  const dow = [...new Set(weekdays.values.map((d) => d % 7))].sort((a, b) => a - b);
  if (!days.any && weekdays.any && !months.values.some((m) => days.values.some((d) => d <= (MONTH_DAYS[m - 1] ?? 0)))) {
    return null;
  }
  return {
    minutes: minutes.values,
    hours: hours.values,
    days: days.values,
    months: months.values,
    weekdays: dow,
    anyDay: days.any,
    anyWeekday: weekdays.any,
  };
}

// ---------- Wall time in a zone (mirror of core zoned-time.ts) ----------

interface WallTime {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const MAX_SEARCH_DAYS = 8 * 366 + 2;

const zoneFormatters = new Map<string, Intl.DateTimeFormat>();

function zoneFormatter(timezone: string): Intl.DateTimeFormat {
  let f = zoneFormatters.get(timezone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    zoneFormatters.set(timezone, f);
  }
  return f;
}

function wallTimeOf(at: number, timezone: string): WallTime & { second: number } {
  const parts: Record<string, number> = {};
  for (const p of zoneFormatter(timezone).formatToParts(new Date(at))) {
    if (p.type !== 'literal') parts[p.type] = Number(p.value);
  }
  return {
    year: parts.year ?? 1970,
    month: parts.month ?? 1,
    day: parts.day ?? 1,
    hour: (parts.hour ?? 0) % 24,
    minute: parts.minute ?? 0,
    second: parts.second ?? 0,
  };
}

function offsetMinutes(at: number, timezone: string): number {
  const w = wallTimeOf(at, timezone);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  return Math.round((asUtc - Math.floor(at / 1000) * 1000) / MINUTE);
}

function resolveWallTime(wall: WallTime, timezone: string): number[] {
  const t = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute);
  const before = offsetMinutes(t - DAY, timezone);
  const offsets = new Set([before, offsetMinutes(t, timezone), offsetMinutes(t + DAY, timezone)]);
  const out = new Set<number>();
  for (const o of offsets) {
    const instant = t - o * MINUTE;
    const w = wallTimeOf(instant, timezone);
    if (w.year === wall.year && w.month === wall.month && w.day === wall.day && w.hour === wall.hour && w.minute === wall.minute) {
      out.add(instant);
    }
  }
  if (out.size === 0) out.add(t - before * MINUTE);
  return [...out].sort((a, b) => a - b);
}

function dayMatches(fields: CronFields, day: number, weekday: number): boolean {
  const byDay = fields.days.includes(day);
  const byWeekday = fields.weekdays.includes(weekday);
  if (fields.anyDay && fields.anyWeekday) return true;
  if (fields.anyDay) return byWeekday;
  if (fields.anyWeekday) return byDay;
  return byDay || byWeekday;
}

function nextCronTime(fields: CronFields, after: number, timezone: string): number | null {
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
        if (i === 0 && hour === start.hour && minute <= start.minute) continue;
        const instant = resolveWallTime({ year, month, day, hour, minute }, timezone).find((t) => t > after);
        if (instant !== undefined) return instant;
      }
    }
  }
  return null;
}

/**
 * The next `count` runs strictly after `now` (ms), as main would schedule them: cron read in the
 * zone, an interval counted from now (a new or changed schedule anchors there), a one-shot once.
 */
export function nextRuns(schedule: RoutineSchedule, timezone: string, now: number, count = 3): number[] {
  const out: number[] = [];
  const zone = isTimeZone(timezone) ? timezone : 'UTC';
  if (schedule.kind === 'once') {
    const at = Date.parse(schedule.at);
    return Number.isFinite(at) && at > now ? [at] : [];
  }
  if (schedule.kind === 'event') return [];
  if (schedule.kind === 'interval') {
    if (!isIntervalMinutes(schedule.minutes)) return [];
    for (let k = 1; k <= count; k++) out.push(now + k * schedule.minutes * MINUTE);
    return out;
  }
  const fields = parseCron(schedule.expr);
  if (!fields) return [];
  let after = now;
  while (out.length < count) {
    const next = nextCronTime(fields, after, zone);
    if (next === null) break;
    out.push(next);
    after = next;
  }
  return out;
}

/** Sunday … Saturday in the UI language, for a weekday number (0 = Sunday). */
function weekdayName(day: number, locale: Locale): string {
  // 2026-12-06 is a Sunday.
  return WEEKDAY[locale].format(new Date(2026, 11, 6 + day, 12));
}

/**
 * A stored schedule told back in the UI language, for an existing routine (main keeps no sentence)
 * and for a schedule set directly in Advanced. Common cron shapes get words; others show the cron.
 */
export function describeSchedule(schedule: RoutineSchedule, locale: Locale, now: number): string {
  const t = (key: MessageKey, values: Record<string, string> = {}) => fillTemplate(translate(locale, key), values);
  if (schedule.kind === 'interval') {
    const m = schedule.minutes;
    return m % 60 === 0 ? countWords(locale, 'routineEveryHours', m / 60) : countWords(locale, 'routineEveryMinutes', m);
  }
  if (schedule.kind === 'event') return t('routineOnEvent', { source: translate(locale, EVENT_SOURCE_TEXT[schedule.source]), name: schedule.name });
  if (schedule.kind === 'once') {
    const at = Date.parse(schedule.at);
    return Number.isFinite(at) ? t('routineOnce', { when: formatWhen(at, locale, now) }) : t('routineCron', { expr: schedule.at });
  }
  const expr = schedule.expr.trim();
  const fields = parseCron(expr);
  const parts = expr.split(/\s+/);
  const single = fields && fields.minutes.length === 1 && fields.hours.length === 1 && fields.anyDay && parts[3] === '*';
  if (!fields || !single) return t('routineCron', { expr });
  const at = new Date(2026, 0, 1, fields.hours[0], fields.minutes[0]).getTime();
  const time = formatTime(at);
  if (fields.anyWeekday) return t('routineEveryDay', { time });
  const days = fields.weekdays.join(',');
  if (days === '0,1,2,3,4') return t('routineEveryWorkdaySunThu', { time });
  if (days === '1,2,3,4,5') return t('routineEveryWorkdayMonFri', { time });
  if (days === '5,6') return t('routineEveryWeekendFriSat', { time });
  const names = fields.weekdays.map((d) => weekdayName(d, locale));
  return t('routineEveryDays', { days: LIST[locale].format(names), time });
}
