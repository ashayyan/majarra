import { useEffect, useRef } from 'react';
import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { Sheet } from '../states/Sheet';
import { askForKey, useKeyAsked } from './keyAsk';
import { ResearchKey } from './ResearchKey';
import './models.css';

/** Web research for the next message, in the composer's row while it is on. Without a search key it asks for one first. */
export function ResearchChip({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  const t = useT();
  const chip = useRef<HTMLSpanElement>(null);
  const asked = useKeyAsked();
  // Nobody is asked in a chat that is no longer there.
  useEffect(() => () => askForKey(null), []);
  return (
    <>
      {on && (
        <span ref={chip} className="chip research-chip">
          <LineIcon name="globe" size={16} />
          <span className="research-chip-words">{t('modelResearchChip')}</span>
          <button
            type="button"
            className="btn btn-icon research-chip-off"
            aria-label={t('modelResearchOff')}
            title={t('modelResearchOff')}
            onClick={() => {
              // The button is about to go; the words are what comes next.
              chip.current?.closest('form')?.querySelector('textarea')?.focus();
              onChange(false);
            }}
          >
            <LineIcon name="close" size={14} />
          </button>
        </span>
      )}
      {asked && (
        <Sheet title={t('modelResearchAskTitle')} onClose={() => askForKey(null)}>
          <div className="model-dialog">
            <p>{t('modelResearchIntro')}</p>
            <ResearchKey
              bridge={asked}
              saved={false}
              main
              onSaved={() => {
                askForKey(null);
                onChange(true);
              }}
            />
          </div>
        </Sheet>
      )}
    </>
  );
}
