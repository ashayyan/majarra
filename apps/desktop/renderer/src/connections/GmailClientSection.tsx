import { useEffect, useId, useRef, useState } from 'react';
import { GOOGLE_APPS, GOOGLE_CLIENT_ID_MAX, GOOGLE_CLIENT_ID_PATTERN, type GmailClientView, type GoogleApp, type MajarraBridge } from '../bridge';
import { useT, type MessageKey } from '../i18n';
import { SetupFold } from './SetupFold';
import { AppLogo } from './gallery/AppLogo';
import { ownAppName } from './gallery/galleryModel';
import { Skeleton } from '../states/Skeleton';
import { connectErrorKey } from './api';
import {
  connectGoogleApp,
  forgetGmailClient,
  getGmailClient,
  normalizeClientId,
  pasteGmailSecret,
  revokeGoogleApp,
  setGmailClientId,
  type GmailClientResult,
} from './gmailClientApi';

/**
 * "Gmail with your own Google client" (P6-B5). The person makes a Desktop OAuth client in their own
 * Google Cloud project, types its client id here, copies its client secret and presses Paste: main
 * reads the clipboard once, keeps the secret in the vault and clears the clipboard, so no secret is
 * typed or shown here. Connect signs in in their own browser; Majarra asks only to read mail and
 * write drafts, and every send still waits for their yes. Revoke ends the sign-in at Google.
 *
 * P6-B3: Google Calendar and Google Drive use the same client, each as its own sign-in, so they are
 * rows of this section (Connect / Revoke each), not sections of their own: the screen is long enough.
 */

type Load = { status: 'loading' } | { status: 'error' } | { status: 'ready'; view: GmailClientView };

const ERROR_WORDS: Record<string, MessageKey> = {
  GMAIL_CLIPBOARD_EMPTY: 'gmailErrClipboardEmpty',
  GMAIL_SECRET_SHAPE: 'gmailErrSecretShape',
  GMAIL_NEEDS_CLIENT: 'gmailErrNeedsClient',
  SECRET_STORE_UNAVAILABLE: 'connErrNoVault',
};

type Status = GmailClientView['status'];

/** Each Google app's words: its status lines, its Connect button, what its Connect and Revoke said. */
const APP_WORDS: Record<GoogleApp, { status: Record<Status, MessageKey>; connect: MessageKey; connected: MessageKey; revoke: MessageKey; revoked: MessageKey }> = {
  gmail: {
    status: { none: 'gmailStatusNone', connected: 'gmailStatusConnected', needs_sign_in: 'gmailStatusNeedsSignIn' },
    connect: 'gmailConnect',
    connected: 'gmailConnected',
    revoke: 'googleRevokeGmail',
    revoked: 'gmailRevoked',
  },
  calendar: {
    status: { none: 'googleCalendarStatusNone', connected: 'googleCalendarStatusConnected', needs_sign_in: 'googleCalendarStatusNeedsSignIn' },
    connect: 'googleCalendarConnect',
    connected: 'googleCalendarConnected',
    revoke: 'googleRevokeCalendar',
    revoked: 'googleCalendarRevoked',
  },
  drive: {
    status: { none: 'googleDriveStatusNone', connected: 'googleDriveStatusConnected', needs_sign_in: 'googleDriveStatusNeedsSignIn' },
    connect: 'googleDriveConnect',
    connected: 'googleDriveConnected',
    revoke: 'googleRevokeDrive',
    revoked: 'googleDriveRevoked',
  },
};

/** The gallery's logo for each Google app. */
const LOGO_ID: Readonly<Record<GoogleApp, string>> = { gmail: 'gmail', calendar: 'gcal', drive: 'gdrive' };

/** An app's sign-in in the view (Gmail's is `status`, kept from P6-B5). */
const statusOf = (view: GmailClientView, app: GoogleApp): Status => (app === 'gmail' ? view.status : view[app]);

const errorWords = (code: string): MessageKey => ERROR_WORDS[code] ?? connectErrorKey(code);

/** refresh: a new value means a sign-in changed elsewhere on the screen; the statuses are read again, a typed client id stays. */
export function GmailClientSection({ bridge, onChanged, refresh = 0 }: { bridge: MajarraBridge; onChanged?: () => void; refresh?: number }) {
  const t = useT();
  const ids = { title: useId(), clientId: useId(), clientHint: useId(), secretHint: useId() };
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [clientId, setClientId] = useState('');
  /** The app whose Connect waits for the browser, or 'other' for any other press. */
  const [busy, setBusy] = useState<GoogleApp | 'other' | null>(null);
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

  useEffect(() => {
    if (refresh === 0) return;
    void getGmailClient(bridge).then((result) => {
      if (alive.current && result.ok) setLoad({ status: 'ready', view: result.value });
    });
  }, [bridge, refresh]);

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
            className="btn"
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

  const run = async (
    kind: GoogleApp | 'other',
    action: () => Promise<GmailClientResult>,
    done: MessageKey | ((next: GmailClientView) => MessageKey),
    changesList = false,
  ) => {
    setBusy(kind);
    setNotice(kind !== 'other' ? { key: 'connWaiting', problem: false } : null);
    const result = await action();
    if (!alive.current) return;
    setBusy(null);
    if (!result.ok) {
      setNotice({ key: errorWords(result.code), problem: true });
      return;
    }
    setLoad({ status: 'ready', view: result.value });
    setClientId(result.value.clientId);
    setNotice({ key: typeof done === 'function' ? done(result.value) : done, problem: false });
    if (changesList) onChanged?.();
  };

  /** Main tells Google only when the last app is revoked; while another is signed in, say so. */
  const revokedWords =
    (app: GoogleApp) =>
    (next: GmailClientView): MessageKey =>
      GOOGLE_APPS.some((other) => other !== app && statusOf(next, other) !== 'none') ? 'googleRevokedHereOnly' : APP_WORDS[app].revoked;

  const typed = normalizeClientId(clientId);
  const typedValid = typed === '' || GOOGLE_CLIENT_ID_PATTERN.test(typed);
  const ready = view.clientId !== '' && view.secretSaved;
  const signedIn = GOOGLE_APPS.some((app) => statusOf(view, app) !== 'none');

  return (
    <section className="phone" aria-labelledby={ids.title} data-gmail-status={view.status}>
      <div className="catalogue-head">
        <h3 id={ids.title} className="catalogue-title">
          {t('gmailTitle')}
        </h3>
        <p className="app-part-intro">{t('gmailIntro')}</p>
      </div>

      <SetupFold done={ready}>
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
            autoComplete="off"
            spellCheck={false}
            maxLength={GOOGLE_CLIENT_ID_MAX + 10}
            value={clientId}
            aria-invalid={!typedValid || undefined}
            aria-describedby={ids.clientHint}
            onChange={(e) => setClientId(e.target.value)}
          />
          <button type="submit" className="btn" disabled={busy !== null || !typedValid || typed === view.clientId}>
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
          <button type="button" className="btn" disabled={busy !== null} onClick={() => void run('other', () => pasteGmailSecret(bridge), 'gmailSecretPasted')}>
            {t('gmailPasteSecret')}
          </button>
        </div>
        <p id={ids.secretHint} className="field-hint">
          {t('gmailSecretHint')}
        </p>
      </div>

      {!signedIn && (view.clientId !== '' || view.secretSaved) && (
        <button type="button" className="btn btn-small btn-quiet app-forget" data-gmail="forget" disabled={busy !== null} onClick={() => void run('other', () => forgetGmailClient(bridge), 'gmailForgot')}>
          {t('gmailForget')}
        </button>
      )}
      </SetupFold>

      <ul className="app-rows" aria-label={t('googleAppsLabel')}>
        {GOOGLE_APPS.map((app) => {
          const status = statusOf(view, app);
          const words = APP_WORDS[app];
          const gmail = app === 'gmail';
          const waiting = busy === app;
          return (
            <li key={app} className="app-row" data-google-app={app} data-status={status}>
              <AppLogo id={LOGO_ID[app]} name={ownAppName(app)} />
              <div className="app-words">
                <span className="connection-name">{ownAppName(app)}</span>
                <span className="app-state" {...(gmail && { 'data-gmail': 'status' })}>
                  {t(words.status[status])}
                </span>
              </div>
              <div className="app-end">
                {status !== 'connected' && (
                  <button
                    type="button"
                    className="btn btn-small"
                    {...(gmail && { 'data-gmail': 'connect' })}
                    aria-label={waiting ? undefined : t(words.connect)}
                    disabled={busy !== null || !ready}
                    onClick={() => void run(app, () => connectGoogleApp(bridge, app), words.connected, true)}
                  >
                    {t(waiting ? 'gmailConnecting' : 'connConnect')}
                  </button>
                )}
                {status !== 'none' && (
                  <button
                    type="button"
                    className="btn btn-small btn-quiet"
                    {...(gmail && { 'data-gmail': 'revoke' })}
                    aria-label={t(words.revoke)}
                    disabled={busy !== null}
                    onClick={() => void run('other', () => revokeGoogleApp(bridge, app), revokedWords(app), true)}
                  >
                    {t('gmailRevoke')}
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      {notice !== null && (
        <p className={notice.problem ? 'connections-error' : 'connections-notice'} role={notice.problem ? 'alert' : 'status'} aria-live="polite">
          {t(notice.key)}
        </p>
      )}
    </section>
  );
}
