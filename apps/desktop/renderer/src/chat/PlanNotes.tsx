import { useT, type MessageKey } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import type { PlanMode } from './usePlanMode';

const REFUSED: Readonly<Record<NonNullable<PlanMode['refused']>, MessageKey>> = {
  ENGINE: 'chatPlanEngine',
  ROOM: 'chatPlanRoom',
  GOAL: 'chatPlanGoal',
  FAILED: 'chatPlanModeFailed',
};

/** Why plan mode did not go on, in the message box. */
export function PlanRefused({ mode }: { mode: PlanMode }) {
  const t = useT();
  return mode.refused ? (
    <p className="chat-slash-note muted small" role="status">
      {t(REFUSED[mode.refused])}
    </p>
  ) : null;
}

/** Over the message box while a plan waits: what waits, and the way to it. */
export function PlanLine({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const t = useT();
  return (
    <button type="button" className="goal-bar" aria-expanded={open} onClick={onToggle}>
      <LineIcon name="plan" size={16} />
      <span className="goal-bar-step">{t('chatPlanWaits')}</span>{' '}
      <span className="goal-bar-state" data-needs-you="">
        {t('chatPlanRead')}
      </span>
      <LineIcon name="panel" size={16} />
    </button>
  );
}
