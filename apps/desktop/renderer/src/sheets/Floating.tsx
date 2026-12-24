import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export interface Point {
  x: number;
  y: number;
}

/**
 * What opens at a place on the screen: a menu or a small dialog. It stands on the page itself, so no
 * box around the sheet cuts it, and moves in until all of it shows. A press outside closes it, and the
 * focus goes back to what had it.
 */
export function Floating({ at, role, label, className, onClose, onKeyDown, children }: {
  at: Point;
  role: 'menu' | 'dialog';
  label: string;
  className: string;
  onClose: () => void;
  onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => void;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState(at);
  const close = useEffectEvent(onClose);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => setPlace({ x: Math.max(8, Math.min(at.x, window.innerWidth - el.offsetWidth - 8)), y: Math.max(8, Math.min(at.y, window.innerHeight - el.offsetHeight - 8)) });
    fit();
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(fit);
    watch.observe(el);
    return () => watch.disconnect();
  }, [at.x, at.y]);

  useEffect(() => {
    const el = box.current;
    const before = document.activeElement;
    el?.querySelector<HTMLElement>('[data-first], [role^="menuitem"]:not(:disabled), input, button')?.focus({ preventScroll: true });
    const onDown = (e: PointerEvent) => {
      if (!el?.contains(e.target as Node | null)) close();
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      const now = document.activeElement;
      if (before instanceof HTMLElement && before.isConnected && (now === document.body || now === null || el?.contains(now))) before.focus({ preventScroll: true });
    };
  }, []);

  return createPortal(
    <div ref={box} role={role} aria-label={label} className={`menu sg-float ${className}`} style={{ insetInlineStart: place.x, insetBlockStart: place.y }} onKeyDown={onKeyDown}>
      {children}
    </div>,
    document.body,
  );
}
