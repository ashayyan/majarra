import { useEffect, useId, useRef, useState } from 'react';
import { OWN_SERVER_ENGINES, listBots, type BotSummary, type MajarraBridge, type OwnServerEngine, type OwnServerRoutineView, type OwnServerView, type RoutineSummary } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { CopyCommand } from '../engines/EngineConnect';
import { useT, type MessageKey } from '../i18n';
import { clockTime } from '../i18n/clock';
import { listRoutines } from '../routines/api';
import { RowMenu } from '../states/RowMenu';
import { LoadError } from '../states/Blocks';
import { Skeleton } from '../states/Skeleton';
import {
  forgetOwnServer,
  getOwnServer,
  pasteOwnServerPairing,
  pushOwnServerRoutine,
  removeOwnServerKey,
  removeOwnServerRoutine,
  runOwnServerRoutine,
  sendOwnServerKey,
  type OwnServerResult,
} from './ownServerApi';

/**
 * "Your own server" (P10-B5): scheduled bots on the person's own Linux server. They run the
 * one-line installer there, copy the pairing text it prints and press Paste: main reads the
 * clipboard once, pairs with this PC's own device key and clears the clipboard, so no code, key
 * or certificate is typed or shown here. API keys are sent from this PC's vault one by one.
 */

export const OWN_SERVER_INSTALL = 'curl -fsSL https://github.com/ashayyan/majarra/releases/latest/download/install-server.sh | sudo bash';
export const OWN_SERVER_UNINSTALL = 'curl -fsSL https://github.com/ashayyan/majarra/releases/latest/download/install-server.sh | sudo bash -s -- --uninstall';

type Load = { status: 'loading' } | { status: 'error' } | { status: 'ready'; view: OwnServerView };

const ERROR_WORDS: Record<string, MessageKey> = {
  OWN_SERVER_CLIPBOARD_EMPTY: 'ownServerErrClipboardEmpty',
  OWN_SERVER_TEXT_SHAPE: 'ownServerErrTextShape',
  OWN_SERVER_PAIRED: 'ownServerErrPaired',
  OWN_SERVER_NOT_PAIRED: 'ownServerErrNotPaired',
  OWN_SERVER_UNREACHABLE: 'ownServerErrUnreachable',
  OWN_SERVER_WRONG_SERVER: 'ownServerErrWrongServer',
  OWN_SERVER_PAIRING_REFUSED: 'ownServerErrPairingRefused',
  OWN_SERVER_DEVICE_GONE: 'ownServerErrDeviceGone',
  OWN_SERVER_NO_KEY: 'ownServerErrNoKey',
  OWN_SERVER_ENGINE: 'ownServerErrEngine',
  OWN_SERVER_EVENT: 'ownServerErrEvent',
  OWN_SERVER_SKILL: 'ownServerErrSkill',
  OWN_SERVER_REFUSED: 'ownServerErrRefused',
  SECRET_STORE_UNAVAILABLE: 'connErrNoVault',
};

const LAST_WORDS: Record<NonNullable<OwnServerRoutineView['lastStatus']>, MessageKey> = {
  queued: 'ownServerLastQueued',
  running: 'ownServerLastRunning',
  done: 'ownServerLastDone',
  error: 'ownServerLastError',
  cancelled: 'ownServerLastCancelled',
};

/** Brand names. */
const ENGINE_NAMES: Record<OwnServerEngine, string> = {
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  gemini: 'Google Gemini',
  deepseek: 'DeepSeek',
  xai: 'xAI',
  mistral: 'Mistral',
  groq: 'Groq',
  openrouter: 'OpenRouter',
  ollama: 'Ollama',
  lmstudio: 'LM Studio',
};

const DAY = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium' });

const isServerEngine = (engine: string): engine is OwnServerEngine => (OWN_SERVER_ENGINES as readonly string[]).includes(engine);

/** Routines main would accept: one bot on a model API, started by a time. Main still judges. */
function pushable(routines: RoutineSummary[], bots: BotSummary[]): RoutineSummary[] {
  return routines.filter((r) => {
    const bot = r.botId === null ? undefined : bots.find((b) => b.id === r.botId);
    return bot !== undefined && isServerEngine(bot.engine) && r.schedule.kind !== 'event';
  });
}

export function OwnServerSection({ bridge }: { bridge: MajarraBridge }) {
  const t = useT();
  const ids = { title: useId(), pasteHint: useId(), keysHint: useId(), push: useId(), pushHint: useId() };
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [routines, setRoutines] = useState<RoutineSummary[]>([]);
  const [bots, setBots] = useState<BotSummary[]>([]);
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ key: MessageKey; problem: boolean } | null>(null);
  const alive = useRef(true);

  const show = (result: OwnServerResult) => {
    if (!alive.current) return;
    setLoad(result.ok ? { status: 'ready', view: result.value } : { status: 'error' });
  };

  useEffect(() => {
    alive.current = true;
    void (async () => {
      show(await getOwnServer(bridge));
      const [listedRoutines, listedBots] = await Promise.all([listRoutines(bridge), listBots(bridge)]);
      if (!alive.current) return;
      if (listedRoutines.ok) setRoutines(listedRoutines.value);
      if (listedBots.ok) setBots(listedBots.bots);
    })();
    return () => {
      alive.current = false;
    };
  }, [bridge]);

  if (load.status === 'loading') {
    return (
      <section className="phone" aria-label={t('ownServerTitle')}>
        <p className="sr-only">{t('ownServerLoading')}</p>
        <Skeleton variant="list" />
      </section>
    );
  }
  if (load.status === 'error') {
    return (
      <section className="phone" aria-label={t('ownServerTitle')}>
        <LoadError
          onRetry={() => {
            setLoad({ status: 'loading' });
            void getOwnServer(bridge).then(show);
          }}
        >
          {t('ownServerLoadFailed')}
        </LoadError>
      </section>
    );
  }

  const view = load.view;
  // navigator.clipboard is denied in Electron, so Copy goes through the preload.
  const onCopy = typeof bridge.copyText === 'function' ? bridge.copyText.bind(bridge) : undefined;

  const run = async (action: () => Promise<OwnServerResult>, done: MessageKey) => {
    setBusy(true);
    const result = await action();
    if (!alive.current) return;
    setBusy(false);
    if (!result.ok) {
      setNotice({ key: ERROR_WORDS[result.code] ?? 'ownServerFailed', problem: true });
      return;
    }
    setLoad({ status: 'ready', view: result.value });
    setNotice({ key: done, problem: false });
  };

  const when = (iso: string) => {
    const at = new Date(iso);
    return Number.isNaN(at.getTime()) ? iso : `${DAY.format(at)}, ${clockTime(at.getTime())}`;
  };

  const header = (
    <div className="catalogue-head">
      <h3 id={ids.title} className="catalogue-title">
        {t('ownServerTitle')}
      </h3>
      <p className="sand small">{t('ownServerIntro')}</p>
    </div>
  );

  const noticeLine = notice !== null && (
    <p className={notice.problem ? 'connections-error' : 'connections-notice'} role={notice.problem ? 'alert' : 'status'} aria-live="polite">
      {t(notice.key)}
    </p>
  );

  if (view.server === null) {
    return (
      <section className="phone" aria-labelledby={ids.title} data-own-server="unpaired">
        {header}
        <ol className="phone-steps">
          <li>
            {t('ownServerStepInstall')}
            <CopyCommand command={OWN_SERVER_INSTALL} onCopy={onCopy} />
          </li>
          <li>{t('ownServerStepCopy')}</li>
          <li>{t('ownServerStepPaste')}</li>
        </ol>
        <div className="connections-field" aria-describedby={ids.pasteHint}>
          <div className="catalogue-sync">
            <button type="button" className="btn btn-primary" data-own-server="paste" disabled={busy} onClick={() => void run(() => pasteOwnServerPairing(bridge), 'ownServerPairedNotice')}>
              {t('ownServerPaste')}
            </button>
          </div>
          <p id={ids.pasteHint} className="field-hint">
            {t('ownServerPasteHint')}
          </p>
        </div>
        {noticeLine}
      </section>
    );
  }

  const server = view.server;
  const engines = OWN_SERVER_ENGINES.filter((e) => view.keysHere.includes(e) || view.keysThere.includes(e));
  const choices = pushable(routines, bots);
  const picked = choices.some((r) => r.id === pick) ? pick : '';

  return (
    <section className="phone" aria-labelledby={ids.title} data-own-server="paired">
      {header}

      <div className="app-row" data-plain>
        <span className="app-words">
          <span data-own-server="address">{fillTemplate(t('ownServerPaired'), { host: server.host, port: String(server.port), version: server.version })}</span>
          <span className="app-state" role="status" data-own-server="reachable">
            {t(view.reachable ? 'ownServerReachable' : 'ownServerUnreachable')}
          </span>
        </span>
        <span className="app-end">
          <button type="button" className="btn btn-small" disabled={busy} onClick={() => void run(() => getOwnServer(bridge), 'ownServerChecked')}>
            {t('ownServerRefresh')}
          </button>
        </span>
      </div>

      <div className="connections-field" aria-describedby={ids.keysHint}>
        <h4 className="field-label">{t('ownServerKeysTitle')}</h4>
        {engines.length === 0 ? (
          <p className="sand small">{t('ownServerKeysNone')}</p>
        ) : (
          <ul className="app-rows">
            {engines.map((engine) => {
              const there = view.keysThere.includes(engine);
              return (
                <li key={engine} className="app-row" data-plain data-own-server-key={engine}>
                  <span className="app-words">
                    <span className="connection-name">{ENGINE_NAMES[engine]}</span>
                    <span className="app-state">{t(there ? 'ownServerKeyThere' : 'ownServerKeyNotThere')}</span>
                  </span>
                  <span className="app-end">
                    {view.keysHere.includes(engine) && (
                      <button
                        type="button"
                        className="btn btn-small"
                        disabled={busy}
                        aria-label={fillTemplate(t('ownServerSendKeyNamed'), { name: ENGINE_NAMES[engine] })}
                        onClick={() => void run(() => sendOwnServerKey(bridge, engine), 'ownServerKeySent')}
                      >
                        {t('ownServerSendKey')}
                      </button>
                    )}
                    {there && (
                      <RowMenu
                        label={fillTemplate(t('moreFor'), { name: ENGINE_NAMES[engine] })}
                        items={[
                          {
                            id: 'remove',
                            label: t('ownServerRemoveKey'),
                            icon: 'trash',
                            bad: true,
                            disabled: busy,
                            run: () => void run(() => removeOwnServerKey(bridge, engine), 'ownServerKeyRemoved'),
                          },
                        ]}
                      />
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        <p id={ids.keysHint} className="field-hint">
          {t('ownServerKeysHint')}
        </p>
      </div>

      <div className="connections-field">
        <h4 className="field-label">{t('ownServerRoutinesTitle')}</h4>
        {view.routines.length === 0 ? (
          <p className="sand small">{t('ownServerRoutinesNone')}</p>
        ) : (
          <ul className="app-rows">
            {view.routines.map((r) => (
              <li key={r.id} className="app-row" data-plain data-own-server-routine={r.id}>
                <span className="app-words">
                  <span className="connection-name">{r.name}</span>
                  <span className="app-state">
                    {[
                      t(r.lastStatus === null ? 'ownServerLastNone' : LAST_WORDS[r.lastStatus]),
                      ...(r.enabled ? [] : [t('ownServerPaused')]),
                      ...(r.nextRunAt === null ? [] : [fillTemplate(t('ownServerNext'), { time: when(r.nextRunAt) })]),
                    ].join('. ')}
                  </span>
                </span>
                <span className="app-end">
                  <button
                    type="button"
                    className="btn btn-small"
                    disabled={busy}
                    aria-label={fillTemplate(t('ownServerRunNowNamed'), { name: r.name })}
                    onClick={() => void run(() => runOwnServerRoutine(bridge, r.id), 'ownServerRunStarted')}
                  >
                    {t('ownServerRunNow')}
                  </button>
                  <RowMenu
                    label={fillTemplate(t('moreFor'), { name: r.name })}
                    items={[
                      {
                        id: 'remove',
                        label: t('ownServerRemoveKey'),
                        icon: 'trash',
                        bad: true,
                        disabled: busy,
                        run: () => void run(() => removeOwnServerRoutine(bridge, r.id), 'ownServerRoutineRemoved'),
                      },
                    ]}
                  />
                </span>
              </li>
            ))}
          </ul>
        )}
        <label className="field-label" htmlFor={ids.push}>
          {t('ownServerPushLabel')}
        </label>
        <div className="phone-topic-row">
          <select id={ids.push} className="connections-input" value={picked} disabled={busy} aria-describedby={ids.pushHint} onChange={(e) => setPick(e.target.value)}>
            <option value="">{t('ownServerPushPick')}</option>
            {choices.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
          <button type="button" className="btn" disabled={busy || picked === ''} onClick={() => void run(() => pushOwnServerRoutine(bridge, picked), 'ownServerPushed')}>
            {t('ownServerPush')}
          </button>
        </div>
        <p id={ids.pushHint} className="field-hint">
          {t('ownServerPushHint')}
        </p>
      </div>

      <div className="connections-field">
        <div className="catalogue-sync">
          <button type="button" className="btn btn-quiet btn-bad app-forget" data-own-server="forget" disabled={busy} onClick={() => void run(() => forgetOwnServer(bridge), 'ownServerForgot')}>
            {t('ownServerForget')}
          </button>
        </div>
        <p className="field-hint">{t('ownServerForgetHint')}</p>
        <CopyCommand command={OWN_SERVER_UNINSTALL} onCopy={onCopy} />
      </div>

      {noticeLine}
    </section>
  );
}
