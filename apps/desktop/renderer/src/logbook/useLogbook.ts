import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { onAuditAppended, type AuditEntry, type MajarraBridge, type ThreadSummary } from '../bridge';
import { listPendingApprovals, readRunEvent } from '../chat/api';
import { toolTarget } from '../chat/tools';
import { fetchAuditPage } from './api';
import {
  filterPayload,
  LOG_PAGE,
  liveStepReducer,
  matchesFilter,
  mergeEntries,
  seedPendingSteps,
  type LiveStep,
  type LogFilter,
} from './model';

/** How many of the newest threads are asked for approvals already waiting when the screen opens. */
const PENDING_THREADS = 20;

export type LogbookStatus = 'loading' | 'error' | 'ready';

export interface LogbookState {
  status: LogbookStatus;
  /** Newest first: the pages read so far plus what arrived live, all passing the filter. */
  entries: readonly AuditEntry[];
  hasMore: boolean;
  older: 'idle' | 'loading' | 'error';
  /** Ids that arrived live since the screen opened (marked on screen). */
  fresh: ReadonlySet<number>;
  /** How many entries arrived live since the screen opened (announced politely). */
  arrived: number;
  /** Runs under way: their latest tool step or waiting approval, newest first. */
  live: readonly LiveStep[];
}

export interface Logbook extends LogbookState {
  filter: LogFilter;
  setFilter: (filter: LogFilter) => void;
  loadOlder: () => void;
  reload: () => void;
}

/**
 * The logbook's data (P4-F1). Reads the first page for the filter (again on each change), pages
 * older entries on request, and while the screen is open takes audit.appended pushes (entries
 * that pass the filter go to the top) and run.event pushes (each run's latest tool step or
 * waiting approval, until its result). An answer older than the newest request is dropped.
 */
export function useLogbook(bridge: MajarraBridge, threads: readonly ThreadSummary[], initial: LogFilter): Logbook {
  const [filter, setFilterState] = useState<LogFilter>(initial);
  const [state, setState] = useState<Omit<LogbookState, 'live'>>({
    status: 'loading',
    entries: [],
    hasMore: false,
    older: 'idle',
    fresh: new Set(),
    arrived: 0,
  });
  const [live, setLive] = useState<readonly LiveStep[]>([]);
  const ticket = useRef(0);
  const filterRef = useRef(filter);
  // Live entries that came while a first page was on its way; merged when it lands.
  const pending = useRef<AuditEntry[]>([]);

  const load = useCallback(
    (next: LogFilter) => {
      const mine = ++ticket.current;
      pending.current = [];
      void fetchAuditPage(bridge, { limit: LOG_PAGE, ...filterPayload(next) }).then((page) => {
        if (mine !== ticket.current) return;
        if (!page.ok) {
          setState((s) => ({ ...s, status: 'error' }));
          return;
        }
        const extra = pending.current.filter((e) => matchesFilter(e, next));
        pending.current = [];
        setState((s) => ({ ...s, status: 'ready', entries: mergeEntries(page.events, extra), hasMore: page.hasMore, older: 'idle' }));
      });
    },
    [bridge],
  );

  useEffect(() => {
    load(filterRef.current);
    return () => {
      // Answers still on the way belong to an unmounted screen.
      ticket.current += 1;
    };
  }, [load]);

  const setFilter = useCallback(
    (next: LogFilter) => {
      filterRef.current = next;
      setFilterState(next);
      setState((s) => ({ ...s, status: 'loading', entries: [], hasMore: false, older: 'idle' }));
      load(next);
    },
    [load],
  );

  const reload = useCallback(() => {
    setState((s) => ({ ...s, status: 'loading' }));
    load(filterRef.current);
  }, [load]);

  const loadOlder = useCallback(() => {
    const oldest = state.entries.at(-1);
    if (state.status !== 'ready' || !state.hasMore || state.older === 'loading' || !oldest) return;
    const mine = ticket.current;
    setState((s) => ({ ...s, older: 'loading' }));
    void fetchAuditPage(bridge, { limit: LOG_PAGE, before: oldest.id, ...filterPayload(filterRef.current) }).then((page) => {
      if (mine !== ticket.current) return;
      if (!page.ok) {
        setState((s) => ({ ...s, older: 'error' }));
        return;
      }
      setState((s) => ({ ...s, entries: mergeEntries(s.entries, page.events), hasMore: page.hasMore, older: 'idle' }));
    });
  }, [bridge, state.entries, state.hasMore, state.older, state.status]);

  // New entries as main writes them.
  useEffect(
    () =>
      onAuditAppended(bridge, (entry) => {
        if (!matchesFilter(entry, filterRef.current)) return;
        setState((s) => {
          if (s.status !== 'ready') {
            pending.current.push(entry);
            return s;
          }
          if (s.entries.some((e) => e.id === entry.id)) return s;
          return { ...s, entries: mergeEntries(s.entries, [entry]), fresh: new Set(s.fresh).add(entry.id), arrived: s.arrived + 1 };
        });
      }),
    [bridge],
  );

  // Runs under way, from run.event: a run's latest tool step or waiting approval.
  const botOf = useRef(new Map<string, string>());
  useLayoutEffect(() => {
    botOf.current = new Map(threads.flatMap((t) => (t.botId ? [[t.id, t.botId] as const] : [])));
  }, [threads]);
  // Runs that ended while the screen was open, so an approval read a moment late can't bring one back.
  const ended = useRef(new Set<string>());
  useEffect(() => {
    if (!bridge.onRunEvent) return;
    return bridge.onRunEvent((payload) => {
      const read = readRunEvent(payload);
      if (!read) return;
      const { threadId, event } = read;
      if (!['tool_call', 'approval_request', 'result', 'error'].includes(event.type)) return;
      if (event.type === 'result' || event.type === 'error') ended.current.add(event.runId);
      const botId = event.botId ?? botOf.current.get(threadId) ?? null;
      const target = event.type === 'tool_call' ? toolTarget(event.input) : null;
      setLive((steps) => liveStepReducer(steps, { threadId, botId, event, target }));
    });
  }, [bridge]);

  // Approvals already waiting when the screen opened: their approval_request came before it did.
  // Asked once, since the thread list re-reads after every run.
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current || threads.length === 0) return;
    asked.current = true;
    const recent = threads.slice(0, PENDING_THREADS);
    void Promise.all(
      recent.map(async (t) =>
        (await listPendingApprovals(bridge, t.id)).map((a) => ({
          runId: a.runId,
          threadId: t.id,
          botId: t.botId ?? null,
          tool: a.tool,
          summary: a.summary,
        })),
      ),
    ).then((lists) => {
      const seeds = lists.flat();
      // setLive after unmount is a no-op in React 19.
      if (seeds.length > 0) setLive((steps) => seedPendingSteps(steps, seeds, ended.current));
    });
  }, [bridge, threads]);

  return { ...state, live, filter, setFilter, loadOlder, reload };
}
