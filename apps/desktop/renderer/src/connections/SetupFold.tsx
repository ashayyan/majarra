import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';

/**
 * The part of a sign-in a person does once: the steps, the client id and the like. Open until it is
 * done, one line after that. When the last piece is saved it folds, and the focus that was inside
 * goes on to what that piece was for: the section's first button that can be pressed now.
 */
export function SetupFold({ done, children }: { done: boolean; children: ReactNode }) {
  const t = useT();
  const [open, setOpen] = useState(!done);
  const [was, setWas] = useState(done);
  const fold = useRef<HTMLDetailsElement>(null);
  if (was !== done) {
    setWas(done);
    setOpen(!done);
  }
  const before = useRef(done);
  useEffect(() => {
    const finished = done && !before.current;
    before.current = done;
    const node = fold.current;
    if (!finished || !node) return;
    const active = document.activeElement;
    if (active !== document.body && !node.contains(active)) return;
    node.parentElement?.querySelector<HTMLElement>('.app-row button:not(:disabled)')?.focus();
  }, [done]);

  return (
    <details ref={fold} className="setup-fold" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        <LineIcon name="chevron" size={16} className="setup-fold-mark" />
        {t('setupSteps')}
        {done && <span className="setup-fold-state">{t('connSetupDone')}</span>}
      </summary>
      <div className="setup-fold-body">{children}</div>
    </details>
  );
}
