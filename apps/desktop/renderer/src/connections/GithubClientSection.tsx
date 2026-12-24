import { useEffect, useId, useRef, useState } from 'react';
import { GITHUB_CLIENT_ID_MAX, GITHUB_CLIENT_ID_PATTERN, type GithubClientView, type MajarraBridge } from '../bridge';
import { useT, type MessageKey } from '../i18n';
import { SetupFold } from './SetupFold';
import { AppLogo } from './gallery/AppLogo';
import { ownAppName } from './gallery/galleryModel';
import { Skeleton } from '../states/Skeleton';
import { connectErrorKey } from './api';
import {
  cancelGithub,
  connectGithub,
  getGithubClient,
  normalizeGithubClientId,
  revokeGithub,
  setGithubClientId,
  type GithubClientResult,
} from './githubClientApi';

/**
 * "GitHub with your own GitHub app" (P6-B3). The person makes an OAuth app in their GitHub settings
 * with device flow on and types its client id here (it is not a secret, and there is no client
 * secret). Connect shows GitHub's code and opens GitHub's page in their own browser; they type the
 * code there and say yes. The screen asks main every few seconds until GitHub has answered. Bots
 * then read repositories freely; anything that writes asks first. Revoke forgets the sign-in here.
 */

type Load = { status: 'loading' } | { status: 'error' } | { status: 'ready'; view: GithubClientView };

/** How often the screen asks main whether GitHub has answered. */
export const GITHUB_POLL_MS = 3000;

const ERROR_WORDS: Record<string, MessageKey> = {
  GITHUB_NEEDS_CLIENT: 'githubErrNeedsClient',
  GITHUB_DEVICE_FLOW_OFF: 'githubErrDeviceFlowOff',
  GITHUB_BAD_CLIENT: 'githubErrBadClient',
  SECRET_STORE_UNAVAILABLE: 'connErrNoVault',
};

const STATUS_WORDS: Record<Exclude<GithubClientView['status'], 'waiting'>, MessageKey> = {
  none: 'githubStatusNone',
  connected: 'githubStatusConnected',
  needs_sign_in: 'githubStatusNeedsSignIn',
};

const errorWords = (code: string): MessageKey => ERROR_WORDS[code] ?? connectErrorKey(code);

/** refresh: a new value means a sign-in changed elsewhere on the screen; the status is read again, a typed client id stays. */
export function GithubClientSection({
  bridge,
  onChanged,
  pollMs = GITHUB_POLL_MS,
  refresh = 0,
}: {
  bridge: MajarraBridge;
  onChanged?: () => void;
  pollMs?: number;
  refresh?: number;
}) {
  const t = useT();
  const ids = { title: useId(), clientId: useId(), clientHint: useId() };
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [clientId, setClientId] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ key: MessageKey; problem: boolean } | null>(null);
  const alive = useRef(true);
  const changed = useRef(onChanged);
  useEffect(() => {
    changed.current = onChanged;
  });

  const show = (result: GithubClientResult) => {
    if (!alive.current) return;
    if (!result.ok) {
      setLoad({ status: 'error' });
      return;
    }
    setLoad({ status: 'ready', view: result.value });
    setClientId(result.value.clientId);
    // A sign-in that ended while the screen was closed still says why.
    if (result.value.problem !== null) setNotice({ key: errorWords(result.value.problem), problem: true });
  };

  useEffect(() => {
    alive.current = true;
    void getGithubClient(bridge).then(show);
    return () => {
      alive.current = false;
    };
  }, [bridge]);

  useEffect(() => {
    if (refresh === 0) return;
    void getGithubClient(bridge).then((result) => {
      if (alive.current && result.ok) setLoad({ status: 'ready', view: result.value });
    });
  }, [bridge, refresh]);

  const waiting = load.status === 'ready' && load.view.status === 'waiting';

  // While GitHub's code is out, ask main now and then whether the person has answered on GitHub.
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => {
      void getGithubClient(bridge).then((result) => {
        if (!alive.current || !result.ok || result.value.status === 'waiting') return;
        setLoad({ status: 'ready', view: result.value });
        if (result.value.status === 'connected') {
          setNotice({ key: 'githubConnected', problem: false });
          changed.current?.();
        } else if (result.value.problem !== null) {
          setNotice({ key: errorWords(result.value.problem), problem: true });
        } else {
          setNotice(null);
        }
      });
    }, pollMs);
    return () => clearInterval(timer);
  }, [waiting, bridge, pollMs]);

  if (load.status === 'loading') {
    return (
      <section className="phone" aria-label={t('githubTitle')}>
        <p className="sr-only">{t('githubLoading')}</p>
        <Skeleton variant="list" />
      </section>
    );
  }
  if (load.status === 'error') {
    return (
      <section className="phone" aria-label={t('githubTitle')}>
        <div className="catalogue-sync">
          <p className="sand small">{t('githubLoadFailed')}</p>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setLoad({ status: 'loading' });
              void getGithubClient(bridge).then(show);
            }}
          >
            {t('connRetry')}
          </button>
        </div>
      </section>
    );
  }

  const view = load.view;

  const run = async (action: () => Promise<GithubClientResult>, done: MessageKey | null, changesList = false) => {
    setBusy(true);
    setNotice(null);
    const result = await action();
    if (!alive.current) return;
    setBusy(false);
    if (!result.ok) {
      setNotice({ key: errorWords(result.code), problem: true });
      return;
    }
    setLoad({ status: 'ready', view: result.value });
    setClientId(result.value.clientId);
    setNotice(done && { key: done, problem: false });
    if (changesList) onChanged?.();
  };

  const typed = normalizeGithubClientId(clientId);
  const typedValid = typed === '' || GITHUB_CLIENT_ID_PATTERN.test(typed);
  const signedIn = view.status === 'connected' || view.status === 'needs_sign_in';

  return (
    <section className="phone" aria-labelledby={ids.title} data-github-status={view.status}>
      <div className="catalogue-head">
        <h3 id={ids.title} className="catalogue-title">
          {t('githubTitle')}
        </h3>
        <p className="app-part-intro">{t('githubIntro')}</p>
      </div>

      <SetupFold done={view.clientId !== ''}>
        <ol className="phone-steps">
          <li>{t('githubStepApp')}</li>
          <li>{t('githubStepFields')}</li>
          <li>{t('githubStepCopy')}</li>
        </ol>

      <form
        className="connections-field"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!typedValid || typed === view.clientId) return;
          void run(() => setGithubClientId(bridge, typed), 'githubSaved', signedIn);
        }}
      >
        <label className="field-label" htmlFor={ids.clientId}>
          {t('githubClientIdLabel')}
        </label>
        <div className="phone-topic-row">
          <input
            id={ids.clientId}
            className="connections-input"
            autoComplete="off"
            spellCheck={false}
            maxLength={GITHUB_CLIENT_ID_MAX + 10}
            value={clientId}
            aria-invalid={!typedValid || undefined}
            aria-describedby={ids.clientHint}
            onChange={(e) => setClientId(e.target.value)}
          />
          <button type="submit" className="btn" disabled={busy || waiting || !typedValid || typed === view.clientId}>
            {t('githubSave')}
          </button>
        </div>
        <p id={ids.clientHint} className={typedValid ? 'field-hint' : 'connections-error'} role={typedValid ? undefined : 'alert'}>
          {t(typedValid ? 'githubClientIdHint' : 'githubClientIdInvalid')}
        </p>
      </form>
      </SetupFold>

      <div className="app-row" data-status={view.status}>
        <AppLogo id="github" name={ownAppName('github')} />
        <div className="app-words">
          <span className="connection-name">{ownAppName('github')}</span>
          {!(view.status === 'waiting' && view.code !== null) && (
            <span className="app-state" data-github="status">
              {t(STATUS_WORDS[view.status === 'waiting' ? 'none' : view.status])}
            </span>
          )}
        </div>
        <div className="app-end">
          {view.status === 'waiting' ? (
            <button type="button" className="btn btn-small" data-github="cancel" disabled={busy} onClick={() => void run(() => cancelGithub(bridge), 'githubCancelled')}>
              {t('githubCancel')}
            </button>
          ) : (
            view.status !== 'connected' && (
              <button
                type="button"
                className="btn btn-small"
                data-github="connect"
                aria-label={busy ? undefined : t('githubConnect')}
                disabled={busy || view.clientId === ''}
                onClick={() => void run(() => connectGithub(bridge), null)}
              >
                {t(busy ? 'githubConnecting' : 'connConnect')}
              </button>
            )
          )}
          {signedIn && (
            <button type="button" className="btn btn-small btn-quiet" data-github="revoke" disabled={busy} onClick={() => void run(() => revokeGithub(bridge), 'githubRevoked', true)}>
              {t('githubRevoke')}
            </button>
          )}
        </div>
        {view.status === 'waiting' && view.code !== null && (
          <div className="app-more app-code" data-github="code" role="status" aria-live="polite">
            <p>{t('githubCodeLabel')}</p>
            <p className="app-code-text" data-github="user-code">
              {view.code.userCode}
            </p>
            <p className="field-hint">{t('githubCodeHint')}</p>
          </div>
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
