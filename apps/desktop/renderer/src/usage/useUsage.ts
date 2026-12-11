import { useCallback, useEffect, useRef, useState } from 'react';
import { onUsageUpdated, type MajarraBridge } from '../bridge';
import { fetchRecentRuns, fetchUsageDaily, USAGE_DAYS, type UsageDayView, type UsageRunView } from './api';

export type UsageState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; days: readonly UsageDayView[]; runs: readonly UsageRunView[] };

/**
 * The usage screen's data (P1-F3): the last USAGE_DAYS days (usage.daily) and the recent runs
 * (usage.runs per thread). Reads again after every usage.updated push, which main sends after
 * each ledger rollup; a reload keeps the numbers on screen until the new ones land. An answer
 * older than the newest request is dropped.
 */
export function useUsage(bridge: MajarraBridge): { state: UsageState; reload: () => void } {
  const [state, setState] = useState<UsageState>({ status: 'loading' });
  const latest = useRef(0);

  const load = useCallback(() => {
    const ticket = ++latest.current;
    void Promise.all([fetchUsageDaily(bridge, USAGE_DAYS), fetchRecentRuns(bridge)]).then(([days, runs]) => {
      if (ticket !== latest.current) return;
      setState(days && runs ? { status: 'ready', days, runs } : { status: 'error' });
    });
  }, [bridge]);

  useEffect(() => {
    load();
    const off = onUsageUpdated(bridge, () => load());
    return () => {
      // Answers still on the way belong to an unmounted screen.
      latest.current += 1;
      off();
    };
  }, [bridge, load]);

  const reload = useCallback(() => {
    setState({ status: 'loading' });
    load();
  }, [load]);

  return { state, reload };
}
