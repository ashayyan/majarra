import { useEffect, useId, useRef, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { useT, type MessageKey } from '../i18n';
import { Message } from '../messages/Message';
import { approvePlan, dismissPlan, savePlan } from './essentialsApi';
import { HeldKey } from '../godmode/HeldKey';
import type { PlanMode } from './usePlanMode';

export interface PlanCardProps {
  bridge: MajarraBridge;
  threadId: string;
  mode: PlanMode;
  /** "Ask for changes": the message box takes the words. */
  onAskChanges: () => void;
  /** The person changes the plan themselves. */
  onEdit: () => void;
  /** The plan is gone, and the button with it. */
  onDropped: () => void;
}

/** As main takes it (PLAN_TEXT_MAX). */
const TEXT_MAX = 31_000;

/** The person's words for a plan, and the plan they were written over. */
interface Edit {
  planId: string;
  text: string;
}
/** Words not saved yet, by chat: leaving the chat does not lose them. */
const unsaved = new Map<string, Edit>();

/** The plan draft, at the top of the Plan tab. */
export function PlanCard({ bridge, threadId, mode, onAskChanges, onEdit, onDropped }: PlanCardProps) {
  const t = useT();
  const id = useId();
  const [edit, setEditNow] = useState<Edit | null>(() => unsaved.get(threadId) ?? null);
  const [dropping, setDropping] = useState(false);
  const [busy, setBusy] = useState(false);
  const [held, setHeld] = useState(false);
  const [problem, setProblem] = useState<MessageKey | null>(null);
  const words = useRef<HTMLTextAreaElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const editing = edit !== null;
  const opened = useRef(false);
  useEffect(() => {
    if (editing && opened.current) words.current?.focus();
  }, [editing]);
  useEffect(() => {
    if (dropping) keep.current?.focus();
  }, [dropping]);

  const { plan } = mode;
  if (!plan) return null;
  const setEdit = (next: Edit | null) => {
    if (next) unsaved.set(threadId, next);
    else unsaved.delete(threadId);
    setEditNow(next);
    setHeld(false);
    setProblem(null);
  };
  const stopEditing = () => {
    setEdit(null);
    title.current?.focus();
  };

  if (plan.status !== 'draft') {
    return (
      <section className="chat-plan" aria-labelledby={id}>
        {/* As in the draft, so the same heading stays and keeps the focus Approve gave it. */}
        <div className="chat-plan-head">
          <h3 id={id} ref={title} tabIndex={-1} className="chat-plan-title">
            {t('chatPlanTitle')}
          </h3>
        </div>
        <p className="chat-plan-said">{t('chatPlanApproved')}</p>
        <Message role="assistant" text={plan.text} />
      </section>
    );
  }

  /** The bot wrote another plan over the one these words were for: the person picks. */
  const newer = edit !== null && edit.planId !== plan.id;
  const text = edit?.text ?? plan.text;

  const failed = (code: string, otherwise: MessageKey) => {
    if (code === 'SECRET_IN_TEXT') return setHeld(true);
    if (code === 'PLAN_CONFLICT') mode.reload();
    setProblem(code === 'PLAN_CONFLICT' ? 'chatPlanConflict' : code === 'BUSY' ? 'chatPlanBusy' : otherwise);
  };
  const work = async (run: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    setHeld(false);
    await run();
    setBusy(false);
  };
  const approve = (secretOk: boolean) =>
    work(async () => {
      const r = await approvePlan(bridge, threadId, plan.id, text, secretOk);
      if (!r.ok) return failed(r.code, 'chatPlanFailed');
      setEdit(null);
      mode.reload();
      title.current?.focus();
    });
  const save = () =>
    work(async () => {
      if (edit === null) return;
      const r = await savePlan(bridge, threadId, plan.id, edit.text);
      if (!r.ok) return failed(r.code, 'chatPlanSaveFailed');
      mode.reload();
      stopEditing();
    });
  const drop = () =>
    work(async () => {
      const r = await dismissPlan(bridge, threadId, plan.id);
      if (!r.ok) return failed(r.code, 'chatPlanSaveFailed');
      setEdit(null);
      setDropping(false);
      mode.reload();
      onDropped();
    });

  return (
    <section className="chat-plan" aria-labelledby={id} aria-busy={busy}>
      <div className="chat-plan-head">
        <h3 id={id} ref={title} tabIndex={-1} className="chat-plan-title">
          {t('chatPlanTitle')}
        </h3>
        <span className="chat-plan-waits" data-needs-you="">
          {t('chatPlanYours')}
        </span>
      </div>
      {edit ? (
        <textarea
          ref={words}
          className="field chat-plan-words"
          dir="auto"
          maxLength={TEXT_MAX}
          aria-label={t('chatPlanText')}
          value={edit.text}
          onChange={(e) => setEdit({ ...edit, text: e.target.value })}
        />
      ) : (
        <Message role="assistant" text={plan.text} />
      )}
      {newer ? (
        <div className="chat-plan-newer" role="alert">
          <p>{t('chatPlanNewer')}</p>
          <details>
            <summary>{t('chatPlanNew')}</summary>
            <Message role="assistant" text={plan.text} />
          </details>
          <div className="chat-plan-acts">
            <button type="button" className="btn" onClick={() => setEdit({ planId: plan.id, text })}>
              {t('chatPlanMine')}
            </button>
            <button type="button" className="btn" onClick={stopEditing}>
              {t('chatPlanTheirs')}
            </button>
          </div>
        </div>
      ) : dropping ? (
        <div className="chat-plan-newer" role="group" aria-labelledby={`${id}-drop`}>
          <p id={`${id}-drop`}>{t('chatPlanDropAsk')}</p>
          <div className="chat-plan-acts">
            <button type="button" ref={keep} className="btn" onClick={() => setDropping(false)}>
              {t('chatPlanKeep')}
            </button>
            <button type="button" className="btn btn-bad-fill" onClick={() => void drop()}>
              {t('chatPlanDrop')}
            </button>
          </div>
        </div>
      ) : (
        <div className="chat-plan-acts">
          <button type="button" className="btn btn-primary" aria-disabled={busy || text.trim() === ''} onClick={() => text.trim() !== '' && void approve(false)}>
            {t('chatPlanApprove')}
          </button>
          {edit ? (
            <>
              <button type="button" className="btn" onClick={() => (edit.text === plan.text ? stopEditing() : void save())}>
                {t('chatPlanDone')}
              </button>
              <button type="button" className="btn" onClick={stopEditing}>
                {t('chatPlanCancel')}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  opened.current = true;
                  onEdit();
                  setEdit({ planId: plan.id, text: plan.text });
                }}
              >
                {t('chatPlanEdit')}
              </button>
              <button type="button" className="btn" onClick={onAskChanges}>
                {t('chatPlanAsk')}
              </button>
              <button type="button" className="btn btn-bad" onClick={() => setDropping(true)}>
                {t('chatPlanDrop')}
              </button>
            </>
          )}
        </div>
      )}
      {held && <HeldKey onSendAsIs={() => void approve(true)} />}
      {problem && (
        <p role="alert" className="chat-dialog-failed">
          {t(problem)}
        </p>
      )}
    </section>
  );
}
