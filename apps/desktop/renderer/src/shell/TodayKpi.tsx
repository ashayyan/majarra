import { useId } from 'react';
import { useT } from '../i18n';
import { BUDGET_CELLS, budgetUse, fillTemplate, formatTokens, formatUsd, type TodayUsage } from '../galaxy/model';

/**
 * Today's tokens and cost in Jersey 10 at 24 px (the secondary size: never smaller, BRAND.md §4),
 * and the daily cap as a pixel bar that turns ember near the cap (UX.md §1.2).
 */
export function TodayKpi({ today }: { today: TodayUsage }) {
  const t = useT();
  const labelId = useId();
  return (
    <div role="group" aria-labelledby={labelId} className="kpi-today">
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
        <data className="num-pixel num-pixel--secondary" dir="ltr" value={String(today.costUsd)}>
          {formatUsd(today.costUsd)}
        </data>
      </div>
      <BudgetBar today={today} />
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
