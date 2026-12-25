import { APP_LANG, type MessageKey } from '../i18n';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const AGO = new Intl.RelativeTimeFormat(APP_LANG, { numeric: 'auto' });
const DATE = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

/** "just now", "2 minutes ago", "yesterday", then the date after a week. */
export function ageWords(iso: string, now: number, t: (key: MessageKey) => string): string {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return '';
  const past = Math.max(0, now - at);
  if (past < MINUTE) return t('boardJustNow');
  if (past < HOUR) return AGO.format(-Math.floor(past / MINUTE), 'minute');
  if (past < DAY) return AGO.format(-Math.floor(past / HOUR), 'hour');
  if (past < 7 * DAY) return AGO.format(-Math.floor(past / DAY), 'day');
  return DATE.format(at);
}
