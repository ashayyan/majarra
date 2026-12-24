import { useSyncExternalStore } from 'react';
import type { MajarraBridge } from '../bridge';

/** What the person did to a chat and can still undo, or what came of it, for the notices' tray. */
export interface PutAway {
  kind: 'deleted' | 'archived' | 'saved' | 'failed' | 'late';
  threadId: string;
  name: string;
  /** When it can no longer be undone, or when it goes by itself. Null: it stays until it is answered. */
  until: number | null;
}

/** How long a line that asks nothing stays. */
const SAID_MS = 8_000;
const NONE: readonly PutAway[] = [];

interface Store {
  list: readonly PutAway[];
  heard: Set<() => void>;
}
const stores = new WeakMap<MajarraBridge, Store>();
const storeOf = (bridge: MajarraBridge): Store => {
  const known = stores.get(bridge);
  if (known) return known;
  const made: Store = { list: NONE, heard: new Set() };
  stores.set(bridge, made);
  return made;
};
function write(bridge: MajarraBridge, change: (list: readonly PutAway[]) => readonly PutAway[]): void {
  const store = storeOf(bridge);
  store.list = change(store.list);
  store.heard.forEach((tell) => tell());
}

/** One line per chat: the newest thing done to it, first. */
export function tellPutAway(bridge: MajarraBridge, kind: PutAway['kind'], chat: { id: string; title: string }, undoMs: number | null = kind === 'saved' ? SAID_MS : null): void {
  const line: PutAway = { kind, threadId: chat.id, name: chat.title, until: undoMs === null ? null : Date.now() + undoMs };
  write(bridge, (list) => [line, ...list.filter((x) => x.threadId !== chat.id)]);
}
export const dropPutAway = (bridge: MajarraBridge, threadId: string): void => write(bridge, (list) => list.filter((x) => x.threadId !== threadId));

export function usePutAway(bridge: MajarraBridge): readonly PutAway[] {
  const store = storeOf(bridge);
  return useSyncExternalStore(
    (tell) => {
      store.heard.add(tell);
      return () => store.heard.delete(tell);
    },
    () => store.list,
  );
}
