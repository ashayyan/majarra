/** P5-B2: the once-a-day fair-use notice before a scheduled firing that would pass its cap. */
import { readFileSync } from 'node:fs';
import type { RoutineForecast } from '@majarra/shared';
import { describe, expect, it, vi } from 'vitest';
import { createFairUseNotice, fairUseAlert } from '../src/routine-fair-use.js';
import type { JobAlert } from '../src/job-alerts.js';

const ROUTINE = { id: 'r1', name: 'Morning brief' };
const passing: RoutineForecast = {
  routineId: 'r1',
  runsNext24h: 6,
  runsLeftToday: 3,
  avgCostUsd: 0.4,
  runsAveraged: 10,
  cap: { source: 'routine', capUsd: 2, spentUsd: 1.8 },
  projectedUsd: 3,
  overCap: true,
  passesAtRun: 1,
  onPlan: true,
};

function setup(forecast: RoutineForecast | null = passing, start = new Date(2026, 11, 12, 9, 0)) {
  let now = start;
  const shown: JobAlert[] = [];
  const focus = vi.fn();
  const notice = createFairUseNotice({
    forecast: () => forecast,
    notify: (alert, onClick) => {
      shown.push(alert);
      onClick();
    },
    focus,
    locale: () => 'en',
    now: () => now,
  });
  return {
    notice,
    shown,
    focus,
    later: (hours: number) => {
      now = new Date(now.getTime() + hours * 3_600_000);
    },
  };
}

describe('fair-use notice (P5-B2)', () => {
  it('tells once per routine per day, and again the next day; a click brings the window', () => {
    const s = setup();
    s.notice(ROUTINE, 'schedule');
    s.notice(ROUTINE, 'schedule');
    s.later(4);
    s.notice(ROUTINE, 'catch_up');
    expect(s.shown).toHaveLength(1);
    expect(s.focus).toHaveBeenCalledTimes(1);
    s.notice({ id: 'r2', name: 'Other' }, 'schedule');
    expect(s.shown).toHaveLength(2);
    s.later(24);
    s.notice(ROUTINE, 'schedule');
    expect(s.shown).toHaveLength(3);
  });

  it('says nothing for a firing that stays inside its cap, with no history, no cap, or not scheduled', () => {
    expect(setup({ ...passing, cap: { source: 'routine', capUsd: 2, spentUsd: 1 } }).notice(ROUTINE, 'schedule')).toBe(false);
    expect(setup({ ...passing, avgCostUsd: null }).notice(ROUTINE, 'schedule')).toBe(false);
    expect(setup({ ...passing, cap: null }).notice(ROUTINE, 'schedule')).toBe(false);
    expect(setup(null).notice(ROUTINE, 'schedule')).toBe(false);
    const s = setup();
    expect(s.notice(ROUTINE, 'manual')).toBe(false);
    expect(s.notice(ROUTINE, 'event')).toBe(false);
    expect(s.shown).toEqual([]);
  });

  it('a restart the same day does not tell again: the told day is kept in the store it is given', () => {
    const kept = new Map<string, string>();
    const days = { toldOn: (id: string) => kept.get(id) ?? null, markTold: (id: string, day: string) => void kept.set(id, day) };
    let now = new Date(2026, 11, 12, 9, 0);
    const shown: JobAlert[] = [];
    const open = () =>
      createFairUseNotice({ forecast: () => passing, notify: (alert) => shown.push(alert), focus: () => undefined, locale: () => 'en', now: () => now, days });
    expect(open()(ROUTINE, 'schedule')).toBe(true);
    expect(kept.get('r1')).toBe('2026-12-12');
    // Majarra restarts; the catch-up at start is the same day.
    expect(open()(ROUTINE, 'catch_up')).toBe(false);
    now = new Date(2026, 11, 13, 0, 5);
    expect(open()(ROUTINE, 'catch_up')).toBe(true);
    expect(shown).toHaveLength(2);
  });

  it('a failing told-day store still tells (once, from memory) and never throws', () => {
    const shown: JobAlert[] = [];
    const notice = createFairUseNotice({
      forecast: () => passing,
      notify: (alert) => shown.push(alert),
      focus: () => undefined,
      locale: () => 'en',
      days: {
        toldOn: () => {
          throw new Error('store closed');
        },
        markTold: () => {
          throw new Error('store closed');
        },
      },
    });
    expect(notice(ROUTINE, 'schedule')).toBe(true);
    expect(notice(ROUTINE, 'schedule')).toBe(false);
    expect(shown).toHaveLength(1);
  });

  it('a failing forecast never throws', () => {
    const notice = createFairUseNotice({
      forecast: () => {
        throw new Error('store closed');
      },
      notify: () => undefined,
      focus: () => undefined,
      locale: () => 'en',
    });
    expect(notice(ROUTINE, 'schedule')).toBe(false);
  });

  it('words in both languages: the cap or the bot budget, and the plan note on a subscription', () => {
    expect(fairUseAlert(ROUTINE.name, passing, 'en')).toEqual({
      title: 'Morning brief will likely stop at its cap today',
      body:
        "At its recent cost per run it will likely reach its $2.00 daily cap today and stop. It runs now as usual; the cap protects your spending. On a subscription, your plan's usage window is the real limit.",
    });
    const bot = fairUseAlert(ROUTINE.name, { ...passing, cap: { source: 'bot', capUsd: 1, spentUsd: 0.9 }, onPlan: false }, 'ar');
    expect(bot.title).toBe('قد تتوقف «Morning brief» عند حدّها اليوم');
    expect(bot.body).toBe('بحسب تكلفة تشغيلها مؤخرًا، يُرجَّح أن يبلغ البوت حدّه اليومي $1.00 اليوم فتتوقف. تعمل الآن كالمعتاد، والحد يحمي إنفاقك.');
  });

  it('main wires the notice before the scheduler starts, so a catch-up at start is told too', () => {
    const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
    const made = main.indexOf('createFairUseNotice({');
    expect(made).toBeGreaterThan(0);
    expect(made).toBeLessThan(main.indexOf('scheduler.start();'));
    expect(main).toContain('new FairUseNoticeDays(');
  });
});
