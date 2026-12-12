import { useId, useState, type ChangeEvent } from 'react';
import { useT } from '../i18n';

/**
 * A masked field for one secret (P12-L6). The value lives only in this component's state while the
 * person types: it is never logged, never put in a chat, and the parent clears it once saved.
 * Show reveals it while typing; spell check and autofill stay off so no other part of the system
 * keeps a copy.
 */
export function SecretField({
  label,
  value,
  onChange,
  describedBy,
  invalid = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  describedBy?: string | undefined;
  invalid?: boolean;
}) {
  const t = useT();
  const id = useId();
  const [shown, setShown] = useState(false);
  return (
    <div className="secret-field">
      <label htmlFor={id}>{label}</label>
      <div className="secret-field-row">
        <input
          id={id}
          type={shown ? 'text' : 'password'}
          dir="ltr"
          value={value}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          onChange={(e: ChangeEvent<HTMLInputElement>) => onChange(e.target.value)}
        />
        <button type="button" className="btn btn-ghost" aria-pressed={shown} onClick={() => setShown((s) => !s)}>
          {t('vaultShow')}
        </button>
      </div>
    </div>
  );
}
