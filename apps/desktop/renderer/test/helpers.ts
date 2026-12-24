import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { vi } from 'vitest';

// jsdom swaps the URL class, so resolve sources from the package root (vitest's cwd).
export const readSrc = (rel: string) => readFileSync(join(process.cwd(), rel), 'utf8');
export const listSrc = (dir: string) =>
  readdirSync(join(process.cwd(), dir)).map((f) => [f, readSrc(join(dir, f))] as const);

/** querySelector that fails the test when nothing matches. */
export function one<E extends Element = Element>(root: ParentNode, selector: string): E {
  const el = root.querySelector<E>(selector);
  if (!el) throw new Error(`no element matches ${selector}`);
  return el;
}

/** The first element a render produced. */
export function first(root: ParentNode): Element {
  const el = root.firstElementChild;
  if (!el) throw new Error('render produced nothing');
  return el;
}

/** Elements that carry a brand animation (BRAND.md §6). */
export const animated = (root: ParentNode) => Array.from(root.querySelectorAll<HTMLElement | SVGElement>('.sprite-anim'));

/** True when no animated element in the tree is left running. */
export const allStill = (root: ParentNode) =>
  animated(root).every((el) => (el as HTMLElement).style.animationName === 'none');

/** jsdom has no matchMedia; stub one that answers `reduce` for prefers-reduced-motion. */
export function stubReducedMotion(reduce: boolean) {
  const mql = (query: string) => ({
    matches: reduce && query.includes('prefers-reduced-motion: reduce'),
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  });
  vi.stubGlobal('matchMedia', vi.fn(mql));
  return () => vi.unstubAllGlobals();
}

/** Width of a sprite element in CSS px, from its width attribute or inline size. */
export function cssWidth(el: Element): number {
  const attr = el.getAttribute('width');
  if (attr) return Number(attr);
  return parseFloat((el as HTMLElement).style.inlineSize);
}
