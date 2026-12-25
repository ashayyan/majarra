import { useEffect, useId, useRef, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { useT, type MessageKey } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { pasteResearchKey, removeResearchKey, type KeyProblem } from './api';
import './models.css';

/** Where a person makes the key. */
const KEY_PAGE = 'https://brave.com/search/api/';

const PROBLEM: Readonly<Record<KeyProblem, MessageKey>> = {
  empty: 'modelResearchKeyEmpty',
  shape: 'modelResearchKeyShape',
  refused: 'modelResearchKeyRefused',
  offline: 'modelResearchKeyOffline',
  failed: 'modelSaveFailed',
};

interface ResearchKeyProps {
  bridge: MajarraBridge;
  saved: boolean;
  onSaved: (saved: boolean) => void;
  /** The one thing to do where it stands, so its button is the filled one. */
  main?: boolean;
}

/**
 * The search key: how to get one, and one press to hand it over. Main reads the clipboard; the key is
 * never typed, shown or sent here.
 */
export function ResearchKey({ bridge, saved, onSaved, main = false }: ResearchKeyProps) {
  const t = useT();
  const askId = useId();
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [said, setSaid] = useState<{ key: MessageKey; problem: boolean } | null>(null);
  const first = useRef<HTMLButtonElement>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);

  // The question has gone, with the button that had the focus.
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current && !asking) first.current?.focus();
    asked.current = asking;
  }, [asking]);

  const paste = async () => {
    setBusy(true);
    setSaid(null);
    const problem = await pasteResearchKey(bridge);
    if (!alive.current) return;
    setBusy(false);
    setSaid(problem ? { key: PROBLEM[problem], problem: true } : { key: 'modelResearchKeyKept', problem: false });
    if (!problem) onSaved(true);
  };
  const remove = async () => {
    setBusy(true);
    const gone = await removeResearchKey(bridge);
    if (!alive.current) return;
    setBusy(false);
    setAsking(false);
    setSaid(gone ? { key: 'modelResearchKeyGone', problem: false } : { key: 'modelSaveFailed', problem: true });
    if (gone) onSaved(false);
  };

  return (
    <>
      {!saved && (
        <ol className="phone-steps model-steps">
          <li>
            <a className="model-link" href={KEY_PAGE} target="_blank" rel="noreferrer noopener">
              {t('modelResearchKeyPage')}
              <LineIcon name="external" size={14} />
            </a>
            <span className="model-aside">{t('modelResearchKeyCost')}</span>
          </li>
          <li>{t('modelResearchStepCopy')}</li>
          <li>{t('modelResearchStepPaste')}</li>
        </ol>
      )}
      {asking ? (
        <div className="model-row" role="group" aria-labelledby={askId}>
          <p id={askId} className="model-ask">
            {t('modelResearchRemoveAsk')}
          </p>
          <button type="button" className="btn btn-bad" disabled={busy} onClick={() => void remove()}>
            {t('modelResearchRemove')}
          </button>
          <button
            type="button"
            className="btn"
            disabled={busy}
            autoFocus
            onClick={() => setAsking(false)}
          >
            {t('modelResearchKeep')}
          </button>
        </div>
      ) : (
        <div className="model-row">
          {saved && (
            <span className="model-saved">
              <LineIcon name="check" size={16} />
              {t('modelResearchKeySaved')}
            </span>
          )}
          <button ref={first} type="button" className={main ? 'btn btn-primary' : 'btn'} aria-disabled={busy} data-first="" onClick={() => !busy && void paste()}>
            {t(busy ? 'modelResearchChecking' : saved ? 'modelResearchReplace' : 'modelResearchPaste')}
          </button>
          {saved && (
            <button
              type="button"
              className="btn btn-quiet"
              disabled={busy}
              onClick={() => {
                setSaid(null);
                setAsking(true);
              }}
            >
              {t('modelResearchRemove')}
            </button>
          )}
        </div>
      )}
      {said && (
        <p className={said.problem ? 'connections-error' : 'field-hint'} role={said.problem ? 'alert' : 'status'}>
          {t(said.key)}
        </p>
      )}
    </>
  );
}
