/**
 * P5-F4: a routine's schedule in the renderer. The renderer has no dependency on @majarra/shared,
 * so the 5-field cron grammar (packages/shared/src/cron.ts) and the next-run rules
 * (packages/core/src/routines/next-run.ts, zoned-time.ts) are mirrored here, enough to show the
 * next few runs while a schedule is typed and to check a cron typed in Advanced before main does.
 * Main stays the judge: it parses again and computes nextRunAt itself.
 *
 * Times are told in plain words in the UI language ("tomorrow at 9:00", «غدًا الساعة 9:00»), with
 * Latin digits in both languages like the rest of the app (BRAND.md §4).
 */
import {
  ROUTINE_INTERVAL_MAX_MINUTES,
  ROUTINE_INTERVAL_MIN_MINUTES,
  type RoutineSchedule,
} from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { translate, type Locale, type MessageKey } from '../i18n';
import { latinDigits } from '../bots/draft';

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

/** An IANA zone this runtime knows. */
export function isTimeZone(value: string): boolean {
  if (value === '' || value.length > 64 || !/^[A-Za-z0-9_+\-/]+$/.test(value)) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** The computer's own time zone (main's default for a routine). */
export function systemTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

/** Zones for the Advanced picker: the runtime's list, or the Gulf zones and UTC where it has none. */
export function timeZoneChoices(current: string): string[] {
  let all: string[];
  try {
    const supported = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf;
    all = supported ? supported('timeZone') : [];
  } catch {
    all = [];
  }
  if (all.length === 0) all = ['Asia/Riyadh', 'Asia/Dubai', 'Asia/Kuwait', 'Asia/Qatar', 'Asia/Bahrain', 'Asia/Muscat', 'Africa/Cairo', 'Europe/London', 'UTC'];
  const set = new Set(all);
  for (const zone of [current, systemTimeZone()]) if (zone && !set.has(zone)) set.add(zone);
  return [...set].sort();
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

export const isIntervalMinutes = (n: number): boolean =>
  Number.isInteger(n) && n >= ROUTINE_INTERVAL_MIN_MINUTES && n <= ROUTINE_INTERVAL_MAX_MINUTES;

// ---------- Plain words ----------

const TAG: Readonly<Record<Locale, string>> = { ar: 'ar-u-nu-latn', en: 'en-GB' };
const WEEKDAY: Record<Locale, Intl.DateTimeFormat> = {
  ar: new Intl.DateTimeFormat(TAG.ar, { weekday: 'long' }),
  en: new Intl.DateTimeFormat(TAG.en, { weekday: 'long' }),
};
const DATE: Record<Locale, Intl.DateTimeFormat> = {
  ar: new Intl.DateTimeFormat(TAG.ar, { day: 'numeric', month: 'long' }),
  en: new Intl.DateTimeFormat(TAG.en, { day: 'numeric', month: 'short' }),
};
const DATE_YEAR: Record<Locale, Intl.DateTimeFormat> = {
  ar: new Intl.DateTimeFormat(TAG.ar, { day: 'numeric', month: 'long', year: 'numeric' }),
  en: new Intl.DateTimeFormat(TAG.en, { day: 'numeric', month: 'short', year: 'numeric' }),
};
const LIST: Record<Locale, Intl.ListFormat> = {
  ar: new Intl.ListFormat('ar', { type: 'conjunction', style: 'long' }),
  en: new Intl.ListFormat('en', { type: 'conjunction', style: 'long' }),
};
const PLURAL: Record<Locale, Intl.PluralRules> = { ar: new Intl.PluralRules('ar'), en: new Intl.PluralRules('en') };

type CountKey = 'routineInMinutes' | 'routineEveryMinutes' | 'routineEveryHours';
const CATEGORY: Readonly<Record<string, 'One' | 'Two' | 'Few' | 'Many' | 'Other'>> = {
  one: 'One',
  two: 'Two',
  few: 'Few',
  many: 'Many',
};

/** "in 5 minutes", «بعد 5 دقائق»: the template for the count's plural form in the UI language. */
export function countWords(locale: Locale, base: CountKey, n: number): string {
  const form = CATEGORY[PLURAL[locale].select(n)] ?? 'Other';
  return fillTemplate(translate(locale, `${base}${form}` as MessageKey), { n: String(n) });
}

/** The time of day on the computer's clock, 24-hour, Latin digits in both languages: 9:00, 19:30. */
export const formatTime = (at: number): string => {
  const d = new Date(at);
  return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
};

const localDay = (at: number) => {
  const d = new Date(at);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
};

/**
 * When a run happens, in plain words and the computer's own clock: "in 12 minutes", "today at
 * 9:00", "tomorrow at 9:00", "Sunday at 9:00", "12 Jan at 9:00".
 */
export function formatWhen(at: number, locale: Locale, now: number): string {
  const ahead = at - now;
  if (ahead >= 0 && ahead < MINUTE) return translate(locale, 'routineWhenNow');
  if (ahead > 0 && ahead < 60 * MINUTE) return countWords(locale, 'routineInMinutes', Math.ceil(ahead / MINUTE));
  const days = Math.round((localDay(at) - localDay(now)) / DAY);
  const time = formatTime(at);
  const t = (key: MessageKey, values: Record<string, string>) => fillTemplate(translate(locale, key), values);
  if (days === 0) return t('routineWhenToday', { time });
  if (days === 1) return t('routineWhenTomorrow', { time });
  if (days === -1) return t('routineWhenYesterday', { time });
  if (days > 1 && days < 7) return t('routineWhenWeekday', { day: WEEKDAY[locale].format(new Date(at)), time });
  const sameYear = new Date(at).getFullYear() === new Date(now).getFullYear();
  return t('routineWhenDate', { date: (sameYear ? DATE : DATE_YEAR)[locale].format(new Date(at)), time });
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

/** The cron that a parsed schedule shows in Advanced, or '' for an interval or a one-shot. */
export const cronOf = (schedule: RoutineSchedule | null): string => (schedule?.kind === 'cron' ? schedule.expr : '');

/** Interval minutes as typed, or null when it is not a whole number from 5 to 44640. */
export function parseMinutes(text: string): number | null {
  const plain = latinDigits(text.trim());
  if (!/^\d{1,5}$/.test(plain)) return null;
  const n = Number(plain);
  return isIntervalMinutes(n) ? n : null;
}
