import { useId, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useLocale, useT, type MessageKey } from '../i18n';
import { USAGE_RANGES, type UsageRange, type UsageSeriesDayView } from './api';
import { useDayCalendar } from './calendar';
import {
  formatCount,
  formatDayCost,
  formatDayLong,
  formatDayShort,
  formatMeasure,
  formatShare,
  formatTrendAxis,
  markEstimate,
  measureOf,
  periodWord,
  trendColumns,
  trendMax,
  trendTakeaway,
  type TrendMeasure,
} from './format';
import { useUsageSeries } from './useUsageSeries';

/** The plot in SVG user units; it stretches to the width of the screen. */
export const TREND_WIDTH = 720;
export const TREND_HEIGHT = 160;
/** Any use at all stands at least this tall, so a small day never reads as an empty one. */
const MIN_BAR = 2;

const MEASURES: readonly { measure: TrendMeasure; label: MessageKey }[] = [
  { measure: 'cost', label: 'usageMetricCost' },
  { measure: 'tokens', label: 'usageMetricTokens' },
  { measure: 'cache', label: 'usageMeasureCache' },
  { measure: 'failures', label: 'usageMeasureFailures' },
];

const MEASURE_WORD: Readonly<Record<TrendMeasure, MessageKey>> = {
  cost: 'usageColCost',
  tokens: 'usageColTokens',
  cache: 'usageColCacheShare',
  failures: 'usageMeasureFailures',
};

interface UsageTrendProps {
  bridge: MajarraBridge;
  range: UsageRange;
  onRange: (range: UsageRange) => void;
}

/**
 * P5-F1: the usage dashboard over 7, 30 or 90 days (usage.series): cost, tokens, the share of
 * input read from the cache, or runs that ended in error, one column a day. Plain SVG, time
 * flowing with the reading direction (right to left in Arabic); the numbers are in a table for
 * screen readers and, a day a row, under the chart.
 */
export function UsageTrend({ bridge, range, onRange }: UsageTrendProps) {
  const t = useT();
  const locale = useLocale();
  const titleId = useId();
  const [measure, setMeasure] = useState<TrendMeasure>('cost');
  const { state, reload } = useUsageSeries(bridge, range);

  return (
    <section className="usage-trend" aria-labelledby={titleId}>
      <div className="usage-chart-head">
        <h3 id={titleId} className="usage-h3">
          {t('usageTrendTitle')}
        </h3>
        <div className="usage-trend-controls">
          <div role="group" aria-label={t('usageRange')} className="usage-metric" data-control="range">
            {USAGE_RANGES.map((r) => (
              <button key={r} type="button" className="usage-metric-btn" aria-pressed={range === r} onClick={() => onRange(r)}>
                {periodWord(r, locale)}
              </button>
            ))}
          </div>
          <div role="group" aria-label={t('usageMetric')} className="usage-metric" data-control="measure">
            {MEASURES.map((m) => (
              <button
                key={m.measure}
                type="button"
                className="usage-metric-btn"
                aria-pressed={measure === m.measure}
                onClick={() => setMeasure(m.measure)}
              >
                {t(m.label)}
              </button>
            ))}
          </div>
        </div>
      </div>

      {state.status === 'loading' && (
        <p role="status" className="sand small">
          {t('usageLoading')}
        </p>
      )}
      {state.status === 'error' && (
        <div className="usage-bots-error">
          <p className="sand small">{t('usageTrendError')}</p>
          <button type="button" className="btn btn-ghost" onClick={reload}>
            {t('usageRetry')}
          </button>
        </div>
      )}
      {state.status === 'ready' && (
        <>
          <TrendChart days={state.days} measure={measure} />
          <DayRows days={state.days} />
        </>
      )}
    </section>
  );
}

function TrendChart({ days, measure }: { days: readonly UsageSeriesDayView[]; measure: TrendMeasure }) {
  const t = useT();
  const locale = useLocale();
  const calendar = useDayCalendar();
  const takeawayId = useId();
  const rtl = locale === 'ar';
  const max = trendMax(days, measure);
  const columns = trendColumns(days.length, TREND_WIDTH, rtl);
  const today = days.at(-1)?.day;
  const period = periodWord(days.length, locale);
  const name = fillTemplate(t('usageTrendTableCaption'), {
    measure: t(MEASURE_WORD[measure]),
    period,
  });
  const first = days[0];
  const last = days.at(-1);
  const dayValue = (d: UsageSeriesDayView) => {
    const formatted = formatMeasure(measureOf(d, measure), measure, locale);
    if (measure !== 'cost') return formatted;
    if (d.runs > 0 && d.uncostedRuns === d.runs) return t('usageNotReported');
    return [markEstimate(formatted, d.costEstimated), d.costEstimated && t('costEstimatedWord')].filter(Boolean).join(' ');
  };

  return (
    <figure className="usage-trend-figure" aria-label={name} aria-describedby={takeawayId} data-measure={measure}>
      <div className="usage-trend-plot">
        <div className="usage-trend-scale" aria-hidden="true">
          <span>
            <bdi dir="ltr">{formatTrendAxis(max, measure, locale)}</bdi>
          </span>
          <span>
            <bdi dir="ltr">{formatTrendAxis(0, measure, locale)}</bdi>
          </span>
        </div>
        <svg
          className="usage-trend-svg"
          viewBox={`0 0 ${TREND_WIDTH} ${TREND_HEIGHT}`}
          preserveAspectRatio="none"
          shapeRendering="crispEdges"
          aria-hidden="true"
          focusable="false"
        >
          <line className="usage-trend-grid" x1={0} y1={0.5} x2={TREND_WIDTH} y2={0.5} />
          <line className="usage-trend-base" x1={0} y1={TREND_HEIGHT - 0.5} x2={TREND_WIDTH} y2={TREND_HEIGHT - 0.5} />
          {days.map((d, i) => {
            const value = measureOf(d, measure);
            const column = columns[i];
            if (value === null || !(value > 0) || !(max > 0) || !column) return null;
            const h = Math.min(TREND_HEIGHT, Math.max(MIN_BAR, (value / max) * TREND_HEIGHT));
            return (
              <rect
                key={d.day}
                className="usage-trend-bar"
                data-day={d.day}
                data-today={d.day === today ? 'true' : undefined}
                data-estimated={measure === 'cost' && d.costEstimated ? 'true' : undefined}
                x={column.x}
                y={TREND_HEIGHT - h}
                width={column.width}
                height={h}
              >
                <title>{`${formatDayLong(d.day, locale, calendar)}: ${dayValue(d)}`}</title>
              </rect>
            );
          })}
        </svg>
      </div>
      {first && last && (
        <div className="usage-trend-axis" aria-hidden="true">
          <span>{formatDayShort(first.day, locale, calendar)}</span>
          <span>{t('kpiToday')}</span>
        </div>
      )}
      <figcaption id={takeawayId} className="usage-takeaway sand small">
        {trendTakeaway(days, measure, locale, calendar)}
      </figcaption>
      {/* The chart's numbers for screen readers (BRAND.md §8), oldest first like the chart. */}
      <table className="sr-only">
        <caption>{name}</caption>
        <thead>
          <tr>
            <th scope="col">{t('usageColDay')}</th>
            <th scope="col">{t(MEASURE_WORD[measure])}</th>
          </tr>
        </thead>
        <tbody>
          {days.map((d) => (
            <tr key={d.day}>
              <th scope="row">{formatDayLong(d.day, locale, calendar)}</th>
              <td>{dayValue(d)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

/** Every day of the range a row, newest first, behind a toggle. */
function DayRows({ days }: { days: readonly UsageSeriesDayView[] }) {
  const t = useT();
  const locale = useLocale();
  const calendar = useDayCalendar();
  const noValue = t('usageNoValueMark');
  return (
    <details className="usage-numbers usage-trend-days">
      <summary>{t('usageShowEachDay')}</summary>
      <div className="usage-table-wrap" role="region" aria-label={t('usageShowEachDay')} tabIndex={0}>
        <table className="usage-table usage-table--days">
          <caption className="sr-only">
            {fillTemplate(t('usageDayTitle'), {
              period: periodWord(days.length, locale),
            })}
          </caption>
          <thead>
            <tr>
              <th scope="col">{t('usageColDay')}</th>
              <th scope="col" className="num">
                {t('usageColRuns')}
              </th>
              <th scope="col" className="num">
                {t('usageColFailed')}
              </th>
              <th scope="col" className="num">
                {t('usageColTokens')}
              </th>
              <th scope="col" className="num">
                {t('usageColCacheShare')}
              </th>
              <th scope="col" className="num">
                {t('usageColCost')}
              </th>
            </tr>
          </thead>
          <tbody>
            {[...days].reverse().map((d) => (
              <tr key={d.day} data-day={d.day}>
                <th scope="row">{formatDayLong(d.day, locale, calendar)}</th>
                <td className="num">{formatCount(d.runs, locale)}</td>
                <td className="num">{formatCount(d.failedRuns, locale)}</td>
                <td className="num">{formatCount(d.tokens, locale)}</td>
                <td className="num" dir="ltr">
                  {d.cacheShare === null ? noValue : formatShare(d.cacheShare)}
                </td>
                <td className="num" dir="ltr">
                  {d.runs > 0 && d.uncostedRuns === d.runs
                    ? t('usageNotReported')
                    : markEstimate(formatDayCost(d.costUsd), d.costEstimated)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
