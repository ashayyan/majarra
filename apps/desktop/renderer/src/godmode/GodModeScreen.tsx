/**
 * God mode's warning and its one decision, over the whole window, calm and serious. The person says
 * what should get done, where, for how long and for how much, reads what the bot may do and what
 * stays even then, and types the phrase. One sentence says exactly what those choices turn on. The
 * goal starts with it, so nothing is left to do after. Esc or Keep it off leaves with nothing changed.
 */
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  GOD_MODE_ATTENDED_MINUTES,
  GOD_MODE_CAP_MAX,
  GOD_MODE_CURRENCIES,
  GOD_MODE_WINDOWS,
  JOB_GOAL_MAX,
  type GodModeCurrency,
  type GodModeWindow,
  type JobTries,
  type MajarraBridge,
} from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { TRIES_DEFAULT, TriesField } from '../jobs/TriesField';
import { getJob, isJobActive, startJob } from '../jobs/api';
import { problemKey } from '../jobs/JobPanel';
import { keepTab } from '../states/keepTab';
import { TEAMS_READY } from '../teams/ready';
import { TeamCheck } from '../teams/TeamCheck';
import { enableGodMode, getGodMode, godPhraseMatches } from './api';
import { HELD, HeldKey } from './HeldKey';
import { Pick } from './Pick';
import { PlacePick } from './PlacePick';
import { HERE, usePlace } from './usePlace';
import { showGodView } from './watch';
import { moneyWords, placeWords, whenWords } from './words';

const MAY_HERE: readonly MessageKey[] = ['godMay1', 'godMay2', 'godMay3', 'godMay4'];
const MAY_THERE: readonly MessageKey[] = ['godMayThere1', 'godMayThere2', 'godMayThere3'];
const MAY_BOTH: readonly MessageKey[] = ['godMay5', 'godMay6'];
const RISKS: readonly MessageKey[] = ['godRisk1', 'godRisk2', 'godRisk3', 'godRisk4', 'godRisk5'];
const FLOORS: readonly MessageKey[] = ['godFloor1', 'godFloor2', 'godFloor3', 'godFloor4', 'godFloor5', 'godFloor6', 'godFloor7', 'godFloor8', 'godFloor9'];
const WINDOW_LABEL: Readonly<Record<GodModeWindow, MessageKey>> = { 15: 'godWindow15', 60: 'godWindow60', 240: 'godWindow240', 720: 'godWindow720', 4320: 'godWindow4320' };
const REFUSED: Readonly<Record<string, MessageKey>> = { NOT_THAT_PLACE: 'godErrPlace', NO_PROGRAMS_THERE: 'godErrNoPrograms', ENGINE_NEEDS_YOU: 'godErrNeedsYou' };

export interface GodModeScreenProps {
  bridge: MajarraBridge;
  threadId: string;
  /** The chat's bot, when it has one: then the person may turn it on for the bot too. */
  botId: string | null;
  onClose: () => void;
  /** Called once it is on, with nothing else to do. */
  onEnabled?: () => void;
  /** The goal began, and holds nothing that looks like a secret. */
  onGoal?: ((goal: string) => void) | undefined;
}

export function GodModeScreen({ bridge, threadId, botId, onClose, onEnabled, onGoal }: GodModeScreenProps) {
  const t = useT();
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [scope, setScope] = useState<'chat' | 'bot'>('chat');
  const [goal, setGoal] = useState('');
  const [tries, setTries] = useState<JobTries>(TRIES_DEFAULT);
  /** The goal this chat works on already; God mode then covers that one. */
  const [openGoal, setOpenGoal] = useState<string | null>(null);
  const [minutes, setMinutes] = useState<GodModeWindow>(60);
  const [untilJobEnd, setUntilJobEnd] = useState(true);
  const [cap, setCap] = useState('0');
  const [currency, setCurrency] = useState<GodModeCurrency>('USD');
  const [phrase, setPhrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<MessageKey | null>(null);
  /** God mode is on and the goal did not start, with main's code. */
  const [unstarted, setUnstarted] = useState<string | null>(null);
  const [paymentReady, setPaymentReady] = useState(true);
  const [teamOk, setTeamOk] = useState(true);
  const place = usePlace(bridge, threadId, botId);

  useEffect(() => {
    headingRef.current?.focus();
    let live = true;
    void getGodMode(bridge).then((r) => {
      if (live && r.ok) setPaymentReady(r.value.paymentReady);
    });
    void getJob(bridge, threadId).then((r) => {
      if (live && r.ok && r.value.job && isJobActive(r.value.job)) setOpenGoal(r.value.job.goal);
    });
    return () => {
      live = false;
    };
  }, [bridge, threadId]);

  // The form gave way to the goal alone: the keyboard starts at the new title.
  const onWithoutGoal = unstarted !== null;
  useEffect(() => {
    if (onWithoutGoal) headingRef.current?.focus();
  }, [onWithoutGoal]);

  // The end is said as a time of day, so it is worked out again as the minutes pass.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(tick);
  }, []);

  const wholeBot = scope === 'bot' && botId !== null;
  const at = wholeBot ? place.botPlace : place.place;
  const capNumber = Number(cap);
  const capOk = cap.trim() !== '' && Number.isFinite(capNumber) && capNumber >= 0 && capNumber <= GOD_MODE_CAP_MAX;
  const ready = godPhraseMatches(phrase) && capOk && teamOk && at !== null && !busy;

  const onKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (onWithoutGoal) finish();
      else onClose();
      return;
    }
    keepTab(e, root.current);
  };

  const finish = () => {
    onEnabled?.();
    onClose();
  };

  const startGoal = async (secretOk?: true) => {
    setBusy(true);
    const r = await startJob(bridge, { threadId, goal: goal.trim(), persist: true, tries, ...(secretOk && { secretOk }) });
    setBusy(false);
    if (r.ok) {
      if (!secretOk) onGoal?.(goal);
      finish();
    } else setUnstarted(r.code);
  };

  const turnOn = async (e: FormEvent) => {
    e.preventDefault();
    if (!ready || at === null) return;
    setBusy(true);
    setFailed(null);
    const back = wholeBot ? async () => undefined : await place.move();
    if (back === null) {
      setBusy(false);
      return setFailed('godErrMove');
    }
    const r = await enableGodMode(bridge, {
      scope: wholeBot ? { kind: 'bot', botId } : { kind: 'chat', threadId },
      target: at === HERE ? { kind: 'pc' } : { kind: 'machine', machineId: at },
      minutes,
      untilJobEnd,
      cap: Math.round(capNumber * 100) / 100,
      currency,
      phrase,
    });
    if (!r.ok) {
      await back();
      setBusy(false);
      return setFailed(REFUSED[r.code] ?? 'godFailed');
    }
    showGodView(bridge, r.value);
    if (openGoal === null && goal.trim() !== '') return startGoal();
    setBusy(false);
    finish();
  };

  const what: MessageKey = wholeBot ? (untilJobEnd ? 'godSumBotJob' : 'godSumBot') : untilJobEnd ? 'godSumChatJob' : 'godSumChat';
  const placeName = at === null ? null : placeWords(at === HERE ? { kind: 'pc' } : { kind: 'machine', machineId: at }, place.places?.machines ?? [], t);
  const spends = capNumber === 0 ? t('godSumNoMoney') : paymentReady ? fillTemplate(t('godSumMoney'), { amount: moneyWords(capNumber, currency) }) : t('godSumNoPayment');
  const may = [...(at === null || at === HERE ? MAY_HERE : MAY_THERE), ...MAY_BOTH];

  // On the document, not in the chat: the warning covers the whole window whatever it opens from.
  return createPortal(
    <div ref={root} className="god-screen" role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} tabIndex={-1} onKeyDown={onKey}>
      <form className="god-screen-body" aria-labelledby={`${id}-title`} onSubmit={(e) => void turnOn(e)} noValidate>
        <header className="god-head">
          <h1 id={`${id}-title`} ref={headingRef} tabIndex={-1} className="god-title">
            {t(onWithoutGoal ? 'godOnTitle' : 'godTitle')}
          </h1>
          <p className="god-lead">{t(onWithoutGoal ? 'godOnLead' : 'godLead')}</p>
          {unstarted === null && <p className="god-aside">{t('godCovers')}</p>}
          {unstarted === null && botId === null && <p className="god-aside">{t('godPcNote')}</p>}
        </header>

        {unstarted === null ? (
          <>
            <div className="god-choices">
              {openGoal !== null ? (
                <div className="god-field">
                  <p className="field-label">{t('godGoalOpen')}</p>
                  <p className="god-goal-open" dir="auto">
                    {openGoal}
                  </p>
                </div>
              ) : (
                <GoalField id={id} goal={goal} onChange={setGoal} hint="godGoalHint" />
              )}
              {goal.trim() !== '' && openGoal === null && <TriesField value={tries} onChange={setTries} />}
              {botId !== null && (
                <fieldset className="god-field">
                  <legend>{t('godScope')}</legend>
                  <div className="choices">
                    <Pick name={`${id}-scope`} label={t('godScopeChat')} on={scope === 'chat'} onPick={() => setScope('chat')} />
                    <Pick name={`${id}-scope`} label={t('godScopeBot')} on={scope === 'bot'} onPick={() => setScope('bot')} />
                  </div>
                </fieldset>
              )}
              <PlacePick name={`${id}-place`} place={place} wholeBot={wholeBot} />
              <fieldset className="god-field">
                <legend>{t('godWindow')}</legend>
                <div className="choices">
                  {GOD_MODE_WINDOWS.map((m) => (
                    <Pick key={m} name={`${id}-window`} label={t(WINDOW_LABEL[m])} on={minutes === m} onPick={() => setMinutes(m)} />
                  ))}
                </div>
                {minutes > GOD_MODE_ATTENDED_MINUTES && <p className="field-hint">{t('godLongHint')}</p>}
                <label className="check">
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
                  {capOk ? t('godCapHint') : fillTemplate(t('godCapBad'), { max: moneyWords(GOD_MODE_CAP_MAX, currency) })}
                </p>
                {!paymentReady && <p className="field-hint">{t('godNoPayment')}</p>}
              </div>
            </div>

            <div className="god-read">
              <Facts id={`${id}-may`} heading="godMayTitle" items={may} />
              <Facts id={`${id}-floors`} heading="godFloorTitle" items={FLOORS} />
              <Facts id={`${id}-risks`} heading="godRiskTitle" items={RISKS} />
            </div>

            <div className="god-confirm">
              <p id={`${id}-sum`} className="god-sum">
                {placeName === null ? t('godSumNoPlace') : `${fillTemplate(t(what), { time: whenWords(now + minutes * 60_000, now), place: placeName })}${capOk ? ` ${spends}` : ''} ${t('godSumWaits')}`}
              </p>
              <label className="field-group">
                <span className="field-label">{fillTemplate(t('godPhraseLabel'), { phrase: t('godPhrase') })}</span>
                <input className="field" type="text" autoComplete="off" spellCheck={false} value={phrase} onChange={(e) => setPhrase(e.target.value)} />
              </label>
              {failed && (
                <p className="field-error" role="alert">
                  {t(failed)}
                </p>
              )}
              <div className="god-actions">
                <button type="button" className="btn" onClick={onClose}>
                  {t('godKeepOff')}
                </button>
                <button type="submit" className="btn btn-bad-fill" disabled={!ready} aria-describedby={`${id}-sum`}>
                  {t(busy ? 'godTurningOn' : 'godOn')}
                </button>
              </div>
            </div>
          </>
        ) : (
          <div className="god-choices">
            <GoalField id={id} goal={goal} onChange={setGoal} />
            {unstarted === HELD ? (
              <HeldKey busy={busy} onSendAsIs={() => void startGoal(true)} />
            ) : (
              <p className="field-error" role="alert">
                {t(problemKey({ action: 'start', code: unstarted }))}
              </p>
            )}
            <div className="god-actions">
              <button type="button" className="btn" onClick={finish}>
                {t('godToChat')}
              </button>
              <button type="button" className="btn btn-primary" aria-disabled={busy || goal.trim() === '' || undefined} onClick={() => !busy && goal.trim() !== '' && void startGoal()}>
                {t('godStartGoal')}
              </button>
            </div>
          </div>
        )}
      </form>
    </div>,
    document.body,
  );
}

function GoalField({ id, goal, onChange, hint }: { id: string; goal: string; onChange: (goal: string) => void; hint?: MessageKey }) {
  const t = useT();
  return (
    <div className="field-group">
      <label htmlFor={`${id}-goal`} className="field-label god-goal-label">
        {t('godGoal')}
      </label>
      <textarea id={`${id}-goal`} className="field god-goal" dir="auto" rows={3} maxLength={JOB_GOAL_MAX} placeholder={t('godGoalExample')} value={goal} aria-describedby={hint && `${id}-goal-hint`} onChange={(e) => onChange(e.target.value)} />
      {hint && (
        <p id={`${id}-goal-hint`} className="field-hint">
          {t(hint)}
        </p>
      )}
    </div>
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
