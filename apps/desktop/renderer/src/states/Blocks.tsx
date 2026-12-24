import type { ReactNode } from 'react';
import { useT } from '../i18n';
import { LineIcon, type LineIconName } from '../icons/LineIcon';
import { SuhailNote } from './SuhailNote';

/** Something that could not be read: what failed, then the one button that reads it again. */
export function LoadError({ children, onRetry }: { children: ReactNode; onRetry: () => void }) {
  const t = useT();
  return (
    <SuhailNote
      action={
        <button type="button" className="btn btn-small" onClick={onRetry}>
          {t('retry')}
        </button>
      }
    >
      <p className="suhail-note-text">{children}</p>
    </SuhailNote>
  );
}

/** Nothing here yet: a quiet icon, what will come and, where there is one, the way to begin. */
export function EmptyNote({ icon, children, action }: { icon: LineIconName; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty-note" data-empty="true">
      <LineIcon name={icon} size={24} className="empty-mark" />
      <div className="empty-note-body">
        <p>{children}</p>
        {action}
      </div>
    </div>
  );
}
