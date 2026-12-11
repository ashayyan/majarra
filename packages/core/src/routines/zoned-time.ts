/**
 * P5-B1: wall-clock time in an IANA zone, from the runtime's Intl data (no dependency). A wall
 * time maps to one instant, two (an hour the clocks repeat when they fall back), or none (an hour
 * they skip when they spring forward; resolveWallTime then answers the instant right after the
 * jump, the wall time moved forward by the gap).
 */

export interface WallTime {
  readonly year: number;
  /** 1-12 */
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
}

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timezone: string): Intl.DateTimeFormat {
  let f = formatters.get(timezone);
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
    formatters.set(timezone, f);
  }
  return f;
}

/** The wall time of an instant (ms since the epoch) in a zone, to the minute (plus seconds). */
export function wallTimeOf(at: number, timezone: string): WallTime & { readonly second: number } {
  const parts: Record<string, number> = {};
  for (const p of formatter(timezone).formatToParts(new Date(at))) {
    if (p.type !== 'literal') parts[p.type] = Number(p.value);
  }
  return {
    year: parts['year'] ?? 1970,
    month: parts['month'] ?? 1,
    day: parts['day'] ?? 1,
    hour: (parts['hour'] ?? 0) % 24,
    minute: parts['minute'] ?? 0,
    second: parts['second'] ?? 0,
  };
}

/** The zone's offset from UTC at an instant, in minutes (Riyadh: 180). */
export function offsetMinutes(at: number, timezone: string): number {
  const w = wallTimeOf(at, timezone);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  return Math.round((asUtc - Math.floor(at / 1000) * 1000) / MINUTE);
}

const sameWall = (a: WallTime, b: WallTime): boolean =>
  a.year === b.year && a.month === b.month && a.day === b.day && a.hour === b.hour && a.minute === b.minute;

/**
 * Every instant showing this wall time in the zone, earliest first: one; two in a repeated hour;
 * in a skipped hour, the one instant the wall time lands on when moved forward by the gap.
 */
export function resolveWallTime(wall: WallTime, timezone: string): number[] {
  const t = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute);
  const before = offsetMinutes(t - DAY, timezone);
  const offsets = new Set([before, offsetMinutes(t, timezone), offsetMinutes(t + DAY, timezone)]);
  const out = new Set<number>();
  for (const o of offsets) {
    const instant = t - o * MINUTE;
    if (sameWall(wallTimeOf(instant, timezone), wall)) out.add(instant);
  }
  if (out.size === 0) out.add(t - before * MINUTE);
  return [...out].sort((a, b) => a - b);
}

/** The computer's own time zone, as the runtime reports it; UTC when it reports none. */
export function systemTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}
