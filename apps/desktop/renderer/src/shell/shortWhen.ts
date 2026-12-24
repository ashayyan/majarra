import { APP_LANG, type MessageKey } from '../i18n';
import { fillTemplate } from '../galaxy/model';
import { formatTime } from '../routines/schedule';

const WEEKDAY = new Intl.DateTimeFormat(APP_LANG, { weekday: 'short' });
const DATE = new Intl.DateTimeFormat(APP_LANG, { day: 'numeric', month: 'short' });
const DAY = 86_400_000;

/** When a chat last moved, short enough for the end of a row: the time today, then the day, then the date. */
export function shortWhen(iso: string, now: number): string {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return '';
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  if (at >= midnight) return formatTime(at);
  return (at > midnight - 6 * DAY ? WEEKDAY : DATE).format(new Date(at));
}

/** How long something has been going on: now, 4m, 2h. */
export function sinceWords(since: number, now: number, t: (key: MessageKey) => string): string {
  const minutes = Math.floor((now - since) / 60_000);
  if (minutes < 1) return t('sideNow');
  return minutes < 60 ? fillTemplate(t('sideMinutes'), { n: String(minutes) }) : fillTemplate(t('sideHours'), { n: String(Math.floor(minutes / 60)) });
}
