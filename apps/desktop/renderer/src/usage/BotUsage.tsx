import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type SyntheticEvent } from 'react';
import { onUsageUpdated, type MajarraBridge } from '../bridge';
import { budgetUse, BUDGET_CELLS, fillTemplate, formatTokens, formatUsd } from '../galaxy/model';
import { useLocale, useT } from '../i18n';
import { fetchThreadUsage, USAGE_BOT_DAYS, type UsageBotRowView, type UsageThreadView, type UsageWeekView } from './api';
import { botShares, cacheShareOf, formatCount, formatDayCost, formatDayLong, formatShare, markEstimate, periodWord, weekChange } from './format';
import { useDayCalendar } from './calendar';
import { useBotUsage } from './useBotUsage';

/**
 * P12-O4: per-bot usage and a weekly meter, under the day bars. P5-F1: over the dashboard's
 * chosen range (`days`, two weeks when none is given). The figures are the ledger's own
 * rollup (usage.bots, usage.week), so the rows add up to the bars over the same days. Bot names
 * are user data, shown as they are.
 */
export function BotUsage({ bridge, days = USAGE_BOT_DAYS }: { bridge: MajarraBridge; days?: number }) {
  const t = useT();
  const locale = useLocale();
  const titleId = useId();
  const { state, reload } = useBotUsage(bridge, days);
  const period = periodWord(days, locale);
  return (
    <section className="usage-bots" aria-labelledby={titleId}>
      <h3 id={titleId} className="usage-h3">
        {fillTemplate(t('usageBotsTitle'), { period })}
      </h3>
      {state.status === 'loading' && <p className="sand small">{t('usageLoading')}</p>}
      {state.status === 'error' && (
        <div className="usage-bots-error">
          <p className="sand small">{t('usageBotsError')}</p>
          <button type="button" className="btn btn-ghost" onClick={reload}>
            {t('usageRetry')}
          </button>
        </div>
      )}
      {state.status === 'ready' && (
        <>
          <WeekMeter week={state.week} />
          <BotTable bots={state.bots} period={period} />
          {/* P9-F1: folded, so the screen grows only for someone who asks; read on opening. */}
          <ThreadCache bridge={bridge} days={days} period={period} />
        </>
      )}
    </section>
  );
}

function WeekMeter({ week }: { week: UsageWeekView }) {
  const t = useT();
  const locale = useLocale();
  const calendar = useDayCalendar();
  const labelId = useId();
  const change = weekChange(week.costUsd, week.previousCostUsd);
  const before = formatDayCost(week.previousCostUsd);
  const compared =
    change.kind === 'first'
      ? t('usageWeekFirst')
      : change.kind === 'same'
        ? fillTemplate(t('usageWeekSame'), { cost: before })
        : fillTemplate(t(change.kind === 'up' ? 'usageWeekUp' : 'usageWeekDown'), { percent: String(change.percent), cost: before });
  const use = week.capUsd === null ? null : budgetUse({ tokens: week.tokens, costUsd: week.costUsd, capUsd: week.capUsd });
  const capSaid =
    use && week.capUsd !== null ? fillTemplate(t('usageWeekCap'), { percent: String(use.percent), cap: formatUsd(week.capUsd) }) : null;
  return (
    <div role="group" aria-labelledby={labelId} className="usage-week" data-change={change.kind}>
      <span id={labelId} className="usage-stat-label">
        {t('usageWeekTitle')}
      </span>
      <p className="usage-week-range sand small">
        {fillTemplate(t('usageWeekRange'), { from: formatDayLong(week.from, locale, calendar), to: formatDayLong(week.to, locale, calendar) })}
      </p>
      <div className="usage-week-figures">
        <data className="num-display num-display--secondary" dir="ltr" value={String(week.costUsd)}>
          {markEstimate(formatUsd(week.costUsd), week.costEstimated)}
        </data>
        <span className="sand small">
          {fillTemplate(t('usageWeekTokens'), { tokens: formatTokens(week.tokens), runs: formatCount(week.runs, locale) })}
        </span>
      </div>
      <p className="usage-week-compare small">{compared}</p>
      {use && capSaid ? (
        <>
          <div
            role="meter"
            className="usage-cap-bar"
            aria-label={t('usageWeekTitle')}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={use.percent}
            aria-valuetext={capSaid}
            data-near-cap={use.nearCap ? 'true' : undefined}
          >
            {Array.from({ length: BUDGET_CELLS }, (_, i) => (
              <span key={i} className="usage-cap-cell" data-cell={i < use.cells ? 'on' : 'off'} />
            ))}
          </div>
          <span className="usage-cap-caption" aria-hidden="true">
            {capSaid}
          </span>
        </>
      ) : (
        <p className="sand small">{t('usageWeekCapNone')}</p>
      )}
      {week.uncostedRuns > 0 && (
        <p className="sand small" data-uncosted={week.uncostedRuns}>
          {fillTemplate(t('usageWeekUncosted'), { n: formatCount(week.uncostedRuns, locale) })}
        </p>
      )}
    </div>
  );
}

function BotTable({ bots, period }: { bots: readonly UsageBotRowView[]; period: string }) {
  const t = useT();
  const locale = useLocale();
  if (bots.length === 0) {
    return <p className="sand small">{fillTemplate(t('usageBotsEmpty'), { period })}</p>;
  }
  const shares = botShares(bots);
  return (
    <div className="usage-table-wrap" role="region" aria-label={t('usageBotsRegion')} tabIndex={0}>
      <table className="usage-table usage-table--bots">
        <thead>
          <tr>
            <th scope="col">{t('usageBotsBot')}</th>
            <th scope="col" className="num">
              {t('usageColRuns')}
            </th>
            <th scope="col" className="num">
              {t('usageColTokens')}
            </th>
            <th scope="col" className="num">
              {t('usageBotsCostShare')}
            </th>
            <th scope="col" className="num">
              {t('usageColCacheShare')}
            </th>
          </tr>
        </thead>
        <tbody>
          {bots.map((b, i) => {
            const share = shares[i] ?? 0;
            const name = b.botId === null ? t('usageBotsPlain') : (b.botName ?? t('usageBotsGone'));
            return (
              <tr key={b.botId ?? ''} data-bot={b.botId ?? 'none'}>
                <th scope="row">
                  <bdi>{name}</bdi>
                </th>
                <td className="num" dir="ltr">
                  {formatCount(b.runs, locale)}
                </td>
                <td className="num" dir="ltr">
                  {formatCount(b.tokens, locale)}
                </td>
                <td className="num" dir="ltr">
                  {markEstimate(formatDayCost(b.costUsd), b.costEstimated)}
                  {b.uncostedRuns > 0 && (
                    <span className="usage-bots-uncosted sand small">
                      {fillTemplate(t('usageBotsUncosted'), { n: formatCount(b.uncostedRuns, locale) })}
                    </span>
                  )}
                  {/* Tidy-up: the share sits under the cost, so the table has five columns and fits a narrow window. */}
                  <span className="usage-bots-share-line">
                    <span className="usage-bots-share" style={{ '--share': `${share}%` } as CSSProperties} aria-hidden="true" />
                    <span className="usage-bots-share-text">{`${share}%`}</span>
                  </span>
                </td>
                <CacheCell share={cacheShareOf(b)} />
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** P9-F1: a cache share cell; no input at all is a dash, never 0%. */
function CacheCell({ share }: { share: number | null }) {
  const t = useT();
  return (
    <td className="num" data-cache-share>
      {share === null ? (
        <>
          <span aria-hidden="true">{t('usageNoValueMark')}</span>
          <span className="sr-only">{t('usageNotReported')}</span>
        </>
      ) : (
        <span dir="ltr">{formatShare(share)}</span>
      )}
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
  const locale = useLocale();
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
    <details className="usage-numbers usage-threads" onToggle={onToggle}>
      <summary>{t('usageThreadsSummary')}</summary>
      {open && (
        <>
          <p className="sand small">{fillTemplate(t('usageThreadsHint'), { period })}</p>
          {(state.status === 'loading' || state.status === 'idle') && <p className="sand small">{t('usageLoading')}</p>}
          {state.status === 'error' && (
            <div className="usage-bots-error">
              <p className="sand small">{t('usageThreadsError')}</p>
              <button
                type="button"
                className="btn btn-ghost"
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
              <p className="sand small">{fillTemplate(t('usageThreadsEmpty'), { period })}</p>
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
                        <td className="num" dir="ltr">
                          {formatCount(row.runs, locale)}
                        </td>
                        <td className="num" dir="ltr">
                          {formatCount(row.tokens, locale)}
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
