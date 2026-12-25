import { useSyncExternalStore } from 'react';
import type { MajarraBridge } from '../bridge';

/** The person asked for web research and no search key is saved: the composer asks for one. */
let asked: MajarraBridge | null = null;
const listeners = new Set<() => void>();

export function askForKey(bridge: MajarraBridge | null): void {
  asked = bridge;
  listeners.forEach((listen) => listen());
}

const subscribe = (listen: () => void) => {
  listeners.add(listen);
  return () => void listeners.delete(listen);
};
export const useKeyAsked = (): MajarraBridge | null => useSyncExternalStore(subscribe, () => asked);
