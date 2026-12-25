import { useEffect, useRef, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { readRunEvent } from '../chat/api';
import { getTeamLive } from './api';
import { readLive, type TeamLiveView } from './live';

export function onTeamLive(bridge: MajarraBridge, listener: (live: TeamLiveView) => void): () => void {
  return (
    bridge.onTeamUpdated?.((payload) => {
      const live = readLive(payload);
      if (live !== null) listener(live);
    }) ?? (() => undefined)
  );
}

/** How a team stands, and when this window heard it: the clocks of roles at work run on from there. */
export interface SeenLive {
  live: TeamLiveView;
  at: number;
}

/**
 * The team and the helpers of a chat, live. Main pushes each change; what was missed is read again when
 * the person comes back to the window, and when a run of this chat ends. Null: there are none.
 */
export function useTeamLive(bridge: MajarraBridge | null, threadId: string | null): SeenLive | null {
  const [seen, setSeen] = useState<{ of: string; value: SeenLive | null } | null>(null);
  /** The chat the team works in: another one than this in the chat of a role. */
  const top = useRef<string | null>(null);
  useEffect(() => {
    if (!bridge || threadId === null) return undefined;
    let on = true;
    /** Counts what was heard: an answer that is older than a push is not taken. */
    let heard = 0;
    top.current = null;
    const put = (live: TeamLiveView | null) => {
      heard += 1;
      top.current = live?.threadId ?? null;
      setSeen({ of: threadId, value: live && { live, at: Date.now() } });
    };
    const read = () => {
      const before = heard;
      void getTeamLive(bridge, threadId).then((answer) => {
        if (on && answer.ok && heard === before) put(answer.value.live);
      });
    };
    read();
    const stops = [
      onTeamLive(bridge, (live) => {
        if (live.threadId === threadId || live.threadId === top.current) put(live);
      }),
      bridge.onRunEvent?.((payload) => {
        const run = readRunEvent(payload);
        if (run?.threadId === threadId && (run.event.type === 'result' || run.event.type === 'error')) read();
      }),
    ];
    window.addEventListener('focus', read);
    return () => {
      on = false;
      window.removeEventListener('focus', read);
      for (const stop of stops) stop?.();
    };
  }, [bridge, threadId]);
  return seen !== null && seen.of === threadId ? seen.value : null;
}
