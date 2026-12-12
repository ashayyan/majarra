import { useSyncExternalStore } from 'react';

/**
 * Where a recorded workflow is between the recording bar and the skills section (P12-S2): being
 * recorded, nothing caught, or a draft that waits for one try in a chat before it can be saved.
 * Kept in this renderer only, never on disk: closing Majarra drops an unsaved draft.
 */
export type RecordedDraft =
  | { phase: 'recording'; botId: string | null }
  | { phase: 'empty'; botId: string | null }
  | {
      phase: 'draft';
      botId: string | null;
      name: string;
      description: string;
      body: string;
      /** Steps that ask the person to type a password, card number or code themselves. */
      secret: number;
      /** True once the person sent it to a chat to try. Save waits for this. */
      tried: boolean;
    };

let current: RecordedDraft | null = null;
const listeners = new Set<() => void>();

export function recordedDraft(): RecordedDraft | null {
  return current;
}

export function setRecordedDraft(next: RecordedDraft | null): void {
  current = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useRecordedDraft(): RecordedDraft | null {
  return useSyncExternalStore(subscribe, recordedDraft, recordedDraft);
}
