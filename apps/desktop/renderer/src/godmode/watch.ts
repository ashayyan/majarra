/**
 * What acts on its own now, asked of main every two seconds while anything on screen shows it, once
 * for all of them: the bar, a chat's report and "Needs you" never disagree, and a Stop shows in each
 * at once.
 */
import { useCallback, useSyncExternalStore } from 'react';
import type { MajarraBridge } from '../bridge';
import { getPc } from '../pc/api';
import { getGodMode, type GodResult } from './api';

export const GOD_POLL_MS = 2_000;

interface Watch<T> {
  view: T | null;
  readonly listeners: Set<() => void>;
  timer: ReturnType<typeof setInterval> | undefined;
}

function watched<T>(get: (bridge: MajarraBridge) => Promise<GodResult<T>>) {
  const watches = new WeakMap<MajarraBridge, Watch<T>>();
  const watchOf = (bridge: MajarraBridge): Watch<T> => {
    let watch = watches.get(bridge);
    if (!watch) watches.set(bridge, (watch = { view: null, listeners: new Set(), timer: undefined }));
    return watch;
  };

  /** Shows an answer main just gave, without waiting for the next look. */
  const show = (bridge: MajarraBridge, view: T): void => {
    const watch = watchOf(bridge);
    if (JSON.stringify(watch.view) === JSON.stringify(view)) return;
    watch.view = view;
    for (const tell of watch.listeners) tell();
  };

  const useView = (bridge: MajarraBridge | null): T | null => {
    const subscribe = useCallback(
      (tell: () => void) => {
        if (!bridge) return () => undefined;
        const watch = watchOf(bridge);
        watch.listeners.add(tell);
        if (watch.listeners.size === 1) {
          const look = () =>
            void get(bridge).then((r) => {
              if (r.ok && watch.listeners.size > 0) show(bridge, r.value);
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
  };
  return { show, useView };
}

export const { show: showGodView, useView: useGodView } = watched(getGodMode);
/** Which bots hold control of this PC. */
export const { show: showPcView, useView: usePcView } = watched(getPc);
