import { useSyncExternalStore } from 'react';

/** One choice of the person's, kept on this computer and shared by every place that shows it. */
export interface LocalStore<T> {
  get(): T;
  set(next: T): void;
  subscribe(onChange: () => void): () => void;
}

/**
 * `read` turns what was stored (null: nothing, or not JSON) into a value, whatever it is. Where
 * storage is full or blocked the choice holds for this window only.
 */
export function localStore<T>(key: string, read: (stored: unknown) => T): LocalStore<T> {
  let raw: string | null | undefined;
  let value: T;
  const listeners = new Set<() => void>();
  const stored = (): string | null => {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return raw ?? null;
    }
  };
  const parse = (text: string | null): T => {
    try {
      return read(text === null ? null : JSON.parse(text));
    } catch {
      return read(null);
    }
  };
  const get = (): T => {
    const now = stored();
    if (now !== raw || raw === undefined) {
      raw = now;
      value = parse(now);
    }
    return value;
  };
  return {
    get,
    set(next) {
      const text = JSON.stringify(next);
      try {
        window.localStorage.setItem(key, text);
        raw = undefined;
      } catch {
        raw = text;
        value = next;
      }
      for (const listener of listeners) listener();
    },
    subscribe(onChange) {
      listeners.add(onChange);
      // Another window of the app changed it.
      window.addEventListener('storage', onChange);
      return () => {
        listeners.delete(onChange);
        window.removeEventListener('storage', onChange);
      };
    },
  };
}

export const useLocalStore = <T>(store: LocalStore<T>): T => useSyncExternalStore(store.subscribe, store.get);
