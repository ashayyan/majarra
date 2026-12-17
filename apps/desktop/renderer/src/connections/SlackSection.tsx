import { useEffect, useId, useRef, useState } from 'react';
import { SLACK_OWNER_PATTERN, listBots, type BotSummary, type MajarraBridge, type SlackView } from '../bridge';
import { useT, type MessageKey } from '../i18n';
import { Skeleton } from '../states/Skeleton';
import { forgetSlack, getSlack, normalizeOwnerId, pasteSlackToken, setSlack, type SlackResult } from './slackApi';

/**
 * "Slack" (P12-I1): message a bot from Slack. The person makes their own Slack app with Socket
 * Mode on, copies each token and presses Paste: main reads the clipboard once, keeps the token in
 * the vault and clears the clipboard, so no token is typed or shown here. Only the person's own
 * direct messages to that app count, and answers go back to that same chat.
 */

type Load = { status: 'loading' } | { status: 'error' } | { status: 'ready'; view: SlackView };

const OWNER_MAX = 21;

const ERROR_WORDS: Record<string, MessageKey> = {
  SLACK_CLIPBOARD_EMPTY: 'slackErrClipboardEmpty',
  SLACK_TOKEN_SHAPE: 'slackErrTokenShape',
  SLACK_NEEDS_OWNER: 'slackErrNeedsOwner',
  SLACK_NEEDS_TOKENS: 'slackErrNeedsTokens',
  SECRET_STORE_UNAVAILABLE: 'connErrNoVault',
};

const STATE_WORDS: Record<SlackView['state'], MessageKey> = {
  off: 'slackStateOff',
  connecting: 'slackStateConnecting',
  on: 'slackStateOn',
  failed: 'slackStateFailed',
};

const FAILURE_WORDS: Record<NonNullable<SlackView['failure']>, MessageKey> = {
  SLACK_AUTH: 'slackFailAuth',
  SLACK_NO_TOKENS: 'slackFailNoTokens',
  SLACK_NOT_SOCKET_MODE: 'slackFailSocketMode',
};

export function SlackSection({ bridge }: { bridge: MajarraBridge }) {
  const t = useT();
  const ids = { title: useId(), owner: useId(), ownerHint: useId(), bot: useId(), tokenHint: useId() };
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [owner, setOwner] = useState('');
  const [bots, setBots] = useState<BotSummary[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ key: MessageKey; problem: boolean } | null>(null);
  const alive = useRef(true);

  const show = (result: SlackResult<SlackView>) => {
    if (!alive.current) return;
    if (!result.ok) {
      setLoad({ status: 'error' });
      return;
    }
    setLoad({ status: 'ready', view: result.value });
    setOwner(result.value.ownerId);
  };

  useEffect(() => {
    alive.current = true;
    void (async () => {
      show(await getSlack(bridge));
      const listed = await listBots(bridge);
      if (alive.current && listed.ok) setBots(listed.bots);
    })();
    return () => {
      alive.current = false;
    };
  }, [bridge]);

  if (load.status === 'loading') {
    return (
      <section className="phone" aria-label={t('slackTitle')}>
        <p className="sr-only">{t('slackLoading')}</p>
        <Skeleton variant="list" />
      </section>
    );
  }
  if (load.status === 'error') {
    return (
      <section className="phone" aria-label={t('slackTitle')}>
        <div className="catalogue-sync">
          <p className="sand small">{t('slackLoadFailed')}</p>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              setLoad({ status: 'loading' });
              void getSlack(bridge).then(show);
            }}
          >
            {t('connRetry')}
          </button>
        </div>
      </section>
    );
  }

  const view = load.view;

  const run = async (action: () => Promise<SlackResult<SlackView>>, done: MessageKey) => {
    setBusy(true);
    const result = await action();
    if (!alive.current) return;
    setBusy(false);
    if (!result.ok) {
      setNotice({ key: ERROR_WORDS[result.code] ?? 'slackSaveFailed', problem: true });
      return;
    }
    setLoad({ status: 'ready', view: result.value });
    setOwner(result.value.ownerId);
    setNotice({ key: done, problem: false });
  };

  const typedOwner = normalizeOwnerId(owner);
  const ownerValid = SLACK_OWNER_PATTERN.test(typedOwner);
  const botKnown = view.botId === null || bots.some((b) => b.id === view.botId);

  return (
    <section className="phone" aria-labelledby={ids.title} data-slack-state={view.state}>
      <div className="catalogue-head">
        <h3 id={ids.title} className="catalogue-title">
          {t('slackTitle')}
        </h3>
        <p className="sand small">{t('slackIntro')}</p>
      </div>

      <details className="setup-steps" open={!(view.appToken && view.botToken)}>
        <summary>{t('setupSteps')}</summary>
        <ol className="phone-steps">
          <li>{t('slackStepApp')}</li>
          <li>{t('slackStepScopes')}</li>
          <li>{t('slackStepTokens')}</li>
          <li>{t('slackStepOwner')}</li>
        </ol>
      </details>

      <div className="connections-field" aria-describedby={ids.tokenHint}>
        <div className="phone-topic-row">
          <span data-slack-token="app">{t(view.appToken ? 'slackAppTokenSaved' : 'slackAppTokenMissing')}</span>
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void run(() => pasteSlackToken(bridge, 'app'), 'slackTokenSaved')}>
            {t('slackPasteApp')}
          </button>
        </div>
        <div className="phone-topic-row">
          <span data-slack-token="bot">{t(view.botToken ? 'slackBotTokenSaved' : 'slackBotTokenMissing')}</span>
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void run(() => pasteSlackToken(bridge, 'bot'), 'slackTokenSaved')}>
            {t('slackPasteBot')}
          </button>
        </div>
        <p id={ids.tokenHint} className="field-hint">
          {t('slackTokenHint')}
        </p>
      </div>

      <form
        className="connections-field"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!ownerValid) return;
          void run(() => setSlack(bridge, { enabled: view.enabled && typedOwner !== '', ownerId: typedOwner, botId: view.botId }), 'slackSaved');
        }}
      >
        <label className="field-label" htmlFor={ids.owner}>
          {t('slackOwnerLabel')}
        </label>
        <div className="phone-topic-row">
          <input
            id={ids.owner}
            className="connections-input"
            dir="ltr"
            autoComplete="off"
            spellCheck={false}
            maxLength={OWNER_MAX + 4}
            value={owner}
            aria-invalid={!ownerValid || undefined}
            aria-describedby={ids.ownerHint}
            onChange={(e) => setOwner(e.target.value)}
          />
          <button type="submit" className="btn btn-ghost" disabled={busy || !ownerValid || typedOwner === view.ownerId}>
            {t('slackSave')}
          </button>
        </div>
        <p id={ids.ownerHint} className={ownerValid ? 'field-hint' : 'connections-error'} role={ownerValid ? undefined : 'alert'}>
          {t(ownerValid ? 'slackOwnerHint' : 'slackOwnerInvalid')}
        </p>
      </form>

      <div className="connections-field">
        <label className="field-label" htmlFor={ids.bot}>
          {t('slackBotLabel')}
        </label>
        <select
          id={ids.bot}
          className="connections-input"
          value={botKnown ? (view.botId ?? '') : ''}
          disabled={busy}
          onChange={(e) =>
            void run(() => setSlack(bridge, { enabled: view.enabled, ownerId: view.ownerId, botId: e.target.value === '' ? null : e.target.value }), 'slackSaved')
          }
        >
          <option value="">{t('slackBotPlain')}</option>
          {bots.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
      </div>

      <label className="phone-check">
        <input
          type="checkbox"
          role="switch"
          checked={view.enabled}
          disabled={busy}
          onChange={(e) => void run(() => setSlack(bridge, { enabled: e.target.checked, ownerId: view.ownerId, botId: view.botId }), 'slackSaved')}
        />
        <span>{t('slackEnabled')}</span>
      </label>

      <p className="sand small" role="status" data-slack="state">
        {t(STATE_WORDS[view.state])}
        {view.failure !== null && ` ${t(FAILURE_WORDS[view.failure])}`}
      </p>

      {(view.appToken || view.botToken) && (
        <div className="catalogue-sync">
          <button type="button" className="btn btn-ghost" data-slack="forget" disabled={busy} onClick={() => void run(() => forgetSlack(bridge), 'slackForgot')}>
            {t('slackForget')}
          </button>
        </div>
      )}

      {notice !== null && (
        <p className={notice.problem ? 'connections-error' : 'connections-notice'} role={notice.problem ? 'alert' : 'status'} aria-live="polite">
          {t(notice.key)}
        </p>
      )}
    </section>
  );
}
