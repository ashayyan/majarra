import { useEffect, useState } from 'react';
import { listBots, type BotSummary, type MajarraBridge } from '../bridge';

export interface BotsState {
  /** Live bots from bot.list, oldest first; null without a bridge, before the first answer or after a failure. */
  bots: readonly BotSummary[] | null;
  /** The last bot.list failed. */
  failed: boolean;
  /** Read bot.list again (after a create, an edit or a delete). */
  reload: () => void;
}

/** The app's bot list (P2-F2): read from main through bot.list, re-read on reload(). */
export function useBots(bridge: MajarraBridge | null): BotsState {
  const [state, setState] = useState<{ bots: readonly BotSummary[] | null; failed: boolean }>({
    bots: null,
    failed: false,
  });
  const [key, setKey] = useState(0);

  useEffect(() => {
    if (!bridge) return;
    let live = true;
    void listBots(bridge).then((result) => {
      if (!live) return;
      // A failed re-read keeps the last good list on screen.
      setState((s) => (result.ok ? { bots: result.bots, failed: false } : { bots: s.bots, failed: true }));
    });
    return () => {
      live = false;
    };
  }, [bridge, key]);

  return { ...state, reload: () => setKey((n) => n + 1) };
}
