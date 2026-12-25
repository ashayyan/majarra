import { useId, useState, type ClipboardEvent } from 'react';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { SECRET_NAME } from './api';

/** A name of the usual shape, shown as an example. */
const NAME_EXAMPLE = 'github-token';

/**
 * A value only the person has, straight from what they copied into the vault. Majarra shows no
 * password field: the button takes the paste itself, so the value is never typed, drawn or kept in
 * the window. The bot gets the name.
 */
export function SecretPaste({ name, save, onSaved }: { /** The name the bot asked for; null when the person picks one. */ name: string | null; /** True once it is saved, or what to say when it is not. */ save: (name: string, value: string) => Promise<boolean | MessageKey>; onSaved: (name: string) => void }) {
  const t = useT();
  const id = useId();
  const [typedName, setTypedName] = useState('');
  /** The button was pressed and waits for the paste. */
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<MessageKey | null>(null);
  const label = name ?? typedName.trim();

  const onPaste = async (e: ClipboardEvent<HTMLButtonElement>) => {
    e.preventDefault();
    if (busy) return;
    const value = e.clipboardData.getData('text/plain').trim();
    if (!SECRET_NAME.test(label)) return setProblem('godSecretBadName');
    if (value === '') return setProblem('godSecretEmpty');
    setBusy(true);
    setProblem(null);
    const saved = await save(label, value);
    setBusy(false);
    setOpen(false);
    if (saved === true) onSaved(label);
    else setProblem(saved || 'godSecretFailed');
  };

  return (
    <div className="god-secret">
      {name === null && (
        <div className="field-group">
          <label htmlFor={`${id}-name`} className="field-label">
            {t('godSecretName')}
          </label>
          <input id={`${id}-name`} className="field" type="text" autoComplete="off" spellCheck={false} maxLength={64} placeholder={NAME_EXAMPLE} value={typedName} onChange={(e) => setTypedName(e.target.value)} />
        </div>
      )}
      <button
        type="button"
        className="btn god-secret-paste"
        aria-pressed={open}
        aria-disabled={busy || undefined}
        aria-describedby={`${id}-hint`}
        onClick={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onPaste={(e) => void onPaste(e)}
      >
        {busy ? t('godSecretSaving') : open ? t('godSecretNow') : name === null ? t('godSecretPaste') : fillTemplate(t('godSecretPasteFor'), { name })}
      </button>
      <p id={`${id}-hint`} className={problem ? 'field-error' : 'field-hint'} role={problem ? 'alert' : undefined}>
        {t(problem ?? 'godSecretHint')}
      </p>
    </div>
  );
}
