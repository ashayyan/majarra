import { useCallback, useId, useState, type CSSProperties } from 'react';
import type { MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { fetchEngineUsage, type UsageRunView } from './api';
import { botMoney, MONEY_RANGES, type MoneyRange } from './botMoney';
import { botShares, cents, formatCount, markEstimate, periodWord } from './format';
import { useLedger, type Ledger } from './useLedger';

/**
 * What each bot cost on the person's own API keys over 30 or 90 days, and how much of it was
 * background work. The ledger's bot totals mix plans in, so this adds up the runs, which name their
 * engine; what the key spent in chats too old to be in that list stands in a row of its own.
 */
export function MoneyByBot({ bridge, runs, todayDay }: { bridge: MajarraBridge; runs: Ledger<readonly UsageRunView[]>; todayDay: string }) {
  const t = useT();
  const titleId = useId();
  const [range, setRange] = useState<MoneyRange>(30);
  const read = useCallback((b: MajarraBridge) => fetchEngineUsage(b, range), [range]);
  const { state, reload } = useLedger(bridge, read);
  const period = periodWord(range);
  const failed = state.status === 'error' || runs.state.status === 'error';
  const view = state.status === 'ready' && runs.state.status === 'ready' ? botMoney(runs.state.value, state.value, todayDay, range) : null;
  const shares = view ? botShares(view.rows.map((r) => ({ tokens: r.nano }))) : [];

  return (
    <section className="usage-money-bots" aria-labelledby={titleId}>
      <div className="usage-controls">
        <h4 id={titleId} className="usage-h4">
          {t('usageBotCostTitle')}
        </h4>
        <div role="group" aria-label={t('usageBotCostRange')} className="chip-row">
          {MONEY_RANGES.map((r) => (
            <button key={r} type="button" className="chip" aria-pressed={range === r} onClick={() => setRange(r)}>
              {periodWord(r)}
            </button>
          ))}
        </div>
      </div>
      {failed ? (
        <div className="usage-retry" role="alert">
          <p>{t('usageBotCostError')}</p>
          <button
            type="button"
            className="btn"
            onClick={() => {
              if (state.status === 'error') reload();
              if (runs.state.status === 'error') runs.reload();
            }}
          >
            {t('usageRetry')}
          </button>
        </div>
      ) : view === null ? (
        <p role="status" className="usage-part-line">
          {t('usageLoading')}
        </p>
      ) : view.rows.length === 0 ? (
        <p className="usage-part-line">{fillTemplate(t('usageBotCostNone'), { period })}</p>
      ) : (
        <>
          <div className="usage-table-wrap" role="region" aria-label={t('usageBotCostTable')} tabIndex={0}>
            <table className="usage-table usage-table--bots">
              <thead>
                <tr>
                  <th scope="col">{t('usageBotsBot')}</th>
                  <th scope="col">{t('usageBotsShare')}</th>
                  <th scope="col" className="num">
                    {t('usageColRuns')}
                  </th>
                  <th scope="col" className="num">
                    {t('usageColCost')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {view.rows.map((row, i) => {
                  const name =
                    row.kind === 'older' ? t('usageBotCostOlder') : row.botId === null ? t('usageBotsPlain') : (row.botName ?? t('usageBotsGone'));
                  const share = shares[i] ?? 0;
                  return (
                    <tr key={row.kind === 'older' ? 'older' : (row.botId ?? 'none')} data-bot={row.kind === 'older' ? 'older' : (row.botId ?? 'none')}>
                      <th scope="row">
                        <bdi title={name}>{name}</bdi>
                      </th>
                      <td className="usage-share">
                        <span className="usage-share-line">
                          <span className="usage-share-bar" style={{ '--used': share / 100 } as CSSProperties} aria-hidden="true" />
                          {`${share}%`}
                        </span>
                      </td>
                      <td className="num">{formatCount(row.runs)}</td>
                      <td className="num">{markEstimate(cents(row.nano / 1e9), row.estimated)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {view.background > 0 && (
            <p className="usage-part-line">{fillTemplate(t('usageBackgroundCost'), { cost: cents(view.background / 1e9), period })}</p>
          )}
        </>
      )}
    </section>
  );
}
