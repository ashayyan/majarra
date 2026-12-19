import { useT } from '../i18n';

/**
 * Agents (owner, 2026-12-19): Goal mode, one press away in the composer next to the "+" menu (mode
 * and model). While it is on, Send starts a goal from the message: the bot plans the steps, works
 * them until every check passes, and stops only for what the person alone can do, a plan limit or
 * a budget, or Stop. It is a toggle button, so its state is said as pressed or not.
 */
export function GoalToggle({ on, onChange, disabled = false }: { on: boolean; onChange: (on: boolean) => void; disabled?: boolean }) {
  const t = useT();
  return (
    <button
      type="button"
      className="btn btn-ghost chat-goal-toggle"
      aria-pressed={on}
      aria-disabled={disabled}
      data-on={on || undefined}
      title={t('agentsGoalModeHint')}
      onClick={() => {
        if (!disabled) onChange(!on);
      }}
    >
      {t('agentsGoalMode')}
    </button>
  );
}
