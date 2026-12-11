import { useEffect, useState } from 'react';
import { onUsageUpdated, type MajarraBridge, type ThreadSummary } from '../bridge';
import { fetchUsageRuns } from '../usage/api';

/** Bot threads read at most, most recently active first. */
const SPEND_THREADS = 24;
/** usage.updated comes after every rollup; read again once they settle. */
const SETTLE_MS = 1_500;

const localDay = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
};

/**
 * What each bot spent today (P2-F1), from the ledger main already keeps: usage.runs of the bot
 * threads touched today (a thread not updated today has no run today). Room runs are not
 * counted: the ledger does not say which member ran them. Reads only while the galaxy is shown.
 */
export function useBotSpend(bridge: MajarraBridge | null, threads: readonly ThreadSummary[]): ReadonlyMap<string, number> {
  const [spend, setSpend] = useState<ReadonlyMap<string, number>>(new Map());
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!bridge) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = onUsageUpdated(bridge, () => {
      clearTimeout(timer);
      timer = setTimeout(() => setVersion((n) => n + 1), SETTLE_MS);
    });
    return () => {
      clearTimeout(timer);
      off();
    };
  }, [bridge]);

  useEffect(() => {
    if (!bridge) return;
    const today = localDay(new Date().toISOString());
    const owned = threads.filter((t) => t.botId && localDay(t.updatedAt) === today).slice(0, SPEND_THREADS);
    let alive = true;
    void Promise.all(
      owned.map(async (t) => {
        const runs = (await fetchUsageRuns(bridge, t.id)) ?? [];
        const usd = runs.reduce((n, r) => n + (localDay(r.startedAt) === today ? (r.costUsd ?? 0) : 0), 0);
        return [t.botId ?? '', usd] as const;
      }),
    ).then((pairs) => {
      if (!alive) return;
      const next = new Map<string, number>();
      for (const [id, usd] of pairs) if (id) next.set(id, (next.get(id) ?? 0) + usd);
      setSpend(next);
    });
    return () => {
      alive = false;
    };
  }, [bridge, threads, version]);

  return spend;
}
