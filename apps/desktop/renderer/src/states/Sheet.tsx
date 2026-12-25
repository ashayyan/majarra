import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { CloseButton } from './CloseButton';
import { keepTab } from './keepTab';

interface SheetProps {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  /** The buttons at its foot, where it has any. */
  foot?: ReactNode;
  /** One short question or a few fields: narrower, with a smaller title. */
  small?: boolean;
}

/**
 * One thing to do, in the middle over a veiled page. Its [data-first] takes the focus, else its title;
 * Tab stays in it, Escape closes it, and what had the focus gets it back unless something else took it.
 * Presses in it never close the sidebar's drawer.
 */
export function Sheet({ title, onClose, children, foot, small = false }: SheetProps) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const opener = document.activeElement;
    const sheet = root.current;
    (sheet?.querySelector<HTMLElement>('[data-first]') ?? sheet?.querySelector<HTMLElement>('h2'))?.focus();
    return () => {
      const now = document.activeElement;
      if (opener instanceof HTMLElement && opener.isConnected && (now === null || now === document.body || sheet?.contains(now))) opener.focus();
    };
  }, []);
  return createPortal(
    <div className="sheet-layer" data-keeps-drawer="">
      <div className="sheet-veil" onClick={onClose} />
      <div
        ref={root}
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        className="sheet"
        data-small={small || undefined}
        onKeyDown={(e) => {
          // No key pressed here is one for the page behind.
          e.stopPropagation();
          keepTab(e, root.current);
          if (e.key !== 'Escape' || e.nativeEvent.isComposing) return;
          e.preventDefault();
          onClose();
        }}
      >
        <header className="sheet-head">
          <h2 id={id} className="sheet-title" tabIndex={-1}>
            {title}
          </h2>
          <CloseButton onClose={onClose} />
        </header>
        <div className="sheet-body">{children}</div>
        {foot && <div className="sheet-foot">{foot}</div>}
      </div>
    </div>,
    document.body,
  );
}
