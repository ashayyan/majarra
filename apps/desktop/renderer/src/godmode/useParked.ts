import { useEffect, useMemo, useState } from 'react';
import type { MajarraBridge, ThreadSummary } from '../bridge';
import { waitOf, type NeedsYou } from '../shell/needsYou';
import { getGodReport, type GodReportView } from './api';
import { useGodView } from './watch';

const NONE: readonly NeedsYou[] = [];
/** A report is long and this one is not on screen: read when a count changes, and now and then for a step that took another's place. */
const PARKED_POLL_MS = 15_000;

/** One row a chat: its first parked step. A helper's step belongs to the chat the session is for. */
function rowsOf(reports: readonly GodReportView[], threads: readonly ThreadSummary[]): readonly NeedsYou[] {
  const byId = new Map(threads.map((t) => [t.id, t]));
  const rows = new Map<string, NeedsYou>();
  for (const { session, entries } of reports) {
    const home = session.scope.kind === 'chat' ? session.scope.threadId : null;
    for (const entry of entries) {
      if (entry.kind !== 'parked' || entry.answer !== null) continue;
      const threadId = entry.threadId !== null && byId.has(entry.threadId) ? entry.threadId : home;
      if (threadId === null || rows.has(threadId)) continue;
      rows.set(threadId, { threadId, botId: byId.get(threadId)?.botId ?? null, line: entry.text, kind: 'plan', wait: waitOf(entry.parked), since: Date.parse(entry.at) });
    }
  }
  return [...rows.values()];
}

/** The chats with a parked step, one row each, for "Needs you". */
export function useParked(bridge: MajarraBridge | null, threads: readonly ThreadSummary[]): readonly NeedsYou[] {
  const view = useGodView(bridge);
  const [reports, setReports] = useState<readonly GodReportView[]>([]);
  const waits = (view?.sessions ?? []).filter((s) => s.waiting > 0).map((s) => `${s.id}:${String(s.waiting)}`).join(' ');

  useEffect(() => {
    if (!bridge || waits === '') return undefined;
    let live = true;
    const ids = waits.split(' ').map((w) => w.slice(0, w.lastIndexOf(':')));
    const read = () =>
      void Promise.all(ids.map((id) => getGodReport(bridge, id))).then((all) => {
        if (live) setReports(all.flatMap((r) => (r.ok && r.value.report ? [r.value.report] : [])));
      });
    read();
    const timer = setInterval(read, PARKED_POLL_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [bridge, waits]);

  return useMemo(() => (waits === '' || reports.length === 0 ? NONE : rowsOf(reports, threads)), [reports, threads, waits]);
}
