import { useEffect, useId, useRef, useState } from 'react';
import { SLACK_CLIENT_ID_MAX, SLACK_CLIENT_ID_PATTERN, SLACK_REDIRECT_URI, type MajarraBridge, type SlackClientView } from '../bridge';
import { useT, type MessageKey } from '../i18n';
import { SetupFold } from './SetupFold';
import { AppLogo } from './gallery/AppLogo';
import { ownAppName } from './gallery/galleryModel';
import { Skeleton } from '../states/Skeleton';
import { connectErrorKey } from './api';
import { connectSlackClient, getSlackClient, normalizeSlackClientId, revokeSlackClient, setSlackClientId, type SlackClientResult } from './slackClientApi';

/**
 * "Slack with your own Slack app" (P6-B3). Not the Slack bots of P12-I1 (settings). The person
 * makes an internal Slack app with PKCE on, user scopes only and Majarra's fixed redirect address,
 * and types its client id here (not a secret; there is no client secret). Connect opens Slack's
 * page in their own browser and answers once Slack has said yes or no. Bots then search and read
 * freely; every post asks first. Revoke forgets the sign-in here.
 */

type Load = { status: 'loading' } | { status: 'error' } | { status: 'ready'; view: SlackClientView };

/** The user scopes the steps list, the same as main asks for (core SLACK_SCOPES). */
const SCOPES_TEXT =
  'search:read.public, search:read.private, search:read.mpim, search:read.im, search:read.users, channels:history, groups:history, mpim:history, im:history, users:read, chat:write';

const ERROR_WORDS: Record<string, MessageKey> = {
  SLACK_NEEDS_CLIENT: 'slackMcpErrNeedsClient',
  SLACK_BAD_CLIENT: 'slackMcpErrBadClient',
  SLACK_PORT_BUSY: 'slackMcpErrPortBusy',
  SECRET_STORE_UNAVAILABLE: 'connErrNoVault',
};

const STATUS_WORDS: Record<SlackClientView['status'], MessageKey> = {
  none: 'slackMcpStatusNone',
  connected: 'slackMcpStatusConnected',
  needs_sign_in: 'slackMcpStatusNeedsSignIn',
};

const errorWords = (code: string): MessageKey => ERROR_WORDS[code] ?? connectErrorKey(code);

/** refresh: a new value means a sign-in changed elsewhere on the screen; the status is read again, a typed client id stays. */
export function SlackClientSection({
  bridge,
  onChanged,
  refresh = 0,
}: {
  bridge: MajarraBridge;
  onChanged?: () => void;
  refresh?: number;
}) {
  const t = useT();
  const ids = { title: useId(), clientId: useId(), clientHint: useId(), redirect: useId() };
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [clientId, setClientId] = useState('');
  const [busy, setBusy] = useState<'save' | 'connect' | 'revoke' | null>(null);
  const [notice, setNotice] = useState<{ key: MessageKey; problem: boolean } | null>(null);
  const alive = useRef(true);

  const show = (result: SlackClientResult) => {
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
    void getSlackClient(bridge).then(show);
    return () => {
      alive.current = false;
    };
  }, [bridge]);

  useEffect(() => {
    if (refresh === 0) return;
    void getSlackClient(bridge).then((result) => {
      if (alive.current && result.ok) setLoad({ status: 'ready', view: result.value });
    });
  }, [bridge, refresh]);

  if (load.status === 'loading') {
    return (
      <section className="phone" aria-label={t('slackMcpTitle')}>
        <p className="sr-only">{t('slackMcpLoading')}</p>
        <Skeleton variant="list" />
      </section>
    );
  }
  if (load.status === 'error') {
    return (
      <section className="phone" aria-label={t('slackMcpTitle')}>
        <div className="catalogue-sync">
          <p className="sand small">{t('slackMcpLoadFailed')}</p>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setLoad({ status: 'loading' });
              void getSlackClient(bridge).then(show);
            }}
          >
            {t('connRetry')}
          </button>
        </div>
      </section>
    );
  }

  const view = load.view;

  const run = async (kind: 'save' | 'connect' | 'revoke', action: () => Promise<SlackClientResult>, done: MessageKey, changesList: boolean) => {
    setBusy(kind);
    setNotice(null);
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

  const typed = normalizeSlackClientId(clientId);
  const typedValid = typed === '' || SLACK_CLIENT_ID_PATTERN.test(typed);
  const signedIn = view.status === 'connected' || view.status === 'needs_sign_in';

  return (
    <section className="phone" aria-labelledby={ids.title} data-slack-mcp-status={view.status}>
      <div className="catalogue-head">
        <h3 id={ids.title} className="catalogue-title">
          {t('slackMcpTitle')}
        </h3>
        <p className="app-part-intro">{t('slackMcpIntro')}</p>
      </div>

      <SetupFold done={view.clientId !== ''}>
        <ol className="phone-steps">
          <li>{t('slackMcpStepApp')}</li>
          <li>{t('slackMcpStepRedirect')}</li>
          <li>
            {t('slackMcpStepScopes')}{' '}
            <span data-slack-mcp="scopes">
              {SCOPES_TEXT}
            </span>
          </li>
          <li>{t('slackMcpStepCopy')}</li>
        </ol>

      <div className="connections-field">
        <p className="field-label" id={ids.redirect}>
          {t('slackMcpRedirectLabel')}
        </p>
        <code aria-labelledby={ids.redirect} data-slack-mcp="redirect">
          {SLACK_REDIRECT_URI}
        </code>
      </div>

      <form
        className="connections-field"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!typedValid || typed === view.clientId) return;
          void run('save', () => setSlackClientId(bridge, typed), 'slackMcpSaved', signedIn);
        }}
      >
        <label className="field-label" htmlFor={ids.clientId}>
          {t('slackMcpClientIdLabel')}
        </label>
        <div className="phone-topic-row">
          <input
            id={ids.clientId}
            className="connections-input"
            autoComplete="off"
            spellCheck={false}
            maxLength={SLACK_CLIENT_ID_MAX + 10}
            value={clientId}
            aria-invalid={!typedValid || undefined}
            aria-describedby={ids.clientHint}
            onChange={(e) => setClientId(e.target.value)}
          />
          <button type="submit" className="btn" disabled={busy !== null || !typedValid || typed === view.clientId}>
            {t('slackMcpSave')}
          </button>
        </div>
        <p id={ids.clientHint} className={typedValid ? 'field-hint' : 'connections-error'} role={typedValid ? undefined : 'alert'}>
          {t(typedValid ? 'slackMcpClientIdHint' : 'slackMcpClientIdInvalid')}
        </p>
      </form>
      </SetupFold>

      <div className="app-row" data-status={view.status}>
        <AppLogo id="slack" name={ownAppName('slack')} />
        <div className="app-words">
          <span className="connection-name">{ownAppName('slack')}</span>
          <span className="app-state" data-slack-mcp="status" role={busy === 'connect' ? 'status' : undefined} aria-live="polite">
            {t(busy === 'connect' ? 'slackMcpConnecting' : STATUS_WORDS[view.status])}
          </span>
        </div>
        <div className="app-end">
          {view.status !== 'connected' && (
            <button
              type="button"
              className="btn btn-small"
              data-slack-mcp="connect"
              aria-label={t('slackMcpConnect')}
              disabled={busy !== null || view.clientId === ''}
              onClick={() => void run('connect', () => connectSlackClient(bridge), 'slackMcpConnected', true)}
            >
              {t('connConnect')}
            </button>
          )}
          {signedIn && (
            <button
              type="button"
              className="btn btn-small btn-quiet"
              data-slack-mcp="revoke"
              disabled={busy !== null}
              onClick={() => void run('revoke', () => revokeSlackClient(bridge), 'slackMcpRevoked', true)}
            >
              {t('slackMcpRevoke')}
            </button>
          )}
        </div>
      </div>

      {notice !== null && (
        <p className={notice.problem ? 'connections-error' : 'connections-notice'} role={notice.problem ? 'alert' : 'status'} aria-live="polite">
          {t(notice.key)}
        </p>
      )}
    </section>
  );
}
