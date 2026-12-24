import { useEffect, useId, useRef, useState } from 'react';
import type { MajarraBridge, UpdateStatusView } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { getUpdateStatus, onUpdatesChanged, restartToUpdate, updateLater } from './updates';

/**
 * P5-B3, automatic updates (2026-12-17): once main has downloaded and checked a newer version,
 * Suhail says so in the window's corner, calmly: "Update ready, restart to finish", with
 * Restart now and Later. Later hides it, and main installs the update when Majarra quits.
 *
 * Living motion (STYLE §5, motion.css): it rises in, Suhail twinkles, and a gold edge breathes
 * while it waits for the person, like an approval does. Still under reduced motion.
 */
export function UpdateNotice({ bridge }: { bridge: MajarraBridge }) {
  const t = useT();
  const titleId = useId();
  const [status, setStatus] = useState<UpdateStatusView | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    void getUpdateStatus(bridge).then((result) => {
      if (alive.current && result.ok) setStatus(result.status);
    });
    const off = onUpdatesChanged(bridge, (next) => {
      setStatus(next);
      setFailed(false);
    });
    return () => {
      alive.current = false;
      off();
    };
  }, [bridge]);

  if (!status || status.state !== 'ready' || !status.notice) return null;

  const restart = async () => {
    setBusy(true);
    const restarting = await restartToUpdate(bridge);
    if (!alive.current) return;
    setBusy(false);
    setFailed(!restarting);
  };
  const later = async () => {
    setBusy(true);
    // Hidden at once; main keeps the update for when Majarra quits.
    setStatus({ ...status, notice: false });
    const result = await updateLater(bridge);
    if (!alive.current) return;
    setBusy(false);
    if (result.ok) setStatus(result.status);
  };

  return (
    <section className="update-notice" aria-labelledby={titleId} aria-busy={busy}>
      <span className="update-notice-edge" aria-hidden="true" />
      <LineIcon name="download" className="update-notice-mark" />
      <div className="update-notice-body">
        <p id={titleId} className="update-notice-title" role="status">
          {t('updatesNoticeTitle')}
        </p>
        <p className="suhail-note-aside">
          <bdi>{fillTemplate(t('updatesNoticeBody'), { version: status.latest ?? '' })}</bdi>
        </p>
        {failed && (
          <p className="sand small" role="alert">
            {t('updatesRestartFailed')}
          </p>
        )}
        <span className="routine-notice-actions">
          <button type="button" className="btn btn-primary btn-small" disabled={busy} onClick={() => void restart()}>
            {t('updatesRestart')}
          </button>
          <button type="button" className="btn btn-small" disabled={busy} onClick={() => void later()}>
            {t('updatesLater')}
          </button>
        </span>
      </div>
    </section>
  );
}
