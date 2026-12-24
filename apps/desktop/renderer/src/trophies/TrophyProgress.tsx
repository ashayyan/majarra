import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { formatCount } from '../usage/format';

/** How far along something is: the count in words over a thin bar. */
export function TrophyProgress({ done, goal, label }: { done: number; goal: number; label: string }) {
  const t = useT();
  const words = fillTemplate(t('trophyProgress'), { done: formatCount(done), goal: formatCount(goal) });
  return (
    <span className="trophy-progress">
      <span aria-hidden="true">{words}</span>
      <span
        className="bar"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={goal}
        aria-valuenow={done}
        aria-valuetext={words}
        style={{ ['--used' as string]: String(goal > 0 ? done / goal : 0) }}
      />
    </span>
  );
}
