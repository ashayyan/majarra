/**
 * P5-F4: a routine's schedule in words, in the renderer. Main is the only judge of a schedule:
 * routine.parseSchedule and routine.previewSchedule answer the echo and the next times, and the
 * editor shows those. What is left here is time zones, plain words for a time ("tomorrow at 9:00",
 * «غدًا الساعة 9:00») and the typed-number check for an interval.
 *
 * Times are told with Latin digits in both languages like the rest of the app (BRAND.md §4).
 */
import { ROUTINE_INTERVAL_MAX_MINUTES, ROUTINE_INTERVAL_MIN_MINUTES, type EventSource, type RoutineSchedule } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { translate, type Locale, type MessageKey } from '../i18n';
import { latinDigits } from '../bots/draft';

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

/** P12-S6: each event source in words. */
export const EVENT_SOURCE_TEXT: Readonly<Record<EventSource, MessageKey>> = {
  webhook: 'routineEventWebhook',
  github: 'routineEventGithub',
  slack: 'routineEventSlack',
  teams: 'routineEventTeams',
  linear: 'routineEventLinear',
  sentry: 'routineEventSentry',
  pagerduty: 'routineEventPagerduty',
  gmail: 'routineEventGmail',
};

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
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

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

/** The cron that a parsed schedule shows in Advanced, or '' for an interval or a one-shot. */
export const cronOf = (schedule: RoutineSchedule | null): string => (schedule?.kind === 'cron' ? schedule.expr : '');

/** Interval minutes as typed, or null when it is not a whole number from 5 to 44640. */
export function parseMinutes(text: string): number | null {
  const plain = latinDigits(text.trim());
  if (!/^\d{1,5}$/.test(plain)) return null;
  const n = Number(plain);
  return isIntervalMinutes(n) ? n : null;
}
