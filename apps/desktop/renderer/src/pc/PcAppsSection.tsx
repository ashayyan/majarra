/**
 * The PC apps one bot may use, and the start and stop of its control (P11-B10). Shown in the bot's
 * editor once the bot exists. Off by default: a bot with no apps has no control of the PC.
 */
import { useEffect, useId, useState, type KeyboardEvent } from 'react';
import { PC_APP_INPUT_MAX, PC_APPS_MAX, type MajarraBridge, type PcView } from '../bridge';
import { useT } from '../i18n';
import { getPc, getPcApps, pcAppName, setPcApps, startPc, stopPc } from './api';

interface PcAppsSectionProps {
  bridge: MajarraBridge;
  botId: string;
}

export function PcAppsSection({ bridge, botId }: PcAppsSectionProps) {
  const t = useT();
  const ids = { label: useId(), hint: useId(), input: useId(), error: useId() };
  const [apps, setApps] = useState<string[] | null>(null);
  const [pc, setPc] = useState<PcView | null>(null);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    void Promise.all([getPcApps(bridge, botId), getPc(bridge)]).then(([a, p]) => {
      if (!live) return;
      setApps(a.ok ? a.value.apps : []);
      if (p.ok) setPc(p.value);
    });
    return () => {
      live = false;
    };
  }, [bridge, botId]);

  const save = async (next: string[]) => {
    setBusy(true);
    const r = await setPcApps(bridge, botId, next);
    setBusy(false);
    if (!r.ok) {
      setError(t('pcFailed'));
      return false;
    }
    setApps(r.value.apps);
    setError(null);
    return true;
  };

  const add = async () => {
    if (busy || apps === null) return;
    const name = pcAppName(text);
    if (name === null) {
      setError(t('pcBadName'));
      return;
    }
    if (!apps.includes(name) && apps.length >= PC_APPS_MAX) {
      setError(t('pcFull'));
      return;
    }
    if (await save([...apps.filter((a) => a !== name), name])) setText('');
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    // Enter adds the app here; it must not save the whole bot form.
    if (e.key === 'Enter') {
      e.preventDefault();
      void add();
    }
  };

  const running = pc?.active.includes(botId) === true;
  const toggle = async () => {
    if (busy) return;
    setBusy(true);
    const r = running ? await stopPc(bridge, botId) : await startPc(bridge, botId);
    setBusy(false);
    if (r.ok) {
      setPc(r.value);
      setError(null);
    } else setError(t('pcFailed'));
  };

  return (
    <fieldset className="bot-field pc-apps" aria-describedby={ids.hint}>
      <legend className="field-label" id={ids.label}>
        {t('pcLabel')}
      </legend>
      <p id={ids.hint} className="field-hint">
        {t('pcHint')}
      </p>
      {pc?.ready === false && <p className="field-hint pc-not-ready">{t('pcNotReady')}</p>}
      {apps !== null &&
        (apps.length === 0 ? (
          <p className="pc-none muted small">{t('pcNone')}</p>
        ) : (
          <ul className="pc-app-list" aria-labelledby={ids.label}>
            {apps.map((app) => (
              <li key={app} className="pc-app" dir="ltr">
                <span className="pc-app-name">{app}</span>
                <button
                  type="button"
                  className="btn btn-ghost btn-small"
                  aria-label={`${t('pcRemove')} ${app}`}
                  aria-disabled={busy || undefined}
                  onClick={() => void (busy ? undefined : save(apps.filter((a) => a !== app)))}
                >
                  {t('pcRemove')}
                </button>
              </li>
            ))}
          </ul>
        ))}
      <div className="pc-add">
        <label htmlFor={ids.input} className="muted small">
          {t('pcAddLabel')}
        </label>
        <div className="pc-add-row">
          <input
            id={ids.input}
            className="bot-input"
            dir="ltr"
            value={text}
            maxLength={PC_APP_INPUT_MAX}
            spellCheck={false}
            autoComplete="off"
            aria-invalid={error === t('pcBadName') || undefined}
            aria-describedby={error !== null ? ids.error : undefined}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKey}
          />
          <button type="button" className="btn btn-ghost btn-small" aria-disabled={busy || undefined} onClick={() => void add()}>
            {t('pcAdd')}
          </button>
        </div>
      </div>
      {error !== null && (
        <p id={ids.error} className="field-error" role="alert">
          {error}
        </p>
      )}
      <div className="pc-control">
        <button
          type="button"
          className={running ? 'btn btn-ember btn-small' : 'btn btn-ghost btn-small'}
          aria-disabled={busy || (!running && (apps === null || apps.length === 0)) || undefined}
          onClick={() => {
            if (!running && (apps === null || apps.length === 0)) return;
            void toggle();
          }}
        >
          {running ? t('pcStop') : t('pcStart')}
        </button>
      </div>
    </fieldset>
  );
}
