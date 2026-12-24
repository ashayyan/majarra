import { useId, useState } from 'react';
import type { MajarraBridge, ThreadSummary } from '../bridge';
import { useT, type MessageKey } from '../i18n';
import { ChatDialog } from './ChatDialog';
import { exportChat } from './essentialsApi';

const KINDS: readonly { id: 'pdf' | 'md'; name: MessageKey; hint: MessageKey }[] = [
  { id: 'pdf', name: 'chatSavePdf', hint: 'chatSavePdfHint' },
  { id: 'md', name: 'chatSaveMd', hint: 'chatSaveMdHint' },
];

/** What kind of file a chat becomes; Windows then asks where it goes. */
export function SaveChat({ bridge, thread, onClose, onSaved }: { bridge: MajarraBridge; thread: Pick<ThreadSummary, 'id'>; onClose: () => void; onSaved: () => void }) {
  const t = useT();
  const id = useId();
  const [kind, setKind] = useState<'pdf' | 'md'>('pdf');
  const [steps, setSteps] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const go = async () => {
    setBusy(true);
    setFailed(false);
    const r = await exportChat(bridge, thread.id, kind, steps);
    setBusy(false);
    if (!r.ok) return setFailed(true);
    // Not saved: the person closed the window that asks where, and may want another kind.
    if (r.data.saved) onSaved();
  };
  return (
    <ChatDialog
      title={t('chatSaveTitle')}
      onClose={onClose}
      foot={
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void go()}>
          {t(busy ? 'chatSaveBusy' : 'chatSaveGo')}
        </button>
      }
    >
      <fieldset className="chat-kinds">
        <legend className="sr-only">{t('chatSaveKind')}</legend>
        {KINDS.map((k) => (
          <label key={k.id} className="chat-kind">
            <input type="radio" name={id} checked={kind === k.id} data-first={kind === k.id ? '' : undefined} aria-labelledby={`${id}-${k.id}-name`} aria-describedby={`${id}-${k.id}`} onChange={() => setKind(k.id)} />
            <span id={`${id}-${k.id}-name`} className="chat-kind-name">
              {t(k.name)}
            </span>
            <span id={`${id}-${k.id}`} className="field-hint">
              {t(k.hint)}
            </span>
          </label>
        ))}
      </fieldset>
      <label className="check chat-dialog-check">
        <input type="checkbox" checked={steps} onChange={(e) => setSteps(e.target.checked)} />
        {t('chatSaveSteps')}
      </label>
      {failed && (
        <p role="alert" className="chat-dialog-failed">
          {t('chatSaveFailed')}
        </p>
      )}
    </ChatDialog>
  );
}
