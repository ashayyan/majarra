import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { onAuditAppended, onThreadUpdated, readRoom, type AuditEntry, type ChatMode, type MajarraBridge } from '../bridge';
import { getThread, getToolDetail, listPendingApprovals, readRunEvent, reportPaint } from './api';
import { chatReducer, initialChat, QUEUED_ID, type ChatAction, type ChatState, type RunEvent } from './chatState';
import { afterNextPaint, createFrameBatch } from './frameBatch';
import type { LiveRun } from '../shell/liveRuns';
import type { TeamEffort } from '../teams/model';
import { listWaiting } from './queue';
import { onStepOutput } from './essentialsApi';
import { CHAT_READY } from './ready';
import { createToolDetails, stepKey, type ToolDetails } from './toolDetails';

/**
 * How long a room waits for the next member's run to start before it stops showing that member as
 * answering (main skips a member that reached its cap meanwhile, and says nothing). A run that
 * starts later is still picked up.
 */
export const HANDOFF_LAPSE_MS = 20_000;

/**
 * P7-B1: main sends the next waiting message as soon as the run before it ends done. If its run has
 * not started after this long, the view asks main whether the message is still waiting (a cap
 * refused it): then it goes back to the queue for the person.
 */
export const QUEUE_CHECK_MS = 1_500;

/** Messages per history page (P1.5-F2): the newest page opens the thread, older ones come on scroll. */
export const HISTORY_PAGE = 100;

/** What main keeps about the open chat beside its words. */
export interface ChatInfo {
  /** Its own model; '' is the default. */
  model: string;
  engine?: string | undefined;
  /** How long it thinks; undefined is the engine's own level. */
  effort?: TeamEffort | undefined;
  /** Its own mode; null is the bot's level. */
  mode: ChatMode | null;
  /** Its bot; undefined in a plain chat and in a room, null when the bot is gone. */
  botId?: string | null | undefined;
}

export interface ChatRun {
  state: ChatState;
  dispatch: (action: ChatAction) => void;
  /** The open chat's own settings; null until main answered. */
  info: ChatInfo | null;
  setInfo: (change: (now: ChatInfo | null) => ChatInfo) => void;
  /** The chat's title once main gave one. */
  title: string | null;
  setTitle: (title: string) => void;
  /** The chat this view made itself: everything said in it is here already. */
  createdId: string | null;
  /** The view moves to a chat it just made: its events are taken from now on. */
  moveTo: (threadId: string, info: ChatInfo) => void;
  /** Whether this chat is still the one on screen, asked after an answer from main. */
  isOpen: (threadId: string) => boolean;
  /** Keeps the events of chats not shown here, until `release` gives back what came for one (an edit or a new chat's goal on its way). */
  hold: () => void;
  release: (threadId: string | null) => readonly RunEvent[];
  /** `limit`: how many messages, where a page is not enough. */
  loadOlder: (retry?: boolean, limit?: number) => void;
  reload: () => void;
  /** Opened tool rows and their fetched inputs, for this view's life (P1.5-F2). */
  details: ToolDetails | undefined;
}

/**
 * One chat, live: what main stored, the events of its runs, its queue and its older pages.
 * `known`: what runs in this chat now, as the sidebar has it.
 */
export function useChatRun(bridge: MajarraBridge | null, threadId: string | null, { room, known = null }: { room: boolean; known?: LiveRun | null }): ChatRun {
  const [state, dispatch] = useReducer(chatReducer, threadId, initialChat);
  const [kept, setKept] = useState<(ChatInfo & { threadId: string }) | null>(null);
  const [title, setTitle] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  // A chat this view created already holds everything said in it; loading it again would race the
  // reply that is streaming in.
  const createdHere = useRef<string | null>(null);
  const [createdId, setCreatedId] = useState<string | null>(null);
  const chatId = state.threadId;
  const info = kept && kept.threadId === chatId ? kept : null;

  // The thread events belong to. Updated before paint so a run started from a new thread
  // is never filtered out by a stale id.
  const threadRef = useRef(state.threadId);
  /** P7-B1: events of chats not shown here, kept only while an edit or a new chat's goal is on its way. */
  const heldEvents = useRef<Map<string, RunEvent[]> | null>(null);
  useLayoutEffect(() => {
    threadRef.current = state.threadId;
  }, [state.threadId]);

  // P1.5-F1: deltas wait outside React state and are committed at most once per animation
  // frame. Any other event (tool call, approval, end of run) commits the waiting deltas and
  // itself at once, so order holds and nothing but text is held back.
  useEffect(() => {
    if (!bridge?.onRunEvent) return;
    // The commit time stamps the end of a run for the reply time chip (UX-3).
    const batch = createFrameBatch<RunEvent>((events) => dispatch({ type: 'events', events, at: performance.now() }));
    const off = bridge.onRunEvent((payload) => {
      const read = readRunEvent(payload);
      if (!read) return;
      if (read.threadId !== threadRef.current) {
        // P7-B1: the first events of a chat made here may come before its id.
        const held = heldEvents.current;
        if (held) held.set(read.threadId, [...(held.get(read.threadId) ?? []), read.event]);
        return;
      }
      batch.push(read.event);
      if (read.event.type !== 'text_delta') batch.flush();
    });
    return () => {
      off();
      batch.dispose();
    };
  }, [bridge]);

  // Answered on the phone, in the ask bar, or not in time: main's log says so at once, the run only
  // when its step is over. The card here goes then too.
  const onAnswer = useEffectEvent((entry: AuditEntry) => {
    const { runId, summary } = entry;
    const id = state.threadId;
    const open = state.approvals.filter((a) => a.runId === runId && a.status === 'pending');
    if (!bridge || !id || entry.kind !== 'approval_decision' || open.length === 0) return;
    const outcome = summary.includes(': approved by ') ? 'approved' : summary.endsWith(' by user') ? 'denied' : 'expired';
    void listPendingApprovals(bridge, id).then((left) => {
      if (threadRef.current !== id) return;
      for (const a of open) if (!left.some((l) => l.approvalId === a.approvalId)) dispatch({ type: 'decided', approvalId: a.approvalId, outcome });
    });
  });
  useEffect(() => (bridge ? onAuditAppended(bridge, onAnswer) : undefined), [bridge]);

  // The chat was opened, or came back to, while a run works in it: its next event may be minutes away.
  const followId = known?.threadId === chatId && known?.doing !== 'waiting' && state.run === null && state.load === 'ready' ? (known?.runId ?? null) : null;
  const follow = useEffectEvent(() => {
    if (!known || known.doing === 'waiting') return;
    const { runId, botId, doing, tool, since } = known;
    dispatch({ type: 'follow', runId, botId: room ? botId : null, doing, ...(tool && { tool }), at: performance.now() - (Date.now() - since) });
  });
  useEffect(() => {
    if (followId !== null) follow();
  }, [followId]);
  // Its end was missed (it came just before the chat could hear it): the sidebar's word is enough.
  const knownId = known?.runId ?? null;
  useEffect(() => {
    if (knownId === null) return undefined;
    return () => dispatch({ type: 'lost', runId: knownId });
  }, [knownId]);

  // A generated title for this thread (thread.updated) replaces the header at once.
  useEffect(() => {
    if (!bridge) return;
    return onThreadUpdated(bridge, (update) => {
      if (update.threadId === threadRef.current) setTitle(update.title);
    });
  }, [bridge]);

  // Speed telemetry (P1.5-B5): once a run's first text is on screen, tell main after the paint.
  // Once per run; a run with no text is never reported.
  const reported = useRef(new Set<string>());
  const textRunId = state.textRunId;
  useEffect(() => {
    if (!bridge || !textRunId || reported.current.has(textRunId)) return;
    reported.current.add(textRunId);
    afterNextPaint(() => void reportPaint(bridge, textRunId));
  }, [bridge, textRunId]);

  useEffect(() => {
    if (!bridge || !threadId || threadId === createdHere.current) return;
    let current = true;
    // P1-F2c: the thread's pending approvals come with it, so a waiting card is back after a
    // thread switch or reload and its run can still be denied or approved from here.
    // P1.5-F2: only the newest page; older pages come in front as the person scrolls up.
    void Promise.all([
      getThread(bridge, threadId, { limit: HISTORY_PAGE }),
      listPendingApprovals(bridge, threadId),
    ]).then(([r, pending]) => {
      if (!current) return;
      if (r.ok) {
        setTitle(r.thread.title);
        setKept({ threadId, model: r.thread.model ?? '', engine: r.thread.engine, effort: r.thread.effort, mode: r.thread.mode ?? null, botId: r.thread.botId });
        dispatch({
          type: 'loaded',
          messages: r.thread.messages,
          pending,
          hasMore: r.thread.hasMore,
          ...(r.thread.runError && { runError: r.thread.runError }),
        });
      } else {
        dispatch({ type: 'loadFailed' });
      }
    });
    return () => {
      current = false;
    };
  }, [bridge, threadId, attempt]);

  // A run this view did not start (a routine, the ask bar, the phone): main has the prompt it answers.
  const adoptedRun = state.run?.adopted ? state.run.runId : null;
  useEffect(() => {
    if (!bridge || !chatId || !adoptedRun) return undefined;
    let current = true;
    void getThread(bridge, chatId, { limit: HISTORY_PAGE }).then((r) => {
      if (current && r.ok) dispatch({ type: 'adopted', runId: adoptedRun, messages: r.thread.messages });
    });
    return () => {
      current = false;
    };
  }, [bridge, chatId, adoptedRun]);

  // A run ended without its reply on screen: read the chat again, once nothing streams into it.
  const { missed } = state;
  const reread = useRef(0);
  const settled = state.run === null && state.load === 'ready';
  useEffect(() => {
    if (!bridge || !chatId || !settled || missed === reread.current) return undefined;
    let current = true;
    void Promise.all([getThread(bridge, chatId, { limit: HISTORY_PAGE }), listPendingApprovals(bridge, chatId)]).then(([r, pending]) => {
      if (!current) return;
      reread.current = missed;
      if (!r.ok) return;
      dispatch({ type: 'loaded', messages: r.thread.messages, pending, hasMore: r.thread.hasMore, ...(r.thread.runError && { runError: r.thread.runError }) });
    });
    return () => {
      current = false;
    };
  }, [bridge, chatId, settled, missed]);

  // P1.5-F2: the page before the oldest message here, once at a time; a failed page waits for Retry.
  const historyRef = useRef({ history: state.history, first: state.messages[0]?.id, threadId: state.threadId });
  useLayoutEffect(() => {
    historyRef.current = { history: state.history, first: state.messages[0]?.id, threadId: state.threadId };
  });
  const loadOlder = useCallback(
    (retry = false, limit = HISTORY_PAGE) => {
      const { history, first, threadId: id } = historyRef.current;
      if (!bridge || !id || !first || !history.hasMore || history.loading || (history.failed && !retry)) return;
      historyRef.current = { ...historyRef.current, history: { ...history, loading: true } };
      dispatch({ type: 'olderLoading' });
      void getThread(bridge, id, { limit, before: first }).then((r) => {
        if (threadRef.current !== id) return;
        dispatch(r.ok ? { type: 'olderLoaded', messages: r.thread.messages, hasMore: r.thread.hasMore } : { type: 'olderFailed' });
      });
    },
    [bridge],
  );

  // Opened tool rows and their fetched inputs, for this view's life (P1.5-F2).
  const details = useMemo(() => (bridge ? createToolDetails((id) => getToolDetail(bridge, id)) : undefined), [bridge]);
  // What a step prints while it works, for its own row.
  const printsIn = CHAT_READY ? state.threadId : null;
  useEffect(() => {
    if (!bridge || !details || printsIn === null) return undefined;
    return onStepOutput(bridge, (output) => {
      if (output.threadId === printsIn) details.hear(stepKey(output.runId, output.toolCallId), output.chunk);
    });
  }, [bridge, details, printsIn]);

  // P7-B1: the thread's waiting messages, once it is open (rooms answer by their own order: no queue).
  const queueThread = bridge && !room && state.load === 'ready' ? state.threadId : null;
  useEffect(() => {
    if (!bridge || !queueThread) return;
    let current = true;
    void listWaiting(bridge, queueThread).then((r) => {
      if (current && r.ok) dispatch({ type: 'waiting', waiting: r.data });
    });
    return () => {
      current = false;
    };
  }, [bridge, queueThread]);

  // P7-B1: main was to send the next waiting message; if its run has not started, ask main.
  const expected = state.run && state.run.runId === null && state.run.promptId?.startsWith(QUEUED_ID) ? state.run.promptId : null;
  useEffect(() => {
    if (!bridge || !queueThread || !expected) return;
    let current = true;
    const timer = setTimeout(() => {
      void listWaiting(bridge, queueThread).then((r) => {
        if (!current || !r.ok) return;
        if (r.data.some((w) => `${QUEUED_ID}${w.id}` === expected)) dispatch({ type: 'queueLapsed', waiting: r.data });
      });
    }, QUEUE_CHECK_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [bridge, queueThread, expected]);

  // P2-F2: the next room member has not started; if main skipped it, stop waiting after a while.
  const waitingHandoff = state.run !== null && state.run.runId === null && state.run.handoff !== null;
  useEffect(() => {
    if (!waitingHandoff) return;
    const timer = setTimeout(() => dispatch({ type: 'handoffLapsed' }), HANDOFF_LAPSE_MS);
    return () => clearTimeout(timer);
  }, [waitingHandoff, state.run?.botId]);

  const setInfo = useCallback(
    (change: (now: ChatInfo | null) => ChatInfo) => {
      if (chatId) setKept((now) => ({ ...change(now?.threadId === chatId ? now : null), threadId: chatId }));
    },
    [chatId],
  );
  const moveTo = useCallback((id: string, next: ChatInfo) => {
    threadRef.current = id;
    createdHere.current = id;
    setCreatedId(id);
    setKept({ ...next, threadId: id });
  }, []);
  const isOpen = useCallback((id: string) => threadRef.current === id, []);
  const hold = useCallback(() => {
    heldEvents.current = new Map();
  }, []);
  const release = useCallback((id: string | null) => {
    const held = heldEvents.current;
    heldEvents.current = null;
    return (id !== null && held?.get(id)) || [];
  }, []);
  const reload = useCallback(() => {
    dispatch({ type: 'reload' });
    setAttempt((n) => n + 1);
  }, []);

  return { state, dispatch, info, setInfo, title, setTitle, createdId, moveTo, isOpen, hold, release, loadOlder, reload, details };
}

/**
 * P2-B7: the name of the room whose cap a note is about (room.get). `ready` once main answered
 * (or failed: the note then reads without a name); a routine cap has no room to name.
 */
export function useCapRoomName(
  bridge: MajarraBridge | null | undefined,
  cap: { scope: 'room' | 'routine'; scopeId: string } | undefined,
): { ready: boolean; room: string | null } {
  const roomId = cap?.scope === 'room' ? cap.scopeId : null;
  const [answer, setAnswer] = useState<{ roomId: string; name: string | null } | null>(null);
  useEffect(() => {
    if (roomId === null || !bridge) return;
    let live = true;
    void (async () => {
      let name: string | null;
      try {
        const res = (await bridge.invoke('room.get', { roomId })) as { ok?: unknown; data?: unknown } | null;
        name = res?.ok === true ? (readRoom(res.data)?.name ?? null) : null;
      } catch {
        name = null;
      }
      if (live) setAnswer({ roomId, name });
    })();
    return () => {
      live = false;
    };
  }, [bridge, roomId]);
  if (!cap) return { ready: false, room: null };
  if (roomId === null || !bridge) return { ready: true, room: null };
  return answer?.roomId === roomId ? { ready: true, room: answer.name } : { ready: false, room: null };
}
