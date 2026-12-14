import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '../i18n';

/**
 * UX-9 (DESIGN.md §4): below 720 px the full rail opens as a modal drawer from the title bar's Menu.
 * It is portalled out of the shell so the narrow shell's rail rules don't reach it. Esc, the backdrop
 * or any navigation closes it, and focus returns to what opened it.
 */
export function RailDrawer({ open, onClose, children }: { open: boolean; onClose: () => void; children: ReactNode }) {
  if (!open || typeof document === 'undefined') return null;
  return createPortal(<DrawerDialog onClose={onClose}>{children}</DrawerDialog>, document.body);
}

function DrawerDialog({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const t = useT();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = ref.current;
    if (dialog && !dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
    }
    return () => opener?.focus();
  }, []);
  return (
    <dialog
      ref={ref}
      className="rail-drawer"
      aria-label={t('railMenu')}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      {children}
    </dialog>
  );
}
