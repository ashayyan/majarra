import { useCallback, useState } from 'react';

const PREFIX = 'majarra.rail.folded.';

/** UX-9 (DESIGN.md F11): a rail section folds, and stays folded on this device. Storage can fail. */
export function useFolded(section: string): [boolean, () => void] {
  const key = PREFIX + section;
  const [folded, setFolded] = useState(() => {
    try {
      return window.localStorage.getItem(key) === '1';
    } catch {
      return false;
    }
  });
  const toggle = useCallback(() => {
    setFolded((was) => {
      try {
        if (was) window.localStorage.removeItem(key);
        else window.localStorage.setItem(key, '1');
      } catch {
        // Unavailable storage: the fold still holds for this session.
      }
      return !was;
    });
  }, [key]);
  return [folded, toggle];
}
