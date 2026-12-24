import { useEffect, useId, useRef, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { fillTemplate, formatUsd } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { formatCount, formatDayLong } from './format';
import { refreshPrices, type PriceChangeView, type RefreshFailure, type RefreshResult } from './planValue';

type Refresh = { status: 'idle' } | { status: 'running' } | { status: 'done'; result: RefreshResult };

const FAILURE_TEXT: Readonly<Record<RefreshFailure, MessageKey>> = {
  network: 'priceRefreshNetwork',
  status: 'priceRefreshNetwork',
  tooLarge: 'priceRefreshInvalid',
  invalid: 'priceRefreshInvalid',
  unavailable: 'priceRefreshNetwork',
};

/** How many changed prices show before "Show more". */
const CHANGES_SHOWN = 5;

/**
 * The prices behind an estimate, beside what the person's API keys cost: read again only on a press,
 * then what changed. An older main has no such channel, so there is no button.
 */
export function PriceRefresh({ bridge }: { bridge: MajarraBridge }) {
  const t = useT();
  const hintId = useId();
  const [refresh, setRefresh] = useState<Refresh>({ status: 'idle' });
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  if (!bridge.channels.includes('usage.refreshPrices')) return null;

  const running = refresh.status === 'running';
  const read = async () => {
    if (running) return;
    setRefresh({ status: 'running' });
    const result = await refreshPrices(bridge);
    if (alive.current) setRefresh({ status: 'done', result });
  };
  const result = refresh.status === 'done' ? refresh.result : null;

  return (
    <div className="price-refresh">
      {/* Not disabled while it reads, so the keyboard keeps its place. */}
      <button type="button" className="btn btn-small" aria-describedby={hintId} aria-disabled={running || undefined} onClick={() => void read()}>
        {t('priceRefresh')}
      </button>
      <p id={hintId} className="field-hint">
        {t('priceRefreshHint')}
      </p>
      <p className="usage-part-line" role="status">
        {running && t('priceRefreshing')}
        {result?.ok &&
          (result.changedCount === 0 && result.addedCount === 0
            ? t('priceRefreshSame')
            : fillTemplate(t('priceRefreshDone'), {
                source: result.source.name,
                date: formatDayLong(result.source.date),
                changed: formatCount(result.changedCount),
                added: formatCount(result.addedCount),
              }))}
      </p>
      {result?.ok && <Changes changes={result.changes} />}
      {result && !result.ok && (
        <p className="field-error" role="alert">
          {t(FAILURE_TEXT[result.reason])}
        </p>
      )}
    </div>
  );
}

function Changes({ changes }: { changes: readonly PriceChangeView[] }) {
  const t = useT();
  const row = (c: PriceChangeView) => {
    const pair = (key: MessageKey, before: number, now: number) => fillTemplate(t(key), { now: formatUsd(now), before: formatUsd(before) });
    return (
      <li key={c.model}>
        <bdi>{c.model}</bdi>: {pair('priceRefreshInput', c.before.input, c.after.input)}. {pair('priceRefreshOutput', c.before.output, c.after.output)}.
      </li>
    );
  };
  const rest = changes.slice(CHANGES_SHOWN);
  if (changes.length === 0) return null;
  return (
    <>
      <ul>{changes.slice(0, CHANGES_SHOWN).map(row)}</ul>
      {rest.length > 0 && (
        <details className="usage-more">
          <summary>{fillTemplate(t('priceRefreshMore'), { count: formatCount(rest.length) })}</summary>
          <ul>{rest.map(row)}</ul>
        </details>
      )}
    </>
  );
}
