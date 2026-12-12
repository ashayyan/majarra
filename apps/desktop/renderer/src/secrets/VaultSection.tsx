import { useEffect, useId, useRef, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { SecretField } from './SecretField';
import { listSecrets, removeSecret, saveSecret, secretBytes, SECRET_LABEL, SECRET_VALUE_MAX_BYTES } from './vault';

/**
 * The vault in settings (P12-L6): the person types a key or password into a masked field and it
 * goes straight to the encrypted store on this computer. Bots never see the value and it never
 * enters a chat; the list shows names only. Hidden when main has no vault.
 */

type Notice = { kind: 'error'; words: MessageKey } | { kind: 'saved'; label: string } | null;

const SAVE_ERRORS: Record<string, MessageKey> = {
  SECRET_STORE_UNAVAILABLE: 'vaultUnavailable',
};

export function VaultSection({ bridge }: { bridge: MajarraBridge }) {
  const t = useT();
  const titleId = useId();
  const nameId = useId();
  const nameHintId = useId();
  const [labels, setLabels] = useState<string[] | null>(null);
  const [name, setName] = useState('');
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [bad, setBad] = useState<'name' | 'value' | null>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    void (async () => {
      const listed = await listSecrets(bridge);
      if (alive.current && listed.ok) setLabels(listed.value);
    })();
    return () => {
      alive.current = false;
    };
  }, [bridge]);

  if (labels === null) return null;

  const save = async () => {
    if (busy) return;
    const label = name.trim();
    if (!SECRET_LABEL.test(label)) {
      setBad('name');
      setNotice({ kind: 'error', words: 'vaultBadName' });
      return;
    }
    if (value === '') {
      setBad('value');
      setNotice({ kind: 'error', words: 'vaultNoValue' });
      return;
    }
    if (secretBytes(value) > SECRET_VALUE_MAX_BYTES) {
      setBad('value');
      setNotice({ kind: 'error', words: 'vaultTooLong' });
      return;
    }
    setBusy(true);
    const result = await saveSecret(bridge, label, value);
    if (!alive.current) return;
    setBusy(false);
    // The value leaves this screen either way once main has answered: nothing keeps it here.
    setValue('');
    if (!result.ok) {
      setNotice({ kind: 'error', words: SAVE_ERRORS[result.code] ?? 'vaultFailed' });
      return;
    }
    setBad(null);
    setName('');
    setNotice({ kind: 'saved', label });
    setLabels((now) => [...new Set([...(now ?? []), label])].sort());
  };

  const remove = async (label: string) => {
    if (busy) return;
    setBusy(true);
    const result = await removeSecret(bridge, label);
    if (!alive.current) return;
    setBusy(false);
    if (!result.ok) {
      setNotice({ kind: 'error', words: 'vaultFailed' });
      return;
    }
    setNotice(null);
    setLabels((now) => (now ?? []).filter((l) => l !== label));
  };

  return (
    <section className="vault" aria-labelledby={titleId}>
      <h3 id={titleId}>{t('vaultTitle')}</h3>
      <p className="field-hint">{t('vaultHint')}</p>
      {labels.length === 0 ? (
        <p className="field-hint">{t('vaultEmpty')}</p>
      ) : (
        <ul className="vault-list">
          {labels.map((label) => (
            <li key={label} className="vault-item">
              <code dir="ltr">{label}</code>
              <button
                type="button"
                className="btn btn-ghost"
                aria-disabled={busy || undefined}
                aria-label={fillTemplate(t('vaultRemoveLabel'), { label })}
                onClick={() => void remove(label)}
              >
                {t('vaultRemove')}
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="vault-form"
        aria-label={t('vaultAddTitle')}
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <label htmlFor={nameId}>{t('vaultName')}</label>
        <input
          id={nameId}
          type="text"
          dir="ltr"
          value={name}
          maxLength={64}
          autoComplete="off"
          spellCheck={false}
          aria-invalid={bad === 'name' || undefined}
          aria-describedby={nameHintId}
          onChange={(e) => setName(e.target.value)}
        />
        <p id={nameHintId} className="field-hint">
          {t('vaultNameHint')}
        </p>
        <SecretField label={t('vaultValue')} value={value} onChange={setValue} invalid={bad === 'value'} />
        <button type="submit" className="btn" aria-disabled={busy || undefined}>
          {t('vaultSave')}
        </button>
      </form>
      {notice?.kind === 'error' && (
        <p className="connections-error" role="alert">
          {t(notice.words)}
        </p>
      )}
      {notice?.kind === 'saved' && (
        <p className="field-hint" role="status">
          {fillTemplate(t('vaultSaved'), { label: notice.label })}
        </p>
      )}
    </section>
  );
}
