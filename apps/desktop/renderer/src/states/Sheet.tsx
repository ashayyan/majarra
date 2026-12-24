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
}

/**
 * One thing to do, in the middle over a veiled page. Its [data-first] takes the focus, else its title;
 * Tab stays in it, Escape closes it, and what had the focus gets it back unless something else took it.
 */
export function Sheet({ title, onClose, children, foot }: SheetProps) {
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
    <div className="sheet-layer">
      <div className="sheet-veil" onClick={onClose} />
      <div
        ref={root}
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        className="sheet"
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Tab') return keepTab(e, root.current);
          // No key pressed here is one for the page behind.
          e.stopPropagation();
          if (e.key !== 'Escape') return;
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
