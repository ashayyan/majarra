import { useCallback, useId, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { formatRate } from '../chat/speed';
import { fillTemplate } from '../galaxy/model';
import { translate, useT, type MessageKey } from '../i18n';
import { pluralKey } from '../i18n/plural';
import { LineIcon } from '../icons/LineIcon';
import { DayChart, type ChartDay } from './DayChart';
import {
  fetchRecentRuns,
  fetchUsageSeries,
  RECONCILIATIONS,
  USAGE_RANGES,
  type Reconciliation,
  type UsageRange,
  type UsageRunView,
  type UsageSeriesDayView,
} from './api';
import { useDayCalendar } from './calendar';
import { payerOf } from './engineKinds';
import {
  formatCount,
  formatDayLong,
  formatMeasure,
  formatRunCost,
  formatRunTime,
  formatShare,
  formatTrendAxis,
  markEstimate,
  measureOf,
  periodWord,
  planUnitsText,
  runsOnDay,
  runSpeed,
  trendMax,
  trendTakeaway,
  type TrendMeasure,
} from './format';
import { useLedger, type Ledger } from './useLedger';

/** Each measure keeps its own colour, so switching never repaints one as another. */
const MEASURES: readonly { measure: TrendMeasure; label: MessageKey; color: number }[] = [
  { measure: 'tokens', label: 'usageMetricTokens', color: 1 },
  { measure: 'cache', label: 'usageMeasureCache', color: 3 },
  { measure: 'failures', label: 'usageMeasureFailures', color: 4 },
];

const MEASURE_WORD: Readonly<Record<TrendMeasure, MessageKey>> = {
  tokens: 'usageColTokens',
  cache: 'usageColCacheShare',
  failures: 'usageMeasureFailures',
};

interface ActivityBlockProps {
  bridge: MajarraBridge;
  range: UsageRange;
  onRange: (range: UsageRange) => void;
  /** The runs of the most recent chats, read once for the whole screen. */
  runs: Ledger<readonly UsageRunView[]>;
}

/**
 * What the bots did, day by day: tokens, the share read from the cache, or failed runs, and under
 * the chart the runs of the day picked in it. No money here; that is the API keys' section.
 */
export function ActivityBlock({ bridge, range, onRange, runs }: ActivityBlockProps) {
  const t = useT();
  const [measure, setMeasure] = useState<TrendMeasure>('tokens');
  const [picked, setPicked] = useState<string | null>(null);
  const read = useCallback((b: MajarraBridge) => fetchUsageSeries(b, range), [range]);
  const { state, reload } = useLedger(bridge, read);
  const days = state.status === 'ready' ? state.value : [];
  // Main sends the days oldest first, today last: its clock decides which day is today.
  const at = days.findIndex((d) => d.day === picked);
  const index = at < 0 ? days.length - 1 : at;
  const day = days[index];

  return (
    <div className="usage-activity">
      <div className="usage-controls">
        <div role="group" aria-label={t('usageRange')} className="chip-row">
          {USAGE_RANGES.map((r) => (
            <button key={r} type="button" className="chip" aria-pressed={range === r} onClick={() => onRange(r)}>
              {periodWord(r)}
            </button>
          ))}
        </div>
        <div role="group" aria-label={t('usageMetric')} className="chip-row">
          {MEASURES.map((m) => (
            <button key={m.measure} type="button" className="chip" aria-pressed={measure === m.measure} onClick={() => setMeasure(m.measure)}>
              {t(m.label)}
            </button>
          ))}
        </div>
      </div>

      {state.status === 'loading' && (
        <p role="status" className="usage-part-line">
          {t('usageLoading')}
        </p>
      )}
      {state.status === 'error' && (
        <div className="usage-retry" role="alert">
          <p>{t('usageError')}</p>
          <button type="button" className="btn" onClick={reload}>
            {t('usageRetry')}
          </button>
        </div>
      )}
      {day && (
        <>
          <ActivityChart days={days} measure={measure} selected={day.day} onSelect={setPicked} />
          <DayRuns
            day={day}
            runs={runs.state.status === 'ready' ? runsOnDay(runs.state.value, day.day) : null}
            failed={runs.state.status === 'error'}
            onRetry={runs.reload}
            onStep={(step) => setPicked(days[index + step]?.day ?? null)}
            first={index === 0}
            last={index === days.length - 1}
          />
        </>
      )}
    </div>
  );
}

export const readRuns = (bridge: MajarraBridge) => fetchRecentRuns(bridge);

function ActivityChart({
  days,
  measure,
  selected,
  onSelect,
}: {
  days: readonly UsageSeriesDayView[];
  measure: TrendMeasure;
  selected: string;
  onSelect: (day: string) => void;
}) {
  const t = useT();
  const calendar = useDayCalendar();
  const color = MEASURES.find((m) => m.measure === measure)?.color ?? 1;
  const period = periodWord(days.length);
  const title = fillTemplate(t('usageTrendTableCaption'), { measure: t(MEASURE_WORD[measure]), period });
  const chart = days.map((d): ChartDay => {
    const value = measureOf(d, measure);
    return {
      day: d.day,
      name: formatDayLong(d.day, calendar),
      parts: value === null ? [] : [{ key: measure, value, color }],
      facts: [
        { key: 'tokens', label: t('usageColTokens'), value: formatCount(d.tokens) },
        { key: 'runs', label: t('usageColRuns'), value: formatCount(d.runs) },
        ...(d.failedRuns > 0 ? [{ key: 'failed', label: t('usageColFailed'), value: formatCount(d.failedRuns) }] : []),
        ...(d.cacheShare === null ? [] : [{ key: 'cache', label: t('usageColCacheShare'), value: formatShare(d.cacheShare) }]),
      ],
    };
  });
  return (
    <DayChart
      title={title}
      days={chart}
      max={trendMax(days, measure)}
      axis={(v) => formatTrendAxis(v, measure)}
      takeaway={trendTakeaway(days, measure, calendar)}
      selected={selected}
      onSelect={onSelect}
    >
      <details className="usage-more">
        <summary>{t('usageShowEachDay')}</summary>
        <div className="usage-table-wrap" role="region" aria-label={t('usageShowEachDay')} tabIndex={0}>
          <table className="usage-table">
            <caption className="sr-only">{fillTemplate(t('usageDayTitle'), { period })}</caption>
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
              </tr>
            </thead>
            <tbody>
              {[...days].reverse().map((d) => (
                <tr key={d.day} data-day={d.day}>
                  <th scope="row">{formatDayLong(d.day, calendar)}</th>
                  <td className="num">{formatCount(d.runs)}</td>
                  <td className="num">{formatCount(d.failedRuns)}</td>
                  <td className="num">{formatCount(d.tokens)}</td>
                  <td className="num">{formatMeasure(d.cacheShare, 'cache')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </DayChart>
  );
}

/* ---------- The picked day's runs ---------- */

const CHECK_WORD: Readonly<Record<Reconciliation, MessageKey>> = {
  match: 'usageCheckMatch',
  mismatch: 'usageCheckMismatch',
  result_only: 'usageCheckResultOnly',
  otel_only: 'usageCheckOtelOnly',
};

const CHECK_HINT: Readonly<Record<Reconciliation, MessageKey>> = {
  match: 'usageCheckMatchHint',
  mismatch: 'usageCheckMismatchHint',
  result_only: 'usageCheckResultOnlyHint',
  otel_only: 'usageCheckOtelOnlyHint',
};

interface DayRunsProps {
  day: UsageSeriesDayView;
  /** Null while they load. */
  runs: readonly UsageRunView[] | null;
  failed: boolean;
  onRetry: () => void;
  onStep: (step: 1 | -1) => void;
  first: boolean;
  last: boolean;
}

/** The picked day in one line: "82,778 tokens in 3 runs, 62% read from the cache, 1 failed." */
function daySum(day: UsageSeriesDayView): string {
  const parts = [
    fillTemplate(translate(pluralKey(day.runs, { one: 'usageDaySumOne', other: 'usageDaySum' })), { tokens: formatCount(day.tokens), runs: formatCount(day.runs) }),
    ...(day.cacheShare === null ? [] : [fillTemplate(translate('usageDayCache'), { share: formatShare(day.cacheShare) })]),
    ...(day.failedRuns > 0 ? [fillTemplate(translate('usageDayFailed'), { n: formatCount(day.failedRuns) })] : []),
  ];
  return `${parts.join(', ')}.`;
}

function DayRuns({ day, runs, failed, onRetry, onStep, first, last }: DayRunsProps) {
  const t = useT();
  const calendar = useDayCalendar();
  const titleId = useId();
  const name = formatDayLong(day.day, calendar);
  return (
    <section className="usage-runs" aria-labelledby={titleId}>
      <div className="usage-runs-head">
        <h4 id={titleId}>{fillTemplate(t('usageRunsTitle'), { day: name })}</h4>
        <span className="usage-runs-step">
          <button type="button" className="btn btn-quiet btn-icon" aria-label={t('usageDayBefore')} title={t('usageDayBefore')} disabled={first} onClick={() => onStep(-1)}>
            <LineIcon name="chevron" className="usage-back-mark" />
          </button>
          <button type="button" className="btn btn-quiet btn-icon" aria-label={t('usageDayAfter')} title={t('usageDayAfter')} disabled={last} onClick={() => onStep(1)}>
            <LineIcon name="chevron" />
          </button>
        </span>
      </div>
      {day.runs > 0 && <p className="usage-part-line">{daySum(day)}</p>}
      {failed ? (
        <div className="usage-retry" role="alert">
          <p>{t('usageRunsError')}</p>
          <button type="button" className="btn" onClick={onRetry}>
            {t('usageRetry')}
          </button>
        </div>
      ) : runs === null ? (
        <p role="status" className="usage-part-line">
          {t('usageLoading')}
        </p>
      ) : runs.length === 0 ? (
        <p className="usage-part-line">{fillTemplate(t(day.runs > 0 ? 'usageRunsOlder' : 'usageRunsNone'), { day: name })}</p>
      ) : (
        <>
          <RunsTable name={fillTemplate(t('usageRunsTitle'), { day: name })} runs={runs} />
          <CheckLegend />
        </>
      )}
    </section>
  );
}

function RunsTable({ name, runs }: { name: string; runs: readonly UsageRunView[] }) {
  const t = useT();
  return (
    // A region with a name and a tab stop, so a keyboard can scroll a wide table sideways.
    <div className="usage-table-wrap" role="region" aria-label={t('usageTableRegion')} tabIndex={0}>
      <table className="usage-table usage-table--runs">
        <caption className="sr-only">{name}</caption>
        <thead>
          <tr>
            <th scope="col">{t('usageColTime')}</th>
            <th scope="col">{t('usageColThread')}</th>
            <th scope="col">{t('usageColModel')}</th>
            <th scope="col" className="num">
              {t('usageColInput')}
            </th>
            <th scope="col" className="num">
              {t('usageColOutput')}
            </th>
            <th scope="col" className="num">
              {t('usageColCache')}
            </th>
            <th scope="col" className="num">
              {t('usageColPaid')}
            </th>
          </tr>
        </thead>
        <tbody>
          {runs.map((run) => (
            <RunRow key={run.runId} run={run} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function RunRow({ run }: { run: UsageRunView }) {
  const t = useT();
  const speed = runSpeed(run);
  return (
    <tr data-run={run.runId}>
      <td className="usage-time">
        <time dateTime={run.startedAt}>{formatRunTime(run.startedAt)}</time>
      </td>
      <th scope="row" className="usage-thread">
        <span className="usage-thread-title" title={run.threadTitle}>
          <bdi>{run.threadTitle}</bdi>
        </span>
        {(run.botName !== null || run.purpose === 'background') && (
          <span className="usage-thread-meta">
            {run.botName !== null && <bdi>{run.botName}</bdi>}
            {run.purpose === 'background' && <span>{t('usageBackgroundRun')}</span>}
          </span>
        )}
      </th>
      <td className="usage-model">
        <span className="usage-model-name" title={run.model ?? undefined}>
          {run.model ?? t('usageNotReported')}
        </span>
        <CheckBadge check={run.reconciliation} />
      </td>
      <td className="num">{formatCount(run.inputTokens)}</td>
      <td className="num">
        {formatCount(run.outputTokens)}
        {/* P11-F4: the run's speed under its output, so the table stays as wide as it was. */}
        {speed !== null && (
          <span className="usage-sub usage-run-speed" title={t('usageSpeedHint')}>
            {fillTemplate(t('chipSpeed'), { n: formatRate(speed) })}
          </span>
        )}
      </td>
      <td className="num">
        {fillTemplate(t('usageCacheRead'), { n: formatCount(run.cacheReadTokens) })}
        <span className="usage-sub">{fillTemplate(t('usageCacheWritten'), { n: formatCount(run.cacheWriteTokens) })}</span>
      </td>
      <PaidCell run={run} />
    </tr>
  );
}

/** Who pays: a key's run shows its cost, a plan's run says so, and a model on this PC is free. */
function PaidCell({ run }: { run: UsageRunView }) {
  const t = useT();
  const payer = payerOf(run.engine);
  const units = run.planUnits.length > 0 ? planUnitsText(run.planUnits) : null;
  if (payer !== 'key') {
    return (
      <td className="num usage-paid" data-payer={payer}>
        {t(payer === 'plan' ? 'usagePaidPlan' : 'usagePaidLocal')}
        {units !== null && <span className="usage-sub">{units}</span>}
      </td>
    );
  }
  const estimated = run.costStatus === 'estimated';
  // P3-B11: unknown shows as not reported, never $0; an estimate carries its mark.
  const cost = run.costStatus === 'unknown' ? null : markEstimate(formatRunCost(run.costUsd) ?? '', estimated);
  return (
    <td className="num usage-paid" data-payer="key" data-cost-status={run.costStatus} title={estimated ? t('costEstimatedHint') : undefined}>
      {cost ?? t('usageNotReported')}
      {estimated && <span className="sr-only"> {t('costEstimatedWord')}</span>}
      {cost === null && run.listPriceUsd !== null && (
        <span className="usage-sub" data-list-price title={t('usageListPriceHint')}>
          {fillTemplate(t('usageRunListPrice'), { cost: formatRunCost(run.listPriceUsd) ?? '' })}
        </span>
      )}
      {units !== null && <span className="usage-sub">{units}</span>}
    </td>
  );
}

function CheckBadge({ check }: { check: Reconciliation }) {
  const t = useT();
  return (
    <span className="usage-check" data-check={check} title={t(CHECK_HINT[check])}>
      {t(CHECK_WORD[check])}
    </span>
  );
}

/** What the four cross-check words mean: the badge's tooltip is not enough on its own. */
function CheckLegend() {
  const t = useT();
  return (
    <details className="usage-more usage-legend">
      <summary>{t('usageLegendTitle')}</summary>
      <p className="usage-part-line">{t('usageLegendIntro')}</p>
      <dl>
        {RECONCILIATIONS.map((check) => (
          <div key={check}>
            <dt>
              <CheckBadge check={check} />
            </dt>
            <dd>{t(CHECK_HINT[check])}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}
