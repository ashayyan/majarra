import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';

/** A skill's steps, folded under its row until the person wants to read them. */
export function Steps({ steps }: { steps: string }) {
  const t = useT();
  return (
    <details className="skills-steps app-more">
      <summary>
        <LineIcon name="chevron" size={14} className="setup-fold-mark" />
        {t('learnShowSteps')}
      </summary>
      <pre dir="auto">{steps}</pre>
    </details>
  );
}
