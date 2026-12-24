import { useId } from 'react';
import type { AccountView, MajarraBridge } from '../bridge';
import { engineName } from '../bots/engineNames';
import { budgetUse, fillTemplate, formatTokens, formatUsd, type TodayUsage } from '../galaxy/model';
import { useT } from '../i18n';
import { DayChart, type ChartDay } from './DayChart';
import { useDayCalendar } from './calendar';
import { cents, formatCount, formatDayLong, lastDays, markEstimate, niceCeil, weekChange } from './format';
import { LimitGroup, LimitRow } from './PlanLimits';
import { NEAR_PERCENT } from './limits';
import { fetchMoney, MONEY_DAYS, type MoneyRow, type MoneyView } from './money';
import { MoneyByBot } from './MoneyByBot';
import { useLedger, type Ledger } from './useLedger';
import type { UsageRunView } from './api';

/** The sixth colour is for everything past the fifth provider, so a hue never repeats. */
const COLORS = 6;

/** The sum of the rows from `at` on, for the providers that share the last colour. */
function fold(rows: readonly MoneyRow[], at: number, name: string): (MoneyRow & { name: string })[] {
  const named = rows.map((r) => ({ ...r, name: engineName(r.engine) }));
  if (named.length <= COLORS) return named;
  const rest = named.slice(at);
  const sum = (pick: (r: MoneyRow) => number) => rest.reduce((s, r) => s + pick(r), 0);
  return [
    ...named.slice(0, at),
    {
      engine: 'other',
      name,
      runs: sum((r) => r.runs),
      today: sum((r) => r.today),
      week: sum((r) => r.week),
      month: sum((r) => r.month),
      days: (rest[0]?.days ?? []).map((_, i) => sum((r) => r.days[i] ?? 0)),
      estimated: rest.some((r) => r.estimated),
      uncosted: sum((r) => r.uncosted),
    },
  ];
}

/**
 * Money, only for engines that run on the person's own API key: what they spent, each key's own
 * cap, and the last 14 days by provider. Someone on plans alone never sees this section.
 */
export function MoneyBlock({
  bridge,
  keys,
  today,
  todayDay,
  runs,
}: {
  bridge: MajarraBridge;
  keys: readonly AccountView[];
  today: TodayUsage;
  todayDay: string;
  /** The runs of the most recent chats: each names its engine and its bot. */
  runs: Ledger<readonly UsageRunView[]>;
}) {
  const t = useT();
  const titleId = useId();
  const { state, reload } = useLedger(bridge, readMoney);
  const money = state.status === 'ready' ? state.value.money : null;
  if (money === null && keys.length === 0 && today.capUsd === null) return null;
  // Main never counts a plan's runs toward the cap, so neither do these bars: a key's spending only.
  const cap = state.status === 'ready' ? budgetUse({ ...today, costUsd: money?.today ?? 0 }) : null;
  const week = today.capUsd === null ? null : { used: money?.week ?? 0, cap: today.capUsd * 7 };

  return (
    <section className="view-part usage-money" aria-labelledby={titleId}>
      <h3 id={titleId}>{t('usageMoneyTitle')}</h3>
      <p className="usage-part-line">{t('usageMoneyLine')}</p>
      {state.status === 'loading' && (
        <p role="status" className="usage-part-line">
          {t('usageLoading')}
        </p>
      )}
      {state.status === 'error' && (
        <div className="usage-retry" role="alert">
          <p>{t('usageMoneyError')}</p>
          <button type="button" className="btn" onClick={reload}>
            {t('usageRetry')}
          </button>
        </div>
      )}
      {money && <MoneyFigures money={money} />}
      <div className="limits">
        {cap !== null && today.capUsd !== null && week !== null && (
          <LimitGroup name={t('budgetLabel')} detail={t('usageCapAll')}>
            <LimitRow
              label={t('kpiToday')}
              meterLabel={t('budgetLabel')}
              percent={cap.percent}
              near={cap.nearCap}
              text={fillTemplate(t('budgetUsed'), { percent: String(cap.percent), cap: formatUsd(today.capUsd) })}
            />
            <LimitRow
              label={t('usageMoneyWeekShort')}
              meterLabel={fillTemplate(t('usageLimitMeter'), { plan: t('budgetLabel'), window: t('usageMoneyWeekShort') })}
              percent={week.cap > 0 ? Math.min(100, Math.round((week.used / week.cap) * 100)) : 0}
              near={false}
              text={fillTemplate(t('usageCapWeek'), { used: formatUsd(week.used), cap: formatUsd(week.cap) })}
            />
          </LimitGroup>
        )}
        {keys.map((a) => (
          <KeyRow key={a.accountId} account={a} />
        ))}
      </div>
      {state.status === 'ready' && !money && <p className="usage-part-line">{t('usageMoneyNone')}</p>}
      {state.status === 'ready' && money && (
        <>
          <MoneyDays money={money} todayDay={todayDay} />
          <MoneyByBot bridge={bridge} runs={runs} todayDay={todayDay} />
        </>
      )}
      {today.capUsd === null && <p className="usage-part-line">{t('usageCapNone')}</p>}
    </section>
  );
}

const readMoney = async (bridge: MajarraBridge): Promise<{ money: MoneyView | null } | null> => {
  const answer = await fetchMoney(bridge);
  return answer.ok ? { money: answer.money } : null;
};

function MoneyFigures({ money }: { money: MoneyView }) {
  const t = useT();
  const change = weekChange(money.week, money.weekBefore);
  const before = cents(money.weekBefore);
  const compared =
    change.kind === 'first'
      ? t('usageWeekFirst')
      : change.kind === 'same'
        ? fillTemplate(t('usageWeekSame'), { cost: before })
        : fillTemplate(t(change.kind === 'up' ? 'usageWeekUp' : 'usageWeekDown'), { percent: String(change.percent), cost: before });
  const figures = [
    { key: 'today', label: t('usageTodayCost'), value: money.today, main: true },
    { key: 'week', label: t('usageMoneyWeek'), value: money.week, main: false },
    { key: 'month', label: t('usageMoneyMonth'), value: money.month, main: false },
  ];
  return (
    <>
      <dl className="usage-figures">
        {figures.map((f) => (
          <div key={f.key}>
            <dt>{f.label}</dt>
            <dd>
              <data className={f.main ? 'figure figure-main' : 'figure'} value={String(f.value)}>
                {markEstimate(formatUsd(f.value), money.estimated && f.value > 0)}
              </data>
            </dd>
          </div>
        ))}
      </dl>
      <p className="usage-part-line" data-change={change.kind}>
        {compared}
        {money.estimated && <> {t('usageMoneyEstimated')}</>}
        {money.uncosted > 0 && <> {fillTemplate(t('usageMoneyUncosted'), { n: formatCount(money.uncosted) })}</>}
      </p>
    </>
  );
}

/** One key's own cap for the month, in dollars or tokens, as the person set it in Settings. */
function KeyRow({ account }: { account: AccountView }) {
  const t = useT();
  const { percent, source, monthUsd, monthTokens } = account.usage;
  const text = account.needsSignIn
    ? t('usageKeyRefused')
    : source === 'tokens' && account.capTokens !== null
      ? fillTemplate(t('usageKeyTokens'), { used: formatTokens(monthTokens), cap: formatTokens(account.capTokens) })
      : account.capUsd !== null
        ? fillTemplate(t('usageKeySpent'), { used: formatUsd(monthUsd), cap: formatUsd(account.capUsd) })
        : formatUsd(monthUsd);
  const share = account.needsSignIn || percent === null ? null : Math.round(percent);
  return (
    <LimitGroup name={account.label} detail={engineName(account.engine)}>
      <LimitRow
        label={t('usageMonth')}
        meterLabel={fillTemplate(t('usageLimitMeter'), { plan: account.label, window: t('usageMonth') })}
        percent={share}
        near={share !== null && share >= Math.min(NEAR_PERCENT, account.limitPercent)}
        text={text}
      />
    </LimitGroup>
  );
}

function MoneyDays({ money, todayDay }: { money: MoneyView; todayDay: string }) {
  const t = useT();
  const calendar = useDayCalendar();
  const rows = fold(money.rows, COLORS - 1, t('usageMoneyOther'));
  const names = lastDays(todayDay, MONEY_DAYS);
  const total = money.days.reduce((s, d) => s + d, 0);
  const max = niceCeil(Math.max(0, ...money.days));
  const top = money.days.reduce((best, d, i) => (d > (money.days[best] ?? 0) ? i : best), 0);
  const days = names.map(
    (day, i): ChartDay => ({
      day,
      name: formatDayLong(day, calendar),
      parts: rows.map((r, c) => ({ key: r.engine, value: r.days[i] ?? 0, color: c + 1 })),
      facts: [
        ...rows
          .map((r, c) => ({ key: r.engine, label: r.name, value: r.days[i] ?? 0, color: c + 1 }))
          .filter((f) => rows.length === 1 || f.value > 0)
          .map((f) => ({ ...f, value: cents(f.value) })),
        ...(rows.length > 1 ? [{ key: 'total', label: t('usageMoneyTotal'), value: cents(money.days[i] ?? 0) }] : []),
      ],
    }),
  );
  const title = fillTemplate(t('usageMoneyChart'), { days: String(MONEY_DAYS) });
  const takeaway =
    total > 0
      ? `${fillTemplate(t('usageTakeawayCost'), { days: String(MONEY_DAYS), total: formatUsd(total) })} ${fillTemplate(t('usageTakeawayMost'), {
          day: formatDayLong(names[top] ?? '', calendar),
          value: cents(money.days[top] ?? 0),
        })}`
      : fillTemplate(t('usageMoneyChartNone'), { days: String(MONEY_DAYS) });
  return (
    <DayChart title={title} days={days} max={max} axis={formatUsd} takeaway={takeaway}>
      {/* The table names each colour, so it is the chart's legend too. */}
      <div className="usage-table-wrap" role="region" aria-label={t('usageMoneyTable')} tabIndex={0}>
        <table className="usage-table usage-table--money">
          <thead>
            <tr>
              <th scope="col">{t('usageMoneyProvider')}</th>
              <th scope="col" className="num">
                {t('usageColRuns')}
              </th>
              <th scope="col" className="num">
                {t('kpiToday')}
              </th>
              <th scope="col" className="num">
                {t('usageMoneyWeekShort')}
              </th>
              <th scope="col" className="num">
                {t('usageMoneyMonthShort')}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, c) => (
              <tr key={r.engine} data-engine={r.engine}>
                <th scope="row">
                  <span className="chart-key" data-c={c + 1} aria-hidden="true" />
                  {r.name}
                </th>
                <td className="num">{formatCount(r.runs)}</td>
                <td className="num">{cents(r.today)}</td>
                <td className="num">{cents(r.week)}</td>
                <td className="num">{markEstimate(cents(r.month), r.estimated)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <details className="usage-more">
        <summary>{t('usageShowEachDay')}</summary>
        <div className="usage-table-wrap" role="region" aria-label={t('usageShowEachDay')} tabIndex={0}>
          <table className="usage-table">
            <caption className="sr-only">{title}</caption>
            <thead>
              <tr>
                <th scope="col">{t('usageColDay')}</th>
                {rows.map((r) => (
                  <th key={r.engine} scope="col" className="num">
                    {r.name}
                  </th>
                ))}
                {rows.length > 1 && (
                  <th scope="col" className="num">
                    {t('usageMoneyTotal')}
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {names
                .map((day, i) => ({ day, i }))
                .reverse()
                .map(({ day, i }) => (
                  <tr key={day} data-day={day}>
                    <th scope="row">{formatDayLong(day, calendar)}</th>
                    {rows.map((r) => (
                      <td key={r.engine} className="num">
                        {cents(r.days[i] ?? 0)}
                      </td>
                    ))}
                    {rows.length > 1 && <td className="num">{cents(money.days[i] ?? 0)}</td>}
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </details>
    </DayChart>
  );
}
