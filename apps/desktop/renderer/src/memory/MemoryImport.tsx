import { useId, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { SuhailNote } from '../states/SuhailNote';
import { applyMemoryImport, pickMemoryImport, type MemoryImportPreview, type MemoryScope } from './api';

const ORIGIN: Readonly<Record<MemoryImportPreview['origin'], MessageKey>> = {
  chatgpt: 'memoryImportFromChatgpt',
  gemini: 'memoryImportFromGemini',
  file: 'memoryImportFromFile',
};

interface MemoryImportProps {
  bridge: MajarraBridge;
  scope: MemoryScope;
  /** What stands beside the button, over the list: how full the always-read memory is. */
  about: string;
  /** Called with how many facts were kept, so the list can reload. */
  onAdded: (added: number) => void;
}

/**
 * P12-M2: memory from another assistant. Main opens the file and reads it; the person sees every
 * fact it found, ticks which to keep and only then are they added. Lines that read like orders to
 * an assistant were left out by main, and the count says so.
 */
export function MemoryImport({ bridge, scope, about, onAdded }: MemoryImportProps) {
  const t = useT();
  const headingId = useId();
  const [preview, setPreview] = useState<MemoryImportPreview | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<MessageKey | null>(null);

  const pick = async () => {
    if (busy) return;
    setNote(null);
    setBusy(true);
    const result = await pickMemoryImport(bridge);
    setBusy(false);
    if (!result.ok) {
      setNote('memoryImportError');
      return;
    }
    if (!result.value) return;
    if (result.value.tooLarge) {
      setNote('memoryImportTooLarge');
      return;
    }
    if (result.value.items.length === 0) {
      setNote(result.value.secrets > 0 ? 'memoryImportOnlySecrets' : result.value.instructions > 0 ? 'memoryImportOnlyInstructions' : 'memoryImportNothing');
      return;
    }
    setPreview(result.value);
    setPicked(new Set(result.value.items.map((_, i) => i)));
  };

  const keep = async () => {
    if (!preview || busy || picked.size === 0) return;
    setBusy(true);
    const result = await applyMemoryImport(bridge, scope, preview.id, [...picked].sort((a, b) => a - b));
    setBusy(false);
    if (result.ok) {
      setPreview(null);
      onAdded(result.value);
    } else {
      setNote(result.code === 'NOT_FOUND' ? 'memoryImportExpired' : 'memoryImportError');
      if (result.code === 'NOT_FOUND') setPreview(null);
    }
  };

  const toggle = (i: number) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });

  if (!preview) {
    return (
      <div className="memory-import">
        <div className="memory-import-row">
          <p className="field-hint">{about}</p>
          <button type="button" className="btn btn-small btn-quiet" aria-disabled={busy || undefined} onClick={() => void pick()}>
            <LineIcon name="upload" />
            {t('memoryImportButton')}
          </button>
        </div>
        {note && (
          <SuhailNote>
            <p className="suhail-note-text">{t(note)}</p>
          </SuhailNote>
        )}
      </div>
    );
  }

  const left: string[] = [];
  if (preview.instructions > 0) left.push(fillTemplate(t('memoryImportInstructions'), { count: String(preview.instructions) }));
  if (preview.tooLong > 0) left.push(fillTemplate(t('memoryImportTooLong'), { count: String(preview.tooLong) }));
  if (preview.secrets > 0) left.push(fillTemplate(t('memoryImportSecrets'), { count: String(preview.secrets) }));
  if (preview.more > 0) left.push(fillTemplate(t('memoryImportMore'), { count: String(preview.more) }));

  return (
    <section className="memory-import memory-import-open" aria-labelledby={headingId}>
      <h3 id={headingId} className="memory-import-title">
        {fillTemplate(t('memoryImportFound'), { count: String(preview.items.length), from: t(ORIGIN[preview.origin]) })}
      </h3>
      <p className="field-hint">{t('memoryImportHint')}</p>
      {left.map((line) => (
        <p key={line} className="field-hint memory-import-left">
          {line}
        </p>
      ))}
      <ul className="memory-import-list">
        {preview.items.map((text, i) => (
          <li key={i}>
            <label className="memory-import-item">
              <input type="checkbox" checked={picked.has(i)} onChange={() => toggle(i)} />
              <span dir="auto">{text}</span>
            </label>
          </li>
        ))}
      </ul>
      <div className="memory-import-actions">
        <button type="button" className="btn btn-primary" aria-disabled={busy || picked.size === 0 || undefined} onClick={() => void keep()}>
          {fillTemplate(t('memoryImportKeep'), { count: String(picked.size) })}
        </button>
        <button type="button" className="btn" onClick={() => setPreview(null)}>
          {t('memoryCancel')}
        </button>
      </div>
      {note && (
        <SuhailNote>
          <p className="suhail-note-text">{t(note)}</p>
        </SuhailNote>
      )}
    </section>
  );
}
