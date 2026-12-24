import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from '@testing-library/react';
import { vi } from 'vitest';
import { toolWords } from '../src/chat/toolWords';
import en from '../src/i18n/en.json';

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

/** An approval's name: who asks, and to do what. */
export const askOf = (tool: string, who = en.approvalSomeone) => en.approvalTitle.replace('{name}', who).replace('{act}', toolWords(tool, 'do'));
/** The settled record of one: "You allowed a command." */
export const recordOf = (tool: string, how: 'approvalApproved' | 'approvalDenied' | 'approvalExpired') => en[how].replace('{what}', toolWords(tool, 'thing'));
/** What its yes button says: the step itself. */
export const yesTo = (tool: string) => toolWords(tool, 'do').replace(/^./, (c) => c.toUpperCase());

/** Elements that carry a brand animation (STYLE.md §5). */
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

/** A matchMedia for a window `width` px wide that can be resized. Call `restore` when done. */
export function fakeWindow(width: number) {
  const original = window.matchMedia;
  const originalWidth = window.innerWidth;
  const setWidth = (px: number) => Object.defineProperty(window, 'innerWidth', { value: px, configurable: true, writable: true });
  setWidth(width);
  let current = width;
  const lists: { listeners: Set<() => void> }[] = [];
  const matches = (query: string) => {
    const min = /min-width:\s*(\d+(?:\.\d+)?)px/.exec(query);
    const max = /max-width:\s*(\d+(?:\.\d+)?)px/.exec(query);
    if (!min && !max) return false;
    return (!min || current >= Number(min[1])) && (!max || current <= Number(max[1]));
  };
  window.matchMedia = ((query: string) => {
    const listeners = new Set<() => void>();
    lists.push({ listeners });
    return {
      get matches() {
        return matches(query);
      },
      media: query,
      addEventListener: (_: string, l: () => void) => listeners.add(l),
      removeEventListener: (_: string, l: () => void) => listeners.delete(l),
    } as unknown as MediaQueryList;
  }) as typeof window.matchMedia;
  return {
    resize(next: number) {
      current = next;
      setWidth(next);
      act(() => {
        lists.forEach((l) => l.listeners.forEach((fn) => fn()));
        window.dispatchEvent(new Event('resize'));
      });
    },
    restore() {
      window.matchMedia = original;
      setWidth(originalWidth);
    },
  };
}
