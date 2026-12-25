import { startTransition, useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useReducer, useRef } from 'react';
import { onAuditAppended, type AuditEntry, type MajarraBridge, type ThreadSummary } from '../bridge';
import { listPendingApprovals, readRunEvent, readRunStart } from '../chat/api';
import { endedAtLimit } from '../chat/chatState';
import { botStates, COMET_MS, EMPTY_SKY, skyReducer, type Handoff } from './live';
import type { BotState } from './model';
import { askLine, NO_RUNS, runsReducer, type LiveRun } from '../shell/liveRuns';

/** Chats asked for waiting approvals when the app opens, most recent first. */
const PENDING_THREADS = 20;

const NONE_AWAY: readonly ThreadSummary[] = [];

export interface SkyLiveView {
  states: ReadonlyMap<string, BotState>;
  /** Comets in flight, oldest first; each leaves after COMET_MS. */
  handoffs: readonly Handoff[];
  /** Every run in progress, plain chats too, oldest first. */
  runs: readonly LiveRun[];
  /** Main refused a bot's message at its daily cap, so no run says it. */
  atLimit: (botId: string) => void;
}

/**
 * Live bot states for the galaxy (P2-F1) and the rail, from run.event. One subscription for the
 * app's life, whatever is on screen. On the first thread list it asks main once which chats still
 * have an approval waiting, so a card left open before a reload still says it needs the person.
 * `away`: the chats that are not in the list (useAwayChats); a bot can wait in one of them too.
 */
export function useSkyLive(bridge: MajarraBridge | null, threads: readonly ThreadSummary[], away: readonly ThreadSummary[] = NONE_AWAY): SkyLiveView {
  const [live, dispatch] = useReducer(skyReducer, EMPTY_SKY);
  const [now, note] = useReducer(runsReducer, NO_RUNS);
  const botOf = useRef(new Map<string, string>());
  useLayoutEffect(() => {
    botOf.current = new Map([...threads, ...away].flatMap((t) => (t.botId ? [[t.id, t.botId] as const] : [])));
  }, [threads, away]);

  useEffect(() => {
    if (!bridge?.onRunEvent) return;
    return bridge.onRunEvent((payload) => {
      const began = readRunStart(payload);
      if (began) {
        const run = { ...began, botId: began.botId ?? botOf.current.get(began.threadId) ?? null, at: Date.now() };
        startTransition(() => {
          note({ type: 'started', ...run });
          dispatch({ type: 'event', kind: 'run_started', ...run });
        });
        return;
      }
      const read = readRunEvent(payload);
      if (!read) return;
      const { threadId, event } = read;
      const botId = event.botId ?? botOf.current.get(threadId) ?? null;
      const at = Date.now();
      // It renders the whole shell, so it waits behind the reply's own words (e2e/tests/speed.spec.ts).
      startTransition(() => {
        note({ type: 'event', threadId, botId, at, event });
        dispatch({ type: 'event', threadId, botId, runId: event.runId, kind: event.type, at, limit: endedAtLimit(event) });
      });
    });
  }, [bridge]);

  // Main logs every answer to a question, whoever gave it: this chat, the ask bar, the phone or the
  // time limit. The run says nothing until its step is over, so the log is what ends the wait.
  const onAnswer = useEffectEvent((entry: AuditEntry) => {
    const { runId } = entry;
    const run = runId === null ? undefined : now.runs.get(runId);
    if (!bridge || entry.kind !== 'approval_decision' || runId === null || run?.doing !== 'waiting') return;
    const at = Date.now();
    void listPendingApprovals(bridge, run.threadId).then((all) => {
      const left = all.filter((a) => a.runId === runId).map((a) => askLine(a.tool, a.summary));
      note({ type: 'answered', runId, approved: entry.summary.includes(': approved by '), left, at });
      if (left.length === 0) dispatch({ type: 'answered', runId });
    });
  });
  useEffect(() => (bridge ? onAuditAppended(bridge, onAnswer) : undefined), [bridge]);

  // Each list is asked once: it is read again after every run, the answer must not be thrown away then.
  const asked = useRef({ threads: false, away: false });
  const askPending = useEffectEvent((chats: readonly ThreadSummary[]) => {
    if (!bridge) return;
    const at = Date.now();
    void Promise.all(
      chats.slice(0, PENDING_THREADS).map(async (t) =>
        (await listPendingApprovals(bridge, t.id)).map((a) => ({ runId: a.runId, threadId: t.id, botId: t.botId ?? null, line: askLine(a.tool, a.summary), at })),
      ),
    ).then((lists) => {
      const items = lists.flat();
      // dispatch after unmount is a no-op in React 19.
      if (items.length === 0) return;
      note({ type: 'pending', items });
      dispatch({ type: 'pending', items: items.flatMap((i) => (i.botId === null ? [] : [{ runId: i.runId, threadId: i.threadId, botId: i.botId }])) });
    });
  });
  useEffect(() => {
    if (!bridge) return;
    for (const [list, chats] of [['threads', threads], ['away', away]] as const) {
      if (asked.current[list] || chats.length === 0) continue;
      asked.current[list] = true;
      askPending(chats);
    }
  }, [bridge, threads, away]);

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
  const runs = useMemo(() => [...now.runs.values()], [now]);
  const atLimit = useCallback((botId: string) => dispatch({ type: 'limit', botId }), []);
  return { states, handoffs, runs, atLimit };
}
