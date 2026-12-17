import { useEffect, useId, useRef, useState } from 'react';
import type { MajarraBridge, UpdateStatusView } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { Skeleton } from '../states/Skeleton';
import { checkForUpdate, getUpdateStatus, openUpdatePage, setUpdateCheck, type UpdatesResult } from './updates';

/**
 * P5-B3: checking for a newer Majarra. Off by default. Main asks GitHub once a day while it is
 * on; a newer version opens its release page in the person's browser, and they run the installer
 * themselves. Nothing is downloaded or installed from here.
 */

type Load = { status: 'loading' } | { status: 'error' } | { status: 'absent' } | { status: 'ready'; update: UpdateStatusView };

const isAbsent = (code: string) => code === 'NOT_IMPLEMENTED' || code === 'NOT_HANDLED';

const STATE_WORDS: Readonly<Record<Exclude<UpdateStatusView['state'], 'off' | 'available'>, MessageKey>> = {
  checking: 'updatesChecking',
  current: 'updatesCurrent',
  failed: 'updatesFailed',
};

export function UpdatesSection({ bridge }: { bridge: MajarraBridge }) {
  const t = useT();
  const titleId = useId();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<MessageKey | null>(null);
  const alive = useRef(true);

  const show = (result: UpdatesResult) => {
    if (result.ok) setLoad({ status: 'ready', update: result.status });
    else setLoad({ status: isAbsent(result.code) ? 'absent' : 'error' });
  };

  useEffect(() => {
    alive.current = true;
    void getUpdateStatus(bridge).then((result) => {
      if (alive.current) show(result);
    });
    return () => {
      alive.current = false;
    };
  }, [bridge]);

  const retry = async () => {
    setLoad({ status: 'loading' });
    const result = await getUpdateStatus(bridge);
    if (alive.current) show(result);
  };

  if (load.status === 'absent') return null;
  if (load.status === 'loading') {
    return (
      <section className="phone update-settings" aria-label={t('updatesTitle')}>
        <p className="sr-only">{t('updatesLoading')}</p>
        <Skeleton variant="list" />
      </section>
    );
  }
  if (load.status === 'error') {
    return (
      <section className="phone update-settings" aria-label={t('updatesTitle')}>
        <div className="catalogue-sync">
          <p className="sand small">{t('updatesLoadFailed')}</p>
          <button type="button" className="btn btn-ghost" onClick={() => void retry()}>
            {t('connRetry')}
          </button>
        </div>
      </section>
    );
  }

  const update = load.update;
  const act = async (run: () => Promise<UpdatesResult>) => {
    setBusy(true);
    setLoad({ status: 'ready', update: { ...update, state: 'checking' } });
    const result = await run();
    if (!alive.current) return;
    setBusy(false);
    if (result.ok) {
      setFailed(null);
      setLoad({ status: 'ready', update: result.status });
    } else {
      setFailed('updatesSaveFailed');
      setLoad({ status: 'ready', update });
    }
  };
  const openPage = async () => {
    setBusy(true);
    const opened = await openUpdatePage(bridge);
    if (!alive.current) return;
    setBusy(false);
    setFailed(opened ? null : 'updatesOpenFailed');
  };

  let line: string | null = null;
  if (update.state === 'available' && update.latest !== null) line = fillTemplate(t('updatesAvailable'), { version: update.latest });
  else if (update.state !== 'off' && update.state !== 'available') line = t(STATE_WORDS[update.state]);

  return (
    <section className="phone update-settings" aria-labelledby={titleId} aria-busy={busy}>
      <div className="catalogue-head">
        <h3 id={titleId} className="catalogue-title">
          {t('updatesTitle')}
        </h3>
        <p className="sand small">{t('updatesIntro')}</p>
      </div>
      <label className="phone-check">
        <input
          type="checkbox"
          role="switch"
          checked={update.check}
          disabled={busy}
          onChange={(e) => {
            const on = e.target.checked;
            void act(() => setUpdateCheck(bridge, on));
          }}
        />
        <span>{t('updatesCheck')}</span>
      </label>
      <p className="field-hint">
        <bdi>{fillTemplate(t('updatesVersion'), { version: update.current })}</bdi>
      </p>
      {line !== null && (
        <p className="sand small" role="status" data-testid="update-state">
          {line}
        </p>
      )}
      <div className="update-actions">
        {update.state === 'available' && (
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void openPage()}>
            {t('updatesOpenPage')}
          </button>
        )}
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void act(() => checkForUpdate(bridge))}>
          {t('updatesCheckNow')}
        </button>
      </div>
      {update.state === 'available' && <p className="field-hint">{t('updatesHowTo')}</p>}
      {failed && (
        <p className="sand small" role="alert">
          {t(failed)}
        </p>
      )}
    </section>
  );
}
