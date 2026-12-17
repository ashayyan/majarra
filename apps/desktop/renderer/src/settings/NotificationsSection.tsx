import { useEffect, useId, useRef, useState } from 'react';
import type { MajarraBridge, NotificationSettingsView } from '../bridge';
import { useT, type MessageKey } from '../i18n';
import { Skeleton } from '../states/Skeleton';
import { NOTIFY_KINDS, getNotifications, isClockTime, setNotifications, type NotifyKind } from './notifications';

/**
 * P12-F3: which moments show a notification on this PC, and quiet hours when none do. Each change
 * saves at once. The phone keeps its own switch.
 */

type Load = { status: 'loading' } | { status: 'error' } | { status: 'absent' } | { status: 'ready'; settings: NotificationSettingsView };

const isAbsent = (code: string) => code === 'NOT_IMPLEMENTED' || code === 'NOT_HANDLED';

const KIND_WORDS: Readonly<Record<NotifyKind, MessageKey>> = {
  jobs: 'notifyJobs',
  followUps: 'notifyFollowUps',
  offers: 'notifyOffers',
  brief: 'notifyBrief',
};

const DEFAULT_QUIET = { from: '22:00', to: '07:00' };

export function NotificationsSection({ bridge }: { bridge: MajarraBridge }) {
  const t = useT();
  const titleId = useId();
  const fromId = useId();
  const toId = useId();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<MessageKey | null>(null);
  const alive = useRef(true);

  const fetchSettings = async () => {
    setLoad({ status: 'loading' });
    const result = await getNotifications(bridge);
    if (!alive.current) return;
    if (result.ok) setLoad({ status: 'ready', settings: result.settings });
    else setLoad({ status: isAbsent(result.code) ? 'absent' : 'error' });
  };

  useEffect(() => {
    alive.current = true;
    void (async () => {
      const result = await getNotifications(bridge);
      if (!alive.current) return;
      if (result.ok) setLoad({ status: 'ready', settings: result.settings });
      else setLoad({ status: isAbsent(result.code) ? 'absent' : 'error' });
    })();
    return () => {
      alive.current = false;
    };
  }, [bridge]);

  if (load.status === 'absent') return null;
  if (load.status === 'loading') {
    return (
      <section className="phone notify-settings" aria-label={t('notifyTitle')}>
        <p className="sr-only">{t('notifyLoading')}</p>
        <Skeleton variant="list" />
      </section>
    );
  }
  if (load.status === 'error') {
    return (
      <section className="phone notify-settings" aria-label={t('notifyTitle')}>
        <div className="catalogue-sync">
          <p className="sand small">{t('notifyLoadFailed')}</p>
          <button type="button" className="btn btn-ghost" onClick={() => void fetchSettings()}>
            {t('connRetry')}
          </button>
        </div>
      </section>
    );
  }

  const settings = load.settings;
  const save = async (next: NotificationSettingsView) => {
    if (next.quiet && (!isClockTime(next.quiet.from) || !isClockTime(next.quiet.to) || next.quiet.from === next.quiet.to)) {
      setFailed('notifyQuietInvalid');
      return;
    }
    setBusy(true);
    const result = await setNotifications(bridge, next);
    if (!alive.current) return;
    setBusy(false);
    if (result.ok) {
      setFailed(null);
      setLoad({ status: 'ready', settings: result.settings });
    } else setFailed('notifySaveFailed');
  };

  return (
    <section className="phone notify-settings" aria-labelledby={titleId}>
      <div className="catalogue-head">
        <h3 id={titleId} className="catalogue-title">
          {t('notifyTitle')}
        </h3>
        <p className="sand small">{t('notifyIntro')}</p>
      </div>
      {NOTIFY_KINDS.map((kind) => (
        <label key={kind} className="phone-check">
          <input
            type="checkbox"
            role="switch"
            checked={settings[kind]}
            disabled={busy}
            onChange={(e) => void save({ ...settings, [kind]: e.target.checked })}
          />
          <span>{t(KIND_WORDS[kind])}</span>
        </label>
      ))}
      <label className="phone-check">
        <input
          type="checkbox"
          role="switch"
          checked={settings.quiet !== null}
          disabled={busy}
          onChange={(e) => void save({ ...settings, quiet: e.target.checked ? DEFAULT_QUIET : null })}
        />
        <span>{t('notifyQuiet')}</span>
      </label>
      {settings.quiet && (
        <div className="notify-quiet">
          <label htmlFor={fromId} className="field-label">
            {t('notifyQuietFrom')}
          </label>
          <input
            id={fromId}
            type="time"
            className="connections-input brief-time-input"
            dir="ltr"
            value={settings.quiet.from}
            disabled={busy}
            onChange={(e) => settings.quiet && void save({ ...settings, quiet: { ...settings.quiet, from: e.target.value } })}
          />
          <label htmlFor={toId} className="field-label">
            {t('notifyQuietTo')}
          </label>
          <input
            id={toId}
            type="time"
            className="connections-input brief-time-input"
            dir="ltr"
            value={settings.quiet.to}
            disabled={busy}
            onChange={(e) => settings.quiet && void save({ ...settings, quiet: { ...settings.quiet, to: e.target.value } })}
          />
        </div>
      )}
      <p className="field-hint">{t('notifyHint')}</p>
      {failed && (
        <p className="connections-error" role="alert">
          {t(failed)}
        </p>
      )}
    </section>
  );
}
