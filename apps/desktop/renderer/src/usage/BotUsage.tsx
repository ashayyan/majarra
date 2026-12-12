import { useId, type CSSProperties } from 'react';
import type { MajarraBridge } from '../bridge';
import { budgetUse, BUDGET_CELLS, fillTemplate, formatTokens, formatUsd } from '../galaxy/model';
import { useLocale, useT } from '../i18n';
import { USAGE_BOT_DAYS, type UsageBotRowView, type UsageWeekView } from './api';
import { botShares, formatCount, formatDayCost, formatDayLong, markEstimate, periodWord, weekChange } from './format';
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
        <data className="num-pixel num-pixel--secondary" dir="ltr" value={String(week.costUsd)}>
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
              {t('usageColCost')}
            </th>
            <th scope="col">{t('usageBotsShare')}</th>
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
                </td>
                <td>
                  <span className="usage-bots-share" style={{ '--share': `${share}%` } as CSSProperties} aria-hidden="true" />
                  <span className="usage-bots-share-text" dir="ltr">
                    {`${share}%`}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
