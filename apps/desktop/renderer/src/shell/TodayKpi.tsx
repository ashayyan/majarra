import { useId } from 'react';
import { useT } from '../i18n';
import { PixelIcon } from '../sprites';
import { BUDGET_CELLS, budgetUse, fillTemplate, formatTokens, formatUsd, type TodayUsage } from '../galaxy/model';
import { markEstimate } from '../usage/format';

/**
 * Today's tokens and cost in Jersey 10 at 24 px (the secondary size: never smaller, BRAND.md §4),
 * and the daily cap as a pixel bar that turns ember near the cap (UX.md §1.2).
 */
export function TodayKpi({ today, onOpen, open = false }: { today: TodayUsage; onOpen?: () => void; open?: boolean }) {
  const t = useT();
  const labelId = useId();
  return (
    <div role="group" aria-labelledby={labelId} className="kpi-today" data-opens={onOpen ? 'usage' : undefined}>
      <span id={labelId} className="kpi-today-label">
        {t('kpiToday')}
      </span>
      <div className="kpi-stat">
        <span className="kpi-stat-label">{t('kpiTokens')}</span>
        <data className="num-pixel num-pixel--secondary" dir="ltr" value={String(today.tokens)}>
          {formatTokens(today.tokens)}
        </data>
      </div>
      <div className="kpi-stat">
        <span className="kpi-stat-label">{t('kpiCost')}</span>
        {/* P3-B11: a total with estimates in it is marked, never shown as the exact bill. */}
        <data
          className="num-pixel num-pixel--secondary"
          dir="ltr"
          value={String(today.costUsd)}
          title={today.costEstimated ? t('usageTodayEstimated') : undefined}
          data-cost-estimated={today.costEstimated ? 'true' : undefined}
        >
          {markEstimate(formatUsd(today.costUsd), today.costEstimated === true)}
        </data>
        {today.costEstimated && <span className="sr-only">{t('usageTodayEstimated')}</span>}
      </div>
      <BudgetBar today={today} />
      {/* P1-F3: the whole tile opens the usage screen; the button's hit area covers the tile (CSS). */}
      {onOpen && (
        <button
          type="button"
          className="kpi-open"
          aria-label={t('usageOpen')}
          title={t('usageOpen')}
          aria-current={open ? 'page' : undefined}
          onClick={onOpen}
        >
          <PixelIcon name="chevron" scale={2} className="kpi-open-mark" />
        </button>
      )}
    </div>
  );
}

function BudgetBar({ today }: { today: TodayUsage }) {
  const t = useT();
  const use = budgetUse(today);
  if (!use || today.capUsd === null) {
    return <span className="budget budget--none">{t('budgetNone')}</span>;
  }
  const values = { percent: String(use.percent), cap: formatUsd(today.capUsd) };
  const said = fillTemplate(t(use.nearCap ? 'budgetNear' : 'budgetUsed'), values);
  return (
    <div className="budget">
      <div
        role="meter"
        className="budget-bar"
        aria-label={t('budgetLabel')}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={use.percent}
        aria-valuetext={said}
        data-near-cap={use.nearCap ? 'true' : undefined}
      >
        {Array.from({ length: BUDGET_CELLS }, (_, i) => (
          <span key={i} className="budget-cell" data-cell={i < use.cells ? 'on' : 'off'} />
        ))}
      </div>
      <span className="budget-caption" aria-hidden="true">
        {said}
      </span>
    </div>
  );
}
