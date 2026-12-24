import { useEffect, useState, type CSSProperties } from 'react';
import type { BotEngineChoice, MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { formatRunTime } from '../usage/format';
import { fetchPlans, planLine, type UsagePlanView } from '../usage/plans';

const WINDOW: Readonly<Record<'fiveHour' | 'week' | 'other', MessageKey>> = {
  fiveHour: 'botPlanWindowFiveHour',
  week: 'botPlanWindowWeek',
  other: 'botPlanWindowOther',
};
/** From here on the limit is close enough to look at. */
const NEAR = 85;

/** What each plan's tool last reported, and when that was read. */
export interface PlansRead {
  plans: readonly UsagePlanView[];
  at: number;
}

/** The plans, read once; empty until then, and when main has no answer. */
export function usePlans(bridge: MajarraBridge): PlansRead {
  const [read, setRead] = useState<PlansRead>({ plans: [], at: 0 });
  useEffect(() => {
    let live = true;
    void fetchPlans(bridge).then((answer) => {
      if (live && answer) setRead({ plans: answer, at: Date.now() });
    });
    return () => {
      live = false;
    };
  }, [bridge]);
  return read;
}

/** Where money would stand on a model API: a plan has limits instead, said as its tool last reported them. */
export function PlanRoom({ read, engine }: { read: PlansRead; engine: BotEngineChoice }) {
  const t = useT();
  const plan = read.plans.find((p) => p.engine === engine);
  const line = plan ? planLine(plan, read.at) : null;
  const time = (ms: number) => formatRunTime(new Date(ms).toISOString());
  return (
    <div className="plan-room" data-testid="plan-room">
      {line?.kind === 'window' && (
        <>
          <span
            className="bar"
            style={{ '--used': String(line.percent / 100) } as CSSProperties}
            data-near={line.percent >= NEAR || undefined}
            aria-hidden="true"
          />
          <p className="plan-room-line">
            {fillTemplate(t('botPlanUsed'), { percent: String(line.percent), window: t(WINDOW[line.window]), time: time(line.resets) })}
          </p>
        </>
      )}
      {line?.kind === 'full' && (
        <p className="plan-room-line">
          {line.until === null ? fillTemplate(t('botPlanFull'), { at: time(line.at) }) : fillTemplate(t('botPlanFullUntil'), { until: time(line.until) })}
        </p>
      )}
      <p className="field-hint">{t('botPlanCovers')}</p>
    </div>
  );
}
