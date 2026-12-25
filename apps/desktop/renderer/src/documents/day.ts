const DAY = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' });
const LOCAL = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium' });

/** "2026-12-08" as "8 Dec 2026"; a moment as the day it was here. Anything else is shown as it came. */
export function formatDay(value: string): string {
  const day = value.length === 10;
  const at = Date.parse(day ? `${value}T00:00:00Z` : value);
  if (!Number.isFinite(at)) return value;
  return (day ? DAY : LOCAL).format(at);
}
