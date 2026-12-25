import type { JobView } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { StepMark } from '../jobs/StepMark';
import { currentPosition } from '../jobs/tree';

/**
 * The goal the bot works on, over the message box: the step it is on or what it waits for, which step
 * that is of how many, and a way to the whole plan. `asked`: its question is docked right below, so the bar need not say so.
 */
export function GoalBar({ job, asked, open, onToggle }: { job: JobView; asked: boolean; open: boolean; onToggle: () => void }) {
  const t = useT();
  // A question is about a step: that one is where the goal stands until it is answered.
  const at = job.block?.position ?? currentPosition(job);
  const index = at >= 0 ? job.items.findIndex((i) => i.position === at) : job.items.findIndex((i) => i.status !== 'done');
  const total = job.items.length;
  const done = job.items.filter((i) => i.status === 'done').length;
  const waits = job.status === 'blocked' && !asked;
  const planning = job.status === 'planning' || (total === 0 && job.status !== 'blocked');
  // What it waits for comes before the step it is on.
  const line = planning ? t('jobStatusPlanning') : ((waits ? job.block?.question : job.items[index]?.title) ?? job.goal);
  return (
    <button type="button" className="goal-bar" aria-expanded={open} title={waits ? line : job.goal} onClick={onToggle}>
      <StepMark state={job.status === 'blocked' ? 'waiting' : 'working'} />
      <span className="sr-only">{t('goalBarLabel')} </span>
      <span className="goal-bar-step" dir="auto">
        {line}
      </span>{' '}
      {waits && (
        <span className="goal-bar-state" data-needs-you="">
          {t('jobStatusBlocked')}
        </span>
      )}{' '}
      {total > 0 && (
        <span className="goal-bar-count">{fillTemplate(t('goalBarCount'), { n: String(Math.max(index, 0) + 1), total: String(total) })}</span>
      )}
      <LineIcon name="panel" size={16} />
      {total > 0 && (
        <span className="goal-bar-track" aria-hidden="true">
          <span style={{ inlineSize: `${(done / total) * 100}%` }} />
        </span>
      )}
    </button>
  );
}
