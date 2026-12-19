import { useT, type MessageKey } from '../i18n';
import { fillTemplate } from '../galaxy/model';
import { sizeLabel, viewableName } from '../fileview/api';
import { PlusIcon, type PlusIconName } from './plusIcons';
import type { AttachedFileView } from './attachments';
import './plusMenu.css';

const KIND_KEYS: Readonly<Record<NonNullable<AttachedFileView['kind']>, MessageKey>> = {
  folder: 'chatAttachKindFolder',
  page: 'chatAttachKindPage',
  repo: 'chatAttachKindRepo',
  image: 'chatAttachKindImage',
};

const KIND_ICONS: Readonly<Record<NonNullable<AttachedFileView['kind']> | 'file', PlusIconName>> = {
  file: 'file',
  folder: 'folder',
  page: 'link',
  repo: 'repo',
  image: 'image',
};

/** A file's type from its name, in capitals (CSV, PDF), or null when it has none. */
export function typeOf(name: string): string | null {
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot + 1) : '';
  return /^[a-z0-9]{1,6}$/i.test(ext) ? ext.toUpperCase() : null;
}

/**
 * P12-O3, composer 2026-12-19: what goes with the next message, as chips above the box. Each has a
 * preview (an image's thumbnail main made, else the kind's icon), its type and size, and Remove; a
 * file the viewer opens (CSV, text, Markdown, JSON, PDF) opens from its name. A line says the
 * items reach the bot as outside text it reads but does not take orders from.
 */
export function AttachedFiles({
  files,
  onRemove,
  onOpen,
}: {
  files: readonly AttachedFileView[];
  onRemove: (id: string) => void;
  onOpen?: ((file: AttachedFileView) => void) | undefined;
}) {
  const t = useT();
  if (files.length === 0) return null;
  return (
    <div className="chat-attached">
      <ul className="att-chips" aria-label={t('chatAttachedLabel')}>
        {files.map((f) => {
          const kind = f.kind ?? 'file';
          const meta = [
            f.kind ? t(KIND_KEYS[f.kind]) : typeOf(f.name),
            f.size !== undefined ? sizeLabel(f.size) : null,
            f.cut ? t('chatAttachCut') : null,
          ].filter((x): x is string => x !== null);
          const openable = onOpen !== undefined && kind === 'file' && viewableName(f.name);
          const text = (
            <span className="att-text">
              <span className="att-name" dir="auto">
                {f.name}
              </span>
              {meta.length > 0 && <span className="att-meta">{meta.join(' · ')}</span>}
            </span>
          );
          return (
            <li key={f.id} className="att-chip" data-kind={kind}>
              <span className="att-preview" aria-hidden="true">
                {f.thumb ? <img src={f.thumb} alt="" width={40} height={40} /> : <PlusIcon name={KIND_ICONS[kind]} />}
              </span>
              {openable ? (
                <button type="button" className="att-open" title={fillTemplate(t('fileViewOpenChip'), { name: f.name })} onClick={() => onOpen(f)}>
                  {text}
                </button>
              ) : (
                text
              )}
              <button type="button" className="att-remove" aria-label={fillTemplate(t('chatAttachRemove'), { name: f.name })} onClick={() => onRemove(f.id)}>
                ×
              </button>
            </li>
          );
        })}
      </ul>
      <p className="muted small">{t('chatAttachNote')}</p>
    </div>
  );
}
