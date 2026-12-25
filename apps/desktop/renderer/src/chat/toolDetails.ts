/**
 * Opened tool rows of one chat view (P1.5-F2). A stored row's input stays in main until the row is
 * opened; then it is fetched once and kept here, with the row's open state, so a row the
 * virtualized log unmounts and mounts again neither closes nor fetches twice.
 */
export type DetailFetch = (toolRunId: string) => Promise<{ ok: true; input: string } | { ok: false; code: string }>;

export interface ToolDetails {
  /** Undefined: the person neither opened nor folded it. */
  isOpen(id: string): boolean | undefined;
  setOpen(id: string, open: boolean): void;
  /** The fetched input, once it has arrived. */
  read(id: string): string | undefined;
  /** Fetch the input unless it is here or on its way. Null when it could not be had; the next open tries again. */
  load(id: string): Promise<string | null>;
  /** What a step prints while it works, by its stepKey, and the last PRINTED_MAX characters of it. */
  hear(id: string, chunk: string): void;
  printed(id: string): Printed | undefined;
  subscribe(onPrint: () => void): () => void;
}

/** One step of one run: two runs may name their steps alike. */
export const stepKey = (runId: string | null | undefined, toolCallId: string): string => (runId ? `${runId}/${toolCallId}` : toolCallId);

export const PRINTED_MAX = 4_000;
export interface Printed {
  text: string;
  /** What came before `text` is gone. */
  cut: boolean;
}

export function createToolDetails(fetch: DetailFetch): ToolDetails {
  const open = new Map<string, boolean>();
  const prints = new Map<string, Printed>();
  const heard = new Set<() => void>();
  const done = new Map<string, string>();
  const asked = new Map<string, Promise<string | null>>();
  return {
    isOpen: (id) => open.get(id),
    setOpen: (id, value) => void open.set(id, value),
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
    hear(id, chunk) {
      const was = prints.get(id);
      const all = (was?.text ?? '') + chunk;
      prints.set(id, { text: all.slice(-PRINTED_MAX), cut: was?.cut === true || all.length > PRINTED_MAX });
      for (const tell of heard) tell();
    },
    printed: (id) => prints.get(id),
    subscribe(onPrint) {
      heard.add(onPrint);
      return () => heard.delete(onPrint);
    },
  };
}
