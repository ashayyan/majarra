import { useId } from 'react';
import { formatCost } from '../chat/replyMeta';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { useCountUp } from '../motion/useCountUp';
import { TEAM_CAP_MAX_USD, minutesOf, moneyRange, startedAtWords, type RoleEstimateView, type TeamEstimateView, type TeamRoleRunView, type TeamRunStatus, type TeamRunView } from './model';
import type { T } from './roleWords';

export const STATUS_TEXT: Readonly<Record<TeamRunStatus, MessageKey>> = {
  running: 'teamStatusRunning',
  done: 'teamStatusDone',
  error: 'teamStatusError',
  cancelled: 'teamStatusCancelled',
  budget: 'teamStatusBudget',
  cap: 'teamStatusCap',
  sent_back_limit: 'teamStatusSentBack',
  interrupted: 'teamStatusInterrupted',
  refused: 'teamStatusRefused',
};

const range = (t: T, low: number, high: number): string => {
  const r = moneyRange(low, high);
  return r.same ? r.low : fillTemplate(t('teamRange'), { low: r.low, high: r.high });
};

/** One role's estimate in words: minutes on a plan, a cost range on a key, or "no runs yet". */
export function estimateText(t: T, e: RoleEstimateView): string {
  if (e.runs === 0) return t('teamEstNone');
  const min = String(minutesOf(e.seconds ?? 0));
  if (e.plan) return fillTemplate(t('teamEstPlan'), { min });
  if (e.lowUsd === null || e.highUsd === null) return fillTemplate(t('teamEstUnpriced'), { min });
  return fillTemplate(t('teamEstCost'), { cost: range(t, e.lowUsd, e.highUsd), min, runs: String(e.runs) });
}

/** What a run of the whole team should take; the dollar figure counts up to each new value. */
export function TeamTotal({ estimate, broken }: { estimate: TeamEstimateView | null; broken: boolean }) {
  const t = useT();
  const id = useId();
  const low = useCountUp(estimate?.lowUsd ?? 0);
  const high = useCountUp(estimate?.highUsd ?? 0);
  if (broken) return null;
  const known = estimate !== null && estimate.unknownRoles < estimate.roles.length;
  const min = String(minutesOf(estimate?.seconds ?? 0));
  const cost = (a: number, b: number) => fillTemplate(t('teamTotalCost'), { cost: range(t, a, b), min });
  return (
    <section className="team-total" aria-labelledby={id}>
      <h4 id={id} className="field-label">
        {t('teamTotal')}
      </h4>
      {estimate === null ? (
        <p className="team-says">{t('teamEstLoading')}</p>
      ) : !known ? (
        <p className="team-says">{t('teamTotalNone')}</p>
      ) : (
        <>
          <p className="team-total-figure">
            {estimate.highUsd > 0 ? (
              <>
                <span aria-hidden="true">{cost(low, high)}</span>
                <span className="sr-only">{cost(estimate.lowUsd, estimate.highUsd)}</span>
              </>
            ) : (
              fillTemplate(t('teamTotalTime'), { min })
            )}
          </p>
          <p className="field-hint">
            {[
              estimate.roles.some((e) => e.plan) && t('teamTotalPlan'),
              estimate.unknownRoles > 0 && fillTemplate(t('teamTotalUnknown'), { n: String(estimate.unknownRoles) }),
              t('teamTotalSendBack'),
            ]
              .filter(Boolean)
              .map((line) => (
                <span key={String(line)}>{line} </span>
              ))}
          </p>
        </>
      )}
    </section>
  );
}

function actualText(t: T, r: TeamRoleRunView): string {
  if (r.turns === 0) return t('teamActualNone');
  const min = String(minutesOf(r.seconds ?? 0));
  if (r.costUsd !== null) return fillTemplate(t('teamActualCost'), { cost: formatCost(r.costUsd), min });
  return fillTemplate(t('teamActualPlan'), { min });
}

const STOPPED: readonly TeamRunStatus[] = ['error', 'budget', 'cap', 'sent_back_limit'];

/** The team's last runs: each role's estimate beside what it really took; a capped role can be raised. */
export function TeamRuns({ runs, onRaise }: { runs: readonly TeamRunView[]; onRaise: (roleId: string, cap: number) => void }) {
  const t = useT();
  if (runs.length === 0) return <p className="team-says">{t('teamRunsNone')}</p>;
  return (
    <ol className="team-runs">
      {runs.map((run, runIndex) => (
        <li key={run.id} data-status={run.status}>
          <p className="team-run-status" data-bad={STOPPED.includes(run.status) || undefined}>
            {STOPPED.includes(run.status) && <LineIcon name="warning" size={16} />}
            <span>{t(STATUS_TEXT[run.status])}</span>
            <time className="row-end" dateTime={run.startedAt}>
              {startedAtWords(run.startedAt)}
            </time>
          </p>
          <ul>
            {run.roles.map((r) => (
              <li key={r.roleId} className="team-run-role" data-status={r.status}>
                <bdi className="team-run-name">{r.label}</bdi>
                <span>{actualText(t, r)}</span>
                <span className="field-hint">{fillTemplate(t('teamEstShort'), { text: estimateText(t, r.estimate) })}</span>
                {r.status === 'cap' && r.capUsd !== null && (
                  <span className="team-cap-stop">
                    <span className="field-error">{fillTemplate(t('teamCapStopped'), { role: r.label, cap: formatCost(r.capUsd) })}</span>
                    {runIndex === 0 && r.capUsd < TEAM_CAP_MAX_USD && (
                      <button type="button" className="btn btn-small" onClick={() => onRaise(r.roleId, r.capUsd ?? 0)}>
                        {fillTemplate(t('teamRaiseCap'), { cap: formatCost(Math.min(TEAM_CAP_MAX_USD, (r.capUsd ?? 0) * 2)) })}
                      </button>
                    )}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ol>
  );
}
