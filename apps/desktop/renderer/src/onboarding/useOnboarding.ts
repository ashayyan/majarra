import { useCallback, useEffect, useState } from 'react';
import type { MajarraBridge, OnboardingState, OnboardingStep } from '../bridge';
import { fetchOnboarding, saveOnboarding } from './api';

export interface OnboardingControl {
  /** The step on screen, or null while the welcome is closed (done, unknown, or no bridge). */
  open: OnboardingStep | null;
  /** Move to a step; saved, so a window closed now resumes there. */
  go: (step: OnboardingStep) => void;
  /** Finished or skipped: closed for good, until the palette opens it again. */
  finish: () => void;
  /** "Show the welcome again" (palette): back to step 1. */
  reopen: () => void;
}

/**
 * The first-run welcome's state (P5-F2), kept in main's settings so it shows once per profile.
 * A failed save keeps the change for this session.
 */
export function useOnboarding(bridge: MajarraBridge | null): OnboardingControl {
  const [state, setState] = useState<OnboardingState | null>(null);

  useEffect(() => {
    if (!bridge) return;
    let live = true;
    void fetchOnboarding(bridge).then((answer) => {
      // A reopen from the palette before main answered wins.
      if (live && answer) setState((s) => s ?? answer);
    });
    return () => {
      live = false;
    };
  }, [bridge]);

  const save = useCallback(
    (next: OnboardingState) => {
      setState(next);
      if (bridge) void saveOnboarding(bridge, next);
    },
    [bridge],
  );

  return {
    open: state && !state.done ? state.step : null,
    go: (step) => save({ done: false, step }),
    finish: () => save({ done: true, step: state?.step ?? 'meet' }),
    reopen: () => save({ done: false, step: 'meet' }),
  };
}
