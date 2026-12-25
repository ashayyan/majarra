import { useEffect, useMemo, useState } from 'react';
import { listThreads, onThreadUpdated, type MajarraBridge, type ThreadSummary } from '../bridge';

const NONE: readonly ThreadSummary[] = [];

/**
 * The chats the sidebar's list does not have: the archived ones, and those that left it while the
 * app is open, as they were last. A bot can still wait for the person in one of them.
 */
export function useAwayChats(bridge: MajarraBridge | null, threads: readonly ThreadSummary[], reloadKey: number): readonly ThreadSummary[] {
  const [archived, setArchived] = useState(NONE);
  useEffect(() => {
    if (!bridge) return undefined;
    let live = true;
    void listThreads(bridge, { archived: true }).then((r) => live && r.ok && setArchived(r.threads));
    return () => {
      live = false;
    };
  }, [bridge, reloadKey]);
  useEffect(() => (bridge ? onThreadUpdated(bridge, ({ threadId, title }) => setArchived((was) => (was.some((x) => x.id === threadId) ? was.map((x) => (x.id === threadId ? { ...x, title } : x)) : was))) : undefined), [bridge]);

  const [listed, setListed] = useState(threads);
  const [left, setLeft] = useState(NONE);
  if (listed !== threads) {
    const here = new Set(threads.map((x) => x.id));
    const gone = listed.filter((x) => !here.has(x.id));
    setListed(threads);
    if (gone.length > 0) setLeft([...gone, ...left.filter((x) => !gone.some((g) => g.id === x.id))]);
  }
  return useMemo(() => {
    const known = new Set(threads.map((x) => x.id));
    return [...archived, ...left].filter((x) => !known.has(x.id) && known.add(x.id));
  }, [threads, archived, left]);
}
