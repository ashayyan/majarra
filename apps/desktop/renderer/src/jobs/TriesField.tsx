import { useId } from 'react';
import type { JobTries } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';

/** What the person can pick; the first is where it starts. */
const TRIES: readonly JobTries[] = [10, 25, 100, 'no_limit'];
export const TRIES_DEFAULT: JobTries = 10;

/** How often one step is tried before the goal waits for the person. */
export function TriesField({ value, onChange }: { value: JobTries; onChange: (tries: JobTries) => void }) {
  const t = useT();
  const id = useId();
  return (
    <div className="field-group">
      <label htmlFor={id} className="field-label">
        {t('godTries')}
      </label>
      <select id={id} className="field job-tries" value={String(value)} aria-describedby={`${id}-hint`} onChange={(e) => onChange(TRIES.find((n) => String(n) === e.target.value) ?? TRIES_DEFAULT)}>
        {TRIES.map((n) => (
          <option key={n} value={String(n)}>
            {n === 'no_limit' ? t('godTriesNoLimit') : fillTemplate(t('godTriesCount'), { n: String(n) })}
          </option>
        ))}
      </select>
      <p id={`${id}-hint`} className="field-hint">
        {t(value === 'no_limit' ? 'godTriesNoLimitHint' : 'godTriesHint')}
      </p>
    </div>
  );
}
