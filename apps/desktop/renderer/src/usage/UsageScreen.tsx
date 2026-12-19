import { Fragment, useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import type { MajarraBridge } from '../bridge';
import { budgetUse, BUDGET_CELLS, fillTemplate, formatTokens, formatUsd, type TodayUsage } from '../galaxy/model';
import { useLocale, useT, type MessageKey } from '../i18n';
import { Dunes, PixelIcon, Starfield, Suhail, motionStyle, useReducedMotion } from '../sprites';
import { GroupTabs } from '../states/GroupTabs';
import { Skeleton } from '../states/Skeleton';
import { SuhailNote } from '../states/SuhailNote';
import { RECONCILIATIONS, USAGE_RANGE_DEFAULT, USAGE_THREADS, type Reconciliation, type UsageDayView, type UsageRange, type UsageRunView } from './api';
import { CalendarContext, useCalendarSetting, useDayCalendar } from './calendar';
import { UsageTrend } from './UsageTrend';
import {
  barHeights,
  chartTakeaway,
  enginePlanUnitsLines,
  formatCount,
  formatDayCost,
  formatDayLong,
  formatDayNumber,
  formatMetric,
  formatRunCost,
  formatRunTime,
  markEstimate,
  metricOf,
  planUnitsText,
  runsOnDay,
  runSpeed,
  type UsageMetric,
} from './format';
import { useUsage } from './useUsage';
import { BotUsage } from './BotUsage';
import { PlansBlock } from './PlansBlock';
import { PlanValueBlock } from './PlanValueBlock';
import { TokenSavingsBlock } from './TokenSavingsBlock';
import { formatRate } from '../chat/speed';

/** Plot height in CSS px: 40 art pixels. */
export const PLOT_PX = 160;

interface UsageScreenProps {
  bridge: MajarraBridge;
  /** Today's live totals, the same numbers the header shows. */
  today: TodayUsage;
  /** Back to the conversation (the button, or Esc anywhere in the screen). */
  onClose: () => void;
  /** Turns a run's threadId into a jump to that real conversation; undefined when the thread is
      gone (archived, older than the kept list), so the title never renders as a dead link. */
  resolveThread?: (threadId: string) => (() => void) | undefined;
}

/**
 * Usage screen v1 (P1-F3, docs/UX.md §3 "Usage", BRAND.md §8): today in Jersey 10, the daily cap
 * meter, the last 14 days as pixel bars with the picked day in gold, and that day's runs as a
 * table with the ledger's cross-check for each. Numbers come from the usage ledger (P1-B5) and
 * refresh on every usage.updated push.
 */
export function UsageScreen({ bridge, today, onClose, resolveThread }: UsageScreenProps) {
  const t = useT();
  const titleId = useId();
  const { state, reload } = useUsage(bridge);
  const [calendar, setCalendar] = useCalendarSetting();
  const heading = useRef<HTMLHeadingElement>(null);
  // Opened from the header or the palette: start reading at the screen's title.
  useEffect(() => heading.current?.focus(), []);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && !e.defaultPrevented) {
      e.preventDefault();
      onClose();
    }
  };

  return (
    <CalendarContext.Provider value={calendar}>
      <section className="usage" aria-labelledby={titleId} onKeyDown={onKeyDown}>
        <header className="usage-head">
          <div className="usage-head-words">
            <h2 id={titleId} className="usage-title" ref={heading} tabIndex={-1}>
              {t('usageTitle')}
            </h2>
            <p className="sand small">{t('usageIntro')}</p>
          </div>
          <div className="usage-head-actions">
            {/* P5-F1: dates in the Umm al-Qura calendar, kept on this device like the theme. */}
            <button
              type="button"
              className="usage-metric-btn usage-hijri"
              aria-pressed={calendar === 'hijri'}
              title={t('usageHijriHint')}
              onClick={() => setCalendar(calendar === 'hijri' ? 'gregory' : 'hijri')}
            >
              {t('usageHijri')}
            </button>
            <button type="button" className="btn btn-ghost usage-back" onClick={onClose} aria-keyshortcuts="Escape">
              <PixelIcon name="chevron" scale={2} className="usage-back-mark" />
              {t('usageBack')}
            </button>
          </div>
        </header>

        {state.status === 'loading' && (
          <div className="usage-loading">
            <p role="status" className="sand small">
              {t('usageLoading')}
            </p>
            <Skeleton variant="list" />
          </div>
        )}

        {state.status === 'error' && (
          <SuhailNote
            action={
              <button type="button" className="btn btn-ghost" onClick={reload}>
                {t('usageRetry')}
              </button>
            }
          >
            <p className="suhail-note-text">{t('usageError')}</p>
          </SuhailNote>
        )}

        {state.status === 'ready' &&
          (isEmpty(state.days, state.runs) ? (
            <UsageEmpty />
          ) : (
            <UsageReady days={state.days} runs={state.runs} today={today} bridge={bridge} {...(resolveThread ? { resolveThread } : {})} />
          ))}
      </section>
    </CalendarContext.Provider>
  );
}

export const USAGE_GROUPS = ['day', 'trend', 'plans'] as const;
export type UsageGroup = (typeof USAGE_GROUPS)[number];

const GROUP_NAME: Readonly<Record<UsageGroup, MessageKey>> = {
  day: 'usageGroupDay',
  trend: 'usageGroupTrend',
  plans: 'usageGroupPlans',
};

const isEmpty = (days: readonly UsageDayView[], runs: readonly UsageRunView[]) =>
  runs.length === 0 && days.every((d) => d.runs === 0 && d.tokens === 0);

function UsageReady({
  days,
  runs,
  today,
  bridge,
  resolveThread,
}: {
  days: readonly UsageDayView[];
  runs: readonly UsageRunView[];
  today: TodayUsage;
  bridge: MajarraBridge;
  resolveThread?: (threadId: string) => (() => void) | undefined;
}) {
  // Main sends the days oldest first, today last: its clock decides which day is today.
  const todayDay = days.at(-1)?.day ?? '';
  const [selected, setSelected] = useState(todayDay);
  const [metric, setMetric] = useState<UsageMetric>('cost');
  const [range, setRange] = useState<UsageRange>(USAGE_RANGE_DEFAULT);
  const todayRow = days.at(-1);
  const picked = days.some((d) => d.day === selected) ? selected : todayDay;

  const t = useT();
  const runsId = useId();
  const runsRef = useRef<HTMLDivElement>(null);
  // The receipt's link moves focus into the runs block itself — a plain anchor would
  // fight the screen's own scrolling and leave the hash stale.
  const seeRuns = () => {
    runsRef.current?.scrollIntoView({ block: 'start' });
    runsRef.current?.focus({ preventScroll: true });
  };
  const pickedView = days.find((d) => d.day === picked);
  // Tidy-up: today stays on top; the rest is three groups, one shown at a time, so the screen is not eight sections long.
  const panels: Readonly<Record<UsageGroup, ReactNode>> = {
    day: (
      <>
        {/* The chart and the picked day's receipt read as one inspection plane on wide screens. */}
        <div className="usage-explorer">
          <DayBars
            days={days}
            todayDay={todayDay}
            selected={picked}
            onSelect={setSelected}
            metric={metric}
            onMetric={setMetric}
          />
          {pickedView && <DayReceipt view={pickedView} runs={runsOnDay(runs, picked)} onSeeRuns={seeRuns} />}
        </div>
        {/* key={picked}: narrowing the runs by bot resets when the day changes. */}
        <RunsTable
          key={picked}
          day={picked}
          runs={runsOnDay(runs, picked)}
          listId={runsId}
          rootRef={runsRef}
          {...(resolveThread ? { resolveThread } : {})}
        />
        <CheckLegend />
      </>
    ),
    trend: (
      <>
        {/* P5-F1: the range drives the trend and the split by bot under it. */}
        <UsageTrend bridge={bridge} range={range} onRange={setRange} />
        <BotUsage bridge={bridge} days={range} />
      </>
    ),
    plans: (
      <>
        {/* Limit headroom: what each plan's tool last reported (P3-B12). */}
        <PlansBlock bridge={bridge} />
        {/* Plan value: this month's plan usage at the API list prices, per account and model. */}
        <PlanValueBlock bridge={bridge} />
        {/* P9-F1: one small switch group, off by default, next to the plans it would spare. */}
        <TokenSavingsBlock bridge={bridge} />
      </>
    ),
  };
  return (
    <>
      <TodayPanel today={today} todayRow={todayRow} />
      <GroupTabs groups={USAGE_GROUPS} names={GROUP_NAME} label={t('usageGroups')} panels={panels} />
    </>
  );
}

/* ---------- Today ---------- */

function TodayPanel({ today, todayRow }: { today: TodayUsage; todayRow: UsageDayView | undefined }) {
  const t = useT();
  const locale = useLocale();
  const labelId = useId();
  const background = todayRow?.backgroundCostUsd ?? 0;
  return (
    <div role="group" aria-labelledby={labelId} className="usage-today">
      <h3 id={labelId} className="sr-only">
        {t('kpiToday')}
      </h3>
      <div className="usage-stat usage-stat--main">
        <span className="usage-stat-label">{t('usageTodayCost')}</span>
        <data
          className="num-display num-display--main"
          dir="ltr"
          value={String(today.costUsd)}
          data-cost-estimated={today.costEstimated ? 'true' : undefined}
        >
          {markEstimate(formatUsd(today.costUsd), today.costEstimated === true)}
        </data>
      </div>
      <div className="usage-stat">
        <span className="usage-stat-label">{t('usageTodayTokens')}</span>
        <data className="num-display num-display--secondary" dir="ltr" value={String(today.tokens)}>
          {formatTokens(today.tokens)}
        </data>
      </div>
      <div className="usage-stat">
        <span className="usage-stat-label">{t('usageTodayRuns')}</span>
        <data className="num-display num-display--secondary" dir="ltr" value={String(todayRow?.runs ?? 0)}>
          {formatCount(todayRow?.runs ?? 0, locale)}
        </data>
      </div>
      <CapMeter today={today} />
      {background > 0 && (
        <p className="usage-today-note sand small">
          {fillTemplate(t('usageBackground'), { cost: formatDayCost(background) })}
        </p>
      )}
      {today.costEstimated && <p className="usage-today-note sand small">{t('usageTodayEstimated')}</p>}
      {(today.uncostedRuns ?? 0) > 0 && (
        <p className="usage-today-note sand small" data-uncosted={today.uncostedRuns}>
          {fillTemplate(t('usageUncosted'), { n: formatCount(today.uncostedRuns ?? 0, locale) })}
        </p>
      )}
      {today.listPriceUsd !== undefined && (today.listPricedRuns ?? 0) > 0 && (
        <p className="usage-today-note sand small" data-list-price>
          {fillTemplate(t('usageListPrice'), {
            n: formatCount(today.listPricedRuns ?? 0, locale),
            cost: formatDayCost(today.listPriceUsd),
          })}
        </p>
      )}
      {today.planUnits && today.planUnits.length > 0 && (
        <div className="usage-today-note sand small" data-plan-units>
          <span>{t('usagePlanUnitsTitle')}</span>
          <ul className="usage-plan-units">
            {enginePlanUnitsLines(today.planUnits, locale).map((line) => (
              <li key={line}>
                <bdi>{line}</bdi>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** The daily cap as a row of pixel cells, ember near the cap, with the share in words. */
function CapMeter({ today }: { today: TodayUsage }) {
  const t = useT();
  const use = budgetUse(today);
  if (!use || today.capUsd === null) {
    return (
      <div className="usage-cap usage-cap--none">
        <span className="usage-stat-label">{t('budgetLabel')}</span>
        <p className="sand small">{t('usageCapNone')}</p>
      </div>
    );
  }
  const said = fillTemplate(t(use.nearCap ? 'budgetNear' : 'budgetUsed'), {
    percent: String(use.percent),
    cap: formatUsd(today.capUsd),
  });
  // A plain-words balance: "left today" only when the number is exact — no estimate, no
  // uncosted runs quietly inflating the remainder. At or over the cap says so outright.
  const left = today.capUsd - today.costUsd;
  const balance =
    left <= 0
      ? t('usageAtLimit')
      : !today.costEstimated && (today.uncostedRuns ?? 0) === 0
        ? fillTemplate(t('usageRemaining'), { amount: formatDayCost(left) })
        : null;
  return (
    <div className="usage-cap">
      <span className="usage-stat-label">{t('budgetLabel')}</span>
      <div
        role="meter"
        className="usage-cap-bar"
        aria-label={t('budgetLabel')}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={use.percent}
        aria-valuetext={said}
        data-near-cap={use.nearCap ? 'true' : undefined}
      >
        {Array.from({ length: BUDGET_CELLS }, (_, i) => (
          <span key={i} className="usage-cap-cell" data-cell={i < use.cells ? 'on' : 'off'} />
        ))}
      </div>
      <span className="usage-cap-caption" aria-hidden="true">
        {said}
      </span>
      {balance !== null && <strong className="usage-balance">{balance}</strong>}
    </div>
  );
}

/* ---------- Day bars ---------- */

interface DayBarsProps {
  days: readonly UsageDayView[];
  todayDay: string;
  selected: string;
  onSelect: (day: string) => void;
  metric: UsageMetric;
  onMetric: (metric: UsageMetric) => void;
}

const METRICS: readonly { metric: UsageMetric; label: MessageKey }[] = [
  { metric: 'cost', label: 'usageMetricCost' },
  { metric: 'tokens', label: 'usageMetricTokens' },
];

function DayBars({ days, todayDay, selected, onSelect, metric, onMetric }: DayBarsProps) {
  const t = useT();
  const locale = useLocale();
  const calendar = useDayCalendar();
  const titleId = useId();
  const takeawayId = useId();
  const still = useReducedMotion();
  const { max, heights } = barHeights(
    days.map((d) => metricOf(d, metric)),
    PLOT_PX,
  );
  const takeaway = chartTakeaway(days, metric, locale, todayDay, calendar);
  const last = days.length - 1;

  return (
    <figure className="usage-chart" aria-labelledby={titleId} aria-describedby={takeawayId}>
      <div className="usage-chart-head">
        <h3 id={titleId} className="usage-h3">
          {fillTemplate(t('usageDaysTitle'), { days: String(days.length) })}
        </h3>
        <div role="group" aria-label={t('usageMetric')} className="usage-metric">
          {METRICS.map((m) => (
            <button
              key={m.metric}
              type="button"
              className="usage-metric-btn"
              aria-pressed={metric === m.metric}
              onClick={() => onMetric(m.metric)}
            >
              {t(m.label)}
            </button>
          ))}
        </div>
      </div>

      <div className="usage-plot" data-motion={still ? 'still' : 'step'} style={{ '--plot': `${PLOT_PX}px` } as CSSProperties}>
        <div className="usage-grid" aria-hidden="true">
          <span className="usage-grid-label">
            <bdi dir="ltr">{formatMetric(max, metric)}</bdi>
          </span>
          <span className="usage-grid-label usage-grid-label--zero">
            <bdi dir="ltr">{formatMetric(0, metric)}</bdi>
          </span>
        </div>
        <ol className="usage-bars">
          {days.map((d, i) => {
            const on = d.day === selected;
            const label = fillTemplate(t('usageBarLabel'), {
              day: formatDayLong(d.day, locale, calendar),
              cost: formatDayCost(d.costUsd),
              tokens: formatCount(d.tokens, locale),
              runs: formatCount(d.runs, locale),
            });
            const edge = i < 2 ? 'start' : i > last - 2 ? 'end' : undefined;
            return (
              <li key={d.day} className="usage-col">
                <button
                  type="button"
                  className="usage-bar-btn"
                  aria-pressed={on}
                  aria-label={label}
                  data-today={d.day === todayDay ? 'true' : undefined}
                  onClick={() => onSelect(d.day)}
                >
                  <span className="usage-bar-slot" aria-hidden="true" style={{ '--h': `${heights[i] ?? 0}px` } as CSSProperties}>
                    {on && (
                      <span className="usage-bar-star">
                        <Suhail scale={1} reducedMotion={still} />
                      </span>
                    )}
                    {(heights[i] ?? 0) > 0 ? (
                      <span className="usage-bar" style={motionStyle(still)} />
                    ) : (
                      <span className="usage-bar-none" />
                    )}
                    <span className="usage-tip" data-edge={edge}>
                      <span className="usage-tip-day">{formatDayLong(d.day, locale, calendar)}</span>
                      <span className="usage-tip-row">
                        <span>{t('usageColCost')}</span>
                        <span dir="ltr">{formatDayCost(d.costUsd)}</span>
                      </span>
                      <span className="usage-tip-row">
                        <span>{t('usageColTokens')}</span>
                        <span dir="ltr">{formatCount(d.tokens, locale)}</span>
                      </span>
                      <span className="usage-tip-row">
                        <span>{t('usageColRuns')}</span>
                        <span dir="ltr">{formatCount(d.runs, locale)}</span>
                      </span>
                    </span>
                  </span>
                  <span className="usage-bar-day" aria-hidden="true">
                    {formatDayNumber(d.day, calendar)}
                  </span>
                </button>
                {d.day === todayDay && (
                  <span className="usage-bar-today" aria-hidden="true">
                    {t('kpiToday')}
                  </span>
                )}
              </li>
            );
          })}
        </ol>
      </div>

      <figcaption id={takeawayId} className="usage-takeaway sand small">
        {takeaway}
      </figcaption>

      <details className="usage-numbers">
        <summary>{t('usageShowNumbers')}</summary>
        <DaysTable days={days} />
      </details>
    </figure>
  );
}

/** The chart's numbers as a table (BRAND.md §8: every chart has one). Newest day first. */
function DaysTable({ days }: { days: readonly UsageDayView[] }) {
  const t = useT();
  const locale = useLocale();
  const calendar = useDayCalendar();
  return (
    <table className="usage-table usage-table--days">
      <caption className="sr-only">{fillTemplate(t('usageDaysTitle'), { days: String(days.length) })}</caption>
      <thead>
        <tr>
          <th scope="col">{t('usageColDay')}</th>
          <th scope="col" className="num">
            {t('usageColRuns')}
          </th>
          <th scope="col" className="num">
            {t('usageColTokens')}
          </th>
          <th scope="col" className="num">
            {t('usageColCost')}
          </th>
        </tr>
      </thead>
      <tbody>
        {[...days].reverse().map((d) => (
          <tr key={d.day}>
            <th scope="row">{formatDayLong(d.day, locale, calendar)}</th>
            <td className="num">{formatCount(d.runs, locale)}</td>
            <td className="num">{formatCount(d.tokens, locale)}</td>
            <td className="num" dir="ltr">
              {formatDayCost(d.costUsd)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/* ---------- Picked day ---------- */

/** The selected day's receipt: the exact date, what it spent, and how the runs and tokens add
   up — the honest figures the bars point at, estimate and unpriced marks included. */
function DayReceipt({ view, runs, onSeeRuns }: { view: UsageDayView; runs: readonly UsageRunView[]; onSeeRuns: () => void }) {
  const t = useT();
  const locale = useLocale();
  const calendar = useDayCalendar();
  const estimatedRuns = runs.filter((r) => r.costStatus === 'estimated').length;
  return (
    <section className="usage-receipt" aria-label={t('usageReceiptLabel')}>
      <h4 className="usage-receipt-day">{formatDayLong(view.day, locale, calendar)}</h4>
      <dl className="usage-receipt-nums">
        <div className="usage-receipt-cell usage-receipt-cell--cost">
          <dt>{t('usageColCost')}</dt>
          <dd dir="ltr" data-cost-estimated={view.costEstimated || undefined}>
            {markEstimate(formatDayCost(view.costUsd), view.costEstimated)}
          </dd>
        </div>
        <div className="usage-receipt-cell">
          <dt>{t('usageColRuns')}</dt>
          <dd>{formatCount(view.runs, locale)}</dd>
        </div>
        {/* Full counts, not abbreviations: the receipt is where the exact figure lives. */}
        <div className="usage-receipt-cell">
          <dt>{t('usageColTokens')}</dt>
          <dd dir="ltr">{formatCount(view.tokens, locale)}</dd>
        </div>
        <div className="usage-receipt-cell">
          <dt>{t('usageColInput')}</dt>
          <dd dir="ltr">{formatCount(view.inputTokens, locale)}</dd>
        </div>
        <div className="usage-receipt-cell">
          <dt>{t('usageColCacheRead')}</dt>
          <dd dir="ltr">{formatCount(view.cacheReadTokens, locale)}</dd>
        </div>
      </dl>
      <p className="usage-receipt-note sand small">
        {view.costEstimated && <span>{t('usageReceiptEstimated')}</span>}
        {view.uncostedRuns > 0 && <span>{fillTemplate(t('usageReceiptUncosted'), { n: formatCount(view.uncostedRuns, locale) })}</span>}
        {estimatedRuns > 0 && !view.costEstimated && <span>{t('usageReceiptEstimated')}</span>}
        <button type="button" className="usage-receipt-link" onClick={onSeeRuns}>
          {t('usageReceiptSeeRuns')}
        </button>
      </p>
    </section>
  );
}

/* ---------- Runs ---------- */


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

function RunsTable({
  day,
  runs,
  listId,
  rootRef,
  resolveThread,
}: {
  day: string;
  runs: readonly UsageRunView[];
  listId: string;
  rootRef?: Ref<HTMLDivElement>;
  resolveThread?: (threadId: string) => (() => void) | undefined;
}) {
  const t = useT();
  const locale = useLocale();
  const calendar = useDayCalendar();
  // Narrow the day by who ran it — the bot's id, not its name: two agents may share a name,
  // and a stale pick clears itself when that bot is gone from the day. Runs with no bot stay
  // in the unfiltered list.
  const [bot, setBot] = useState<string | null>(null);
  const [openRun, setOpenRun] = useState<string | null>(null);
  const dayName = formatDayLong(day, locale, calendar);
  const title = fillTemplate(t('usageRunsTitle'), { day: dayName });
  if (runs.length === 0) {
    return (
      <div className="usage-runs" id={listId} ref={rootRef} tabIndex={-1}>
        <h3 className="usage-h3">{title}</h3>
        <p className="usage-runs-none sand">{fillTemplate(t('usageRunsNone'), { day: dayName })}</p>
      </div>
    );
  }
  const botIds = [...new Set(runs.map((r) => r.botId).filter((id): id is string => id !== null))];
  const baseName = (id: string) => runs.find((r) => r.botId === id)?.botName ?? id;
  // An ordinal only when the same display name belongs to two different bots.
  const nameCounts = new Map<string, number>();
  for (const id of botIds) {
    const n = baseName(id);
    nameCounts.set(n, (nameCounts.get(n) ?? 0) + 1);
  }
  const ordinals = new Map<string, number>();
  const botLabel = (id: string) => {
    const n = baseName(id);
    if ((nameCounts.get(n) ?? 0) <= 1) return n;
    const ord = (ordinals.get(n) ?? 0) + 1;
    ordinals.set(n, ord);
    return `${n} ${formatCount(ord, locale)}`;
  };
  const botChips = botIds.map((id) => ({ id, label: botLabel(id) }));
  const activeBot = bot !== null && botIds.includes(bot) ? bot : null;
  const shown = activeBot === null ? runs : runs.filter((r) => r.botId === activeBot);
  const notReported = (
    <>
      <span aria-hidden="true">{t('usageNoValueMark')}</span>
      <span className="sr-only">{t('usageNotReported')}</span>
    </>
  );
  return (
    <div className="usage-runs" id={listId} ref={rootRef} tabIndex={-1}>
      {/* The ledger is bounded: recent runs from the most recently active conversations,
          never a claim that the day is complete. */}
      <p className="usage-runs-scope sand small">{fillTemplate(t('usageRunsScope'), { n: formatCount(USAGE_THREADS, locale) })}</p>
      {botChips.length > 1 && (
        <div className="usage-filter" role="group" aria-label={t('usageFilterRuns')}>
          <button type="button" className="usage-filter-btn" aria-pressed={activeBot === null} onClick={() => setBot(null)}>
            {t('usageFilterAll')}
          </button>
          {botChips.map((chip) => (
            <button key={chip.id} type="button" className="usage-filter-btn" aria-pressed={activeBot === chip.id} onClick={() => setBot(chip.id)}>
              <bdi>{chip.label}</bdi>
            </button>
          ))}
        </div>
      )}
      {shown.length !== runs.length && (
        <p className="usage-filter-note sand small">
          {fillTemplate(t('usageRunsShown'), { shown: formatCount(shown.length, locale), total: formatCount(runs.length, locale) })}
        </p>
      )}
      {/* A region with a name and a tab stop, so a keyboard can scroll a wide table sideways. */}
      <div className="usage-table-wrap" role="region" aria-label={t('usageTableRegion')} tabIndex={0}>
        <table className="usage-table usage-table--runs">
          <caption className="usage-h3">{title}</caption>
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
                {t('usageColCacheRead')}
              </th>
              <th scope="col" className="num">
                {t('usageColCacheWrite')}
              </th>
              <th scope="col" className="num">
                {t('usageColCost')}
              </th>
              <th scope="col">{t('usageColCheck')}</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((run) => {
              // P3-B11: unknown shows as not reported, never $0; an estimate carries its mark.
              const cost =
                run.costStatus === 'unknown' ? null : markEstimate(formatRunCost(run.costUsd) ?? '', run.costStatus === 'estimated');
              const units = run.planUnits.length > 0 ? planUnitsText(run.planUnits, locale) : null;
              const speed = runSpeed(run);
              const open = resolveThread?.(run.threadId);
              const detail = openRun === run.runId;
              const detailId = `usage-run-detail-${run.runId}`;
              return (
                <Fragment key={run.runId}>
                  <tr data-detail={detail ? 'open' : undefined}>
                    <td className="usage-time">
                      <button
                        type="button"
                        className="usage-run-toggle"
                        aria-expanded={detail}
                        aria-controls={detail ? detailId : undefined}
                        aria-label={fillTemplate(t('usageRunToggleLabel'), {
                          time: formatRunTime(run.startedAt, locale),
                          thread: run.threadTitle,
                        })}
                        title={t('usageRunShow')}
                        onClick={() => setOpenRun(detail ? null : run.runId)}
                      >
                        <time dateTime={run.startedAt}>{formatRunTime(run.startedAt, locale)}</time>
                      </button>
                    </td>
                    <th scope="row" className="usage-thread">
                      {open ? (
                        <button type="button" className="usage-thread-link" title={t('usageOpenThread')} onClick={open}>
                          <bdi>{run.threadTitle}</bdi>
                        </button>
                      ) : (
                        <span className="usage-thread-title" title={run.threadTitle}>
                          <bdi>{run.threadTitle}</bdi>
                        </span>
                      )}
                      {(run.botName !== null || run.purpose === 'background') && (
                        <span className="usage-thread-meta">
                          {run.botName !== null && <bdi>{run.botName}</bdi>}
                          {run.purpose === 'background' && <span>{t('usageBackgroundRun')}</span>}
                        </span>
                      )}
                    </th>
                    <td className="usage-model">
                      {run.model === null ? (
                        notReported
                      ) : (
                        <span className="usage-model-name" dir="ltr" lang="en" title={run.model}>
                          {run.model}
                        </span>
                      )}
                    </td>
                    <td className="num">{formatCount(run.inputTokens, locale)}</td>
                    <td className="num">
                      {formatCount(run.outputTokens, locale)}
                      {/* P11-F4: the run's speed under its output, so the table stays as wide as it was. */}
                      {speed !== null && (
                        <span className="usage-run-speed" title={t('usageSpeedHint')}>
                          <bdi>{fillTemplate(t('chipSpeed'), { n: formatRate(speed) })}</bdi>
                        </span>
                      )}
                    </td>
                    <td className="num">{formatCount(run.cacheReadTokens, locale)}</td>
                    <td className="num">{formatCount(run.cacheWriteTokens, locale)}</td>
                    <td
                      className="num"
                      dir={cost === null ? undefined : 'ltr'}
                      data-cost-status={run.costStatus}
                      title={run.costStatus === 'estimated' ? t('costEstimatedHint') : undefined}
                    >
                      {cost ?? notReported}
                      {cost === null && run.listPriceUsd !== null && (
                        <span className="usage-run-list-price" data-list-price title={t('usageListPriceHint')}>
                          <bdi>{fillTemplate(t('usageRunListPrice'), { cost: formatRunCost(run.listPriceUsd) ?? '' })}</bdi>
                        </span>
                      )}
                      {run.costStatus === 'estimated' && <span className="sr-only"> {t('costEstimatedWord')}</span>}
                      {units !== null && (
                        <span className="usage-run-units">
                          <bdi>{units}</bdi>
                        </span>
                      )}
                    </td>
                    <td>
                      <CheckBadge check={run.reconciliation} />
                    </td>
                  </tr>
                  {detail && (
                    <tr className="usage-run-detail" id={detailId}>
                      <td colSpan={9}>
                        <dl className="usage-run-detail-list">
                          <div>
                            <dt>{t('usageColThread')}</dt>
                            <dd>
                              <bdi>{run.threadTitle}</bdi>
                              {run.botName !== null && (
                                <>
                                  {' · '}
                                  <bdi>{run.botName}</bdi>
                                </>
                              )}
                            </dd>
                          </div>
                          <div>
                            <dt>{t('usageColModel')}</dt>
                            <dd>{run.model === null ? t('usageNotReported') : run.model}</dd>
                          </div>
                          <div>
                            <dt>{t('usageColCost')}</dt>
                            <dd>{cost ?? t('usageNotReported')}</dd>
                          </div>
                          <div>
                            <dt>{t('usageColCheck')}</dt>
                            <dd>{t(CHECK_HINT[run.reconciliation])}</dd>
                          </div>
                          {speed !== null && (
                            <div>
                              <dt>{t('usageColSpeed')}</dt>
                              <dd>{fillTemplate(t('chipSpeed'), { n: formatRate(speed) })}</dd>
                            </div>
                          )}
                        </dl>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function CheckBadge({ check }: { check: Reconciliation }) {
  const t = useT();
  return (
    <span className="usage-check" data-check={check} title={t(CHECK_HINT[check])}>
      <span className="usage-check-mark" aria-hidden="true" />
      {t(CHECK_WORD[check])}
    </span>
  );
}

/** What the four cross-check words mean, in words: the badge's tooltip is not enough on its own. */
function CheckLegend() {
  const t = useT();
  const titleId = useId();
  return (
    <section className="usage-legend" aria-labelledby={titleId}>
      <h3 id={titleId} className="usage-legend-title">
        {t('usageLegendTitle')}
      </h3>
      <p className="sand small">{t('usageLegendIntro')}</p>
      <dl className="usage-legend-list">
        {RECONCILIATIONS.map((check) => (
          <div key={check} className="usage-legend-row">
            <dt>
              <CheckBadge check={check} />
            </dt>
            <dd className="sand small">{t(CHECK_HINT[check])}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/* ---------- Empty ---------- */

/** Nothing counted yet (docs/UX.md §4): Suhail low over the dunes, fourteen empty days, one sentence. */
function UsageEmpty() {
  const t = useT();
  const still = useReducedMotion();
  return (
    <div className="usage-empty">
      <div className="usage-empty-sky" aria-hidden="true">
        <Starfield scale={4} className="usage-empty-stars" />
        <div className="usage-empty-star" style={motionStyle(still)}>
          <Suhail scale={4} />
        </div>
        <Dunes scale={4} className="usage-empty-dunes" />
      </div>
      <div className="usage-empty-words">
        <h3 className="usage-empty-title">{t('usageEmptyTitle')}</h3>
        <p className="sand">{t('usageEmptyHint')}</p>
      </div>
    </div>
  );
}
