import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { engineName } from '../bots/engineNames';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { payerOf } from './engineKinds';
import { formatCount } from './format';
import { fetchPlanValue, type PlanValueAccountView } from './planValue';

type Load = { status: 'loading' } | { status: 'error' } | { status: 'absent' } | { status: 'ready'; accounts: PlanValueAccountView[] };

const isAbsent = (code: string) => code === 'NOT_IMPLEMENTED' || code === 'NOT_HANDLED';

/**
 * What each plan did this month: its runs, and its tokens by model. No dollars here: a plan charges
 * per month, so a price per token would be a bill nobody gets (the owner's rule).
 */
export function PlanTokensBlock({ bridge }: { bridge: MajarraBridge }) {
  const t = useT();
  const titleId = useId();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const alive = useRef(true);

  const read = useCallback(() => {
    void fetchPlanValue(bridge).then((result) => {
      if (!alive.current) return;
      if (!result.ok) return setLoad({ status: isAbsent(result.code) ? 'absent' : 'error' });
      setLoad({ status: 'ready', accounts: result.value.accounts.filter((a) => a.runs > 0 && payerOf(a.engine) === 'plan') });
    });
  }, [bridge]);

  useEffect(() => {
    alive.current = true;
    read();
    return () => {
      alive.current = false;
    };
  }, [read]);

  if (load.status === 'absent') return null;

  return (
    <section className="plan-tokens" aria-labelledby={titleId}>
      <h3 id={titleId} className="usage-h3">
        {t('planTokensTitle')}
      </h3>
      <p className="usage-part-line">{t('planValueOnlyMajarra')}</p>
      {load.status === 'loading' && <p className="usage-part-line">{t('usageLoading')}</p>}
      {load.status === 'error' && (
        <div className="usage-retry" role="alert">
          <p>{t('planTokensFailed')}</p>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setLoad({ status: 'loading' });
              read();
            }}
          >
            {t('usageRetry')}
          </button>
        </div>
      )}
      {load.status === 'ready' && load.accounts.length === 0 && <p className="usage-part-line">{t('planTokensEmpty')}</p>}
      {load.status === 'ready' && load.accounts.length > 0 && <PlanTable accounts={load.accounts} />}
    </section>
  );
}

function PlanTable({ accounts }: { accounts: readonly PlanValueAccountView[] }) {
  const t = useT();
  return (
    <div className="usage-table-wrap" role="region" aria-label={t('planTokensRegion')} tabIndex={0}>
      <table className="usage-table">
        <thead>
          <tr>
            <th scope="col">{t('usageColModel')}</th>
            <th scope="col" className="num">
              {t('usageColInput')}
            </th>
            <th scope="col" className="num">
              {t('usageColOutput')}
            </th>
            <th scope="col" className="num">
              {t('planValueColCacheRead')}
            </th>
            <th scope="col" className="num">
              {t('planValueColCacheWrite')}
            </th>
          </tr>
        </thead>
        {accounts.map((account) => (
          <tbody key={account.engine} data-engine={account.engine}>
            <tr className="plan-tokens-plan">
              <th scope="rowgroup" colSpan={5}>
                <bdi>{engineName(account.engine)}</bdi>{' '}
                <span>{account.runs === 1 ? t('planTokensOneRun') : fillTemplate(t('planTokensRuns'), { n: formatCount(account.runs) })}</span>
              </th>
            </tr>
            {account.models.map((m) => (
              <tr key={m.model}>
                <th scope="row">
                  <bdi>{m.model === '' ? t('planValueNoModel') : m.model}</bdi>
                </th>
                <td className="num">{formatCount(m.inputTokens)}</td>
                <td className="num">{formatCount(m.outputTokens)}</td>
                <td className="num">{formatCount(m.cacheReadTokens)}</td>
                <td className="num">{formatCount(m.cacheWriteTokens)}</td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}
