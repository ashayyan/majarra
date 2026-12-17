import { useEffect, useId, useRef, useState } from 'react';
import type { BackgroundSettingsView, LoginItemKind, MajarraBridge } from '../bridge';
import { useT, type MessageKey } from '../i18n';
import { Skeleton } from '../states/Skeleton';
import { getBackground, setBackground } from './background';

/**
 * P5-B6: keep working when the window is closed, and start with the computer in the background.
 * Any computer the person owns and leaves on (an old laptop, a mini PC) can be their always-on
 * computer, with their own subscriptions on it. Each change saves at once.
 */

type Load = { status: 'loading' } | { status: 'error' } | { status: 'absent' } | { status: 'ready'; settings: BackgroundSettingsView };

const isAbsent = (code: string) => code === 'NOT_IMPLEMENTED' || code === 'NOT_HANDLED';

const START_WORDS: Readonly<Record<LoginItemKind, MessageKey>> = {
  windows: 'backgroundStartWindows',
  mac: 'backgroundStartMac',
  none: 'backgroundStartOther',
};

export function BackgroundSection({ bridge }: { bridge: MajarraBridge }) {
  const t = useT();
  const titleId = useId();
  const startHintId = useId();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const alive = useRef(true);

  const fetchSettings = async () => {
    setLoad({ status: 'loading' });
    const result = await getBackground(bridge);
    if (!alive.current) return;
    if (result.ok) setLoad({ status: 'ready', settings: result.settings });
    else setLoad({ status: isAbsent(result.code) ? 'absent' : 'error' });
  };

  useEffect(() => {
    alive.current = true;
    void (async () => {
      const result = await getBackground(bridge);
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
      <section className="phone background-settings" aria-label={t('backgroundTitle')}>
        <p className="sr-only">{t('backgroundLoading')}</p>
        <Skeleton variant="list" />
      </section>
    );
  }
  if (load.status === 'error') {
    return (
      <section className="phone background-settings" aria-label={t('backgroundTitle')}>
        <div className="catalogue-sync">
          <p className="sand small">{t('backgroundLoadFailed')}</p>
          <button type="button" className="btn btn-ghost" onClick={() => void fetchSettings()}>
            {t('connRetry')}
          </button>
        </div>
      </section>
    );
  }

  const settings = load.settings;
  const canStart = settings.loginItem !== 'none';
  const save = async (next: { keepWorking: boolean; startAtLogin: boolean }) => {
    setBusy(true);
    const result = await setBackground(bridge, { keepWorking: next.keepWorking, startAtLogin: next.keepWorking && next.startAtLogin });
    if (!alive.current) return;
    setBusy(false);
    if (result.ok) {
      setFailed(false);
      setLoad({ status: 'ready', settings: result.settings });
    } else setFailed(true);
  };
  const startHint: MessageKey | null = !canStart ? 'backgroundStartUnavailable' : !settings.keepWorking ? 'backgroundStartNeedsKeep' : null;

  return (
    <section className="phone background-settings" aria-labelledby={titleId}>
      <div className="catalogue-head">
        <h3 id={titleId} className="catalogue-title">
          {t('backgroundTitle')}
        </h3>
      </div>
      <label className="phone-check">
        <input
          type="checkbox"
          role="switch"
          checked={settings.keepWorking}
          disabled={busy}
          onChange={(e) => void save({ keepWorking: e.target.checked, startAtLogin: settings.startAtLogin })}
        />
        <span>{t('backgroundKeepWorking')}</span>
      </label>
      <label className="phone-check">
        <input
          type="checkbox"
          role="switch"
          checked={settings.startAtLogin}
          disabled={busy || !canStart || !settings.keepWorking}
          aria-describedby={startHint ? startHintId : undefined}
          onChange={(e) => void save({ keepWorking: settings.keepWorking, startAtLogin: e.target.checked })}
        />
        <span>{t(START_WORDS[settings.loginItem])}</span>
      </label>
      {startHint && (
        <p id={startHintId} className="field-hint">
          {t(startHint)}
        </p>
      )}
      <p className="field-hint">{t('backgroundNote')}</p>
      <p className="field-hint">{t('backgroundAwakeNote')}</p>
      {failed && (
        <p className="connections-error" role="alert">
          {t('backgroundSaveFailed')}
        </p>
      )}
    </section>
  );
}
