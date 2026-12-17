import { useEffect, useId, useRef, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { useT } from '../i18n';
import { Skeleton } from '../states/Skeleton';
import { getBotToBot, setBotToBot } from './botToBot';

/**
 * "Bots talking to each other" (P12-H5): one switch, on by default. Off, a bot that @mentions
 * another in its reply only mentions it; only the person's own @mentions pick who answers.
 */

type Load = { status: 'loading' } | { status: 'error' } | { status: 'absent' } | { status: 'ready'; on: boolean };

/** Main has no such setting here (an older main, or a test host): the section stays out of the way. */
const isAbsent = (code: string) => code === 'NOT_IMPLEMENTED' || code === 'NOT_HANDLED';

export function BotToBotSection({ bridge }: { bridge: MajarraBridge }) {
  const t = useT();
  const titleId = useId();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const alive = useRef(true);

  const fetchOn = async () => {
    setLoad({ status: 'loading' });
    const result = await getBotToBot(bridge);
    if (!alive.current) return;
    if (result.ok) setLoad({ status: 'ready', on: result.on });
    else setLoad({ status: isAbsent(result.code) ? 'absent' : 'error' });
  };

  useEffect(() => {
    alive.current = true;
    void (async () => {
      const result = await getBotToBot(bridge);
      if (!alive.current) return;
      if (result.ok) setLoad({ status: 'ready', on: result.on });
      else setLoad({ status: isAbsent(result.code) ? 'absent' : 'error' });
    })();
    return () => {
      alive.current = false;
    };
  }, [bridge]);

  if (load.status === 'absent') return null;
  if (load.status === 'loading') {
    return (
      <section className="phone bot-to-bot-settings" aria-label={t('botToBotTitle')}>
        <p className="sr-only">{t('botToBotLoading')}</p>
        <Skeleton variant="list" />
      </section>
    );
  }
  if (load.status === 'error') {
    return (
      <section className="phone bot-to-bot-settings" aria-label={t('botToBotTitle')}>
        <div className="catalogue-sync">
          <p className="sand small">{t('botToBotLoadFailed')}</p>
          <button type="button" className="btn btn-ghost" onClick={() => void fetchOn()}>
            {t('connRetry')}
          </button>
        </div>
      </section>
    );
  }

  const save = async (on: boolean) => {
    setBusy(true);
    const result = await setBotToBot(bridge, on);
    if (!alive.current) return;
    setBusy(false);
    if (result.ok) {
      setFailed(false);
      setLoad({ status: 'ready', on: result.on });
    } else setFailed(true);
  };

  return (
    <section className="phone bot-to-bot-settings" aria-labelledby={titleId} data-bot-to-bot={load.on}>
      <div className="catalogue-head">
        <h3 id={titleId} className="catalogue-title">
          {t('botToBotTitle')}
        </h3>
        <p className="sand small">{t('botToBotIntro')}</p>
      </div>
      <label className="phone-check">
        <input type="checkbox" role="switch" checked={load.on} disabled={busy} onChange={(e) => void save(e.target.checked)} />
        <span>{t('botToBotLabel')}</span>
      </label>
      <p className="field-hint">{t(load.on ? 'botToBotOnHint' : 'botToBotOffHint')}</p>
      {failed && (
        <p className="connections-error" role="alert">
          {t('botToBotSaveFailed')}
        </p>
      )}
    </section>
  );
}
