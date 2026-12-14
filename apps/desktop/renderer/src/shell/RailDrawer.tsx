import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '../i18n';

/**
 * UX-9 (DESIGN.md §4): below 720 px the full rail opens as a modal drawer from the title bar's Menu.
 * It is portalled out of the shell so the narrow shell's rail rules don't reach it. Esc, the backdrop
 * or any button in it but a section fold closes it (each one opens a screen, a chat, an editor or a
 * dialog), and focus returns to what opened it.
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
    // Give focus back only if nothing took it (the palette or an editor focuses its own field).
    return () => {
      const now = document.activeElement;
      if (!now || now === document.body) opener?.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="rail-drawer"
      // The keymap stands down for an open modal (only Stop all gets past), as it does for the palette.
      role="dialog"
      aria-modal="true"
      aria-label={t('railMenu')}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) return onClose();
        const button = event.target instanceof Element ? event.target.closest('button') : null;
        // A fold, a button that can't act now (Add bot at the limit) or one that acts in place (Retry) keeps it open.
        if (button && !button.matches('.rail-fold, [aria-disabled="true"], [data-keeps-drawer]')) onClose();
      }}
    >
      {children}
    </dialog>
  );
}
