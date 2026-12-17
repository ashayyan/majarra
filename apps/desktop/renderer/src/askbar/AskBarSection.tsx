import { useEffect, useId, useRef, useState } from 'react';
import { ASK_BAR_ACCELERATOR_MAX, type AskBarView, type MajarraBridge } from '../bridge';
import { useT, type MessageKey } from '../i18n';
import { Skeleton } from '../states/Skeleton';
import { chordLabel, getAskBar, setAskBar, splitPointApps } from './api';

/**
 * "Ask bar" settings (P12-B1): turn the hotkey on or off and choose its keys. When another app
 * holds the keys, the section says so and offers a free set that main found, one press to use.
 * The kill switch keeps its own keys; main refuses them here.
 */

type Load = { status: 'loading' } | { status: 'error' } | { status: 'absent' } | { status: 'ready'; view: AskBarView };

/** Main has no ask bar here (an older main, or a test host): the section stays out of the way. */
const isAbsent = (code: string) => code === 'NOT_IMPLEMENTED' || code === 'NOT_HANDLED';
type Notice = null | 'saved' | 'saveFailed' | 'invalid';

const NOTICE_WORDS: Record<Exclude<Notice, null>, MessageKey> = {
  saved: 'askBarSaved',
  saveFailed: 'askBarSaveFailed',
  invalid: 'askBarChordInvalid',
};

/** A message with one {chord} slot, the keys kept left to right inside Arabic text. */
function WithChord({ template, chord }: { template: string; chord: string }) {
  const at = template.indexOf('{chord}');
  if (at < 0) return <>{template}</>;
  return (
    <>
      {template.slice(0, at)}
      <bdi dir="ltr">{chordLabel(chord)}</bdi>
      {template.slice(at + '{chord}'.length)}
    </>
  );
}

export function AskBarSection({ bridge }: { bridge: MajarraBridge }) {
  const t = useT();
  const ids = { title: useId(), chord: useId(), chordHint: useId(), apps: useId(), appsHint: useId(), pointHint: useId() };
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [chord, setChord] = useState('');
  const [apps, setApps] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [taken, setTaken] = useState<{ asked: string; offer: string | null } | null>(null);
  const alive = useRef(true);

  const show = (view: AskBarView) => {
    setLoad({ status: 'ready', view });
    setChord(chordLabel(view.accelerator));
    setApps(view.pointApps.join('\n'));
  };

  const fetchView = async () => {
    setLoad({ status: 'loading' });
    const result = await getAskBar(bridge);
    if (!alive.current) return;
    if (result.ok) show(result.value);
    else setLoad({ status: isAbsent(result.code) ? 'absent' : 'error' });
  };

  useEffect(() => {
    alive.current = true;
    void (async () => {
      const result = await getAskBar(bridge);
      if (!alive.current) return;
      if (result.ok) {
        setLoad({ status: 'ready', view: result.value });
        setChord(chordLabel(result.value.accelerator));
        setApps(result.value.pointApps.join('\n'));
      } else setLoad({ status: isAbsent(result.code) ? 'absent' : 'error' });
    })();
    return () => {
      alive.current = false;
    };
  }, [bridge]);

  if (load.status === 'absent') return null;

  if (load.status === 'loading') {
    return (
      <section className="phone ask-bar-settings" aria-label={t('askBarSettingsTitle')}>
        <p className="sr-only">{t('askBarSettingsLoading')}</p>
        <Skeleton variant="list" />
      </section>
    );
  }
  if (load.status === 'error') {
    return (
      <section className="phone ask-bar-settings" aria-label={t('askBarSettingsTitle')}>
        <div className="catalogue-sync">
          <p className="sand small">{t('askBarSettingsLoadFailed')}</p>
          <button type="button" className="btn btn-ghost" onClick={() => void fetchView()}>
            {t('connRetry')}
          </button>
        </div>
      </section>
    );
  }

  const view = load.view;

  const save = async (next: { enabled: boolean; accelerator: string; point?: boolean; pointApps?: string[] }) => {
    setBusy(true);
    const result = await setAskBar(bridge, next);
    if (!alive.current) return;
    setBusy(false);
    if (!result.ok) {
      setTaken(null);
      setNotice(result.code === 'INVALID_PAYLOAD' ? 'invalid' : 'saveFailed');
      return;
    }
    show(result.value);
    if (result.value.problem === 'taken') {
      setTaken({ asked: next.accelerator, offer: result.value.offer });
      setNotice(null);
    } else {
      setTaken(null);
      setNotice('saved');
    }
  };

  const typed = chord.trim();
  const unchanged = typed === chordLabel(view.accelerator);
  // On, but another app held the keys when Majarra started: offer what main found.
  const heldAtStart = view.enabled && !view.registered && taken === null;
  const offer = taken ? taken.offer : view.offer;
  const typedApps = splitPointApps(apps);
  const appsUnchanged = typedApps.join('\n') === view.pointApps.join('\n');

  return (
    <section className="phone ask-bar-settings" aria-labelledby={ids.title} data-ask-bar-enabled={view.enabled}>
      <div className="catalogue-head">
        <h3 id={ids.title} className="catalogue-title">
          {t('askBarSettingsTitle')}
        </h3>
        <p className="sand small">{t('askBarSettingsIntro')}</p>
      </div>

      <label className="phone-check">
        <input
          type="checkbox"
          role="switch"
          checked={view.enabled}
          disabled={busy}
          onChange={(e) => void save({ enabled: e.target.checked, accelerator: view.accelerator })}
        />
        <span>{t('askBarEnabled')}</span>
      </label>

      <form
        className="connections-field"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (typed === '') {
            setNotice('invalid');
            return;
          }
          void save({ enabled: view.enabled, accelerator: typed });
        }}
      >
        <label className="field-label" htmlFor={ids.chord}>
          {t('askBarChordLabel')}
        </label>
        <div className="phone-topic-row">
          <input
            id={ids.chord}
            className="connections-input"
            dir="ltr"
            autoComplete="off"
            spellCheck={false}
            maxLength={ASK_BAR_ACCELERATOR_MAX}
            value={chord}
            aria-invalid={notice === 'invalid' || undefined}
            aria-describedby={ids.chordHint}
            onChange={(e) => {
              setChord(e.target.value);
              if (notice === 'invalid') setNotice(null);
            }}
          />
          <button type="submit" className="btn btn-ghost" disabled={busy || unchanged}>
            {t('askBarSave')}
          </button>
        </div>
        <p id={ids.chordHint} className="field-hint">
          {t('askBarChordHint')}
        </p>
      </form>

      {view.enabled && view.registered && taken === null && (
        <p className="field-hint">
          <WithChord template={t('askBarReady')} chord={view.accelerator} />
        </p>
      )}

      {(taken !== null || heldAtStart) && (
        <div className="catalogue-sync" role="alert">
          <p className="connections-error">
            <WithChord template={t('askBarTaken')} chord={taken?.asked ?? view.accelerator} />{' '}
            {offer !== null ? <WithChord template={t('askBarOffer')} chord={offer} /> : t('askBarNoOffer')}
          </p>
          {offer !== null && (
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void save({ enabled: true, accelerator: offer })}>
              <WithChord template={t('askBarUseOffer')} chord={offer} />
            </button>
          )}
        </div>
      )}

      <label className="phone-check">
        <input
          type="checkbox"
          role="switch"
          checked={view.point}
          disabled={busy}
          aria-describedby={ids.pointHint}
          onChange={(e) => void save({ enabled: view.enabled, accelerator: view.accelerator, point: e.target.checked })}
        />
        <span>{t('askBarPointEnabled')}</span>
      </label>
      <p id={ids.pointHint} className="field-hint">
        {t('askBarPointHint')}
      </p>

      {view.point && (
        <form
          className="connections-field"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void save({ enabled: view.enabled, accelerator: view.accelerator, pointApps: typedApps });
          }}
        >
          <label className="field-label" htmlFor={ids.apps}>
            {t('askBarPointAppsLabel')}
          </label>
          <textarea
            id={ids.apps}
            className="connections-input ask-bar-apps"
            dir="ltr"
            rows={3}
            autoComplete="off"
            spellCheck={false}
            value={apps}
            aria-describedby={ids.appsHint}
            onChange={(e) => setApps(e.target.value)}
          />
          <p id={ids.appsHint} className="field-hint">
            {view.pointApps.length === 0 ? t('askBarPointNoApps') : t('askBarPointAppsHint')}
          </p>
          <button type="submit" className="btn btn-ghost" disabled={busy || appsUnchanged}>
            {t('askBarPointAppsSave')}
          </button>
        </form>
      )}

      {notice !== null && (
        <p
          className={notice === 'saved' ? 'connections-notice' : 'connections-error'}
          role={notice === 'saved' ? 'status' : 'alert'}
          aria-live="polite"
        >
          {t(NOTICE_WORDS[notice])}
        </p>
      )}
    </section>
  );
}
