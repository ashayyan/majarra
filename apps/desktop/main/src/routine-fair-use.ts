import { firingWouldPassCap, localDay } from '@majarra/core';
import type { RoutineForecast, RoutineTrigger } from '@majarra/shared';
import type { JobAlert } from './job-alerts.js';

/**
 * P5-B2: the fair-use notice. Just before a scheduled (or caught-up) firing is sent, main looks
 * at the routine's forecast; when today's spend plus one average run would pass its cap (or its
 * bot's daily budget), the routine still fires (the cap stop protects the money) but the person
 * is told once that day by a desktop notification through showAlert, so the notification settings
 * and quiet hours apply. One notice per routine per local day, kept in memory.
 */

export interface FairUseNoticeDeps {
  /** The routine's forecast (core RoutineForecaster); null when it is gone. */
  forecast: (routineId: string) => RoutineForecast | null;
  /** Show one desktop notification (showAlert: settings and quiet hours apply). */
  notify: (alert: JobAlert, onClick: () => void) => void;
  /** Bring a Majarra window to the front. */
  focus: () => void;
  now?: () => Date;
  /**
   * Where the told day is kept beyond this process (core FairUseNoticeDays, in app_meta), so a
   * restart the same day does not tell again. Without it, memory only. A failing store is ignored.
   */
  days?: { toldOn: (routineId: string) => string | null; markTold: (routineId: string, day: string) => void };
}

/** The notice's words: the routine's own name, the cap that applies, and the plan note on a subscription. */
export function fairUseAlert(name: string, forecast: RoutineForecast): JobAlert {
  const cap = `$${(forecast.cap?.capUsd ?? 0).toFixed(2)}`;
  const body =
    forecast.cap?.source === 'bot'
      ? `At its recent cost per run its bot will likely reach its ${cap} daily budget today, and the routine will stop. It runs now as usual; the budget protects your spending.`
      : `At its recent cost per run it will likely reach its ${cap} daily cap today and stop. It runs now as usual; the cap protects your spending.`;
  return {
    title: `${name} will likely stop at its cap today`,
    body: forecast.onPlan ? `${body} On a subscription, your plan's usage window is the real limit.` : body,
  };
}

/** Never throws: the store only saves a second notice; memory still holds the day. */
function quietly<T>(read: () => T, fallback: T): T {
  try {
    return read();
  } catch {
    return fallback;
  }
}

/**
 * The scheduler's beforeSend. Returns whether it told the person (tests). Never throws: a failing
 * forecast or notifier must not stop the firing.
 */
export function createFairUseNotice(
  deps: FairUseNoticeDeps,
): (routine: { id: string; name: string }, trigger: RoutineTrigger) => boolean {
  const now = deps.now ?? (() => new Date());
  /** Routine id → the local day it was told. */
  const told = new Map<string, string>();
  return (routine, trigger) => {
    if (trigger !== 'schedule' && trigger !== 'catch_up') return false;
    try {
      const day = localDay(now());
      if (told.get(routine.id) === day) return false;
      if (deps.days && quietly(() => deps.days?.toldOn(routine.id) ?? null, null) === day) {
        told.set(routine.id, day);
        return false;
      }
      const forecast = deps.forecast(routine.id);
      if (forecast === null || !firingWouldPassCap(forecast)) return false;
      told.set(routine.id, day);
      quietly(() => deps.days?.markTold(routine.id, day), undefined);
      deps.notify(fairUseAlert(routine.name, forecast), deps.focus);
      return true;
    } catch {
      return false;
    }
  };
}
