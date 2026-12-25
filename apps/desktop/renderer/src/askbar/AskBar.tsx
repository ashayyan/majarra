import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ASK_BAR_TEXT_MAX, listBots, type AskBarItem, type BotSummary, type MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { HELD, HeldKey } from '../godmode/HeldKey';
import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { decideApproval, readRunEvent } from '../chat/api';
import { ApprovalCard, approvalScope } from '../approval/ApprovalCard';
import { riskClassFor } from '../approval/riskClass';
import {
  answerDecided,
  answerDecideFailed,
  answerDeciding,
  answerEnded,
  applyAnswerEvent,
  applyJobUpdate,
  ASK_BAR_EARLY_MAX,
  foldEarlyEvents,
  startAnswer,
  startJobAnswer,
  type AskBarAnswer,
  type AskBarPhase,
} from './answer';
import { onJobUpdated } from '../jobs/api';
import type { RunEvent } from '../chat/chatState';
import { RUN_ERROR_COPY } from '../chat/runErrorCopy';
import { hasFigures } from './figures';
import { askAskBar, closeAskBar, getAskBarItem, openAskBarThread, submitAskBar } from './api';
import { ATTACH_FILES_MAX, addAttached, pickAttachments, type AttachedFileView } from '../chat/attachments';
import { Message } from '../messages/Message';
import { AttachedFiles } from '../chat/AttachedFiles';
import { Composer } from '../chat/Composer';
import { withTranscript } from '../voice/api';

const PHASE_KEY = {
  thinking: 'askBarStateThinking',
  reading: 'askBarStateReading',
  working: 'askBarStateWorking',
  approval: 'askBarStateApproval',
  writing: 'askBarStateWriting',
  planning: 'askBarStatePlanning',
  blocked: 'askBarStateBlocked',
  done: 'askBarStateDone',
  stopped: 'askBarStateStopped',
  failed: 'askBarStateFailed',
} as const satisfies Record<AskBarPhase, string>;

/** The app's name on the chip: its program file without ".exe". */
export function chipApp(item: AskBarItem): string {
  return item.exe.replace(/\.exe$/i, '');
}

/** One line for the chip: the selected or shown text, else the control's name, else the window's title. */
export function chipText(item: AskBarItem): string {
  const first = item.text.split('\n').find((line) => line.trim() !== '');
  return (first ?? (item.name || item.title)).trim();
}

/**
 * The ask bar (P12-B1): what shows in the small window the global hotkey opens over any app.
 * The message box of every chat (chat/Composer.tsx): what was pointed at and files, the words, then
 * who answers, the mic and Ask.
 * Enter asks (P12-B4): a new chat starts and its answer shows under the box, with a state line
 * and "Open in Majarra". Ctrl+Enter hands the text to Majarra's window as a new chat's draft
 * instead, as does Enter where no chat can start here. Shift+Enter adds a line; Esc hides the
 * bar. Each time the bar comes back it starts fresh, with the text selected so typing replaces it.
 */
export function AskBar({ bridge }: { bridge: MajarraBridge | null }) {
  const t = useT();
  const [text, setText] = useState('');
  const [failed, setFailed] = useState(false);
  const [sending, setSending] = useState(false);
  // P12-F1: what the bar read as it opened, shown as a chip the person can take off.
  const [item, setItem] = useState<AskBarItem | null>(null);
  // P12-B4: the run the bar started, folded from its events.
  const [answer, setAnswer] = useState<AskBarAnswer | null>(null);
  const [askFailed, setAskFailed] = useState(false);
  /** The question main held back because it found a key in it: what to ask again if it may go. */
  const [held, setHeld] = useState<{ factCheck: boolean } | null>(null);
  // P12-B4b: who answers. null is Majarra's default engine; the pick stays while the bar hides.
  const [bots, setBots] = useState<readonly BotSummary[]>([]);
  const [botId, setBotId] = useState<string | null>(null);
  // P12-B5: work on it as a job until it is done, rather than one answer.
  const [asJob, setAsJob] = useState(false);
  // P12-O3b: files to send with the question, by id and name only; main keeps their text.
  const [attached, setAttached] = useState<AttachedFileView[]>([]);
  const [attachNote, setAttachNote] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  // P12-Q1: run events heard while a question is on its way to main.
  const early = useRef<{ threadId: string; event: RunEvent }[]>([]);

  useEffect(() => {
    if (!bridge?.onRunEvent) return undefined;
    return bridge.onRunEvent((raw) => {
      const payload = readRunEvent(raw);
      if (!payload) return;
      // Held until main answers with the run's id; see foldEarlyEvents.
      early.current = [...early.current, payload].slice(-ASK_BAR_EARLY_MAX);
      setAnswer((a) => (a === null ? a : applyAnswerEvent(a, payload)));
    });
  }, [bridge]);

  useEffect(() => {
    if (!bridge) return undefined;
    return onJobUpdated(bridge, (job) => setAnswer((a) => (a === null ? a : applyJobUpdate(a, job))));
  }, [bridge]);

  useEffect(() => {
    let alive = true;
    const onFocus = () => {
      // Main hides the bar whenever it loses the focus, so coming back is a fresh start, unless
      // the run is still going: then the bar comes back to it, approval card and all (P12-B5).
      setAnswer((a) => (a === null || answerEnded(a) || a.jobId !== null ? null : a));
      setAskFailed(false);
      setHeld(null);
      box.current?.focus();
      box.current?.select();
      if (!bridge) return;
      void getAskBarItem(bridge).then((read) => {
        if (alive) setItem(read);
      });
      void listBots(bridge).then((r) => {
        if (!alive || !r.ok) return;
        setBots(r.bots);
        // A bot archived since the last pick: back to the default.
        setBotId((id) => (id !== null && r.bots.some((b) => b.id === id) ? id : null));
      });
    };
    onFocus();
    window.addEventListener('focus', onFocus);
    return () => {
      alive = false;
      window.removeEventListener('focus', onFocus);
    };
  }, [bridge]);

  const draft = async () => {
    const value = text.trim();
    if (!bridge || value === '' || sending) return;
    // A draft carries text only: files go with Ask.
    if (attached.length > 0) {
      setAttachNote(t('askBarAttachOnlyAsk'));
      return;
    }
    setSending(true);
    const sent = await submitAskBar(bridge, value, item !== null);
    setSending(false);
    setFailed(!sent);
    if (sent) {
      setText('');
      setItem(null);
    }
  };

  const ask = async (factCheck = false, secretOk = false) => {
    // P12-B6: a fact-check needs no question of its own; the bar asks the plain one.
    const value = text.trim() || (factCheck ? t('askBarFactCheckQuestion') : '');
    if (!bridge || value === '' || sending) return;
    setSending(true);
    setAskFailed(false);
    setHeld(null);
    early.current = [];
    const ids = attached.map((f) => f.id);
    const started = await askAskBar(bridge, value, item !== null, botId, asJob, factCheck, ids, secretOk);
    setSending(false);
    if (started.ok) {
      setAttached([]);
      setAttachNote(null);
      setAnswer(
        'jobId' in started
          ? startJobAnswer(started.threadId, started.jobId)
          : foldEarlyEvents(startAnswer(started.threadId, started.runId), early.current),
      );
      early.current = [];
      setText('');
      setItem(null);
      return;
    }
    // No chat can start here (no engine): hand it over as a draft, as before P12-B4.
    if (started.code === 'NOT_IMPLEMENTED') {
      await draft();
      return;
    }
    if (started.code === HELD) {
      setHeld({ factCheck });
      return;
    }
    // Kept too long, or already sent: the files have to be picked again.
    if (started.code === 'NOT_FOUND' && ids.length > 0) {
      setAttached([]);
      setAttachNote(t('chatAttachGone'));
      return;
    }
    setAskFailed(true);
  };

  // P12-B5: the bar's own approval card decides through main like the card in Majarra's window.
  const decide = async (approvalId: string, decision: 'approve' | 'deny') => {
    if (!bridge) return;
    setAnswer((a) => (a === null ? a : answerDeciding(a, approvalId)));
    const r = await decideApproval(bridge, { approvalId, decision });
    setAnswer((a) => {
      if (a === null) return a;
      return r.ok ? answerDecided(a, approvalId, r.outcome) : answerDecideFailed(a, approvalId);
    });
    if (r.ok) box.current?.focus();
  };

  const attachFiles = async () => {
    if (!bridge) return;
    if (attached.length >= ATTACH_FILES_MAX) {
      setAttachNote(fillTemplate(t('chatAttachFull'), { count: String(ATTACH_FILES_MAX) }));
      return;
    }
    const picked = await pickAttachments(bridge, 'askBar');
    box.current?.focus();
    if (!picked.ok) {
      setAttachNote(t('chatAttachFailed'));
      return;
    }
    setAttached((kept) => addAttached(kept, picked.files));
    setAttachNote(
      picked.refused.length > 0 ? fillTemplate(t('chatAttachRefused'), { names: picked.refused.map((r) => r.name).join(', ') }) : null,
    );
  };

  const openInMajarra = async () => {
    if (!bridge || !answer) return;
    if (!(await openAskBarThread(bridge, answer.threadId))) setAskFailed(true);
  };

  const asked = answer?.approval ?? null;
  const waits = asked !== null && asked.status !== 'approved' && asked.status !== 'denied';

  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (event.key === 'Escape') {
      event.preventDefault();
      setFailed(false);
      if (bridge) void closeAskBar(bridge);
      return true;
    }
    if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey)) return false;
    // While the run waits for a yes and nothing is written, Ctrl+Enter is that yes (the card hears it).
    if (!waits || text.trim() !== '') {
      event.preventDefault();
      void draft();
    }
    return true;
  };

  const hint = failed ? t('askBarSendFailed') : askFailed ? t('askBarAskFailed') : t('askBarHint');

  return (
    <main className="ask-bar" {...approvalScope}>
      <h1 className="sr-only">{t('askBarSettingsTitle')}</h1>
      <Composer
        value={text}
        onChange={(value) => {
          setText(value);
          setFailed(false);
          setHeld(null);
        }}
        onSubmit={() => void ask()}
        send={{ label: t('askBarSend'), ready: bridge !== null && !sending && text.trim() !== '' }}
        placeholder={t('askBarPlaceholder')}
        boxRef={box}
        boxProps={{ 'aria-label': t('askBarLabel'), 'aria-describedby': 'ask-bar-hint', maxLength: ASK_BAR_TEXT_MAX }}
        onKey={onKey}
        plus={{ label: t('chatAttach'), onPress: () => void attachFiles(), disabled: !bridge || sending }}
        goal={{ on: asJob, onChange: setAsJob }}
        ask={
          bots.length > 0 && (
            // The PC's own list: it opens outside this small window, where a menu of ours has no room.
            <label className="ask-bar-bot">
              <span className="sr-only">{t('askBarBotLabel')}</span>
              <select value={botId ?? ''} onChange={(event) => setBotId(event.target.value === '' ? null : event.target.value)}>
                <option value="">{t('askBarBotDefault')}</option>
                {bots.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
              <LineIcon name="chevron" size={14} />
            </label>
          )
        }
        mic={{
          bridge,
          disabled: sending,
          onText: (heard) => {
            setText((now) => withTranscript(now, heard).slice(0, ASK_BAR_TEXT_MAX));
            box.current?.focus();
          },
        }}
      >
        {item !== null && (
          <div className="ask-bar-chip" role="group" aria-label={t('askBarChipLabel')}>
            <bdi className="ask-bar-chip-app">{chipApp(item)}</bdi>
            <span className="ask-bar-chip-text" dir="auto" title={chipText(item)}>
              {chipText(item)}
            </span>
            {hasFigures(item.text) && (
              <button type="button" className="btn btn-quiet btn-small ask-bar-factcheck" disabled={sending} onClick={() => void ask(true)}>
                {t('askBarFactCheck')}
              </button>
            )}
            <button
              type="button"
              className="btn btn-icon btn-small ask-bar-chip-remove"
              aria-label={fillTemplate(t('askBarChipRemove'), { app: chipApp(item) })}
              onClick={() => {
                setItem(null);
                box.current?.focus();
              }}
            >
              <LineIcon name="close" size={14} />
            </button>
          </div>
        )}
        <AttachedFiles
          files={attached}
          onRemove={(id) => {
            setAttached((kept) => kept.filter((f) => f.id !== id));
            box.current?.focus();
          }}
        />
        {attachNote !== null && (
          <p className="ask-bar-note" role="status">
            {attachNote}
          </p>
        )}
      </Composer>
      {held !== null && <HeldKey busy={sending} onSendAsIs={() => void ask(held.factCheck, true)} />}
      <p
        id="ask-bar-hint"
        className={failed || askFailed ? 'ask-bar-hint ask-bar-failed' : 'ask-bar-hint'}
        role={failed || askFailed ? 'alert' : undefined}
      >
        {hint}
      </p>
      {answer !== null && (
        <section className="ask-bar-answer" aria-label={t('askBarAnswerLabel')}>
          <div className="ask-bar-answer-head">
            <p className={`ask-bar-state ask-bar-state-${answer.phase}`} role="status" aria-live="polite">
              {/* A failed run says why, as the chat does (an expired sign-in asks to sign in again). */}
              {t(answer.phase === 'failed' && answer.error !== null ? RUN_ERROR_COPY[answer.error] : PHASE_KEY[answer.phase])}
            </p>
            <button type="button" className="btn btn-small ask-bar-open" onClick={() => void openInMajarra()}>
              {t('askBarOpenInMajarra')}
            </button>
          </div>
          {answer.approval !== null && (
            <ApprovalCard
              key={`${answer.approval.approvalId}-${answer.approval.failures}`}
              focus={answer.approval.failures === 0 ? 'take' : 'ifIdle'}
              tool={answer.approval.tool}
              command={answer.approval.summary}
              who={bots.find((b) => b.id === botId)?.name ?? t('askBarBotDefault')}
              risk={riskClassFor(answer.approval.tool)}
              decision={
                answer.approval.status === 'approved' || answer.approval.status === 'denied' ? answer.approval.status : null
              }
              busy={answer.approval.status === 'sending'}
              onApprove={() => void decide(answer.approval?.approvalId ?? '', 'approve')}
              onDeny={() => void decide(answer.approval?.approvalId ?? '', 'deny')}
            />
          )}
          {answer.text !== '' && (
<div className="ask-bar-answer-text">
              <Message role="assistant" text={answer.text} streaming={!answerEnded(answer)} />
            </div>
          )}
        </section>
      )}
    </main>
  );
}
