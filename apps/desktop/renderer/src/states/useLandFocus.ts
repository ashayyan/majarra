import { useEffect, useRef, type RefObject } from 'react';

/**
 * A row's button can go once it has done its work: Connect becomes the word Connected. The keyboard
 * then stands on the row itself, not at the top of the page. A row that can take it carries
 * `data-land` and `tabIndex={-1}`; a focus that something else has taken meanwhile is left alone.
 */
export function useLandFocus(root: RefObject<HTMLElement | null>): void {
  const last = useRef<{ control: HTMLElement; row: HTMLElement } | null>(null);

  useEffect(() => {
    const node = root.current;
    if (!node) return;
    const onFocus = (e: FocusEvent) => {
      const control = e.target as HTMLElement;
      const row = control.closest<HTMLElement>('[data-land]');
      last.current = row && row !== control ? { control, row } : null;
    };
    node.addEventListener('focusin', onFocus);
    return () => node.removeEventListener('focusin', onFocus);
  }, [root]);

  useEffect(() => {
    const was = last.current;
    if (!was || was.control.isConnected) return;
    last.current = null;
    const now = document.activeElement;
    if ((now === null || now === document.body) && was.row.isConnected) was.row.focus();
  });
}
