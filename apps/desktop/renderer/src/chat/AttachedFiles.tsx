import { useT } from '../i18n';
import { fillTemplate } from '../galaxy/model';
import type { AttachedFileView } from './attachments';

/**
 * P12-O3: the files that will go with the next message, each with Remove, and a line saying they
 * reach the bot as outside text it reads but does not take orders from.
 */
export function AttachedFiles({ files, onRemove }: { files: readonly AttachedFileView[]; onRemove: (id: string) => void }) {
  const t = useT();
  if (files.length === 0) return null;
  return (
    <div className="chat-attached">
      <ul className="chat-attached-list" aria-label={t('chatAttachedLabel')}>
        {files.map((f) => (
          <li key={f.id} className="chat-attached-file">
            <span className="chat-attached-name" dir="auto">
              {f.name}
            </span>
            {f.cut && <span className="muted small">{t('chatAttachCut')}</span>}
            <button
              type="button"
              className="btn btn-ghost btn-small"
              aria-label={fillTemplate(t('chatAttachRemove'), { name: f.name })}
              onClick={() => onRemove(f.id)}
            >
              {t('chatAttachRemoveShort')}
            </button>
          </li>
        ))}
      </ul>
      <p className="muted small">{t('chatAttachNote')}</p>
    </div>
  );
}
