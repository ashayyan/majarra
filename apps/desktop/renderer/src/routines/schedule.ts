/**
 * P5-F4: a routine's schedule in words, in the renderer. Main is the only judge of a schedule:
 * routine.parseSchedule and routine.previewSchedule answer the echo and the next times, and the
 * editor shows those. What is left here is time zones, plain words for a time ("tomorrow at 9:00")
 * and the typed-number check for an interval.
 */
import { ROUTINE_INTERVAL_MAX_MINUTES, ROUTINE_INTERVAL_MIN_MINUTES, type EventSource, type RoutineSchedule } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { translate, type MessageKey } from '../i18n';
import { clockTime, clockWords } from '../i18n/clock';
import { pluralKey } from '../i18n/plural';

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

const TAG = 'en-GB';
const WEEKDAY = new Intl.DateTimeFormat(TAG, { weekday: 'long' });
const DATE = new Intl.DateTimeFormat(TAG, { day: 'numeric', month: 'short' });
const DATE_YEAR = new Intl.DateTimeFormat(TAG, { day: 'numeric', month: 'short', year: 'numeric' });
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

type CountKey = 'routineInMinutes' | 'routineEveryMinutes' | 'routineEveryHours';

/** "in 1 minute", "in 5 minutes": the count's phrase, in the form that agrees with it. */
export function countWords(base: CountKey, n: number): string {
  return fillTemplate(translate(pluralKey(n, { one: `${base}One`, other: `${base}Other` })), { n: String(n) });
}

/** The time of day on the computer's clock, as the whole app writes it: 9:00, or 9:00 AM. */
export const formatTime = (at: number): string => clockTime(at);

const localDay = (at: number) => {
  const d = new Date(at);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
};

/**
 * When a run happens, in plain words and the computer's own clock: "in 12 minutes", "today at
 * 9:00", "tomorrow at 9:00", "Sunday at 9:00", "12 Jan at 9:00".
 */
export function formatWhen(at: number, now: number): string {
  const ahead = at - now;
  if (ahead >= 0 && ahead < MINUTE) return translate('routineWhenNow');
  if (ahead > 0 && ahead < 60 * MINUTE) return countWords('routineInMinutes', Math.ceil(ahead / MINUTE));
  const days = Math.round((localDay(at) - localDay(now)) / DAY);
  const time = formatTime(at);
  const t = (key: MessageKey, values: Record<string, string>) => fillTemplate(translate(key), values);
  if (days === 0) return t('routineWhenToday', { time });
  if (days === 1) return t('routineWhenTomorrow', { time });
  if (days === -1) return t('routineWhenYesterday', { time });
  if (days > 1 && days < 7) return t('routineWhenWeekday', { day: WEEKDAY.format(new Date(at)), time });
  const sameYear = new Date(at).getFullYear() === new Date(now).getFullYear();
  return t('routineWhenDate', { date: (sameYear ? DATE : DATE_YEAR).format(new Date(at)), time });
}

/** A zone's place as a person says it: "Riyadh", "New York", "UTC". */
export const placeOf = (zone: string): string => (zone.split('/').at(-1) ?? zone).replaceAll('_', ' ');

/**
 * The same moment on the clock of the routine's own zone, "9:00 in Riyadh", or null where that
 * clock shows what this computer's does. The day is said too when it is another one there.
 */
export function formatThere(at: number, zone: string): string | null {
  if (!isTimeZone(zone)) return null;
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(at);
  const n = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value);
  const here = new Date(at);
  const sameDay = n('day') === here.getDate();
  if (sameDay && n('hour') === here.getHours() && n('minute') === here.getMinutes()) return null;
  const time = clockWords(n('hour'), n('minute'));
  const day = WEEKDAY.format(new Date(n('year'), n('month') - 1, n('day')));
  const when = sameDay ? time : fillTemplate(translate('routineWhenWeekday'), { day, time });
  return fillTemplate(translate('routineWhenThere'), { when, place: placeOf(zone) });
}

/** The day a run falls on, as a heading: "Today", "Tomorrow", "Sunday", "Thursday 31 Dec". A time just past counts as today. */
export function formatDay(at: number, now: number): string {
  const days = Math.round((localDay(at) - localDay(now)) / DAY);
  if (days <= 0) return translate('routineDayToday');
  if (days === 1) return translate('routineDayTomorrow');
  const day = new Date(at);
  return days < 7 ? WEEKDAY.format(day) : `${WEEKDAY.format(day)} ${DATE.format(day)}`;
}

/** The cron that a parsed schedule shows in Advanced, or '' for an interval or a one-shot. */
export const cronOf = (schedule: RoutineSchedule | null): string => (schedule?.kind === 'cron' ? schedule.expr : '');

/** Interval minutes as typed, or null when it is not a whole number from 5 to 44640. */
export function parseMinutes(text: string): number | null {
  const plain = text.trim();
  if (!/^\d{1,5}$/.test(plain)) return null;
  const n = Number(plain);
  return isIntervalMinutes(n) ? n : null;
}
