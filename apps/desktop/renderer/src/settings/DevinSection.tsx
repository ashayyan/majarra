import { useEffect, useId, useRef, useState } from 'react';
import type { DevinHealth, MajarraBridge } from '../bridge';
import { useT, type MessageKey } from '../i18n';
import { Skeleton } from '../states/Skeleton';
import { checkDevin, forgetDevinToken, getDevin, pasteDevinToken, type DevinResult } from '../connections/devin';
import type { DevinView } from '../bridge';

/**
 * "Devin" (owner, 2026-12-17): run bots on Devin with the person's own Devin token. The token is
 * copied from Devin, and Paste has main read the clipboard once, keep the token in the vault and
 * clear the clipboard, so no token is typed or shown here. Check asks Devin who the token is: it
 * starts no session and costs nothing. Devin runs on Cognition's servers and is billed by Devin.
 */

type Load = { status: 'loading' } | { status: 'error' } | { status: 'ready'; view: DevinView };

const ERROR_WORDS: Record<string, MessageKey> = {
  API_PROVIDER_CLIPBOARD_EMPTY: 'devinErrClipboardEmpty',
  API_PROVIDER_KEY_SHAPE: 'devinErrKeyShape',
  API_PROVIDER_VAULT_CLOSED: 'connErrNoVault',
  SECRET_STORE_UNAVAILABLE: 'connErrNoVault',
};

const HEALTH_WORDS: Record<DevinHealth, MessageKey> = {
  ready: 'devinHealthReady',
  no_key: 'devinHealthNoKey',
  key_refused: 'devinHealthKeyRefused',
  no_org: 'devinHealthNoOrg',
  unreachable: 'devinHealthUnreachable',
};

export function DevinSection({ bridge }: { bridge: MajarraBridge }) {
  const t = useT();
  const titleId = useId();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ key: MessageKey; problem: boolean } | null>(null);
  const [health, setHealth] = useState<DevinHealth | null>(null);
  const alive = useRef(true);

  const reload = () =>
    void getDevin(bridge).then((r) => {
      if (alive.current) setLoad(r.ok ? { status: 'ready', view: r.value } : { status: 'error' });
    });

  useEffect(() => {
    alive.current = true;
    reload();
    return () => {
      alive.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridge]);

  if (load.status === 'loading') {
    return (
      <section className="phone" aria-label={t('devinTitle')}>
        <p className="sr-only">{t('devinLoading')}</p>
        <Skeleton variant="list" />
      </section>
    );
  }
  if (load.status === 'error') {
    return (
      <section className="phone" aria-label={t('devinTitle')}>
        <div className="catalogue-sync">
          <p className="sand small">{t('devinLoadFailed')}</p>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              setLoad({ status: 'loading' });
              reload();
            }}
          >
            {t('connRetry')}
          </button>
        </div>
      </section>
    );
  }

  const run = async (action: () => Promise<DevinResult<DevinView>>, done: MessageKey) => {
    setBusy(true);
    const result = await action();
    if (!alive.current) return;
    setBusy(false);
    if (!result.ok) {
      setNotice({ key: ERROR_WORDS[result.code] ?? 'modelApiSaveFailed', problem: true });
      return;
    }
    setLoad({ status: 'ready', view: result.value });
    setHealth(null);
    setNotice({ key: done, problem: false });
  };

  const check = async () => {
    setBusy(true);
    const result = await checkDevin(bridge);
    if (!alive.current) return;
    setBusy(false);
    if (!result.ok) {
      setNotice({ key: 'modelApiCheckFailed', problem: true });
      return;
    }
    setNotice(null);
    setHealth(result.value);
  };

  const { hasKey } = load.view;
  return (
    <section className="phone" aria-labelledby={titleId} data-devin={hasKey ? 'saved' : 'missing'}>
      <div className="catalogue-head">
        <h3 id={titleId} className="catalogue-title">
          {t('devinTitle')}
        </h3>
        <p className="sand small">{t('devinIntro')}</p>
        <p className="sand small">{t('devinBilling')}</p>
      </div>
      <div className="phone-topic-row">
        <span className="sand small">{t(hasKey ? 'devinTokenSavedState' : 'devinTokenMissing')}</span>
      </div>
      <div className="phone-topic-row">
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void run(() => pasteDevinToken(bridge), 'devinTokenSaved')}>
          {t('devinPasteToken')}
        </button>
        {hasKey && (
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void run(() => forgetDevinToken(bridge), 'devinTokenRemoved')}>
            {t('devinRemoveToken')}
          </button>
        )}
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void check()}>
          {t('modelApiCheck')}
        </button>
      </div>
      {health !== null && (
        <p className="sand small" role="status" data-devin-health={health}>
          {t(HEALTH_WORDS[health])}
        </p>
      )}
      {notice !== null && (
        <p className={notice.problem ? 'connections-error' : 'sand small'} role={notice.problem ? 'alert' : 'status'}>
          {t(notice.key)}
        </p>
      )}
    </section>
  );
}
