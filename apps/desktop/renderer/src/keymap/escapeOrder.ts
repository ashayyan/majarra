/**
 * What Escape ends before it does what it does today, in this order. An open menu or dialog comes
 * before all of them and answers Escape itself.
 */
const ORDER = ['drag', 'voice'] as const;
type Held = (typeof ORDER)[number];

const holds = new Map<symbol, { what: Held; end: () => void }>();

/** While a drag or a voice goes on, Escape calls `end` and nothing else. Call what this returns once it is over. */
export function holdEscape(what: Held, end: () => void): () => void {
  const key = Symbol(what);
  holds.set(key, { what, end });
  return () => void holds.delete(key);
}

/** Ends the first thing in the order, the newest of its kind. False when nothing goes on. */
export function endHeld(): boolean {
  const all = [...holds.values()];
  const next = ORDER.map((what) => all.findLast((h) => h.what === what)).find((h) => h !== undefined);
  next?.end();
  return next !== undefined;
}

/** Whether a menu, a list or a dialog is open over the page. */
export const overlayOpen = (): boolean =>
  [...document.querySelectorAll('[role="menu"], [role="listbox"], [role="dialog"]')].some((el) => el.closest('[hidden], [inert]') === null);
