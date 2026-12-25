import { useSyncExternalStore } from 'react';
import type { MajarraBridge } from '../bridge';
import type { AllowRuleView } from './alwaysAllow';

/** The Never rule the person just made on a card, for the note that can take it back. */
export interface LastNever {
  readonly bridge: MajarraBridge;
  readonly rule: AllowRuleView;
}

let last: LastNever | null = null;
const listeners = new Set<() => void>();

export function setLastNever(next: LastNever | null): void {
  if (last === next) return;
  last = next;
  for (const tell of listeners) tell();
}

const subscribe = (tell: () => void) => {
  listeners.add(tell);
  return () => listeners.delete(tell);
};

export const useLastNever = (): LastNever | null => useSyncExternalStore(subscribe, () => last);
