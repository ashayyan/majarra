import { useEffect, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { formatCost } from '../chat/replyMeta';
import { fillTemplate, formatUsd } from '../galaxy/model';
import { useLocale, useT, type Locale, type MessageKey } from '../i18n';
import { pluralKey, type PluralKeys } from '../i18n/plural';
import { fetchRoutineForecast, type RoutineForecastView } from './api';

/** The same counted phrase as the usage line's ("6 runs", "٦ تشغيلات"). */
const RUNS: PluralKeys = {
  one: 'runCostRunsOne',
  two: 'runCostRunsTwo',
  few: 'runCostRunsFew',
  many: 'runCostRunsMany',
  other: 'runCostRunsOther',
};

/**
 * P5-B2: the fair-use forecast in one plain line: how often it runs and what a run has cost
 * lately, whether it would pass its cap (or its bot's budget) today and around which run, and, on
 * a subscription CLI, that the dollars are the vendor's estimate while the plan's usage window is
 * the real limit. With no runs yet (or a new routine) it says there is no estimate.
 */
export function forecastText(forecast: RoutineForecastView | null, t: (key: MessageKey) => string, locale: Locale): string {
  if (forecast === null || forecast.avgCostUsd === null) return t('routineForecastNone');
  const cost = formatCost(forecast.avgCostUsd);
  const perDay = forecast.runsNext24h;
  const parts = [
    perDay === null || perDay === 0
      ? fillTemplate(t('routineForecastEach'), { cost })
      : fillTemplate(t('routineForecastDaily'), { cost, runs: fillTemplate(t(pluralKey(locale, perDay, RUNS)), { count: String(perDay) }) }),
  ];
  if (forecast.overCap && forecast.cap !== null && forecast.passesAtRun !== null) {
    const bot = forecast.cap.source === 'bot';
    const cap = formatUsd(forecast.cap.capUsd);
    if (forecast.passesAtRun === 1) parts.push(fillTemplate(t(bot ? 'routineForecastPassNextBot' : 'routineForecastPassNext'), { cap }));
    else parts.push(fillTemplate(t(bot ? 'routineForecastPassAtBot' : 'routineForecastPassAt'), { cap, n: String(forecast.passesAtRun) }));
  }
  if (forecast.onPlan) parts.push(t('routineForecastPlan'));
  return parts.join(' ');
}

/** The line under the routine's cap. Nothing while it loads or when main has no usable answer. */
export function RoutineForecastLine({ bridge, routineId, id }: { bridge: MajarraBridge; routineId: string | null; id?: string }) {
  const t = useT();
  const locale = useLocale();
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
  if (forecast === undefined) return null;
  return (
    <p id={id} className="field-hint routine-forecast" data-testid="routine-forecast">
      {forecastText(forecast, t, locale)}
    </p>
  );
}
