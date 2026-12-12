import { useCallback, useEffect, useRef, useState } from 'react';
import { onUsageUpdated, type MajarraBridge } from '../bridge';
import { fetchUsageSeries, type UsageSeriesDayView } from './api';

export type UsageSeriesState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; days: readonly UsageSeriesDayView[] };

/**
 * P5-F1: the dashboard's series for the chosen range (usage.series), read again after every
 * usage.updated push and whenever the range changes. A push keeps the numbers on screen until the
 * new ones land; an answer older than the newest request is dropped.
 */
export function useUsageSeries(bridge: MajarraBridge, days: number): { state: UsageSeriesState; reload: () => void } {
  const [state, setState] = useState<UsageSeriesState>({ status: 'loading' });
  const latest = useRef(0);

  const load = useCallback(() => {
    const ticket = ++latest.current;
    void fetchUsageSeries(bridge, days).then((got) => {
      if (ticket !== latest.current) return;
      setState(got ? { status: 'ready', days: got } : { status: 'error' });
    });
  }, [bridge, days]);

  useEffect(() => {
    load();
    const off = onUsageUpdated(bridge, () => load());
    return () => {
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
