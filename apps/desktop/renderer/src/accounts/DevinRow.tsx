import { useEffect, useRef, useState } from 'react';
import type { DevinHealth, DevinView, MajarraBridge } from '../bridge';
import { engineName } from '../bots/engineNames';
import { DEVIN_ERROR_WORDS, DEVIN_HEALTH_WORDS, checkDevin, forgetDevinToken, getDevin, pasteDevinToken, type DevinResult } from '../connections/devin';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { RowMenu } from '../states/RowMenu';
import { AccountLogo } from './AccountLogo';
import { addAccount } from './api';
import { TERMS_NOTE, type Say } from './kinds';

type Load = 'loading' | 'error' | DevinView;
type State = 'checking' | 'unknown' | 'not_added' | 'signed_in' | 'refused';

interface DevinRowProps {
  bridge: MajarraBridge;
  /** An account for Devin is in the order already. */
  hasAccount: boolean;
  full: boolean;
  onChanged: () => void;
  say: Say;
}

/**
 * Devin among the subscriptions. It has no sign-in to run on this PC: the person makes a token in
 * Devin and copies it, and Paste token has main read the clipboard once and keep it in the vault,
 * so the token is never typed or shown here. Devin runs on its own servers and bills in ACUs.
 */
export function DevinRow({ bridge, hasAccount, full, onChanged, say }: DevinRowProps) {
  const t = useT();
  const [load, setLoad] = useState<Load>('loading');
  const [health, setHealth] = useState<DevinHealth | null>(null);
  const [busy, setBusy] = useState<'check' | 'other' | null>(null);
  const alive = useRef(true);
  const name = engineName('devin');

  const read = () =>
    void getDevin(bridge).then((r) => {
      if (alive.current) setLoad(r.ok ? r.value : 'error');
    });

  useEffect(() => {
    alive.current = true;
    read();
    return () => {
      alive.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridge]);

  const run = async (action: () => Promise<DevinResult<DevinView>>, done: MessageKey): Promise<DevinView | null> => {
    setBusy('other');
    const r = await action();
    if (!alive.current) return null;
    setBusy(null);
    if (!r.ok) {
      say(DEVIN_ERROR_WORDS[r.code] ?? 'modelApiSaveFailed', {}, true);
      return null;
    }
    setLoad(r.value);
    setHealth(null);
    say(done);
    return r.value;
  };

  const paste = async () => {
    const view = await run(() => pasteDevinToken(bridge), 'devinTokenSaved');
    if (view === null || !view.hasKey || hasAccount) return;
    if (full) return say('accFull', {}, true);
    const added = await addAccount(bridge, { kind: 'devin', engine: 'devin', label: name });
    if (!alive.current) return;
    if (added.ok) onChanged();
    else say('accSaveFailed', {}, true);
  };

  const check = async () => {
    if (load === 'error') {
      setLoad('loading');
      return read();
    }
    setBusy('check');
    const r = await checkDevin(bridge);
    if (!alive.current) return;
    setBusy(null);
    if (r.ok) setHealth(r.value);
    else say('modelApiCheckFailed', {}, true);
  };

  const hasKey = typeof load === 'object' && load.hasKey;
  const refused = health === 'key_refused' || health === 'no_org';
  const state: State =
    load === 'loading' || busy === 'check' ? 'checking' : load === 'error' ? 'unknown' : !load.hasKey ? 'not_added' : refused ? 'refused' : 'signed_in';
  const words: Record<State, MessageKey> = {
    checking: 'subsChecking',
    unknown: 'subsUnknown',
    not_added: 'subsNotAdded',
    refused: 'subsTokenRefused',
    signed_in: 'devinTokenSavedState',
  };
  const note = TERMS_NOTE.devin;

  return (
    <li className="app-row" data-subscription="devin" data-sign-in={state}>
      <AccountLogo engine="devin" />
      <div className="app-words">
        <span className="connection-name">{name}</span>
        {/* What it costs and where the token goes are said before the token is pasted, not after. */}
        <span className="app-state">{t('subsDevinCost')}</span>
        {!hasKey && <span className="app-state">{t('subsDevinHow')}</span>}
        {!hasKey && <span className="app-state">{t('subsDevinVault')}</span>}
        {health !== null && (
          <span className="app-state" data-devin-health={health}>
            {t(DEVIN_HEALTH_WORDS[health])}
          </span>
        )}
        {hasKey && note !== undefined && <span className="app-state">{t(note)}</span>}
      </div>
      <div className="app-end">
        <span className="tag account-word" data-tone={state === 'refused' ? 'needs-you' : undefined} role="status">
          {t(words[state])}
        </span>
        {(state === 'not_added' || state === 'refused') && (
          <button type="button" className="btn btn-small" disabled={busy !== null} aria-label={fillTemplate(t('actionNamed'), { action: t('devinPasteToken'), name })} onClick={() => void paste()}>
            {t('devinPasteToken')}
          </button>
        )}
        {state === 'unknown' && (
          <button type="button" className="btn btn-small" aria-label={fillTemplate(t('actionNamed'), { action: t('subsCheckAgain'), name })} onClick={() => void check()}>
            {t('subsCheckAgain')}
          </button>
        )}
        {hasKey && (
          <RowMenu
            label={fillTemplate(t('subsMenuFor'), { name })}
            items={[
              { id: 'check', label: t('subsCheckAgain'), icon: 'refresh', disabled: busy !== null, run: () => void check() },
              ...(state === 'refused' ? [] : [{ id: 'paste', label: t('subsDevinReplace'), icon: 'key' as const, disabled: busy !== null, run: () => void paste() }]),
              { id: 'forget', label: t('devinRemoveToken'), icon: 'trash', bad: true, disabled: busy !== null, run: () => void run(() => forgetDevinToken(bridge), 'devinTokenRemoved') },
            ]}
          />
        )}
      </div>
    </li>
  );
}
