import { useId } from 'react';
import { stepsShown } from '../chat/stepsShown';
import { useT } from '../i18n';
import { useLocalStore } from '../shell/localStore';

/** Settings: whether a reply shows each of its steps, or one line for all of them. */
export function StepsSection() {
  const t = useT();
  const id = useId();
  const shown = useLocalStore(stepsShown);
  return (
    <section className="phone" aria-labelledby={`${id}-title`}>
      <div className="catalogue-head">
        <h3 id={`${id}-title`} className="catalogue-title">
          {t('stepsTitle')}
        </h3>
      </div>
      <label className="memory-check">
        <input type="checkbox" role="switch" checked={shown === 'full'} aria-describedby={`${id}-hint`} onChange={(e) => stepsShown.set(e.target.checked ? 'full' : 'quiet')} />
        <span>{t('stepsFull')}</span>
      </label>
      <p id={`${id}-hint`} className="field-hint">
        {t('stepsFullHint')}
      </p>
    </section>
  );
}
