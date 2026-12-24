import { useEffect, useEffectEvent, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import './popover.css';

/** Marks what a popover opens beside. */
export const anchorFor = (name: string): CSSProperties => ({ anchorName: `--${name}` });

interface PopoverProps {
  /** The name given to `anchorFor`, letters and digits only. */
  anchor: string;
  label: string;
  /** Escape or a press outside. The focus goes back first, to what had it. */
  onClose: () => void;
  children: ReactNode;
}

/** A small panel beside what opened it, over everything and never cut off. The page behind stays usable. */
export function Popover({ anchor, label, onClose, children }: PopoverProps) {
  const panel = useRef<HTMLDivElement>(null);
  const close = useEffectEvent(onClose);
  useLayoutEffect(() => {
    const el = panel.current;
    if (!el || typeof el.showPopover !== 'function') return;
    // The top layer, so no scrolling box around it cuts it.
    el.popover = 'manual';
    el.showPopover();
  }, []);
  useEffect(() => {
    const el = panel.current;
    const before = document.activeElement;
    el?.focus({ preventScroll: true });
    const onDown = (e: PointerEvent) => {
      const on = e.target as Element | null;
      // What opened it closes it by itself.
      if (!el?.contains(on) && !before?.contains(on)) close();
    };
    document.addEventListener('pointerdown', onDown);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      if (before instanceof HTMLElement && before.isConnected && (document.activeElement === document.body || el?.contains(document.activeElement))) before.focus({ preventScroll: true });
    };
  }, []);
  return (
    <div
      ref={panel}
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      className="popover"
      style={{ positionAnchor: `--${anchor}` }}
      onKeyDown={(e) => {
        // What is typed here is not a key of what is behind it.
        e.stopPropagation();
        if (e.key !== 'Escape' || e.nativeEvent.isComposing) return;
        e.preventDefault();
        onClose();
      }}
    >
      {children}
    </div>
  );
}
