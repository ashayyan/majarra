import type { ReactNode } from 'react';
import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';

/** Main answered a send with this: the words hold something shaped like a key. */
export const HELD = 'SECRET_IN_TEXT';

/** Nothing was sent, because the words hold a key. The person takes it out, or says to send it anyway. */
export function HeldKey({ onSendAsIs, busy = false, saves = false, children }: { onSendAsIs: () => void; busy?: boolean; /** The words were to be saved, not sent. */ saves?: boolean; children?: ReactNode }) {
  const t = useT();
  return (
    <div className="note held-key" role="alert">
      <LineIcon name="key" className="held-key-mark" />
      <div className="held-key-body">
        <p className="held-key-title">{t(saves ? 'keyHeldSave' : 'godHeldTitle')}</p>
        <p className="field-hint">{t(saves ? 'keyHeldSaveWhy' : 'godHeldWhy')}</p>
        {children}
        <button type="button" className="btn btn-quiet btn-small held-key-send" aria-disabled={busy || undefined} onClick={() => !busy && onSendAsIs()}>
          {t(saves ? 'keySaveAsIs' : 'godSendAsIs')}
        </button>
      </div>
    </div>
  );
}
