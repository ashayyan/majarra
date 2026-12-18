import { useId } from 'react';
import { useT } from '../i18n';
import { budgetUse, fillTemplate, formatUsd, type TodayUsage } from '../galaxy/model';
import { useCountUp } from '../motion/useCountUp';
import { markEstimate } from '../usage/format';

/**
 * Today's cost as one quiet chip in the title bar (DESIGN.md F3). Tokens and the cap's bar live on
 * the usage screen; the chip turns ember near the daily cap and says how much of it is used.
 */
export function TodayKpi({
  today,
  runningAgents = 0,
  waitingAgents = 0,
  onOpen,
  open = false,
}: {
  today: TodayUsage;
  runningAgents?: number;
  waitingAgents?: number;
  onOpen?: () => void;
  open?: boolean;
}) {
  const t = useT();
  const labelId = useId();
  const use = budgetUse(today);
  // STYLE.md §5: the figure rolls to a new total; the data value is always the real one.
  const rolling = useCountUp(today.costUsd);
  const cap =
    use && today.capUsd !== null
      ? fillTemplate(t(use.nearCap ? 'budgetNear' : 'budgetUsed'), { percent: String(use.percent), cap: formatUsd(today.capUsd) })
      : null;
  return (
    <div className="topbar-readout">
      <span className="kpi-activity" aria-live="polite" aria-atomic="true">
        {runningAgents > 0 && (
          <span className="kpi-signal" data-signal="running" title={t('kpiAgentsRunning')}>
            <span className="kpi-signal-label">{t('kpiAgentsRunning')}: </span>
            <bdi>{runningAgents}</bdi>
          </span>
        )}
        {waitingAgents > 0 && (
          <span className="kpi-signal" data-signal="waiting" title={t('kpiAgentsWaiting')}>
            <span className="kpi-signal-label">{t('kpiAgentsWaiting')}: </span>
            <bdi>{waitingAgents}</bdi>
          </span>
        )}
      </span>
      <div
        role="group"
        aria-labelledby={labelId}
        className="kpi-today"
        data-opens={onOpen ? 'usage' : undefined}
        data-near-cap={use?.nearCap ? 'true' : undefined}
      >
        <span id={labelId} className="kpi-today-label">
          {t('kpiToday')}
        </span>
        {/* P3-B11: a total with estimates in it is marked, never shown as the exact bill. */}
        <data
          className="kpi-cost"
          dir="ltr"
          value={String(today.costUsd)}
          title={today.costEstimated ? t('usageTodayEstimated') : undefined}
          data-cost-estimated={today.costEstimated ? 'true' : undefined}
        >
          {markEstimate(formatUsd(rolling), today.costEstimated === true)}
        </data>
        {today.costEstimated && <span className="sr-only">{t('usageTodayEstimated')}</span>}
        {cap !== null && <span className="kpi-cap">{cap}</span>}
        {/* P1-F3: the whole chip opens the usage screen; the button's hit area covers it (CSS). */}
        {onOpen && (
          <button
            type="button"
            className="kpi-open"
            aria-label={t('usageOpen')}
            title={t('usageOpen')}
            aria-current={open ? 'page' : undefined}
            onClick={onOpen}
          />
        )}
      </div>
    </div>
  );
}
