import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import type { PlanMode } from './usePlanMode';

/** Plan mode, one press away in the composer's row. */
export function PlanButton({ mode }: { mode: PlanMode }) {
  const t = useT();
  return (
    <button type="button" className="chip chat-plan-toggle" data-hue aria-pressed={mode.on} title={t('chatPlanModeHint')} onClick={() => mode.setOn(!mode.on)}>
      <LineIcon name="plan" size={16} />
      <span className="chat-goal-words">{t('chatPlanMode')}</span>
    </button>
  );
}
