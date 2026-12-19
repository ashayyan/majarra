import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { MajarraBridge, ThreadSummary } from '../bridge';
import { listPendingApprovals, readRunEvent } from '../chat/api';
import { botStates, COMET_MS, EMPTY_SKY, skyReducer, type Handoff } from './live';
import type { BotActivity, BotState } from './model';

/** Bot threads asked for waiting approvals when the app opens, most recent first. */
const PENDING_THREADS = 20;
/** A just-finished bot celebrates this long, then goes back to idle. */
const COMPLETE_MS = 3_000;

export interface SkyLiveView {
  states: ReadonlyMap<string, BotState>;
  /** Comets in flight, oldest first; each leaves after COMET_MS. */
  handoffs: readonly Handoff[];
  /** The thread a bot's live run runs in — a waiting run's thread wins, so a pending approval
      opens its real conversation, which is not always the bot's most recent one. Bots whose
      run stopped on an error fall back to the failing thread, so "See why" opens it. */
  activeThreads: ReadonlyMap<string, string>;
  /** Reading/writing while thinking, plus a brief completed mark right after a success. */
  activities: ReadonlyMap<string, BotActivity>;
}

/**
 * Live bot states for the galaxy (P2-F1) and the rail, from run.event. One subscription for the
 * app's life, whatever is on screen. On the first thread list it asks main once which bot threads
 * still have an approval waiting, so a card left open before a reload still shows the gold ring.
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
        ...(event.type === 'tool_call' ? { toolName: event.name } : {}),
        ...(event.type === 'result' ? { completed: event.status === 'completed' } : {}),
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

  // A successful result celebrates for COMPLETE_MS. A timer callback — not the effect body —
  // refreshes the map, so the render itself stays pure; one later timer drops each expiry.
  const [celebrating, setCelebrating] = useState<ReadonlyMap<string, number>>(new Map());
  useEffect(() => {
    const t = setTimeout(
      () =>
        setCelebrating((prev) => {
          const now = Date.now();
          const next = new Map(prev);
          for (const ended of live.lastEnded.values()) {
            if (ended.completed && ended.at + COMPLETE_MS > now) next.set(ended.botId, ended.at + COMPLETE_MS);
          }
          for (const [id, until] of next) if (until <= now) next.delete(id);
          return next;
        }),
      0,
    );
    return () => clearTimeout(t);
  }, [live.lastEnded]);
  useEffect(() => {
    if (celebrating.size === 0) return;
    const until = Math.min(...celebrating.values());
    const t = setTimeout(
      () =>
        setCelebrating((prev) => {
          const now = Date.now();
          const next = new Map([...prev].filter(([, u]) => u > now));
          return next.size === prev.size ? prev : next;
        }),
      Math.max(0, until - Date.now()),
    );
    return () => clearTimeout(t);
  }, [celebrating]);

  const states = useMemo(() => botStates(live), [live]);
  const activeThreads = useMemo(() => {
    const m = new Map<string, string>();
    for (const run of live.runs.values()) if (run.state === 'waiting' || !m.has(run.botId)) m.set(run.botId, run.threadId);
    for (const [botId, threadId] of live.errored) if (!m.has(botId)) m.set(botId, threadId);
    return m;
  }, [live.runs, live.errored]);
  const activities = useMemo(() => {
    const m = new Map<string, BotActivity>();
    for (const [botId, threadId] of activeThreads) {
      const run = [...live.runs.values()].find((r) => r.botId === botId && r.threadId === threadId);
      if (run?.state === 'thinking' && run.activity) m.set(botId, run.activity);
    }
    for (const id of celebrating.keys()) {
      // A fresh run or an error in the same window wins over the celebration mark.
      if (!m.has(id) && !activeThreads.has(id)) m.set(id, 'completed');
    }
    return m;
  }, [live.runs, activeThreads, celebrating]);
  return { states, handoffs, activeThreads, activities };
}
