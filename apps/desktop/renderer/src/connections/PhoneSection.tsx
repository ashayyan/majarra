import { useEffect, useId, useRef, useState } from 'react';
import { PHONE_SERVER_MAX, type MajarraBridge, type PhoneSettingsView } from '../bridge';
import { useT, type MessageKey } from '../i18n';
import { LoadError } from '../states/Blocks';
import { SetupFold } from './SetupFold';
import { Skeleton } from '../states/Skeleton';
import { getPhone, isPhoneServer, setPhone, testPhone } from './phoneApi';

/**
 * "Your phone" (P11-B2): job news as a push through ntfy. The person installs ntfy, subscribes to
 * the topic Majarra made, and turns pushes on. The topic is shown so it can be copied; a new one
 * can be made when the old one was shared. The goal's words stay off the phone unless shown.
 */

type Load = { status: 'loading' } | { status: 'error' } | { status: 'ready'; settings: PhoneSettingsView };
type Notice =
  | null
  | 'saved'
  | 'newTopic'
  | 'saveFailed'
  | 'testSent'
  | 'testing'
  | 'copied'
  | 'copyFailed'
  | 'PHONE_UNREACHABLE'
  | 'PHONE_REFUSED'
  | 'PHONE_TIMEOUT';

const TEST_WORDS: Record<'PHONE_UNREACHABLE' | 'PHONE_REFUSED' | 'PHONE_TIMEOUT', MessageKey> = {
  PHONE_UNREACHABLE: 'phoneTestUnreachable',
  PHONE_REFUSED: 'phoneTestRefused',
  PHONE_TIMEOUT: 'phoneTestTimeout',
};

export function PhoneSection({ bridge }: { bridge: MajarraBridge }) {
  const t = useT();
  const ids = { title: useId(), topic: useId(), topicHint: useId(), server: useId(), serverHint: useId(), goalHint: useId() };
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [server, setServer] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [serverError, setServerError] = useState(false);
  const alive = useRef(true);

  const show = (result: Awaited<ReturnType<typeof getPhone>>) => {
    if (!alive.current) return;
    if (!result.ok) {
      setLoad({ status: 'error' });
      return;
    }
    setLoad({ status: 'ready', settings: result.value });
    setServer(result.value.server);
  };

  const retry = async () => {
    setLoad({ status: 'loading' });
    show(await getPhone(bridge));
  };

  useEffect(() => {
    alive.current = true;
    void (async () => show(await getPhone(bridge)))();
    return () => {
      alive.current = false;
    };
  }, [bridge]);

  if (load.status === 'loading') {
    return (
      <section className="phone" aria-label={t('phoneTitle')}>
        <p className="sr-only">{t('phoneLoading')}</p>
        <Skeleton variant="list" />
      </section>
    );
  }
  if (load.status === 'error') {
    return (
      <section className="phone" aria-label={t('phoneTitle')}>
        <LoadError onRetry={() => void retry()}>{t('phoneLoadFailed')}</LoadError>
      </section>
    );
  }

  const settings = load.settings;

  const save = async (next: { enabled: boolean; showGoal: boolean; server: string; newTopic?: boolean }) => {
    setBusy(true);
    const result = await setPhone(bridge, next);
    if (!alive.current) return;
    setBusy(false);
    if (!result.ok) {
      setNotice('saveFailed');
      return;
    }
    setLoad({ status: 'ready', settings: result.value });
    setServer(result.value.server);
    setNotice(next.newTopic ? 'newTopic' : 'saved');
  };

  const saveServer = () => {
    const typed = server.trim();
    if (!isPhoneServer(typed)) {
      setServerError(true);
      return;
    }
    setServerError(false);
    void save({ enabled: settings.enabled, showGoal: settings.showGoal, server: typed });
  };

  const sendTest = async () => {
    setBusy(true);
    setNotice('testing');
    const result = await testPhone(bridge);
    if (!alive.current) return;
    setBusy(false);
    if (result.ok) setNotice('testSent');
    else setNotice(result.code === 'PHONE_REFUSED' || result.code === 'PHONE_TIMEOUT' ? result.code : 'PHONE_UNREACHABLE');
  };

  const copyTopic = async () => {
    // navigator.clipboard is denied in Electron, so Copy goes through the preload.
    const copied = typeof bridge.copyText === 'function' && (await bridge.copyText(settings.topic).catch(() => false));
    if (alive.current) setNotice(copied ? 'copied' : 'copyFailed');
  };

  const noticeWords =
    notice === null
      ? ''
      : notice === 'PHONE_UNREACHABLE' || notice === 'PHONE_REFUSED' || notice === 'PHONE_TIMEOUT'
        ? t(TEST_WORDS[notice])
        : t(
            ({
              saved: 'phoneSaved',
              newTopic: 'phoneNewTopicMade',
              saveFailed: 'phoneSaveFailed',
              testSent: 'phoneTestSent',
              testing: 'phoneTesting',
              copied: 'phoneCopied',
              copyFailed: 'phoneCopyFailed',
            } as const satisfies Record<string, MessageKey>)[notice],
          );
  const isProblem = notice === 'saveFailed' || notice === 'copyFailed' || notice === 'PHONE_UNREACHABLE' || notice === 'PHONE_REFUSED' || notice === 'PHONE_TIMEOUT';

  return (
    <section className="phone" aria-labelledby={ids.title} data-phone-enabled={settings.enabled}>
      <div className="catalogue-head">
        <h3 id={ids.title} className="catalogue-title">
          {t('phoneTitle')}
        </h3>
        <p className="sand small">{t('phoneIntro')}</p>
      </div>

      <SetupFold done={settings.enabled}>
        <ol className="phone-steps">
          <li>{t('phoneStepInstall')}</li>
          <li>{t('phoneStepSubscribe')}</li>
        </ol>
      </SetupFold>

      <div className="connections-field">
        <label className="field-label" htmlFor={ids.topic}>
          {t('phoneTopicLabel')}
        </label>
        <div className="phone-topic-row">
          <input id={ids.topic} className="connections-input" readOnly value={settings.topic} aria-describedby={ids.topicHint} onFocus={(e) => e.target.select()} />
          <button type="button" className="btn" onClick={() => void copyTopic()}>
            {t('phoneCopy')}
          </button>
        </div>
        <p id={ids.topicHint} className="field-hint">
          {t('phoneTopicHint')}
        </p>
        <button
          type="button"
          className="btn"
          data-phone="new-topic"
          disabled={busy}
          onClick={() => void save({ enabled: settings.enabled, showGoal: settings.showGoal, server: settings.server, newTopic: true })}
        >
          {t('phoneNewTopic')}
        </button>
      </div>

      <label className="phone-check">
        <input
          type="checkbox"
          role="switch"
          checked={settings.enabled}
          disabled={busy}
          onChange={(e) => void save({ enabled: e.target.checked, showGoal: settings.showGoal, server: settings.server })}
        />
        <span>{t('phoneEnabled')}</span>
      </label>

      <label className="phone-check">
        <input
          type="checkbox"
          role="switch"
          checked={settings.showGoal}
          disabled={busy}
          aria-describedby={ids.goalHint}
          onChange={(e) => void save({ enabled: settings.enabled, showGoal: e.target.checked, server: settings.server })}
        />
        <span>{t('phoneShowGoal')}</span>
      </label>
      <p id={ids.goalHint} className="field-hint">
        {t('phoneShowGoalHint')}
      </p>

      <form
        className="connections-field"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          saveServer();
        }}
      >
        <label className="field-label" htmlFor={ids.server}>
          {t('phoneServerLabel')}
        </label>
        <div className="phone-topic-row">
          <input
            id={ids.server}
            className="connections-input"
            type="url"
            autoComplete="off"
            spellCheck={false}
            maxLength={PHONE_SERVER_MAX}
            value={server}
            aria-invalid={serverError || undefined}
            aria-describedby={ids.serverHint}
            onChange={(e) => {
              setServer(e.target.value);
              setServerError(false);
            }}
          />
          <button type="submit" className="btn" disabled={busy || server.trim() === settings.server}>
            {t('phoneSave')}
          </button>
        </div>
        <p id={ids.serverHint} className={serverError ? 'connections-error' : 'field-hint'} role={serverError ? 'alert' : undefined}>
          {t(serverError ? 'phoneServerInvalid' : 'phoneServerHint')}
        </p>
      </form>

      <div className="catalogue-sync">
        <button type="button" className="btn" data-phone="test" disabled={busy} onClick={() => void sendTest()}>
          {t('phoneTest')}
        </button>
      </div>

      {notice !== null && (
        <p className={isProblem ? 'connections-error' : 'connections-notice'} role={isProblem ? 'alert' : 'status'} aria-live="polite">
          {noticeWords}
        </p>
      )}
    </section>
  );
}
