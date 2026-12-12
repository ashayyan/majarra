import { useCallback, useEffect, useRef, useState } from 'react';
import { onUsageUpdated, type MajarraBridge } from '../bridge';
import { fetchBotUsage, USAGE_BOT_DAYS, type UsageBotRowView, type UsageWeekView } from './api';

export type BotUsageState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; bots: readonly UsageBotRowView[]; week: UsageWeekView };

/**
 * P12-O4: spend per bot and the weekly meter, read from the ledger (usage.bots, usage.week) and
 * read again after every usage.updated push. An answer older than the newest request is dropped.
 */
export function useBotUsage(bridge: MajarraBridge, days: number = USAGE_BOT_DAYS): { state: BotUsageState; reload: () => void } {
  const [state, setState] = useState<BotUsageState>({ status: 'loading' });
  const latest = useRef(0);

  const load = useCallback(() => {
    const ticket = ++latest.current;
    void fetchBotUsage(bridge, days).then((got) => {
      if (ticket !== latest.current) return;
      setState(got ? { status: 'ready', bots: got.bots, week: got.week } : { status: 'error' });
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
