import { useEffect, useState } from 'react';
import type { MajarraBridge, RoutineSummary } from '../bridge';
import { listRoutines } from './api';

export interface RoutinesState {
  /** Routines from routine.list, oldest first; null without a bridge, before the first answer or after a failure. */
  routines: readonly RoutineSummary[] | null;
  failed: boolean;
  /** Read routine.list again (after a change, or a routine.fired push). */
  reload: () => void;
}

/** The app's routines (P5-F4): read from main through routine.list, re-read on reload(). */
export function useRoutines(bridge: MajarraBridge | null): RoutinesState {
  const [state, setState] = useState<{ routines: readonly RoutineSummary[] | null; failed: boolean }>({ routines: null, failed: false });
  const [key, setKey] = useState(0);

  useEffect(() => {
    if (!bridge) return;
    let live = true;
    void listRoutines(bridge).then((result) => {
      if (!live) return;
      // A failed re-read keeps the last good list on screen.
      setState((s) => (result.ok ? { routines: result.value, failed: false } : { routines: s.routines, failed: true }));
    });
    return () => {
      live = false;
    };
  }, [bridge, key]);

  // P5-B6: the tray's Pause all / Resume changes routines while the window is hidden, so read
  // them again when the window comes back.
  useEffect(() => {
    if (!bridge) return;
    const again = () => setKey((n) => n + 1);
    window.addEventListener('focus', again);
    return () => window.removeEventListener('focus', again);
  }, [bridge]);

  return { ...state, reload: () => setKey((n) => n + 1) };
}
