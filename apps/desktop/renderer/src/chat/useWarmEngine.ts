import { useEffect, useLayoutEffect, useRef } from 'react';
import type { MajarraBridge } from '../bridge';
import { PREWARM_TYPING_DEBOUNCE_MS, prewarmerFor } from './prewarm';

/**
 * P1.5-B4: starts the chat's engine before the person sends: once the opened chat has loaded, and
 * again shortly after they type (call what this returns on each change of the box).
 * `warmable` is the chat it may be done for now; null while a turn of it runs.
 */
export function useWarmEngine(bridge: MajarraBridge | null, warmable: string | null, openedId: string | null): () => void {
  const warmableRef = useRef(warmable);
  useLayoutEffect(() => {
    warmableRef.current = warmable;
  }, [warmable]);
  const openedWarm = useRef(false);
  useEffect(() => {
    if (!bridge || !openedId || openedWarm.current || openedId !== warmableRef.current) return;
    openedWarm.current = true;
    prewarmerFor(bridge)(openedId);
  }, [bridge, openedId]);
  const typingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (typingTimer.current) clearTimeout(typingTimer.current);
    },
    [],
  );
  return () => {
    if (!bridge || !warmableRef.current) return;
    if (typingTimer.current) clearTimeout(typingTimer.current);
    typingTimer.current = setTimeout(() => {
      typingTimer.current = null;
      const id = warmableRef.current;
      if (id) prewarmerFor(bridge)(id);
    }, PREWARM_TYPING_DEBOUNCE_MS);
  };
}
