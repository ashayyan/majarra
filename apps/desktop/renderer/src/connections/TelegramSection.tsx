import { useEffect, useId, useRef, useState } from 'react';
import { listBots, listRooms, type BotSummary, type MajarraBridge, type RoomSummary, type TelegramView } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { Skeleton } from '../states/Skeleton';
import {
  forgetTelegram,
  getTelegram,
  pairTelegram,
  pasteTelegramToken,
  routeFromValue,
  routeValue,
  setTelegram,
  unpairTelegram,
  type TelegramResult,
} from './telegramApi';

/**
 * "Telegram" (P8-B6): message a bot or a room from Telegram. The person makes their own bot with
 * BotFather, copies its token and presses Paste: main reads the clipboard once, keeps the token in
 * the vault and clears the clipboard, so no token is typed or shown here. Their own Telegram chat
 * is paired by sending the bot the one-time code shown here; only paired chats are answered.
 */

type Load = { status: 'loading' } | { status: 'error' } | { status: 'ready'; view: TelegramView };

/** While a code shows, how often the screen looks whether a chat sent it. */
const PAIR_POLL_MS = 2000;

const ERROR_WORDS: Record<string, MessageKey> = {
  TELEGRAM_CLIPBOARD_EMPTY: 'telegramErrClipboardEmpty',
  TELEGRAM_TOKEN_SHAPE: 'telegramErrTokenShape',
  TELEGRAM_NEEDS_TOKEN: 'telegramErrNeedsToken',
  TELEGRAM_NEEDS_ON: 'telegramErrNeedsOn',
  TELEGRAM_TARGET_GONE: 'telegramErrTargetGone',
  SECRET_STORE_UNAVAILABLE: 'connErrNoVault',
};

const STATE_WORDS: Record<TelegramView['state'], MessageKey> = {
  off: 'telegramStateOff',
  connecting: 'telegramStateConnecting',
  on: 'telegramStateOn',
  failed: 'telegramStateFailed',
};

const FAILURE_WORDS: Record<NonNullable<TelegramView['failure']>, MessageKey> = {
  TELEGRAM_NO_TOKEN: 'telegramFailNoToken',
  TELEGRAM_AUTH: 'telegramFailAuth',
  TELEGRAM_CONFLICT: 'telegramFailConflict',
};

export function TelegramSection({ bridge }: { bridge: MajarraBridge }) {
  const t = useT();
  const ids = { title: useId(), route: useId(), tokenHint: useId(), pairHint: useId() };
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [bots, setBots] = useState<BotSummary[]>([]);
  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ key: MessageKey; problem: boolean } | null>(null);
  const alive = useRef(true);

  const show = (result: TelegramResult<TelegramView>) => {
    if (!alive.current) return;
    setLoad(result.ok ? { status: 'ready', view: result.value } : { status: 'error' });
  };

  useEffect(() => {
    alive.current = true;
    void (async () => {
      show(await getTelegram(bridge));
      const [listedBots, listedRooms] = await Promise.all([listBots(bridge), listRooms(bridge)]);
      if (!alive.current) return;
      if (listedBots.ok) setBots(listedBots.bots);
      if (listedRooms.ok) setRooms(listedRooms.rooms);
    })();
    return () => {
      alive.current = false;
    };
  }, [bridge]);

  const waitingCode = load.status === 'ready' ? load.view.pairing?.code ?? null : null;

  // While a code shows, look now and then whether the person's chat sent it.
  useEffect(() => {
    if (waitingCode === null) return;
    const timer = setInterval(() => {
      void getTelegram(bridge).then((result) => {
        if (alive.current && result.ok) setLoad({ status: 'ready', view: result.value });
      });
    }, PAIR_POLL_MS);
    return () => clearInterval(timer);
  }, [bridge, waitingCode]);

  if (load.status === 'loading') {
    return (
      <section className="phone" aria-label={t('telegramTitle')}>
        <p className="sr-only">{t('telegramLoading')}</p>
        <Skeleton variant="list" />
      </section>
    );
  }
  if (load.status === 'error') {
    return (
      <section className="phone" aria-label={t('telegramTitle')}>
        <div className="catalogue-sync">
          <p className="sand small">{t('telegramLoadFailed')}</p>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              setLoad({ status: 'loading' });
              void getTelegram(bridge).then(show);
            }}
          >
            {t('connRetry')}
          </button>
        </div>
      </section>
    );
  }

  const view = load.view;

  const run = async (action: () => Promise<TelegramResult<TelegramView>>, done: MessageKey) => {
    setBusy(true);
    const result = await action();
    if (!alive.current) return;
    setBusy(false);
    if (!result.ok) {
      setNotice({ key: ERROR_WORDS[result.code] ?? 'telegramSaveFailed', problem: true });
      return;
    }
    setLoad({ status: 'ready', view: result.value });
    setNotice({ key: done, problem: false });
  };

  const value = routeValue(view.route);
  const routeKnown =
    view.route.kind === 'chat' ||
    (view.route.kind === 'bot' ? bots.some((b) => `bot:${b.id}` === value) : rooms.some((r) => `room:${r.id}` === value));

  return (
    <section className="phone" aria-labelledby={ids.title} data-telegram-state={view.state}>
      <div className="catalogue-head">
        <h3 id={ids.title} className="catalogue-title">
          {t('telegramTitle')}
        </h3>
        <p className="sand small">{t('telegramIntro')}</p>
      </div>

      <details className="setup-steps" open={!view.token}>
        <summary>{t('setupSteps')}</summary>
        <ol className="phone-steps">
          <li>{t('telegramStepBot')}</li>
          <li>{t('telegramStepToken')}</li>
          <li>{t('telegramStepOn')}</li>
          <li>{t('telegramStepPair')}</li>
        </ol>
      </details>

      <div className="connections-field" aria-describedby={ids.tokenHint}>
        <div className="phone-topic-row">
          <span data-telegram-token>{t(view.token ? 'telegramTokenSaved' : 'telegramTokenMissing')}</span>
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void run(() => pasteTelegramToken(bridge), 'telegramTokenSavedNotice')}>
            {t('telegramPaste')}
          </button>
        </div>
        <p id={ids.tokenHint} className="field-hint">
          {t('telegramTokenHint')}
        </p>
      </div>

      <div className="connections-field">
        <label className="field-label" htmlFor={ids.route}>
          {t('telegramRouteLabel')}
        </label>
        <select
          id={ids.route}
          className="connections-input"
          value={routeKnown ? value : 'chat'}
          disabled={busy}
          onChange={(e) => {
            const route = routeFromValue(e.target.value);
            if (route !== null) void run(() => setTelegram(bridge, { enabled: view.enabled, route }), 'telegramSaved');
          }}
        >
          <option value="chat">{t('telegramRoutePlain')}</option>
          {bots.length > 0 && (
            <optgroup label={t('telegramRouteBots')}>
              {bots.map((b) => (
                <option key={b.id} value={`bot:${b.id}`}>
                  {b.name}
                </option>
              ))}
            </optgroup>
          )}
          {rooms.length > 0 && (
            <optgroup label={t('telegramRouteRooms')}>
              {rooms.map((r) => (
                <option key={r.id} value={`room:${r.id}`}>
                  {r.name}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </div>

      <label className="phone-check">
        <input
          type="checkbox"
          role="switch"
          checked={view.enabled}
          disabled={busy}
          onChange={(e) => void run(() => setTelegram(bridge, { enabled: e.target.checked, route: view.route }), 'telegramSaved')}
        />
        <span>{t('telegramEnabled')}</span>
      </label>

      <p className="sand small" role="status" data-telegram="state">
        {t(STATE_WORDS[view.state])}
        {view.failure !== null && ` ${t(FAILURE_WORDS[view.failure])}`}
      </p>

      <div className="connections-field" aria-describedby={ids.pairHint}>
        <div className="phone-topic-row">
          <span data-telegram="paired">{view.paired === 0 ? t('telegramPairedNone') : fillTemplate(t('telegramPairedCount'), { count: String(view.paired) })}</span>
          <button
            type="button"
            className="btn btn-ghost"
            disabled={busy || !view.enabled || !view.token}
            onClick={() => void run(() => pairTelegram(bridge), 'telegramPairShown')}
          >
            {t('telegramPair')}
          </button>
        </div>
        {view.pairing !== null && (
          <p className="connections-notice" data-telegram="code">
            {t('telegramPairSend')}{' '}
            <strong dir="ltr">
              {view.pairing.code}
            </strong>
          </p>
        )}
        <p id={ids.pairHint} className="field-hint">
          {t('telegramPairHint')}
        </p>
        {view.paired > 0 && (
          <div className="catalogue-sync">
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void run(() => unpairTelegram(bridge), 'telegramUnpaired')}>
              {t('telegramUnpair')}
            </button>
          </div>
        )}
      </div>

      {view.token && (
        <div className="catalogue-sync">
          <button type="button" className="btn btn-ghost" data-telegram="forget" disabled={busy} onClick={() => void run(() => forgetTelegram(bridge), 'telegramForgot')}>
            {t('telegramForget')}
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
