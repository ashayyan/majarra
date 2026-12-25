/**
 * What is on now, asked of main every two seconds while anything on screen shows it, once for all
 * of them: the bar, a chat's report and "Needs you" never disagree, and a Stop shows in each at once.
 */
import { useCallback, useSyncExternalStore } from 'react';
import type { MajarraBridge } from '../bridge';
import { getGodMode, type GodView } from './api';

export const GOD_POLL_MS = 2_000;

interface Watch {
  view: GodView | null;
  readonly listeners: Set<() => void>;
  timer: ReturnType<typeof setInterval> | undefined;
}

const watches = new WeakMap<MajarraBridge, Watch>();

function watchOf(bridge: MajarraBridge): Watch {
  let watch = watches.get(bridge);
  if (!watch) watches.set(bridge, (watch = { view: null, listeners: new Set(), timer: undefined }));
  return watch;
}

/** Shows an answer main just gave, without waiting for the next look. */
export function showGodView(bridge: MajarraBridge, view: GodView): void {
  const watch = watchOf(bridge);
  if (JSON.stringify(watch.view) === JSON.stringify(view)) return;
  watch.view = view;
  for (const tell of watch.listeners) tell();
}

export function useGodView(bridge: MajarraBridge | null): GodView | null {
  const subscribe = useCallback(
    (tell: () => void) => {
      if (!bridge) return () => undefined;
      const watch = watchOf(bridge);
      watch.listeners.add(tell);
      if (watch.listeners.size === 1) {
        const look = () =>
          void getGodMode(bridge).then((r) => {
            if (r.ok && watch.listeners.size > 0) showGodView(bridge, r.value);
          });
        look();
        watch.timer = setInterval(look, GOD_POLL_MS);
      }
      return () => {
        watch.listeners.delete(tell);
        if (watch.listeners.size > 0) return;
        clearInterval(watch.timer);
        watch.view = null;
      };
    },
    [bridge],
  );
  return useSyncExternalStore(subscribe, () => (bridge ? watchOf(bridge).view : null));
}
