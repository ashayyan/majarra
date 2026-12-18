import { useEffect, useLayoutEffect, useMemo, useReducer, useRef } from 'react';
import type { MajarraBridge, ThreadSummary } from '../bridge';
import { listPendingApprovals, readRunEvent } from '../chat/api';
import { botStates, COMET_MS, EMPTY_SKY, skyReducer, type Handoff } from './live';
import type { BotState } from './model';

/** Bot threads asked for waiting approvals when the app opens, most recent first. */
const PENDING_THREADS = 20;

export interface SkyLiveView {
  states: ReadonlyMap<string, BotState>;
  /** Comets in flight, oldest first; each leaves after COMET_MS. */
  handoffs: readonly Handoff[];
}

/**
 * Live bot states for the galaxy (P2-F1) and the rail, from run.event. One subscription for the
 * app's life, whatever is on screen. On the first thread list it asks main once which bot threads
 * still have an approval waiting, so a card left open before a reload still shows the waiting ring.
 */
export function useSkyLive(bridge: MajarraBridge | null, threads: readonly ThreadSummary[]): SkyLiveView {
  const [live, dispatch] = useReducer(skyReducer, EMPTY_SKY);
  const botOf = useRef(new Map<string, string>());
  useLayoutEffect(() => {
    botOf.current = new Map(threads.flatMap((t) => (t.botId ? [[t.id, t.botId] as const] : [])));
  }, [threads]);

  useEffect(() => {
    if (!bridge?.onRunEvent) return;
    return bridge.onRunEvent((payload) => {
      const read = readRunEvent(payload);
      if (!read) return;
      const { threadId, event } = read;
      dispatch({
        type: 'event',
        threadId,
        botId: event.botId ?? botOf.current.get(threadId) ?? null,
        runId: event.runId,
        kind: event.type,
        at: Date.now(),
      });
    });
  }, [bridge]);

  // Asked once: the thread list re-reads after every run, the answer must not be thrown away then.
  const asked = useRef(false);
  useEffect(() => {
    if (!bridge || asked.current || threads.length === 0) return;
    asked.current = true;
    const owned = threads.filter((t) => t.botId).slice(0, PENDING_THREADS);
    void Promise.all(
      owned.map(async (t) =>
        (await listPendingApprovals(bridge, t.id)).map((a) => ({ runId: a.runId, threadId: t.id, botId: t.botId ?? '' })),
      ),
    ).then((lists) => {
      const items = lists.flat().filter((i) => i.botId !== '');
      // dispatch after unmount is a no-op in React 19.
      if (items.length > 0) dispatch({ type: 'pending', items });
    });
  }, [bridge, threads]);

  // Each comet leaves after its flight; a timer per comet, nothing ticking otherwise.
  const { handoffs } = live;
  useEffect(() => {
    if (handoffs.length === 0) return;
    const timers = handoffs.map((h) =>
      setTimeout(() => dispatch({ type: 'handoffDone', id: h.id }), Math.max(0, h.at + COMET_MS - Date.now())),
    );
    return () => timers.forEach(clearTimeout);
  }, [handoffs]);

  const states = useMemo(() => botStates(live), [live]);
  return { states, handoffs };
}
