/**
 * One step that waits for the person, settled where it stands while the others go on: open the page
 * and sign in, add the secret, connect the app, say yes once, or answer in words. Skip leaves it out.
 * What it says comes from a bot, a page or a command, so it is shown as text and nothing more.
 */
import { useId, useMemo, useState, type FormEvent } from 'react';
import { JOB_ANSWER_MAX, JOB_APP_KEY, type BridgeRequests, type MajarraBridge, type ParkedKind } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { ConnectApps } from '../jobs/ConnectApps';
import { connectAppsTools } from '../jobs/appSuggestions';
import { SECRET_NAME, answerParked, keepSecret, openParkedPage, type GodAnswer, type GodEntry } from './api';
import { HELD, HeldKey } from './HeldKey';
import { SecretPaste } from './SecretPaste';

const LINE: Readonly<Record<ParkedKind, MessageKey>> = {
  login: 'godParkLogin',
  captcha: 'godParkCaptcha',
  payment: 'godParkPayment',
  secret: 'godParkSecret',
  connect: 'godParkConnect',
  decision: 'godParkDecision',
  stuck: 'godParkStuck',
  step: 'godParkStep',
};

/** What the person does where there is no page Majarra can open. */
const noPageLine = (kind: ParkedKind, about: string | null): MessageKey => (kind === 'login' ? (about ? 'godParkLoginAt' : 'godParkLoginAlone') : kind === 'captcha' ? 'godParkCaptchaAlone' : LINE[kind]);

/** The app names main put in `about`, as steps name apps. */
const appKeys = (about: string | null): string[] => (about ?? '').split(',').map((a) => a.trim()).filter((a) => JOB_APP_KEY.test(a));

export function ParkedStep({ bridge, entry, onAnswer }: { bridge: MajarraBridge; entry: GodEntry; onAnswer: (answer: GodAnswer) => void }) {
  const t = useT();
  const id = useId();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<MessageKey | null>(null);
  const [held, setHeld] = useState(false);
  const kind = entry.parked ?? 'step';
  const apps = useMemo(() => (kind === 'connect' ? appKeys(entry.about) : []), [kind, entry.about]);
  const tools = useMemo(() => connectAppsTools(bridge), [bridge]);

  const send = async (request: BridgeRequests['godMode.answer']) => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    setHeld(false);
    const r = await answerParked(bridge, request);
    setBusy(false);
    if (r.ok) return onAnswer(request.answer);
    if (r.code === HELD) setHeld(true);
    else setProblem('godAnswerFailed');
  };
  const settle = (answer: 'allow' | 'done' | 'skip') => void send({ entryId: entry.id, answer });
  const say = (secretOk?: true) => send({ entryId: entry.id, answer: 'text', text: text.trim(), ...(secretOk && { secretOk }) });
  const openPage = async () => {
    const r = await openParkedPage(bridge, entry.id);
    setProblem(r.ok && r.value.is ? null : 'godPageFailed');
  };

  const words = kind === 'decision' || kind === 'stuck';
  const onPage = kind === 'login' || kind === 'captcha';
  const yours = onPage || kind === 'connect';
  const button = (label: MessageKey, run: () => void) => (
    <button type="button" className="btn" aria-disabled={busy || undefined} aria-describedby={`${id}-what`} onClick={run}>
      {t(label)}
    </button>
  );
  return (
    <div className="job-ask god-parked" role="group" aria-labelledby={`${id}-kind`} aria-describedby={`${id}-what`}>
      <p id={`${id}-kind`} className="job-ask-title">
        {entry.itemPosition === null ? t('godWaitsForYou') : fillTemplate(t('godStepWaits'), { n: String(entry.itemPosition + 1) })}
      </p>
      <p id={`${id}-what`} className="job-ask-question" dir="auto">
        {entry.text}
      </p>
      {entry.why && (
        <p className="job-ask-line" dir="auto">
          {entry.hasPage || !onPage ? entry.why : fillTemplate(t('godBotNote'), { note: entry.why })}
        </p>
      )}
      <p className="job-ask-line">{fillTemplate(t(entry.hasPage ? LINE[kind] : noPageLine(kind, entry.about)), { about: entry.about ?? '' })}</p>

      {kind === 'secret' && <SecretPaste name={entry.about !== null && SECRET_NAME.test(entry.about) ? entry.about : null} save={(name, value) => keepSecret(bridge, name, value)} onSaved={() => settle('done')} />}
      {apps.length > 0 && <ConnectApps apps={apps} tools={tools} busy={busy} onAllConnected={() => settle('done')} />}
      {words && (
        <form
          id={`${id}-say`}
          className="field-group"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (text.trim() === '') setProblem('godAnswerEmpty');
            else void say();
          }}
        >
          <label htmlFor={`${id}-text`} className="field-label">
            {t(kind === 'stuck' ? 'godStuckLabel' : 'jobAnswerLabel')}
          </label>
          <textarea id={`${id}-text`} className="field god-parked-text" dir="auto" rows={2} maxLength={JOB_ANSWER_MAX} value={text} onChange={(e) => setText(e.target.value)} />
        </form>
      )}
      {held && <HeldKey busy={busy} onSendAsIs={() => void say(true)} />}
      {problem && (
        <p role="alert" className="field-error">
          {t(problem)}
        </p>
      )}
      <div className="job-actions">
        {entry.hasPage && button('godOpenPage', () => void openPage())}
        {(kind === 'payment' || kind === 'step') && button(kind === 'payment' ? 'godAllowPayment' : 'godAllowOnce', () => settle('allow'))}
        {words && (
          <button type="submit" form={`${id}-say`} className="btn" aria-disabled={busy || undefined}>
            {t('godSendAnswer')}
          </button>
        )}
        {yours && button('godDidIt', () => settle('done'))}
        <button type="button" className="btn btn-quiet" aria-disabled={busy || undefined} aria-describedby={`${id}-what`} title={t('godSkipHint')} onClick={() => settle('skip')}>
          {t('godSkip')}
        </button>
      </div>
    </div>
  );
}
