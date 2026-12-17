import { useCallback, useSyncExternalStore } from 'react';

/**
 * GU-2 (Grok Bot 1.10.0 parity): bots the person tucked away from the rail, kept on this device.
 * Hiding only changes the rail: a hidden bot still answers in its rooms, runs its routines and
 * shows in the palette. Storage can fail; then a hide holds for this session only.
 */

const KEY = 'majarra.rail.hidden-bots';
/** More ids than a person could hide (bots are capped far lower); a longer list is cut. */
const MAX_IDS = 64;
const ID = /^[A-Za-z0-9_-]{1,128}$/;

const EMPTY: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();
/** Kept when storage is unavailable, so a hide still holds for this session. */
let memory: string | null = null;
let cachedRaw: string | null = null;
let cached: ReadonlySet<string> = EMPTY;

function readRaw(): string | null {
  try {
    return window.localStorage.getItem(KEY);
  } catch {
    return memory;
  }
}

function parse(raw: string | null): ReadonlySet<string> {
  if (raw === null) return EMPTY;
  try {
    const list: unknown = JSON.parse(raw);
    if (!Array.isArray(list)) return EMPTY;
    return new Set(list.filter((id): id is string => typeof id === 'string' && ID.test(id)).slice(0, MAX_IDS));
  } catch {
    return EMPTY;
  }
}

function snapshot(): ReadonlySet<string> {
  const raw = readRaw();
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cached = parse(raw);
  }
  return cached;
}

function write(next: ReadonlySet<string>): void {
  const raw = next.size === 0 ? null : JSON.stringify([...next].slice(0, MAX_IDS));
  memory = raw;
  try {
    if (raw === null) window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, raw);
  } catch {
    // Unavailable storage: `memory` keeps it for this session.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // Another window of the app changed it.
  const onStorage = (event: StorageEvent) => {
    if (event.key === KEY) listener();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

export interface HiddenBots {
  readonly hidden: ReadonlySet<string>;
  hide: (botId: string) => void;
  show: (botId: string) => void;
}

/** The rail's hidden bots, shared by every component that asks (the rail and the bot editor). */
export function useHiddenBots(): HiddenBots {
  const hidden = useSyncExternalStore(subscribe, snapshot, () => EMPTY);
  const hide = useCallback((botId: string) => {
    if (!ID.test(botId)) return;
    const now = snapshot();
    if (now.has(botId)) return;
    write(new Set([...now, botId]));
  }, []);
  const show = useCallback((botId: string) => {
    const now = snapshot();
    if (!now.has(botId)) return;
    const next = new Set(now);
    next.delete(botId);
    write(next);
  }, []);
  return { hidden, hide, show };
}
