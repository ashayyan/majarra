import { useEffect, useId, useRef, useState } from 'react';
import type { BriefSettingsView, MajarraBridge } from '../bridge';
import { useT, type MessageKey } from '../i18n';
import { Skeleton } from '../states/Skeleton';
import { briefNow, getBrief, isBriefTime, setBrief } from './api';

type Load = { status: 'loading' } | { status: 'error' } | { status: 'ready'; settings: BriefSettingsView };

/**
 * P12-G4: "Morning brief" in Connections. Off until the person turns it on; the time is local. The
 * brief is made on this PC from the connected calendar and Gmail, without a model, and only read.
 */
export function BriefSection({ bridge, onShown }: { bridge: MajarraBridge; /** Show the brief just made (Home's first card). */ onShown?: () => void }) {
  const t = useT();
  const ids = { title: useId(), time: useId(), hint: useId() };
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [notice, setNotice] = useState<MessageKey | null>(null);
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    void getBrief(bridge).then((result) => {
      if (!alive.current) return;
      setLoad(result.ok ? { status: 'ready', settings: result.value.settings } : { status: 'error' });
    });
    return () => {
      alive.current = false;
    };
  }, [bridge]);

  if (load.status === 'loading') {
    return (
      <section className="phone" aria-label={t('briefTitle')}>
        <Skeleton variant="list" />
      </section>
    );
  }
  if (load.status === 'error') {
    return (
      <section className="phone" aria-label={t('briefTitle')}>
        <p className="sand small">{t('briefLoadFailed')}</p>
      </section>
    );
  }
  const settings = load.settings;

  const save = async (next: BriefSettingsView) => {
    if (!isBriefTime(next.time)) return;
    setBusy(true);
    const result = await setBrief(bridge, next);
    if (!alive.current) return;
    setBusy(false);
    if (result.ok) {
      setLoad({ status: 'ready', settings: result.value });
      setNotice('briefSaved');
    } else setNotice('briefSaveFailed');
  };

  const makeNow = async () => {
    setBusy(true);
    const result = await briefNow(bridge);
    if (!alive.current) return;
    setBusy(false);
    if (result.ok && onShown) {
      onShown();
      return;
    }
    setNotice(result.ok ? 'briefMade' : 'briefMakeFailed');
  };

  return (
    <section className="phone" aria-labelledby={ids.title} data-brief-enabled={settings.enabled}>
      <div className="catalogue-head">
        <h3 id={ids.title} className="catalogue-title">
          {t('briefTitle')}
        </h3>
        <p className="sand small">{t('briefIntro')}</p>
      </div>
      <label className="phone-check">
        <input
          type="checkbox"
          role="switch"
          checked={settings.enabled}
          disabled={busy}
          onChange={(e) => void save({ enabled: e.target.checked, time: settings.time })}
        />
        <span>{t('briefOn')}</span>
      </label>
      <div className="connections-field">
        <label className="field-label" htmlFor={ids.time}>
          {t('briefTime')}
        </label>
        <input
          id={ids.time}
          className="connections-input brief-time-input"
          type="time"
          dir="ltr"
          value={settings.time}
          disabled={busy}
          aria-describedby={ids.hint}
          onChange={(e) => void save({ enabled: settings.enabled, time: e.target.value })}
        />
        <p id={ids.hint} className="field-hint">
          {t('briefTimeHint')}
        </p>
      </div>
      <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void makeNow()}>
        {t('briefNow')}
      </button>
      {notice && (
        <p className={notice === 'briefSaveFailed' || notice === 'briefMakeFailed' ? 'connections-error' : 'field-hint'} role="status">
          {t(notice)}
        </p>
      )}
    </section>
  );
}
