import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import type { BotSummary, MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { describe } from '../bots/editorFields';
import { Planet } from '../planets/Planet';
import {
  PIPELINE_GOAL_MAX,
  PIPELINE_STEPS_MAX,
  PIPELINE_STEPS_MIN,
  PIPELINE_TITLE_MAX,
  pipelineProblems,
  startPipeline,
  type PipelineDraft,
  type PipelineProblem,
} from './api';

/**
 * P12-H4: a pipeline of bots in order, such as pull, draft and review. The person names it,
 * writes the goal once and picks 2 to 5 bots. Each bot works in a chat of its own and hands its
 * answer to the next, so every step can be read before the last bot's answer reaches the person.
 * The last bot reviews and can send the work back. Starting opens the first step's chat.
 */

const PROBLEM_TEXT: Readonly<Record<PipelineProblem, MessageKey>> = {
  nameBlank: 'pipeNameBlank',
  goalBlank: 'pipeGoalBlank',
  stepEmpty: 'pipeStepEmpty',
};

/** The first bots in order, up to 3 steps, as a starting point. */
export function firstSteps(bots: readonly BotSummary[]): string[] {
  return bots.slice(0, Math.min(3, bots.length)).map((b) => b.id);
}

export function PipelineScreen({
  bridge,
  bots,
  onClose,
  onStarted,
}: {
  bridge: MajarraBridge;
  bots: readonly BotSummary[];
  onClose: () => void;
  /** The steps' chats in order; the owner opens the first. */
  onStarted: (threadIds: readonly string[]) => void;
}) {
  const t = useT();
  const ids = { title: useId(), name: useId(), goal: useId(), goalHint: useId(), steps: useId(), review: useId(), note: useId() };
  const heading = useRef<HTMLHeadingElement>(null);
  const [draft, setDraft] = useState<PipelineDraft>(() => ({ title: '', goal: '', steps: firstSteps(bots) }));
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<MessageKey | null>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    heading.current?.focus();
    return () => {
      alive.current = false;
    };
  }, []);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    onClose();
  };

  const change = (next: (d: PipelineDraft) => PipelineDraft) => {
    setDraft(next);
    setNote(null);
  };
  const problems = pipelineProblems(draft);
  const shown = tried ? problems : [];

  const start = async () => {
    if (busy) return;
    setTried(true);
    if (problems.length > 0) return;
    setBusy(true);
    setNote(null);
    const result = await startPipeline(bridge, draft);
    if (!alive.current) return;
    setBusy(false);
    if (result.ok) {
      onStarted(result.threadIds);
      return;
    }
    setNote(result.code === 'NOT_FOUND' ? 'pipeGone' : 'pipeError');
  };

  const head = (
    <header className="view-head">
      <div>
        <h2 id={ids.title} ref={heading} tabIndex={-1}>
          {t('pipeTitle')}
        </h2>
        <p>{t('pipeIntro')}</p>
      </div>
      <button type="button" className="btn btn-quiet" onClick={onClose} aria-keyshortcuts="Escape">
        {t('connBack')}
      </button>
    </header>
  );

  if (bots.length < PIPELINE_STEPS_MIN) {
    return (
      <section className="view pipeline-screen" aria-labelledby={ids.title} onKeyDown={onKeyDown}>
        {head}
        <p>{t('pipeNeedBots')}</p>
      </section>
    );
  }

  return (
    <section className="view pipeline-screen" aria-labelledby={ids.title} onKeyDown={onKeyDown}>
      {head}
      <form
        className="pipeline-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void start();
        }}
      >
        <div className="field-group">
          <label htmlFor={ids.name} className="field-label">
            {t('pipeName')}
          </label>
          <input
            id={ids.name}
            className="field"
            dir="auto"
            maxLength={PIPELINE_TITLE_MAX}
            value={draft.title}
            autoComplete="off"
            aria-invalid={shown.includes('nameBlank') || undefined}
            aria-describedby={describe(shown.includes('nameBlank') && `${ids.name}-error`)}
            onChange={(e) => change((d) => ({ ...d, title: e.target.value }))}
          />
          {shown.includes('nameBlank') && <p id={`${ids.name}-error`} className="field-error">{t(PROBLEM_TEXT.nameBlank)}</p>}
        </div>

        <div className="field-group">
          <label htmlFor={ids.goal} className="field-label">
            {t('pipeGoal')}
          </label>
          <textarea
            id={ids.goal}
            className="field"
            dir="auto"
            rows={4}
            maxLength={PIPELINE_GOAL_MAX}
            value={draft.goal}
            aria-describedby={describe(shown.includes('goalBlank') && `${ids.goal}-error`, ids.goalHint)}
            aria-invalid={shown.includes('goalBlank') || undefined}
            onChange={(e) => change((d) => ({ ...d, goal: e.target.value }))}
          />
          <p id={ids.goalHint} className="field-hint">
            {t('pipeGoalHint')}
          </p>
          {shown.includes('goalBlank') && <p id={`${ids.goal}-error`} className="field-error">{t(PROBLEM_TEXT.goalBlank)}</p>}
        </div>

        <fieldset className="field-group pipeline-steps" aria-describedby={describe(shown.includes('stepEmpty') && `${ids.steps}-error`, ids.review)}>
          <legend className="field-label">{t('pipeSteps')}</legend>
          <ol>
            {draft.steps.map((botId, index) => {
              const picked = bots.find((b) => b.id === botId);
              const label = fillTemplate(t('pipeStep'), { n: String(index + 1) });
              return (
                <li key={index} className="pipeline-step">
                  <label>
                    <span>{label}</span>
                    <span className="pipeline-seat" aria-hidden="true">
                      {picked && <Planet color={picked.avatar} size={44} reducedMotion />}
                    </span>
                    <select
                      className="field"
                      value={botId}
                      aria-invalid={(shown.includes('stepEmpty') && botId === '') || undefined}
                      onChange={(e) => {
                        const next = e.target.value;
                        change((d) => ({ ...d, steps: d.steps.map((id, i) => (i === index ? next : id)) }));
                      }}
                    >
                      <option value="">{t('pipePick')}</option>
                      {bots.map((bot) => (
                        <option key={bot.id} value={bot.id}>
                          {bot.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  {draft.steps.length > PIPELINE_STEPS_MIN && (
                    <button
                      type="button"
                      className="btn btn-icon"
                      aria-label={fillTemplate(t('pipeRemove'), { n: String(index + 1) })}
                      title={fillTemplate(t('pipeRemove'), { n: String(index + 1) })}
                      onClick={() => change((d) => ({ ...d, steps: d.steps.filter((_, i) => i !== index) }))}
                    >
                      <LineIcon name="close" />
                    </button>
                  )}
                </li>
              );
            })}
          </ol>
          {draft.steps.length < PIPELINE_STEPS_MAX && (
            <button type="button" className="btn btn-small editor-add" onClick={() => change((d) => ({ ...d, steps: [...d.steps, ''] }))}>
              <LineIcon name="plus" size={16} />
              {t('pipeAdd')}
            </button>
          )}
          <p id={ids.review} className="field-hint">
            {t('pipeReviewNote')}
          </p>
          {shown.includes('stepEmpty') && <p id={`${ids.steps}-error`} className="field-error">{t(PROBLEM_TEXT.stepEmpty)}</p>}
        </fieldset>

        <div className="editor-actions">
          <button type="submit" className="btn btn-primary" disabled={busy} aria-describedby={note ? ids.note : undefined}>
            {busy ? t('pipeStarting') : t('pipeStart')}
          </button>
          <p id={ids.note} role="status" className="field-error">
            {note ? t(note) : ''}
          </p>
        </div>
      </form>
    </section>
  );
}
