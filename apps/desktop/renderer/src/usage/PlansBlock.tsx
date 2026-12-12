import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { onUsageUpdated, type MajarraBridge } from '../bridge';
import { engineName } from '../bots/engineNames';
import { fillTemplate } from '../galaxy/model';
import { useLocale, useT, type MessageKey } from '../i18n';
import { formatRunTime } from './format';
import { fetchPlans, planLine, type UsagePlanView } from './plans';

type PlansState = { status: 'loading' } | { status: 'error' } | { status: 'ready'; plans: readonly UsagePlanView[] };

const WINDOW_TEXT: Readonly<Record<'fiveHour' | 'week' | 'other', MessageKey>> = {
  fiveHour: 'usagePlansWindowFiveHour',
  week: 'usagePlansWindowWeek',
  other: 'usagePlansWindowOther',
};

/**
 * P3-B12: "Your plans": for each subscription engine the person signed in to, what its tool last
 * said about the plan's room, in plain words, and that it is not a live reading. Read again after
 * every usage.updated push.
 */
export function PlansBlock({ bridge, now = Date.now }: { bridge: MajarraBridge; now?: () => number }) {
  const t = useT();
  const locale = useLocale();
  const titleId = useId();
  const [state, setState] = useState<PlansState>({ status: 'loading' });
  const latest = useRef(0);

  const load = useCallback(() => {
    const ticket = ++latest.current;
    void fetchPlans(bridge).then((plans) => {
      if (ticket !== latest.current) return;
      setState(plans ? { status: 'ready', plans } : { status: 'error' });
    });
  }, [bridge]);

  useEffect(() => {
    load();
    const off = onUsageUpdated(bridge, () => load());
    return () => {
      latest.current += 1;
      off();
    };
  }, [bridge, load]);

  const time = (ms: number) => formatRunTime(new Date(ms).toISOString(), locale);
  const lineOf = (p: UsagePlanView): string => {
    // The product name is Latin inside Arabic text: isolated so it keeps its own direction.
    const engine = `⁨${engineName(p.engine)}⁩`;
    const line = planLine(p, now());
    if (line.kind === 'full') {
      return line.until === null
        ? fillTemplate(t('usagePlansFull'), { engine, at: time(line.at) })
        : fillTemplate(t('usagePlansFullUntil'), { engine, at: time(line.at), until: time(line.until) });
    }
    if (line.kind === 'window') {
      return fillTemplate(t('usagePlansWindow'), {
        engine,
        percent: String(line.percent),
        window: t(WINDOW_TEXT[line.window]),
        time: time(line.resets),
      });
    }
    return fillTemplate(t('usagePlansQuiet'), { engine });
  };

  return (
    <section className="usage-plans" aria-labelledby={titleId}>
      <h3 id={titleId} className="usage-h3">
        {t('usagePlansTitle')}
      </h3>
      <p className="sand small">{t('usagePlansNote')}</p>
      {state.status === 'loading' && <p className="sand small">{t('usageLoading')}</p>}
      {state.status === 'error' && (
        <div className="usage-bots-error">
          <p className="sand small">{t('usagePlansError')}</p>
          <button type="button" className="btn btn-ghost" onClick={load}>
            {t('usageRetry')}
          </button>
        </div>
      )}
      {state.status === 'ready' &&
        (state.plans.length === 0 ? (
          <p className="small">{t('usagePlansEmpty')}</p>
        ) : (
          <ul className="usage-plans-list">
            {state.plans.map((p) => (
              <li key={p.engine} className="usage-plans-item" data-full={p.full || undefined}>
                {lineOf(p)}
              </li>
            ))}
          </ul>
        ))}
    </section>
  );
}
