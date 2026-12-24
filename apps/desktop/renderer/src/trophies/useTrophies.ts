import { useCallback, useEffect, useRef, useState } from 'react';
import type { EquippedView, MajarraBridge, TrophyId, TrophyStateView } from '../bridge';
import { equipReward, getTrophies, markTrophiesSeen, type EquipRequest } from './api';

/** How often the window looks for newly earned trophies while it is open. */
export const TROPHY_LOOK_MS = 120_000;

export interface Trophies {
  readonly state: TrophyStateView | null;
  /** The last read did not work; the state from before stays. */
  readonly failed: boolean;
  /** Read again now (after a screen opens, or a job finishes). */
  readonly refresh: () => void;
  readonly markSeen: (ids: readonly TrophyId[]) => void;
  /** Wear or take off a reward; resolves false when it was refused. */
  readonly equip: (request: EquipRequest) => Promise<boolean>;
}

/**
 * The window's one view of trophies and the season (2026-12-17): read at start, every two
 * minutes while the window is shown, and when it comes back into focus. Quiet: a failed read
 * keeps what it had, and only the Trophies screen says so.
 */
export function useTrophies(bridge: MajarraBridge | null): Trophies {
  const [state, setState] = useState<TrophyStateView | null>(null);
  const [failed, setFailed] = useState(false);
  const alive = useRef(true);
  const usable = bridge !== null && bridge.channels.includes('trophies.get');

  const refresh = useCallback(() => {
    if (!bridge || !usable) return;
    void getTrophies(bridge).then((r) => {
      if (!alive.current) return;
      setFailed(!r.ok);
      if (r.ok) setState(r.state);
    });
  }, [bridge, usable]);

  useEffect(() => {
    alive.current = true;
    if (!usable) return undefined;
    refresh();
    const timer = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState !== 'hidden') refresh();
    }, TROPHY_LOOK_MS);
    window.addEventListener('focus', refresh);
    return () => {
      alive.current = false;
      clearInterval(timer);
      window.removeEventListener('focus', refresh);
    };
  }, [refresh, usable]);

  const markSeen = useCallback(
    (ids: readonly TrophyId[]) => {
      if (!bridge || ids.length === 0) return;
      setState((s) => (s ? { ...s, trophies: s.trophies.map((t) => (ids.includes(t.id) ? { ...t, seen: true } : t)) } : s));
      void markTrophiesSeen(bridge, ids);
    },
    [bridge],
  );

  const equip = useCallback(
    async (request: EquipRequest) => {
      if (!bridge) return false;
      const r = await equipReward(bridge, request);
      if (!r.ok) return false;
      const equipped: EquippedView = r.equipped;
      if (alive.current) setState((s) => (s ? { ...s, equipped } : s));
      return true;
    },
    [bridge],
  );

  return { state, failed, refresh, markSeen, equip };
}
