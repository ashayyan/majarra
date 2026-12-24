/**
 * God mode's warning: the whole window, calm and serious. On one side, what the bot may do without
 * asking, the risks in plain words and what stays even then. On the other, the decision: this chat
 * or its bot, a time and a spending cap, one sentence that says exactly what those choices turn on,
 * and the phrase to type. The button stays off until the phrase is typed. Esc or Keep it off leaves
 * with nothing changed.
 */
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import type { BridgeRequests, GodModeCurrency, GodModeWindow, MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { APP_LANG, useT, type MessageKey } from '../i18n';
import { clockTime } from '../i18n/clock';
import { keepTab } from '../states/keepTab';
import { TEAMS_READY } from '../teams/ready';
import { TeamCheck } from '../teams/TeamCheck';
import { GOD_MODE_CAP_MAX, GOD_MODE_CURRENCIES, GOD_MODE_WINDOWS, enableGodMode, getGodMode, godPhraseMatches } from './api';

const MAY: readonly MessageKey[] = ['godMay1', 'godMay2', 'godMay3', 'godMay4', 'godMay5', 'godMay6'];
const RISKS: readonly MessageKey[] = ['godRisk1', 'godRisk2', 'godRisk3'];
const FLOORS: readonly MessageKey[] = ['godFloor1', 'godFloor2', 'godFloor3', 'godFloor4', 'godFloor5', 'godFloor6', 'godFloor7', 'godFloor8'];
const WINDOW_LABEL: Record<GodModeWindow, MessageKey> = { 15: 'godWindow15', 60: 'godWindow60', 240: 'godWindow240' };

export interface GodModeScreenProps {
  bridge: MajarraBridge;
  threadId: string;
  /** The chat's bot, when it has one: then the person may turn it on for the bot too. */
  botId: string | null;
  onClose: () => void;
  /** Called once it is on, with nothing else to do. */
  onEnabled?: () => void;
}

export function GodModeScreen({ bridge, threadId, botId, onClose, onEnabled }: GodModeScreenProps) {
  const t = useT();
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [scope, setScope] = useState<'chat' | 'bot'>('chat');
  const [minutes, setMinutes] = useState<GodModeWindow>(60);
  const [untilJobEnd, setUntilJobEnd] = useState(true);
  const [cap, setCap] = useState('0');
  const [currency, setCurrency] = useState<GodModeCurrency>('USD');
  const [phrase, setPhrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [paymentReady, setPaymentReady] = useState(true);
  const [teamOk, setTeamOk] = useState(true);

  useEffect(() => {
    headingRef.current?.focus();
    let live = true;
    void getGodMode(bridge).then((r) => {
      if (live && r.ok) setPaymentReady(r.value.paymentReady);
    });
    return () => {
      live = false;
    };
  }, [bridge]);

  // The end is said as a time of day, so it is worked out again as the minutes pass.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(tick);
  }, []);

  const capNumber = Number(cap);
  const capOk = cap.trim() !== '' && Number.isFinite(capNumber) && capNumber >= 0 && capNumber <= GOD_MODE_CAP_MAX;
  const ready = godPhraseMatches(phrase) && capOk && teamOk && !busy;
  const money = (amount: number) => new Intl.NumberFormat(APP_LANG, { style: 'currency', currency, trailingZeroDisplay: 'stripIfInteger' }).format(amount);

  const onKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      return;
    }
    keepTab(e, root.current);
  };

  const turnOn = (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setFailed(false);
    const request: BridgeRequests['godMode.enable'] = {
      scope: scope === 'bot' && botId !== null ? { kind: 'bot', botId } : { kind: 'chat', threadId },
      minutes,
      untilJobEnd,
      cap: Math.round(capNumber * 100) / 100,
      currency,
      phrase,
    };
    void enableGodMode(bridge, request).then((r) => {
      setBusy(false);
      if (!r.ok) {
        setFailed(true);
        return;
      }
      onEnabled?.();
      onClose();
    });
  };

  const what: MessageKey = scope === 'bot' && botId !== null ? (untilJobEnd ? 'godSumBotJob' : 'godSumBot') : untilJobEnd ? 'godSumChatJob' : 'godSumChat';
  const until = clockTime(now + minutes * 60_000);
  const spends = capNumber === 0 ? t('godSumNoMoney') : paymentReady ? fillTemplate(t('godSumMoney'), { amount: money(capNumber) }) : t('godSumNoPayment');

  // On the document, not in the chat: the warning covers the whole window whatever it opens from.
  return createPortal(
    <div
      ref={root}
      className="god-screen"
      role="dialog"
      aria-modal="true"
      aria-labelledby={`${id}-title`}
      tabIndex={-1}
      onKeyDown={onKey}
    >
      <div className="god-screen-body">
        <div className="god-read">
          <h1 id={`${id}-title`} ref={headingRef} tabIndex={-1} className="god-title">
            {t('godTitle')}
          </h1>
          <p className="god-lead">{t('godLead')}</p>
          {botId === null && <p className="god-aside">{t('godPcNote')}</p>}
          <Facts id={`${id}-may`} heading="godMayTitle" items={MAY} />
          <Facts id={`${id}-risks`} heading="godRiskTitle" items={RISKS} />
          <Facts id={`${id}-floors`} heading="godFloorTitle" items={FLOORS} />
        </div>

        <form className="god-form" aria-labelledby={`${id}-title`} onSubmit={turnOn}>
          {botId !== null && (
            <fieldset className="god-field">
              <legend>{t('godScope')}</legend>
              <Choice name={`${id}-scope`} label={t('godScopeChat')} on={scope === 'chat'} onPick={() => setScope('chat')} />
              <Choice name={`${id}-scope`} label={t('godScopeBot')} on={scope === 'bot'} onPick={() => setScope('bot')} />
            </fieldset>
          )}
          <fieldset className="god-field">
            <legend>{t('godWindow')}</legend>
            {GOD_MODE_WINDOWS.map((m) => (
              <Choice key={m} name={`${id}-window`} label={t(WINDOW_LABEL[m])} on={minutes === m} onPick={() => setMinutes(m)} />
            ))}
            <label className="god-choice god-until">
              <input type="checkbox" checked={untilJobEnd} onChange={(e) => setUntilJobEnd(e.target.checked)} />
              {t('godUntilJob')}
            </label>
          </fieldset>
          {TEAMS_READY && <TeamCheck bridge={bridge} threadId={threadId} minutes={minutes} onCheck={setTeamOk} />}
          <div className="god-field">
            <div className="god-money">
              <label className="field-group">
                <span className="field-label">{t('godCap')}</span>
                <input
                  className="field"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  max={GOD_MODE_CAP_MAX}
                  step="0.01"
                  value={cap}
                  aria-describedby={`${id}-cap-hint`}
                  aria-invalid={!capOk}
                  onChange={(e) => setCap(e.target.value)}
                />
              </label>
              <label className="field-group">
                <span className="field-label">{t('godCurrency')}</span>
                <select className="field" value={currency} onChange={(e) => setCurrency(e.target.value as GodModeCurrency)}>
                  {GOD_MODE_CURRENCIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <p id={`${id}-cap-hint`} className={capOk ? 'field-hint' : 'field-error'}>
              {capOk ? t('godCapHint') : fillTemplate(t('godCapBad'), { max: money(GOD_MODE_CAP_MAX) })}
            </p>
            {!paymentReady && <p className="field-hint">{t('godNoPayment')}</p>}
          </div>

          <p id={`${id}-sum`} className="god-sum">
            {fillTemplate(t(what), { time: until })} {capOk && spends}
          </p>

          <label className="field-group">
            <span className="field-label">{fillTemplate(t('godPhraseLabel'), { phrase: t('godPhrase') })}</span>
            <input className="field" type="text" autoComplete="off" spellCheck={false} value={phrase} onChange={(e) => setPhrase(e.target.value)} />
          </label>
          {failed && (
            <p className="field-error" role="alert">
              {t('godFailed')}
            </p>
          )}
          <div className="god-actions">
            <button type="submit" className="btn btn-bad-fill" disabled={!ready} aria-describedby={`${id}-sum`}>
              {t(busy ? 'godTurningOn' : 'godOn')}
            </button>
            <button type="button" className="btn" onClick={onClose}>
              {t('godKeepOff')}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}

function Facts({ id, heading, items }: { id: string; heading: MessageKey; items: readonly MessageKey[] }) {
  const t = useT();
  return (
    <section className="god-facts" aria-labelledby={id}>
      <h2 id={id}>{t(heading)}</h2>
      <ul>
        {items.map((k) => (
          <li key={k}>{t(k)}</li>
        ))}
      </ul>
    </section>
  );
}

function Choice({ name, label, on, onPick }: { name: string; label: string; on: boolean; onPick: () => void }) {
  return (
    <label className="god-choice">
      <input type="radio" name={name} checked={on} onChange={onPick} />
      {label}
    </label>
  );
}
