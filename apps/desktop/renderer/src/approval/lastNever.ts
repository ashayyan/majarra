import { useSyncExternalStore } from 'react';
import type { MajarraBridge } from '../bridge';
import { onRulesChanged, type AllowRuleView } from './alwaysAllow';

/** The Never rule the person just made on a card, for the note that can take it back. */
export interface LastNever {
  readonly bridge: MajarraBridge;
  readonly rule: AllowRuleView;
  /** Its own Undo is taking the rule back: the note stays to say so. */
  readonly undoing?: true;
}

let last: LastNever | null = null;
const listeners = new Set<() => void>();

export function setLastNever(next: LastNever | null): void {
  if (last === next) return;
  last = next;
  for (const tell of listeners) tell();
}

// Taken away in Settings: what the note says is not true any more.
onRulesChanged((removed) => {
  if (last !== null && last.rule.id === removed && !last.undoing) setLastNever(null);
});

const subscribe = (tell: () => void) => {
  listeners.add(tell);
  return () => listeners.delete(tell);
};

export const useLastNever = (): LastNever | null => useSyncExternalStore(subscribe, () => last);
