import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { engineName } from '../bots/engineNames';
import { formatCost } from '../chat/replyMeta';
import { fillTemplate, type TodayUsage } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { useReducedMotion } from '../motion/reducedMotion';
import { ESTIMATE_MARK, formatCount, formatDayCost, formatDayLong } from './format';
import {
  fetchPlanValue,
  parseMonthlyPrice,
  PLAN_NAME_MAX,
  refreshPrices,
  savePlanPrice,
  type ListPriceView,
  type PlanValueAccountView,
  type PlanValueModelView,
  type PlanValueView,
  type RefreshFailure,
  type RefreshResult,
} from './planValue';
import { useCountUp } from './useCountUp';

type Load = { status: 'loading' } | { status: 'error' } | { status: 'absent' } | { status: 'ready'; value: PlanValueView };
type Refresh = { status: 'idle' } | { status: 'running' } | { status: 'done'; result: Extract<RefreshResult, { ok: true }> } | { status: 'failed'; reason: RefreshFailure };

const isAbsent = (code: string) => code === 'NOT_IMPLEMENTED' || code === 'NOT_HANDLED';

const FAILURE_TEXT: Readonly<Record<RefreshFailure, MessageKey>> = {
  network: 'planValueRefreshNetwork',
  status: 'planValueRefreshNetwork',
  tooLarge: 'planValueRefreshInvalid',
  invalid: 'planValueRefreshInvalid',
  unavailable: 'planValueRefreshNetwork',
};

/** How many changed prices show before "Show all". */
const CHANGES_SHOWN = 5;

const money = (usd: number): string => formatCost(usd);
const estimate = (usd: number): string => `${ESTIMATE_MARK}${money(usd)}`;

/**
 * Plan value (2026-12-17): what this month's plan usage would cost at each company's API list
 * prices, next to what the person says the plan costs, per account and per model. Figures roll
 * up to their value; Refresh prices fetches the latest list only when pressed, with a living
 * progress bar, and says what changed. Everything at rest under reduced motion.
 */
export function PlanValueBlock({ bridge, today }: { bridge: MajarraBridge; today?: TodayUsage }) {
  const t = useT();
  const still = useReducedMotion();
  const titleId = useId();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [refresh, setRefresh] = useState<Refresh>({ status: 'idle' });
  const alive = useRef(true);

  const read = useCallback(() => {
    void fetchPlanValue(bridge).then((result) => {
      if (!alive.current) return;
      if (result.ok) setLoad({ status: 'ready', value: result.value });
      else setLoad({ status: isAbsent(result.code) ? 'absent' : 'error' });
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

  const onRefresh = async () => {
    setRefresh({ status: 'running' });
    const result = await refreshPrices(bridge);
    if (!alive.current) return;
    if (result.ok) {
      setRefresh({ status: 'done', result });
      read();
    } else setRefresh({ status: 'failed', reason: result.reason });
  };

  const source = load.status === 'ready' ? load.value.source : null;

  return (
    <section className="plan-value" aria-labelledby={titleId} data-motion={still ? 'still' : 'live'}>
      <h3 id={titleId} className="usage-h3">
        {t('planValueTitle')}
      </h3>
      <p className="usage-part-line">{t('planValueIntro')}</p>
      <p className="usage-part-line plan-value-honest">{t('planValueOnlyMajarra')}</p>
      {today?.listPriceUsd !== undefined && (today.listPricedRuns ?? 0) > 0 && (
        <p className="usage-part-line" data-list-price>
          {fillTemplate(t('usageListPrice'), { n: formatCount(today.listPricedRuns ?? 0), cost: formatDayCost(today.listPriceUsd) })}
        </p>
      )}
      {source && (
        <p className="usage-part-line plan-value-source" data-source={source.kind}>
          {fillTemplate(t(source.kind === 'fetched' ? 'planValueSourceFetched' : 'planValueSourcePinned'), {
            source: source.name,
            date: formatDayLong(source.date),
          })}
        </p>
      )}
      <div className="plan-value-refresh">
        <button type="button" className="btn btn-small" disabled={refresh.status === 'running'} onClick={() => void onRefresh()}>
          {t('planValueRefresh')}
        </button>
        {refresh.status === 'idle' && <p className="field-hint">{t('planValueRefreshHint')}</p>}
        {refresh.status === 'running' && (
          <div className="plan-value-progress" role="status">
            <span className="plan-value-progress-track" aria-hidden="true">
              <span className="plan-value-progress-bar" />
            </span>
            <span className="usage-part-line">{t('planValueRefreshing')}</span>
          </div>
        )}
        {refresh.status === 'failed' && (
          <p className="field-error" role="alert">
            {t(FAILURE_TEXT[refresh.reason])}
          </p>
        )}
        {refresh.status === 'done' && <RefreshSummary result={refresh.result} />}
      </div>
      {load.status === 'loading' && <p className="usage-part-line">{t('usageLoading')}</p>}
      {load.status === 'error' && (
        <div className="usage-retry" role="alert">
          <p>{t('planValueLoadFailed')}</p>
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
      {load.status === 'ready' && load.value.accounts.length === 0 && <p className="usage-part-line">{t('planValueEmpty')}</p>}
      {load.status === 'ready' &&
        load.value.accounts.map((a) => <AccountValue key={a.engine} account={a} bridge={bridge} still={still} onSaved={read} />)}
    </section>
  );
}

function RefreshSummary({ result }: { result: Extract<RefreshResult, { ok: true }> }) {
  const t = useT();
  const lead = fillTemplate(t('planValueRefreshDone'), {
    date: formatDayLong(result.source.date),
    changed: formatCount(result.changedCount),
    added: formatCount(result.addedCount),
  });
  const shown = result.changes.slice(0, CHANGES_SHOWN);
  const rest = result.changes.slice(CHANGES_SHOWN);
  return (
    <div className="plan-value-changes" role="status">
      <p className="usage-part-line">{result.changedCount === 0 && result.addedCount === 0 ? t('planValueRefreshSame') : lead}</p>
      {shown.length > 0 && (
        <ul className="plan-value-change-list">
          {shown.map((c) => (
            <ChangeRow key={c.model} model={c.model} before={c.before} after={c.after} />
          ))}
        </ul>
      )}
      {rest.length > 0 && (
        <details className="usage-more">
          <summary>{fillTemplate(t('planValueRefreshMore'), { count: formatCount(rest.length) })}</summary>
          <ul className="plan-value-change-list">
            {rest.map((c) => (
              <ChangeRow key={c.model} model={c.model} before={c.before} after={c.after} />
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function ChangeRow({ model, before, after }: { model: string; before: ListPriceView; after: ListPriceView }) {
  const t = useT();
  const pair = (a: number, b: number) => (a === b ? money(b) : fillTemplate(t('planValueWas'), { now: money(b), before: money(a) }));
  return (
    <li>
      <bdi className="plan-value-model">{model}</bdi>{' '}
      <span className="usage-part-line">
        {fillTemplate(t('planValueChangeLine'), { input: pair(before.input, after.input), output: pair(before.output, after.output) })}
      </span>
    </li>
  );
}

function AccountValue({
  account,
  bridge,
  still,
  onSaved,
}: {
  account: PlanValueAccountView;
  bridge: MajarraBridge;
  still: boolean;
  onSaved: () => void;
}) {
  const t = useT();
  const nameId = useId();
  const priceId = useId();
  const listShown = useCountUp(account.listUsd, still);
  const planShown = useCountUp(account.monthlyUsd ?? 0, still);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(account.planName ?? '');
  const [price, setPrice] = useState(account.monthlyUsd === null ? '' : String(account.monthlyUsd));
  const [problem, setProblem] = useState<MessageKey | null>(null);
  const [busy, setBusy] = useState(false);
  const engine = engineName(account.engine);

  const save = async (planName: string | null, monthlyUsd: number | null) => {
    setBusy(true);
    const ok = await savePlanPrice(bridge, account.engine, planName, monthlyUsd);
    setBusy(false);
    if (!ok) {
      setProblem('planValueSaveFailed');
      return;
    }
    setProblem(null);
    setEditing(false);
    onSaved();
  };

  const onSubmit = () => {
    const monthly = parseMonthlyPrice(price);
    if (monthly === undefined) {
      setProblem('planValuePriceInvalid');
      return;
    }
    const trimmed = name.trim();
    void save(trimmed === '' ? null : trimmed.slice(0, PLAN_NAME_MAX), monthly);
  };

  return (
    <article className="plan-value-account" data-engine={account.engine}>
      <h4 className="plan-value-engine">
        <bdi>{engine}</bdi>
      </h4>
      <p className="plan-value-line">
        {account.monthlyUsd !== null && (
          <span className="plan-value-plan">
            {account.planName !== null
              ? fillTemplate(t('planValueYourPlan'), { plan: `\u2068${account.planName}\u2069`, price: money(planShown) })
              : fillTemplate(t('planValueYourPlanUnnamed'), { price: money(planShown) })}{' '}
          </span>
        )}
        <span className="plan-value-api">
          {fillTemplate(t(account.monthlyUsd !== null ? 'planValueAtApiSame' : 'planValueAtApi'), { value: estimate(listShown) })}
        </span>
      </p>
      {account.monthlyUsd !== null && account.monthlyUsd > 0 && account.listUsd > 0 && (
        <p className="usage-part-line plan-value-times">
          {fillTemplate(t('planValueTimes'), { times: (account.listUsd / account.monthlyUsd).toFixed(1) })}
        </p>
      )}
      {account.costUsd > 0 && (
        <p className="usage-part-line">{fillTemplate(t('planValueReported'), { cost: money(account.costUsd) })}</p>
      )}
      {account.unpricedTokens > 0 && (
        <p className="usage-part-line">{fillTemplate(t('planValueUnpriced'), { tokens: formatCount(account.unpricedTokens) })}</p>
      )}
      {account.models.length > 0 && <ModelTable models={account.models} engine={engine} />}
      {!editing && (
        <button type="button" className="btn btn-small" onClick={() => setEditing(true)}>
          {account.monthlyUsd === null && account.planName === null ? t('planValueAddPrice') : t('planValueEditPrice')}
        </button>
      )}
      {editing && (
        <form
          className="plan-value-form"
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit();
          }}
        >
          <div className="plan-value-field">
            <label htmlFor={nameId}>{t('planValueNameLabel')}</label>
            <input
              id={nameId}
              type="text"
              value={name}
              maxLength={PLAN_NAME_MAX}
              placeholder={t('planValueNamePlaceholder')}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="plan-value-field">
            <label htmlFor={priceId}>{t('planValuePriceLabel')}</label>
            <input id={priceId} type="text" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
          </div>
          <div className="plan-value-actions">
            <button type="submit" className="btn btn-primary btn-small" disabled={busy}>
              {t('planValueSave')}
            </button>
            <button type="button" className="btn btn-small" disabled={busy} onClick={() => setEditing(false)}>
              {t('planValueCancel')}
            </button>
            {(account.monthlyUsd !== null || account.planName !== null) && (
              <button type="button" className="btn btn-small" disabled={busy} onClick={() => void save(null, null)}>
                {t('planValueClear')}
              </button>
            )}
          </div>
        </form>
      )}
      {problem && (
        <p className="field-error" role="alert">
          {t(problem)}
        </p>
      )}
    </article>
  );
}

function ModelTable({ models, engine }: { models: readonly PlanValueModelView[]; engine: string }) {
  const t = useT();
  const cell = (tokens: number, usd: number | null) => (
    <td className="num">
      {usd !== null && <span className="plan-value-usd">{money(usd)}</span>}
      <span className="usage-part-line plan-value-tokens">{fillTemplate(t('planValueTokens'), { tokens: formatCount(tokens) })}</span>
    </td>
  );
  return (
    <div className="usage-table-wrap" role="region" aria-label={fillTemplate(t('planValueTableRegion'), { engine })} tabIndex={0}>
      <table className="usage-table plan-value-table">
        <thead>
          <tr>
            <th scope="col">{t('planValueColModel')}</th>
            <th scope="col" className="num">
              {t('planValueColInput')}
            </th>
            <th scope="col" className="num">
              {t('planValueColOutput')}
            </th>
            <th scope="col" className="num">
              {t('planValueColCacheRead')}
            </th>
            <th scope="col" className="num">
              {t('planValueColCacheWrite')}
            </th>
            <th scope="col" className="num">
              {t('planValueColTotal')}
            </th>
          </tr>
        </thead>
        <tbody>
          {models.map((m) => (
            <tr key={m.model} data-priced={m.listUsd !== null}>
              <th scope="row">
                <bdi className="plan-value-model">{m.model === '' ? t('planValueNoModel') : m.model}</bdi>
              </th>
              {cell(m.inputTokens, m.inputUsd)}
              {cell(m.outputTokens, m.outputUsd)}
              {cell(m.cacheReadTokens, m.cacheReadUsd)}
              {cell(m.cacheWriteTokens, m.cacheWriteUsd)}
              <td className="num">
                <span className="plan-value-usd">{m.listUsd === null ? t('planValueNoPrice') : estimate(m.listUsd)}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
