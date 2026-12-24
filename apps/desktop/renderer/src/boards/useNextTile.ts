import { useEffect, type RefObject } from 'react';
import type { Removed } from './useDesk';
import { focusTile } from './TileBody';

/** After a tile is removed the focus goes to the one beside it, or to the title when none is left. */
export function useNextTile(removed: Removed | null, heading: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    if (removed?.next) focusTile(removed.next);
    else if (removed) heading.current?.focus();
  }, [removed, heading]);
}
