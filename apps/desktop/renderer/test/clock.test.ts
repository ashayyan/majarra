import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { clockOf, clockTime, clockWords, dayAndClock, systemHourCycle, withClock } from '../src/i18n/clock';

const src = join(import.meta.dirname, '../src');

describe('one way to write a time', () => {
  it('is written by this file alone: no screen formats a time of day of its own', () => {
    const own = readdirSync(src, { recursive: true, encoding: 'utf8' })
      .filter((f) => /\.tsx?$/.test(f) && !/^(mock[\\/]|mockBridge|i18n[\\/]clock)/.test(f))
      .filter((f) => /timeStyle|toLocaleTimeString|hour: '2-digit'/.test(readFileSync(join(src, f), 'utf8')));
    expect(own).toEqual([]);
  });

  it('writes a time that came as text, alone or after its day', () => {
    const iso = new Date(2026, 11, 11, 16, 30).toISOString();
    expect(clockOf(iso, 'h12')).toBe('4:30 PM');
    expect(clockOf('soon')).toBe('');
    expect(dayAndClock(iso, 'h23')).toBe('11 Dec 2026, 16:30');
    expect(dayAndClock('soon')).toBe('soon');
  });

  it('follows the hour cycle of the computer, with English digits and words', () => {
    expect(systemHourCycle('en-US')).toBe('h12');
    expect(systemHourCycle('en-GB')).toBe('h23');
    expect(systemHourCycle('ar-SA')).toBe('h12');
    expect(clockWords(19, 5, 'h12')).toBe('7:05 PM');
    expect(clockWords(0, 0, 'h12')).toBe('12:00 AM');
    expect(clockWords(12, 0, 'h12')).toBe('12:00 PM');
    expect(clockWords(19, 5, 'h23')).toBe('19:05');
    expect(clockWords(9, 0, 'h23')).toBe('9:00');
    expect(clockTime(new Date(2026, 11, 11, 16, 30).getTime(), 'h23')).toBe('16:30');
  });

  it("writes main's sentence with the same clock and leaves the rest of it alone", () => {
    const said = 'Every workday (Sunday to Thursday) at 7:00 PM';
    expect(withClock(said, 'h12')).toBe(said);
    expect(withClock(said, 'h23')).toBe('Every workday (Sunday to Thursday) at 19:00');
    expect(withClock('Every day at 12:15 AM', 'h23')).toBe('Every day at 0:15');
    expect(withClock('Every day at 12:15 PM', 'h23')).toBe('Every day at 12:15');
    expect(withClock('On the cron schedule "0 9 * * *"', 'h23')).toBe('On the cron schedule "0 9 * * *"');
  });
});
