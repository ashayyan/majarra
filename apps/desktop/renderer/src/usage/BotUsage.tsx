import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type SyntheticEvent } from 'react';
import { onUsageUpdated, type MajarraBridge } from '../bridge';
import { fillTemplate, formatTokens } from '../galaxy/model';
import { useT } from '../i18n';
import { fetchThreadUsage, USAGE_BOT_DAYS, type UsageBotRowView, type UsageThreadView, type UsageWeekView } from './api';
import { botShares, cacheShareOf, formatCount, formatDayLong, formatShare, periodWord, weekChange } from './format';
import { useDayCalendar } from './calendar';
import { useBotUsage } from './useBotUsage';

/**
 * P12-O4: tokens per bot over the chosen range, and this week beside the one before. The figures are
 * the ledger's own rollup (usage.bots, usage.week), so the rows add up to the chart over the same
 * days. No money: the ledger's sums mix plans and API keys. Bot names are user data, shown as is.
 */
export function BotUsage({ bridge, days = USAGE_BOT_DAYS }: { bridge: MajarraBridge; days?: number }) {
  const t = useT();
  const titleId = useId();
  const { state, reload } = useBotUsage(bridge, days);
  const period = periodWord(days);
  return (
    <section className="usage-bots" aria-labelledby={titleId}>
      <h3 id={titleId} className="usage-h3">
        {fillTemplate(t('usageBotsTitle'), { period })}
      </h3>
      {state.status === 'loading' && (
        <p role="status" className="usage-part-line">
          {t('usageLoading')}
        </p>
      )}
      {state.status === 'error' && (
        <div className="usage-retry" role="alert">
          <p>{t('usageBotsError')}</p>
          <button type="button" className="btn" onClick={reload}>
            {t('usageRetry')}
          </button>
        </div>
      )}
      {state.status === 'ready' && (
        <>
          <BotTable bots={state.bots} period={period} />
          <WeekLine week={state.week} />
          {/* P9-F1: folded, so the screen grows only for someone who asks; read on opening. */}
          <ThreadCache bridge={bridge} days={days} period={period} />
        </>
      )}
    </section>
  );
}

/** This week in two sentences: how much ran, and how that compares with the week before. */
function WeekLine({ week }: { week: UsageWeekView }) {
  const t = useT();
  const calendar = useDayCalendar();
  const change = weekChange(week.tokens, week.previousTokens);
  const before = formatTokens(week.previousTokens);
  const compared =
    change.kind === 'first'
      ? t('usageWeekTokensFirst')
      : change.kind === 'same'
        ? fillTemplate(t('usageWeekTokensSame'), { tokens: before })
        : fillTemplate(t(change.kind === 'up' ? 'usageWeekTokensUp' : 'usageWeekTokensDown'), { percent: String(change.percent), tokens: before });
  return (
    <p className="usage-part-line usage-week" data-change={change.kind}>
      {fillTemplate(t('usageWeekTokens'), {
        from: formatDayLong(week.from, calendar),
        to: formatDayLong(week.to, calendar),
        tokens: formatTokens(week.tokens),
        runs: formatCount(week.runs),
      })}{' '}
      {compared}
    </p>
  );
}

function BotTable({ bots, period }: { bots: readonly UsageBotRowView[]; period: string }) {
  const t = useT();
  if (bots.length === 0) {
    return <p className="usage-part-line">{fillTemplate(t('usageBotsEmpty'), { period })}</p>;
  }
  const rows = [...bots].sort((a, b) => b.tokens - a.tokens);
  const shares = botShares(rows);
  const nameOf = (b: UsageBotRowView) => (b.botId === null ? t('usageBotsPlain') : (b.botName ?? t('usageBotsGone')));
  return (
    <div className="usage-table-wrap" role="region" aria-label={t('usageBotsRegion')} tabIndex={0}>
      <table className="usage-table usage-table--bots">
        <thead>
          <tr>
            <th scope="col">{t('usageBotsBot')}</th>
            <th scope="col">{t('usageBotsShare')}</th>
            <th scope="col" className="num">
              {t('usageColTokens')}
            </th>
            <th scope="col" className="num">
              {t('usageColRuns')}
            </th>
            <th scope="col" className="num">
              {t('usageColCacheShare')}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((b, i) => {
            const share = shares[i] ?? 0;
            return (
              <tr key={b.botId ?? ''} data-bot={b.botId ?? 'none'}>
                <th scope="row">
                  <bdi title={nameOf(b)}>{nameOf(b)}</bdi>
                </th>
                <td className="usage-share">
                  <span className="usage-share-line">
                    <span className="usage-share-bar" style={{ '--used': share / 100 } as CSSProperties} aria-hidden="true" />
                    {`${share}%`}
                  </span>
                </td>
                <td className="num">{formatCount(b.tokens)}</td>
                <td className="num">{formatCount(b.runs)}</td>
                <CacheCell share={cacheShareOf(b)} />
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** P9-F1: a cache share cell; no input at all says so, never 0%. */
function CacheCell({ share }: { share: number | null }) {
  const t = useT();
  return (
    <td className="num" data-cache-share>
      {share === null ? t('usageNoValue') : formatShare(share)}
    </td>
  );
}

type ThreadCacheState = { status: 'idle' } | { status: 'loading' } | { status: 'error' } | { status: 'ready'; threads: readonly UsageThreadView[] };

/**
 * P9-F1: cache share per conversation, folded under the per-bot table. usage.threads is read only
 * once the person opens it, and again after each usage.updated push while it is open.
 */
function ThreadCache({ bridge, days, period }: { bridge: MajarraBridge; days: number; period: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<ThreadCacheState>({ status: 'idle' });
  const latest = useRef(0);

  const load = useCallback(() => {
    const ticket = ++latest.current;
    void fetchThreadUsage(bridge, days).then((threads) => {
      if (ticket !== latest.current) return;
      setState(threads ? { status: 'ready', threads } : { status: 'error' });
    });
  }, [bridge, days]);

  useEffect(() => {
    if (!open) return;
    load();
    const off = onUsageUpdated(bridge, () => load());
    return () => {
      latest.current += 1;
      off();
    };
  }, [open, bridge, load]);

  const onToggle = (e: SyntheticEvent<HTMLDetailsElement>) => {
    const opened = e.currentTarget.open;
    setOpen(opened);
    if (opened) setState((s) => (s.status === 'ready' ? s : { status: 'loading' }));
  };

  return (
    <details className="usage-more usage-threads" onToggle={onToggle}>
      <summary>{t('usageThreadsSummary')}</summary>
      {open && (
        <>
          <p className="usage-part-line">{fillTemplate(t('usageThreadsHint'), { period })}</p>
          {(state.status === 'loading' || state.status === 'idle') && <p className="usage-part-line">{t('usageLoading')}</p>}
          {state.status === 'error' && (
            <div className="usage-retry" role="alert">
              <p>{t('usageThreadsError')}</p>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setState({ status: 'loading' });
                  load();
                }}
              >
                {t('usageRetry')}
              </button>
            </div>
          )}
          {state.status === 'ready' &&
            (state.threads.length === 0 ? (
              <p className="usage-part-line">{fillTemplate(t('usageThreadsEmpty'), { period })}</p>
            ) : (
              <div className="usage-table-wrap" role="region" aria-label={t('usageThreadsRegion')} tabIndex={0}>
                <table className="usage-table usage-table--threads">
                  <thead>
                    <tr>
                      <th scope="col">{t('usageColThread')}</th>
                      <th scope="col" className="num">
                        {t('usageColRuns')}
                      </th>
                      <th scope="col" className="num">
                        {t('usageColTokens')}
                      </th>
                      <th scope="col" className="num">
                        {t('usageColCacheShare')}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {state.threads.map((row) => (
                      <tr key={row.threadId} data-thread={row.threadId}>
                        <th scope="row" className="usage-thread">
                          <span className="usage-thread-title" title={row.title}>
                            <bdi>{row.title}</bdi>
                          </span>
                        </th>
                        <td className="num">
                          {formatCount(row.runs)}
                        </td>
                        <td className="num">
                          {formatCount(row.tokens)}
                        </td>
                        <CacheCell share={row.cacheShare} />
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
        </>
      )}
    </details>
  );
}
