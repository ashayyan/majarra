import { useEffect, useState } from 'react';
import { fetchUsageToday, onUsageUpdated, type MajarraBridge } from '../bridge';
import type { TodayUsage } from '../galaxy/model';

/**
 * Today's usage for the header KPI (P1-B5). With a bridge it asks main once (usage.today) and
 * then follows usage.updated, which main pushes after each run's ledger rollup. Until main
 * answers, and with no bridge or no answer at all, it shows `fallback` (the dev page's sample
 * galaxy, else zeros). A push that lands first is never replaced by the older first answer.
 */
export function useTodayUsage(bridge: MajarraBridge | null, fallback: TodayUsage): TodayUsage {
  const [live, setLive] = useState<TodayUsage | null>(null);

  useEffect(() => {
    if (!bridge) return undefined;
    let active = true;
    let pushed = false;
    const off = onUsageUpdated(bridge, (today) => {
      pushed = true;
      setLive(today);
    });
    void fetchUsageToday(bridge).then((today) => {
      if (active && !pushed && today) setLive(today);
    });
    return () => {
      active = false;
      off();
    };
  }, [bridge]);

  return bridge && live ? live : fallback;
}
