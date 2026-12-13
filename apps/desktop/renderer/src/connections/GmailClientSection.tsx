import { useEffect, useId, useRef, useState } from 'react';
import { GOOGLE_CLIENT_ID_MAX, GOOGLE_CLIENT_ID_PATTERN, type GmailClientView, type MajarraBridge } from '../bridge';
import { useT, type MessageKey } from '../i18n';
import { Skeleton } from '../states/Skeleton';
import { connectErrorKey } from './api';
import {
  connectGmail,
  forgetGmailClient,
  getGmailClient,
  normalizeClientId,
  pasteGmailSecret,
  revokeGmail,
  setGmailClientId,
  type GmailClientResult,
} from './gmailClientApi';

/**
 * "Gmail with your own Google client" (P6-B5). The person makes a Desktop OAuth client in their own
 * Google Cloud project, types its client id here, copies its client secret and presses Paste: main
 * reads the clipboard once, keeps the secret in the vault and clears the clipboard, so no secret is
 * typed or shown here. Connect signs in in their own browser; Majarra asks only to read mail and
 * write drafts, and every send still waits for their yes. Revoke ends the sign-in at Google.
 */

type Load = { status: 'loading' } | { status: 'error' } | { status: 'ready'; view: GmailClientView };

const ERROR_WORDS: Record<string, MessageKey> = {
  GMAIL_CLIPBOARD_EMPTY: 'gmailErrClipboardEmpty',
  GMAIL_SECRET_SHAPE: 'gmailErrSecretShape',
  GMAIL_NEEDS_CLIENT: 'gmailErrNeedsClient',
  SECRET_STORE_UNAVAILABLE: 'connErrNoVault',
};

const STATUS_WORDS: Record<GmailClientView['status'], MessageKey> = {
  none: 'gmailStatusNone',
  connected: 'gmailStatusConnected',
  needs_sign_in: 'gmailStatusNeedsSignIn',
};

const errorWords = (code: string): MessageKey => ERROR_WORDS[code] ?? connectErrorKey(code);

export function GmailClientSection({ bridge, onChanged }: { bridge: MajarraBridge; onChanged?: () => void }) {
  const t = useT();
  const ids = { title: useId(), clientId: useId(), clientHint: useId(), secretHint: useId() };
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [clientId, setClientId] = useState('');
  const [busy, setBusy] = useState<'connect' | 'other' | null>(null);
  const [notice, setNotice] = useState<{ key: MessageKey; problem: boolean } | null>(null);
  const alive = useRef(true);

  const show = (result: GmailClientResult) => {
    if (!alive.current) return;
    if (!result.ok) {
      setLoad({ status: 'error' });
      return;
    }
    setLoad({ status: 'ready', view: result.value });
    setClientId(result.value.clientId);
  };

  useEffect(() => {
    alive.current = true;
    void getGmailClient(bridge).then(show);
    return () => {
      alive.current = false;
    };
  }, [bridge]);

  if (load.status === 'loading') {
    return (
      <section className="phone" aria-label={t('gmailTitle')}>
        <p className="sr-only">{t('gmailLoading')}</p>
        <Skeleton variant="list" />
      </section>
    );
  }
  if (load.status === 'error') {
    return (
      <section className="phone" aria-label={t('gmailTitle')}>
        <div className="catalogue-sync">
          <p className="sand small">{t('gmailLoadFailed')}</p>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              setLoad({ status: 'loading' });
              void getGmailClient(bridge).then(show);
            }}
          >
            {t('connRetry')}
          </button>
        </div>
      </section>
    );
  }

  const view = load.view;

  const run = async (kind: 'connect' | 'other', action: () => Promise<GmailClientResult>, done: MessageKey, changesList = false) => {
    setBusy(kind);
    setNotice(kind === 'connect' ? { key: 'connWaiting', problem: false } : null);
    const result = await action();
    if (!alive.current) return;
    setBusy(null);
    if (!result.ok) {
      setNotice({ key: errorWords(result.code), problem: true });
      return;
    }
    setLoad({ status: 'ready', view: result.value });
    setClientId(result.value.clientId);
    setNotice({ key: done, problem: false });
    if (changesList) onChanged?.();
  };

  const typed = normalizeClientId(clientId);
  const typedValid = typed === '' || GOOGLE_CLIENT_ID_PATTERN.test(typed);
  const ready = view.clientId !== '' && view.secretSaved;
  const signedIn = view.status !== 'none';

  return (
    <section className="phone" aria-labelledby={ids.title} data-gmail-status={view.status}>
      <div className="catalogue-head">
        <h3 id={ids.title} className="catalogue-title">
          {t('gmailTitle')}
        </h3>
        <p className="sand small">{t('gmailIntro')}</p>
      </div>

      <ol className="phone-steps">
        <li>{t('gmailStepProject')}</li>
        <li>{t('gmailStepConsent')}</li>
        <li>{t('gmailStepClient')}</li>
        <li>{t('gmailStepCopy')}</li>
      </ol>

      <form
        className="connections-field"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!typedValid || typed === view.clientId) return;
          void run('other', () => setGmailClientId(bridge, typed), 'gmailSaved', signedIn);
        }}
      >
        <label className="field-label" htmlFor={ids.clientId}>
          {t('gmailClientIdLabel')}
        </label>
        <div className="phone-topic-row">
          <input
            id={ids.clientId}
            className="connections-input"
            dir="ltr"
            autoComplete="off"
            spellCheck={false}
            maxLength={GOOGLE_CLIENT_ID_MAX + 10}
            value={clientId}
            aria-invalid={!typedValid || undefined}
            aria-describedby={ids.clientHint}
            onChange={(e) => setClientId(e.target.value)}
          />
          <button type="submit" className="btn btn-ghost" disabled={busy !== null || !typedValid || typed === view.clientId}>
            {t('gmailSave')}
          </button>
        </div>
        <p id={ids.clientHint} className={typedValid ? 'field-hint' : 'connections-error'} role={typedValid ? undefined : 'alert'}>
          {t(typedValid ? 'gmailClientIdHint' : 'gmailClientIdInvalid')}
        </p>
      </form>

      <div className="connections-field" aria-describedby={ids.secretHint}>
        <div className="phone-topic-row">
          <span data-gmail="secret">{t(view.secretSaved ? 'gmailSecretSaved' : 'gmailSecretMissing')}</span>
          <button type="button" className="btn btn-ghost" disabled={busy !== null} onClick={() => void run('other', () => pasteGmailSecret(bridge), 'gmailSecretPasted')}>
            {t('gmailPasteSecret')}
          </button>
        </div>
        <p id={ids.secretHint} className="field-hint">
          {t('gmailSecretHint')}
        </p>
      </div>

      <p className="sand small" data-gmail="status">
        {t(STATUS_WORDS[view.status])}
      </p>

      <div className="catalogue-sync">
        {view.status !== 'connected' && (
          <button
            type="button"
            className="btn"
            data-gmail="connect"
            disabled={busy !== null || !ready}
            onClick={() => void run('connect', () => connectGmail(bridge), 'gmailConnected', true)}
          >
            {t(busy === 'connect' ? 'gmailConnecting' : 'gmailConnect')}
          </button>
        )}
        {signedIn && (
          <button type="button" className="btn btn-ghost" data-gmail="revoke" disabled={busy !== null} onClick={() => void run('other', () => revokeGmail(bridge), 'gmailRevoked', true)}>
            {t('gmailRevoke')}
          </button>
        )}
        {!signedIn && (view.clientId !== '' || view.secretSaved) && (
          <button type="button" className="btn btn-ghost" data-gmail="forget" disabled={busy !== null} onClick={() => void run('other', () => forgetGmailClient(bridge), 'gmailForgot')}>
            {t('gmailForget')}
          </button>
        )}
      </div>

      {notice !== null && (
        <p className={notice.problem ? 'connections-error' : 'connections-notice'} role={notice.problem ? 'alert' : 'status'} aria-live="polite">
          {t(notice.key)}
        </p>
      )}
    </section>
  );
}
