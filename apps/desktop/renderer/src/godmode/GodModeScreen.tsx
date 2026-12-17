/**
 * God mode's warning (2026-12-17): a full-screen page, calm and serious, that says exactly what
 * the bot may do without asking, the risks in plain words and what stays even then. The person
 * picks this chat or its bot, a time window and a spending cap, and types the phrase; the button
 * stays off until the phrase is typed. Esc or Keep it off leaves with nothing changed.
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { BridgeRequests, GodModeCurrency, GodModeWindow, MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useLocale, useT, type MessageKey } from '../i18n';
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
  const locale = useLocale();
  const id = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [scope, setScope] = useState<'chat' | 'bot'>('chat');
  const [minutes, setMinutes] = useState<GodModeWindow>(60);
  const [untilJobEnd, setUntilJobEnd] = useState(true);
  const [cap, setCap] = useState('0');
  const [currency, setCurrency] = useState<GodModeCurrency>(locale === 'ar' ? 'SAR' : 'USD');
  const [phrase, setPhrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [paymentReady, setPaymentReady] = useState(true);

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

  const capNumber = Number(cap);
  const capOk = cap.trim() !== '' && Number.isFinite(capNumber) && capNumber >= 0 && capNumber <= GOD_MODE_CAP_MAX;
  const ready = godPhraseMatches(phrase) && capOk && !busy;

  const onKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    }
  };

  const turnOn = () => {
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

  return (
    <div className="god-screen" role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} onKeyDown={onKey}>
      <div className="god-screen-body">
        <h1 id={`${id}-title`} ref={headingRef} tabIndex={-1} className="god-title">
          {t('godTitle')}
        </h1>
        <p className="god-lead">{t('godLead')}</p>

        <div className="god-columns">
          <section className="god-section" aria-labelledby={`${id}-may`}>
            <h2 id={`${id}-may`}>{t('godMayTitle')}</h2>
            <ul>
              {MAY.map((k) => (
                <li key={k}>{t(k)}</li>
              ))}
            </ul>
          </section>
          <section className="god-section god-risks" aria-labelledby={`${id}-risks`}>
            <h2 id={`${id}-risks`}>{t('godRiskTitle')}</h2>
            <ul>
              {RISKS.map((k) => (
                <li key={k}>{t(k)}</li>
              ))}
            </ul>
          </section>
          <section className="god-section" aria-labelledby={`${id}-floors`}>
            <h2 id={`${id}-floors`}>{t('godFloorTitle')}</h2>
            <ul>
              {FLOORS.map((k) => (
                <li key={k}>{t(k)}</li>
              ))}
            </ul>
          </section>
        </div>

        <div className="god-form">
          {botId !== null && (
            <fieldset className="god-field">
              <legend>{t('godScope')}</legend>
              <label>
                <input type="radio" name={`${id}-scope`} checked={scope === 'chat'} onChange={() => setScope('chat')} />
                {t('godScopeChat')}
              </label>
              <label>
                <input type="radio" name={`${id}-scope`} checked={scope === 'bot'} onChange={() => setScope('bot')} />
                {t('godScopeBot')}
              </label>
            </fieldset>
          )}
          {botId === null && <p className="god-note">{t('godPcNote')}</p>}
          <fieldset className="god-field">
            <legend>{t('godWindow')}</legend>
            {GOD_MODE_WINDOWS.map((m) => (
              <label key={m}>
                <input type="radio" name={`${id}-window`} checked={minutes === m} onChange={() => setMinutes(m)} />
                {t(WINDOW_LABEL[m])}
              </label>
            ))}
            <label className="god-check">
              <input type="checkbox" checked={untilJobEnd} onChange={(e) => setUntilJobEnd(e.target.checked)} />
              {t('godUntilJob')}
            </label>
          </fieldset>
          <div className="god-field god-money">
            <label>
              <span>{t('godCap')}</span>
              <input
                type="number"
                inputMode="decimal"
                min={0}
                max={GOD_MODE_CAP_MAX}
                step="0.01"
                dir="ltr"
                value={cap}
                aria-describedby={`${id}-cap-hint`}
                aria-invalid={!capOk}
                onChange={(e) => setCap(e.target.value)}
              />
            </label>
            <label>
              <span>{t('godCurrency')}</span>
              <select value={currency} onChange={(e) => setCurrency(e.target.value as GodModeCurrency)}>
                {GOD_MODE_CURRENCIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
            <p id={`${id}-cap-hint`} className="god-hint">
              {t('godCapHint')}
            </p>
            {!paymentReady && <p className="god-hint">{t('godNoPayment')}</p>}
          </div>
          <label className="god-field god-phrase">
            <span>{fillTemplate(t('godPhraseLabel'), { phrase: t('godPhrase') })}</span>
            <input type="text" autoComplete="off" spellCheck={false} value={phrase} onChange={(e) => setPhrase(e.target.value)} />
          </label>
          {failed && (
            <p className="god-failed" role="alert">
              {t('godFailed')}
            </p>
          )}
        </div>

        <div className="god-actions">
          <button type="button" className="btn btn-danger-fill" disabled={!ready} onClick={turnOn}>
            {t('godOn')}
          </button>
          <button type="button" className="btn" onClick={onClose}>
            {t('godKeepOff')}
          </button>
        </div>
      </div>
    </div>
  );
}
