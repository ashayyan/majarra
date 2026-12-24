import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { useT } from '../i18n';
import { getTokenSavings, setTokenSavings, type TokenSavingsView } from './api';

type Load = { status: 'loading' } | { status: 'error' } | { status: 'absent' } | { status: 'ready'; savings: TokenSavingsView };

/** Main has no such setting (an older main, or a test host): the block stays out of the way. */
const isAbsent = (code: string) => code === 'NOT_IMPLEMENTED' || code === 'NOT_HANDLED';

/**
 * P9-F1: "Ways to save tokens", a small switch group on the usage screen. Each switch is off by
 * default and says plainly that it is not measured yet (ROADMAP R5: P9-Q2 measures first). Only
 * the techniques that are built get a switch: the tool-output store (P9-B4, from the next tool
 * call) and output trimming for Claude (P9-B3, from the next message). Main keeps the choices
 * in settings.json.
 */
export function TokenSavingsBlock({ bridge }: { bridge: MajarraBridge }) {
  const t = useT();
  const titleId = useId();
  const hintId = useId();
  const trimHintId = useId();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const alive = useRef(true);

  const read = useCallback(() => {
    void getTokenSavings(bridge).then((result) => {
      if (!alive.current) return;
      if (result.ok) setLoad({ status: 'ready', savings: result.savings });
      else setLoad({ status: isAbsent(result.code) ? 'absent' : 'error' });
    });
  }, [bridge]);

  useEffect(() => {
    alive.current = true;
    read();
    return () => {
      alive.current = false;
    };
  }, [read]);

  if (load.status === 'absent') return null;

  const save = async (next: TokenSavingsView) => {
    setBusy(true);
    const result = await setTokenSavings(bridge, next);
    if (!alive.current) return;
    setBusy(false);
    if (result.ok) {
      setFailed(false);
      setLoad({ status: 'ready', savings: result.savings });
    } else setFailed(true);
  };

  return (
    <section className="usage-savings" aria-labelledby={titleId}>
      <h3 id={titleId} className="usage-h3">
        {t('usageSavingsTitle')}
      </h3>
      <p className="usage-part-line">{t('usageSavingsIntro')}</p>
      {load.status === 'loading' && <p className="usage-part-line">{t('usageLoading')}</p>}
      {load.status === 'error' && (
        <div className="usage-retry" role="alert">
          <p>{t('usageSavingsLoadFailed')}</p>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setLoad({ status: 'loading' });
              read();
            }}
          >
            {t('usageRetry')}
          </button>
        </div>
      )}
      {load.status === 'ready' && (
        <>
          <div className="usage-savings-item" data-tool-output-store={load.savings.toolOutputStore}>
            <label className="setting">
              <span>{t('usageSavingsToolOutput')}</span>
              <input
                type="checkbox"
                role="switch"
                checked={load.savings.toolOutputStore}
                disabled={busy}
                aria-describedby={hintId}
                onChange={(e) => void save({ ...load.savings, toolOutputStore: e.target.checked })}
              />
            </label>
            <p id={hintId} className="field-hint">
              {t('usageSavingsToolOutputHint')}
            </p>
          </div>
          <div className="usage-savings-item" data-output-trim={load.savings.outputTrim}>
            <label className="setting">
              <span>{t('usageSavingsOutputTrim')}</span>
              <input
                type="checkbox"
                role="switch"
                checked={load.savings.outputTrim}
                disabled={busy}
                aria-describedby={trimHintId}
                onChange={(e) => void save({ ...load.savings, outputTrim: e.target.checked })}
              />
            </label>
            <p id={trimHintId} className="field-hint">
              {t('usageSavingsOutputTrimHint')}
            </p>
          </div>
        </>
      )}
      {failed && (
        <p className="field-error" role="alert">
          {t('usageSavingsSaveFailed')}
        </p>
      )}
    </section>
  );
}
