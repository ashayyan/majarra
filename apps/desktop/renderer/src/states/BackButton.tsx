import type { ReactNode } from 'react';
import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';

/**
 * The way out of a screen, the same on every one: a direct child of its .view-head, after the title.
 * It says "Back to the chat" unless it goes to a list first (children). Esc does the same.
 */
export function BackButton({ onClick, children }: { onClick: () => void; children?: ReactNode }) {
  const t = useT();
  return (
    <button type="button" className="btn btn-quiet view-back" onClick={onClick} aria-keyshortcuts="Escape">
      <LineIcon name="back" size={16} />
      {children ?? t('connBack')}
    </button>
  );
}
