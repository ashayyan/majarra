import { useT, type MessageKey } from '../i18n';
import { fillTemplate } from '../galaxy/model';
import type { AttachedFileView } from './attachments';

const KIND_KEYS: Readonly<Record<NonNullable<AttachedFileView['kind']>, MessageKey>> = {
  folder: 'chatAttachKindFolder',
  page: 'chatAttachKindPage',
  repo: 'chatAttachKindRepo',
  image: 'chatAttachKindImage',
};

/**
 * P12-O3: what will go with the next message, each with Remove, and a line saying it reaches the
 * bot as outside text it reads but does not take orders from. Composer audit: a folder, a page,
 * a repository or an image says which it is; an image shows the small thumbnail main made.
 */
export function AttachedFiles({ files, onRemove }: { files: readonly AttachedFileView[]; onRemove: (id: string) => void }) {
  const t = useT();
  if (files.length === 0) return null;
  return (
    <div className="chat-attached">
      <ul className="chat-attached-list" aria-label={t('chatAttachedLabel')}>
        {files.map((f) => (
          <li key={f.id} className="chat-attached-file" data-kind={f.kind ?? 'file'}>
            {f.thumb && <img className="chat-attached-thumb" src={f.thumb} alt="" width={32} height={32} />}
            {f.kind && <span className="muted small chat-attached-kind">{t(KIND_KEYS[f.kind])}</span>}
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
