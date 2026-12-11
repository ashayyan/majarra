/**
 * Opened tool rows of one chat view (P1.5-F2). A stored row's input stays in main until the row is
 * opened; then it is fetched once and kept here, with the row's open state, so a row the
 * virtualized log unmounts and mounts again neither closes nor fetches twice.
 */
export type DetailFetch = (toolRunId: string) => Promise<{ ok: true; input: string } | { ok: false; code: string }>;

export interface ToolDetails {
  isOpen(id: string): boolean;
  setOpen(id: string, open: boolean): void;
  /** The fetched input, once it has arrived. */
  read(id: string): string | undefined;
  /** Fetch the input unless it is here or on its way. Null when it could not be had; the next open tries again. */
  load(id: string): Promise<string | null>;
}

export function createToolDetails(fetch: DetailFetch): ToolDetails {
  const open = new Set<string>();
  const done = new Map<string, string>();
  const asked = new Map<string, Promise<string | null>>();
  return {
    isOpen: (id) => open.has(id),
    setOpen(id, value) {
      if (value) open.add(id);
      else open.delete(id);
    },
    read: (id) => done.get(id),
    load(id) {
      const have = done.get(id);
      if (have !== undefined) return Promise.resolve(have);
      let pending = asked.get(id);
      if (!pending) {
        pending = fetch(id).then((r) => {
          asked.delete(id);
          if (!r.ok) return null;
          done.set(id, r.input);
          return r.input;
        });
        asked.set(id, pending);
      }
      return pending;
    },
  };
}
