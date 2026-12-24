import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { CloseButton } from '../states/CloseButton';
import { keepTab } from '../states/keepTab';
import './essentials.css';

interface ChatDialogProps {
  title: ReactNode;
  onClose: () => void;
  /** The buttons at its foot, the one that does it last. */
  foot: ReactNode;
  children: ReactNode;
}

/**
 * A small dialog about one chat. The element marked data-first takes the focus (else its heading), and
 * who had it gets it back unless something else took it. Presses in it never close the sidebar's drawer.
 */
export function ChatDialog({ title, onClose, foot, children }: ChatDialogProps) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const opener = document.activeElement;
    const dialog = root.current;
    (dialog?.querySelector<HTMLElement>('[data-first]') ?? dialog?.querySelector<HTMLElement>('h2'))?.focus();
    return () => {
      const now = document.activeElement;
      if (opener instanceof HTMLElement && opener.isConnected && (now === null || now === document.body || dialog?.contains(now))) opener.focus();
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
        className="sheet chat-dialog"
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            onClose();
          } else keepTab(e, root.current);
        }}
      >
        <header className="sheet-head">
          <h2 id={id} className="sheet-title" tabIndex={-1}>
            {title}
          </h2>
          <CloseButton onClose={onClose} />
        </header>
        <div className="sheet-body">{children}</div>
        <div className="sheet-foot chat-dialog-foot">{foot}</div>
      </div>
    </div>,
    document.body,
  );
}
