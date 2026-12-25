import { useCallback, useEffect, useRef, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { readFilesChanged } from '../sheets/api';
import { libraryPage, type LibraryItem, type LibraryQuery } from './api';

export interface LibraryList {
  /** Null: not read yet. */
  items: readonly LibraryItem[] | null;
  more: boolean;
  failed: boolean;
  /** Older ones are on their way. */
  reading: boolean;
  older: () => void;
  reload: () => void;
}

type Held = { items: readonly LibraryItem[] | null; more: boolean; failed: boolean };

/** At least this many, a page at a time; null when a page could not be read. */
async function readTo(bridge: MajarraBridge, query: LibraryQuery, count: number): Promise<{ items: LibraryItem[]; more: boolean } | null> {
  let items: LibraryItem[] = [];
  let more = true;
  while (more && (items.length === 0 || items.length < count)) {
    const page = await libraryPage(bridge, query, items.at(-1)?.at);
    if (!page) return null;
    items = [...items, ...page.items];
    more = page.more && page.items.length > 0;
  }
  return { items, more };
}

/** What was made, for one search. A new thing comes in on its own, and what was read already stays on screen meanwhile. */
export function useLibrary(bridge: MajarraBridge, { find, kind, botId }: LibraryQuery): LibraryList {
  const [held, setHeld] = useState<Held>({ items: null, more: false, failed: false });
  const [reading, setReading] = useState(false);
  const newest = useRef(0);
  const shown = useRef(0);

  const read = useCallback(
    (count: number): Promise<void> => {
      const mine = ++newest.current;
      const query = { ...(find !== undefined && { find }), ...(kind !== undefined && { kind }), ...(botId !== undefined && { botId }) };
      return readTo(bridge, query, count).then((answer) => {
        if (mine !== newest.current) return;
        if (answer) shown.current = answer.items.length;
        setHeld((was) => (answer ? { ...answer, failed: false } : { ...was, failed: true }));
      });
    },
    [bridge, find, kind, botId],
  );

  useEffect(() => void read(0), [read]);
  useEffect(() => bridge.onFilesChanged?.((payload) => void (readFilesChanged(payload)?.kind === 'library' && read(shown.current))), [bridge, read]);

  return {
    ...held,
    reading,
    older: () => {
      setReading(true);
      void read(shown.current + 1).then(() => setReading(false));
    },
    reload: () => {
      setHeld((was) => ({ ...was, failed: false }));
      void read(shown.current);
    },
  };
}
