import { useEffect, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { formatCost } from '../chat/replyMeta';
import { fillTemplate, formatUsd } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { pluralKey, type PluralKeys } from '../i18n/plural';
import { fetchRoutineForecast, type RoutineForecastView } from './api';

/** The same counted phrase as the usage line's ("6 runs"). */
const RUNS: PluralKeys = { one: 'runCostRunsOne', other: 'runCostRunsOther' };

/**
 * P5-B2: the fair-use forecast in one plain line: how often it runs and what a run has cost
 * lately, whether it would pass its cap (or its bot's budget) today and around which run, and, on
 * a subscription, that the runs count toward the plan's own limits, with no price. With no runs yet
 * (or a new routine) on a key it says there is no estimate; what costs nothing says nothing.
 */
export function forecastText(forecast: RoutineForecastView | null, t: (key: MessageKey) => string, money = true): string | null {
  const perDay = forecast?.runsNext24h ?? 0;
  const runs = perDay > 0 ? fillTemplate(t(pluralKey(perDay, RUNS)), { count: String(perDay) }) : null;
  const parts: string[] = [];
  if (forecast?.onPlan) {
    if (runs !== null) parts.push(fillTemplate(t('routineForecastDailyPlan'), { runs }));
    parts.push(t('routineForecastPlan'));
  } else if (!forecast || forecast.avgCostUsd === null) {
    return money ? t('routineForecastNone') : null;
  } else {
    const cost = formatCost(forecast.avgCostUsd);
    parts.push(fillTemplate(t(runs === null ? 'routineForecastEach' : 'routineForecastDaily'), { cost, runs: runs ?? '' }));
  }
  if (forecast?.overCap && forecast.cap !== null && forecast.passesAtRun !== null) {
    const bot = forecast.cap.source === 'bot';
    const cap = formatUsd(forecast.cap.capUsd);
    if (forecast.passesAtRun === 1) parts.push(fillTemplate(t(bot ? 'routineForecastPassNextBot' : 'routineForecastPassNext'), { cap }));
    else parts.push(fillTemplate(t(bot ? 'routineForecastPassAtBot' : 'routineForecastPassAt'), { cap, n: String(forecast.passesAtRun) }));
  }
  return parts.join(' ');
}

/** The line itself. Nothing while it loads, or when there is nothing to say. `money`: a bot it wakes runs on a key. */
export function RoutineForecastLine({ bridge, routineId, money }: { bridge: MajarraBridge; routineId: string | null; money: boolean }) {
  const t = useT();
  const [forecast, setForecast] = useState<RoutineForecastView | null | undefined>(routineId === null ? null : undefined);
  useEffect(() => {
    if (routineId === null) return;
    let live = true;
    void fetchRoutineForecast(bridge, routineId).then((answer) => {
      if (live && answer.ok) setForecast(answer.value);
    });
    return () => {
      live = false;
    };
  }, [bridge, routineId]);
  const text = forecast === undefined ? null : forecastText(forecast, t, money);
  if (text === null) return null;
  return (
    <p className="field-hint routine-forecast" data-testid="routine-forecast">
      {text}
    </p>
  );
}
