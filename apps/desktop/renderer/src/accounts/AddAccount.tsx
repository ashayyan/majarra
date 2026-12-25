import { useId, useState, type FormEvent } from 'react';
import {
  ACCOUNT_KEY_ENGINES,
  ACCOUNT_KINDS,
  ACCOUNT_LABEL_MAX,
  ACCOUNT_LOCAL_ENGINES,
  ACCOUNT_PROFILE_KINDS,
  type AccountKind,
  type AccountView,
  type MajarraBridge,
} from '../bridge';
import { engineName } from '../bots/engineNames';
import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { addAccount } from './api';
import { KIND_ENGINE, KIND_WORDS } from './kinds';

/** Adds a plan or a key to the end of the order. */
export function AddAccount({
  bridge,
  full,
  onAdded,
  onFailed,
}: {
  bridge: MajarraBridge;
  full: boolean;
  onAdded: (a: AccountView) => void;
  /** By main's code. */
  onFailed: (code: string) => void;
}) {
  const t = useT();
  const kindId = useId();
  const engineId = useId();
  const labelId = useId();
  const planId = useId();
  const profileHintId = useId();
  const [kind, setKind] = useState<AccountKind>('claude_plan');
  const [engine, setEngine] = useState(KIND_ENGINE.claude_plan);
  const [label, setLabel] = useState('');
  const [planName, setPlanName] = useState('');
  const [ownProfile, setOwnProfile] = useState(false);
  const [busy, setBusy] = useState(false);
  const engines = kind === 'api_key' ? ACCOUNT_KEY_ENGINES : kind === 'local' ? ACCOUNT_LOCAL_ENGINES : null;
  const canProfile = ACCOUNT_PROFILE_KINDS.includes(kind);
  const name = label.trim() === '' ? (engines ? engineName(engine) : t(KIND_WORDS[kind])) : label.trim();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (full || busy) return;
    setBusy(true);
    const r = await addAccount(bridge, {
      kind,
      engine,
      label: name.slice(0, ACCOUNT_LABEL_MAX),
      ...(planName.trim() !== '' && { planName: planName.trim() }),
      ...(canProfile && ownProfile && { ownProfile: true }),
    });
    setBusy(false);
    if (!r.ok) return onFailed(r.code);
    setLabel('');
    setPlanName('');
    setOwnProfile(false);
    onAdded(r.value);
  };

  return (
    <details className="accounts-add">
      <summary>
        <LineIcon name="plus" />
        {t('accAdd')}
      </summary>
      <form className="accounts-add-form" onSubmit={(e) => void submit(e)}>
        <div className="field-group">
        <label className="field-label" htmlFor={kindId}>{t('accAddKind')}</label>
        <select
          id={kindId}
          className="field"
          value={kind}
          onChange={(e) => {
            const next = e.target.value as AccountKind;
            setKind(next);
            setEngine(KIND_ENGINE[next]);
            if (!ACCOUNT_PROFILE_KINDS.includes(next)) setOwnProfile(false);
          }}
        >
          {ACCOUNT_KINDS.map((k) => (
            <option key={k} value={k}>
              {t(KIND_WORDS[k])}
            </option>
          ))}
        </select>
        </div>
        {engines && (
          <div className="field-group">
            <label className="field-label" htmlFor={engineId}>{t('accAddEngine')}</label>
            <select id={engineId} className="field" value={engine} onChange={(e) => setEngine(e.target.value)}>
              {engines.map((id) => (
                <option key={id} value={id}>
                  {engineName(id)}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="field-group">
        <label className="field-label" htmlFor={labelId}>{t('accAddName')}</label>
        <input id={labelId} className="field" maxLength={ACCOUNT_LABEL_MAX} value={label} placeholder={name} onChange={(e) => setLabel(e.target.value)} />
        </div>
        {kind !== 'api_key' && kind !== 'local' && (
          <div className="field-group">
            <label className="field-label" htmlFor={planId}>{t('accAddPlan')}</label>
            <input id={planId} className="field" maxLength={40} value={planName} onChange={(e) => setPlanName(e.target.value)} />
          </div>
        )}
        {canProfile && (
          <div className="field-group">
            <label className="account-check">
              <input type="checkbox" checked={ownProfile} aria-describedby={profileHintId} onChange={(e) => setOwnProfile(e.target.checked)} />
              <span>{t('accAddOwnProfile')}</span>
            </label>
            <p id={profileHintId} className="field-hint">
              {t('accAddOwnProfileHint')}
            </p>
          </div>
        )}
        {kind === 'api_key' && <p className="field-hint">{t('accAddKeyHint')}</p>}
        <button type="submit" className="btn btn-primary" disabled={full || busy}>
          {t('accAddButton')}
        </button>
        {full && <p className="field-hint">{t('accFull')}</p>}
      </form>
    </details>
  );
}
