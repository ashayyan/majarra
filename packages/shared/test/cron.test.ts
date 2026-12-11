import { describe, expect, it } from 'vitest';
import { isCronExpression, parseCron } from '../src/cron.js';

/** P5-B1: the 5-field cron grammar routines use (minute hour day-of-month month day-of-week). */
const range = (a: number, b: number, step = 1): number[] => {
  const out: number[] = [];
  for (let i = a; i <= b; i += step) out.push(i);
  return out;
};

describe('parseCron (P5-B1)', () => {
  it('reads plain values, wildcards, ranges, steps and lists', () => {
    expect(parseCron('0 9 * * *')).toEqual({
      minutes: [0],
      hours: [9],
      days: range(1, 31),
      months: range(1, 12),
      weekdays: range(0, 6),
      anyDay: true,
      anyWeekday: true,
    });
    const c = parseCron('*/15 8-18/2 1,15 */3 1-5');
    expect(c?.minutes).toEqual([0, 15, 30, 45]);
    expect(c?.hours).toEqual([8, 10, 12, 14, 16, 18]);
    expect(c?.days).toEqual([1, 15]);
    expect(c?.months).toEqual([1, 4, 7, 10]);
    expect(c?.weekdays).toEqual([1, 2, 3, 4, 5]);
    expect(c?.anyDay).toBe(false);
    expect(c?.anyWeekday).toBe(false);
  });

  it('takes 7 as Sunday, names for months and weekdays, and folds duplicates', () => {
    expect(parseCron('0 0 * * 7')?.weekdays).toEqual([0]);
    expect(parseCron('0 0 * * 5-7')?.weekdays).toEqual([0, 5, 6]);
    expect(parseCron('0 0 * jan,DEC sun-thu')).toMatchObject({ months: [1, 12], weekdays: [0, 1, 2, 3, 4] });
    expect(parseCron('0,0,0 0 * * *')?.minutes).toEqual([0]);
    expect(parseCron('  30   8  *  *  1 ')?.minutes).toEqual([30]);
    expect(parseCron('5/20 * * * *')?.minutes).toEqual([5, 25, 45]);
  });

  it.each([
    '',
    '* * * *',
    '* * * * * *',
    '60 * * * *',
    '* 24 * * *',
    '* * 0 * *',
    '* * 32 * *',
    '* * * 13 *',
    '* * * * 8',
    '5-1 * * * *',
    '*/0 * * * *',
    '*/x * * * *',
    '1-2-3 * * * *',
    ', * * * *',
    '-1 * * * *',
    '1.5 * * * *',
    '@daily',
    '* * * * mon-',
    '0 9 * * * ; rm -rf /',
    '0 9 31 2 *',
  ])('refuses %j', (expr) => {
    expect(parseCron(expr)).toBeNull();
    expect(isCronExpression(expr)).toBe(false);
  });

  it('refuses expressions longer than 100 characters', () => {
    expect(isCronExpression(`0 9 * * ${'1,'.repeat(60)}1`)).toBe(false);
  });
});
