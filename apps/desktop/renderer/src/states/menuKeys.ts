import type { KeyboardEvent } from 'react';

/** What can be chosen in an open menu, in order. */
export const entries = (list: HTMLElement | null): HTMLElement[] => [...(list?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not(:disabled)') ?? [])];

/** The keys of an open menu: arrows, Home and End move, Escape goes back to what opened it, Tab goes on. */
export function menuKey(e: KeyboardEvent<HTMLElement>, back: () => void, leave: () => void): void {
  const all = entries(e.currentTarget);
  const at = all.indexOf(document.activeElement as HTMLElement);
  let to: number;
  switch (e.key) {
    case 'ArrowDown':
      to = (at + 1) % all.length;
      break;
    case 'ArrowUp':
      to = (at - 1 + all.length) % all.length;
      break;
    case 'Home':
      to = 0;
      break;
    case 'End':
      to = all.length - 1;
      break;
    case 'Escape':
      // Only the menu closes, never the screen or the sheet around it.
      e.preventDefault();
      e.stopPropagation();
      back();
      return;
    case 'Tab':
      leave();
      return;
    default:
      return;
  }
  e.preventDefault();
  all[to]?.focus();
}
