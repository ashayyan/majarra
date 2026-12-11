import type { MajarraBridge } from '../bridge';

/** A thread is warmed at most once in this window (P1.5-B4: main keeps a warm process a while). */
export const PREWARM_WINDOW_MS = 30_000;

/** Typing waits this long after the last keystroke before it warms the thread. */
export const PREWARM_TYPING_DEBOUNCE_MS = 300;

/**
 * Returns warm(threadId): sends engine.prewarm unless that thread was warmed in the last window.
 * True when it sent. Fire and forget: a refusal or failure is ignored, since a cold start
 * only costs time and the send path reports its own errors.
 */
export function createPrewarmer(
  send: (threadId: string) => Promise<unknown>,
  now: () => number = Date.now,
): (threadId: string) => boolean {
  const last = new Map<string, number>();
  return (threadId) => {
    const at = now();
    const before = last.get(threadId);
    if (before !== undefined && at - before < PREWARM_WINDOW_MS) return false;
    last.set(threadId, at);
    try {
      send(threadId).catch(() => undefined);
    } catch {
      // Ignored, like a refusal.
    }
    return true;
  };
}

// One per bridge, so switching threads (a fresh chat view) keeps the window.
const byBridge = new WeakMap<MajarraBridge, (threadId: string) => boolean>();

export function prewarmerFor(bridge: MajarraBridge): (threadId: string) => boolean {
  let warm = byBridge.get(bridge);
  if (!warm) {
    warm = createPrewarmer((threadId) => bridge.invoke('engine.prewarm', { threadId }));
    byBridge.set(bridge, warm);
  }
  return warm;
}
