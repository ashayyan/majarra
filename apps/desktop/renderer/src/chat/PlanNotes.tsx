import { useT, type MessageKey } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { SuhailNote } from '../states/SuhailNote';
import type { PlanMode } from './usePlanMode';

const REFUSED: Readonly<Record<NonNullable<PlanMode['refused']>, MessageKey>> = {
  ENGINE: 'chatPlanEngine',
  ROOM: 'chatPlanRoom',
  GOAL: 'chatPlanGoal',
  FAILED: 'chatPlanModeFailed',
};

/**
 * Why plan mode did not go on, in the message box: what is sent now goes without a plan. `bot`: the
 * engine is a bot's. `onPickModel` opens the way to an engine that can plan, where the chat has one.
 */
export function PlanRefused({ mode, bot, onPickModel }: { mode: PlanMode; bot: boolean; onPickModel: (() => void) | undefined }) {
  const t = useT();
  if (!mode.refused) return null;
  const engine = mode.refused === 'ENGINE';
  return (
    <SuhailNote
      tone="notice"
      action={
        engine &&
        onPickModel && (
          <button type="button" className="btn btn-small" onClick={onPickModel}>
            {t('chatPlanPick')}
          </button>
        )
      }
    >
      <p className="suhail-note-text">{t(engine && bot ? 'chatPlanEngineBot' : REFUSED[mode.refused])}</p>
    </SuhailNote>
  );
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
