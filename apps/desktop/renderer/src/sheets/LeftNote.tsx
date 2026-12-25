import type { FileLeft } from '../fileview/FileViewer';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';

/** A sheet was closed with changes that are not in its file: they are kept, and this is the way back to them. */
export function LeftNote({ left, onOpen, onDismiss }: { left: FileLeft; onOpen: () => void; onDismiss: () => void }) {
  const t = useT();
  return (
    <div className="sv-bar sv-left">
      <p className="sv-bar-text" role="status" dir="auto">
        {fillTemplate(t('sheetLeft'), { name: left.name })}
      </p>
      <div className="sv-bar-actions">
        <button type="button" className="btn btn-small" onClick={onOpen}>
          {t('sheetLeftOpen')}
        </button>
        <button type="button" className="btn btn-quiet btn-small" onClick={onDismiss}>
          {t('sheetDismiss')}
        </button>
      </div>
    </div>
  );
}
