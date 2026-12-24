import type { CSSProperties } from 'react';
import { useT } from '../i18n';
import { engineName } from '../bots/engineNames';
import { fillTemplate } from '../galaxy/model';
import { formatWhen } from '../routines/schedule';
import type { PlanUse } from './planUse';

interface PlanLineProps {
  use: PlanUse | null;
  now: number;
  onOpen: () => void;
  /** The usage screen is on show. */
  current: boolean;
}

/** The sidebar's last line: the plan most in use, how much of it is gone and when it resets. */
export function PlanLine({ use, now, onOpen, current }: PlanLineProps) {
  const t = useT();
  const name = use === null ? '' : use.kind === 'cap' ? t('budgetLabel') : engineName(use.engine);
  const resets =
    use === null ? t('planLineNone')
    : use.kind === 'cap' ? t('planLineMidnight')
    : use.resetsAt === null ? ''
    : fillTemplate(t('planLineResets'), { when: formatWhen(use.resetsAt, now) });
  return (
    <button
      type="button"
      className="plan-line"
      title={t('usageOpen')}
      aria-current={current ? 'page' : undefined}
      data-full={use?.full || undefined}
      onClick={onOpen}
    >
      <svg className="plan-ring" viewBox="0 0 30 30" width={30} height={30} aria-hidden="true" style={{ '--used': (use?.percent ?? 0) / 100 } as CSSProperties}>
        <circle cx="15" cy="15" r="12" />
        <circle className="plan-ring-used" cx="15" cy="15" r="12" pathLength={1} />
      </svg>
      <span className="row-text">
        <span className="plan-line-use">
          {use === null ? t('usageTitle') : fillTemplate(t(use.full ? 'planLineFull' : 'planLineUsed'), { name, percent: String(use.percent) })}
        </span>
        {resets !== '' && <small>{resets}</small>}
      </span>
    </button>
  );
}
