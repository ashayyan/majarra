import { useEffect, useId, useRef, useState } from 'react';
import type { MajarraBridge, UpdateStatusView } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { Skeleton } from '../states/Skeleton';
import {
  checkForUpdate,
  getUpdateStatus,
  onUpdatesChanged,
  openUpdatePage,
  restartToUpdate,
  setUpdateCheck,
  type UpdatesResult,
} from './updates';

/**
 * P5-B3: new versions. On by default for a release build. In auto mode (the Windows installer)
 * main checks every 6 hours, downloads a newer version in the background and installs it on
 * Restart now or when Majarra quits; in notify mode a newer version opens its release page in the
 * person's browser. The renderer never names a version, a file or an address.
 */

type Load = { status: 'loading' } | { status: 'error' } | { status: 'absent' } | { status: 'ready'; update: UpdateStatusView };

const isAbsent = (code: string) => code === 'NOT_IMPLEMENTED' || code === 'NOT_HANDLED';

const STATE_WORDS: Readonly<Record<Exclude<UpdateStatusView['state'], 'off' | 'available' | 'downloading' | 'ready'>, MessageKey>> = {
  checking: 'updatesChecking',
  current: 'updatesCurrent',
  failed: 'updatesFailed',
};

/** The line under the switch for the state main reports, or null when there is nothing to say. */
function stateLine(update: UpdateStatusView, t: (key: MessageKey) => string): string | null {
  const version = update.latest ?? '';
  switch (update.state) {
    case 'off':
      return null;
    case 'available':
      return update.latest === null ? null : fillTemplate(t('updatesAvailable'), { version });
    case 'downloading':
      return fillTemplate(t('updatesDownloading'), { version, percent: String(update.progress ?? 0) });
    case 'ready':
      return fillTemplate(t('updatesReady'), { version });
    default:
      return t(STATE_WORDS[update.state]);
  }
}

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
    // Main pushes each change (downloading, ready) while Settings is open.
    const off = onUpdatesChanged(bridge, (update) => setLoad({ status: 'ready', update }));
    return () => {
      alive.current = false;
      off();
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
  const restart = async () => {
    setBusy(true);
    const restarting = await restartToUpdate(bridge);
    if (!alive.current) return;
    setBusy(false);
    setFailed(restarting ? null : 'updatesRestartFailed');
  };
  const openPage = async () => {
    setBusy(true);
    const opened = await openUpdatePage(bridge);
    if (!alive.current) return;
    setBusy(false);
    setFailed(opened ? null : 'updatesOpenFailed');
  };

  const auto = update.mode === 'auto';
  const line = stateLine(update, t);

  return (
    <section className="phone update-settings" aria-labelledby={titleId} aria-busy={busy}>
      <div className="catalogue-head">
        <h3 id={titleId} className="catalogue-title">
          {t('updatesTitle')}
        </h3>
        <p className="sand small">{t(auto ? 'updatesIntroAuto' : 'updatesIntro')}</p>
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
        <span>{t(auto ? 'updatesCheckAuto' : 'updatesCheck')}</span>
      </label>
      <p className="field-hint">
        <bdi>{fillTemplate(t('updatesVersion'), { version: update.current })}</bdi>
      </p>
      {line !== null && (
        <p className="sand small" role="status" data-testid="update-state">
          <bdi>{line}</bdi>
        </p>
      )}
      {update.state === 'downloading' && (
        <div
          className="update-progress"
          role="progressbar"
          aria-label={t('updatesDownloadingLabel')}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={update.progress ?? 0}
        >
          {/* Travels by transform only (STYLE §5); still under reduced motion, at its value. */}
          <span className="update-progress-fill" style={{ transform: `scaleX(${(update.progress ?? 0) / 100})` }} />
        </div>
      )}
      <div className="update-actions">
        {update.state === 'ready' && (
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void restart()}>
            {t('updatesRestart')}
          </button>
        )}
        {update.state === 'available' && (
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void openPage()}>
            {t('updatesOpenPage')}
          </button>
        )}
        {update.state !== 'ready' && update.state !== 'downloading' && (
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void act(() => checkForUpdate(bridge))}>
            {t('updatesCheckNow')}
          </button>
        )}
      </div>
      {update.state === 'available' && <p className="field-hint">{t('updatesHowTo')}</p>}
      {update.state === 'ready' && update.check && <p className="field-hint">{t('updatesOnQuit')}</p>}
      {failed && (
        <p className="sand small" role="alert">
          {t(failed)}
        </p>
      )}
    </section>
  );
}
