import { useEffect, useId, useReducer, useRef, useState, type KeyboardEvent } from 'react';
import { AddBotButton } from '../bots/AddBotButton';
import { describe, NameField } from '../bots/editorFields';
import { ChoiceCheck, EditorPart } from '../bots/EditorSheet';
import type { BotSummary, MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { HELD, HeldKey } from '../godmode/HeldKey';
import { useT, type MessageKey } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { Planet } from '../planets/Planet';
import { EmptyNote } from '../states/Blocks';
import { SuhailNote } from '../states/SuhailNote';
import { ViewHead } from '../states/ViewHead';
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
 * P12-H4: a pipeline of bots in order, such as pull, draft and review, on the page a model team
 * uses. The bots stand in a row in the order they work, joined by a line; pressing one opens the
 * bots to pick from under the row, and an empty seat at the end adds a step (2 to 5). Each bot works
 * in a chat of its own and hands its answer to the next, so every step can be read before the last
 * bot's answer reaches the person. The last bot reviews and can send the work back. Starting opens
 * the first step's chat.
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
  onAddBot,
}: {
  bridge: MajarraBridge;
  bots: readonly BotSummary[];
  onClose: () => void;
  /** The steps' chats in order; the owner opens the first. */
  onStarted: (threadIds: readonly string[]) => void;
  /** With fewer than two bots: the way to another one. */
  onAddBot?: () => void;
}) {
  const t = useT();
  const id = useId();
  const page = useRef<HTMLElement>(null);
  const focusNext = useRef<string | null>('title');
  const [, again] = useReducer((n: number) => n + 1, 0);
  const focusOn = (key: string) => {
    focusNext.current = key;
    again();
  };
  const [draft, setDraft] = useState<PipelineDraft>(() => ({ title: '', goal: '', steps: firstSteps(bots) }));
  /** The step whose bot is being picked under the row; none at first. */
  const [openStep, setOpenStep] = useState<number | null>(null);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<MessageKey | null>(null);
  /** Main held the goal back: it found a key in it. */
  const [held, setHeld] = useState(false);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // Reading starts at the title; after that focus goes where the last action asked, once it is there.
  useEffect(() => {
    if (focusNext.current === null) return;
    const target = page.current?.querySelector<HTMLElement>(`[data-focus="${focusNext.current}"]`);
    if (!target) return;
    focusNext.current = null;
    target.focus();
  });

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    onClose();
  };

  const change = (next: (d: PipelineDraft) => PipelineDraft) => {
    setDraft(next);
    setNote(null);
    setHeld(false);
  };
  const problems = pipelineProblems(draft);
  const says = (problem: PipelineProblem) => (tried && problems.includes(problem) ? t(PROBLEM_TEXT[problem]) : null);
  const goalError = says('goalBlank');
  const stepError = says('stepEmpty');

  const start = async (secretOk = false) => {
    if (busy) return;
    setTried(true);
    if (problems.length > 0) {
      // Focus on the first thing to put right; a step without a bot opens its bots.
      const empty = draft.steps.indexOf('');
      if (problems.includes('nameBlank')) focusOn('name');
      else if (empty >= 0) {
        setOpenStep(empty);
        focusOn('pick');
      } else focusOn('goal');
      return;
    }
    setBusy(true);
    setNote(null);
    const result = await startPipeline(bridge, draft, secretOk);
    if (!alive.current) return;
    setBusy(false);
    setHeld(!result.ok && result.code === HELD);
    if (result.ok) {
      onStarted(result.threadIds);
      return;
    }
    if (result.code !== HELD) setNote(result.code === 'NOT_FOUND' ? 'pipeGone' : 'pipeError');
  };

  const addStep = () => {
    setOpenStep(draft.steps.length);
    focusOn('pick');
    change((d) => ({ ...d, steps: [...d.steps, ''] }));
  };
  const removeStep = (index: number) => {
    setOpenStep(null);
    focusOn(`step-${String(Math.max(0, index - 1))}`);
    change((d) => ({ ...d, steps: d.steps.filter((_, i) => i !== index) }));
  };

  const stepName = (index: number) => fillTemplate(t('pipeStep'), { n: String(index + 1) });
  const enough = bots.length >= PIPELINE_STEPS_MIN;

  return (
    <section ref={page} className="view pipeline-screen" aria-labelledby={`${id}-title`} onKeyDown={onKeyDown}>
      <ViewHead titleId={`${id}-title`} title={t('pipeTitle')} intro={t('pipeIntro')} onBack={onClose} />
      {!enough ? (
        <EmptyNote icon="person" action={onAddBot && <AddBotButton onPress={onAddBot} />}>
          {t('pipeNeedBots')}
        </EmptyNote>
      ) : (
        <form
          className="team-form"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void start();
          }}
        >
          <NameField
            label={t('pipeName')}
            placeholder={t('pipeTitle')}
            value={draft.title}
            max={PIPELINE_TITLE_MAX}
            error={says('nameBlank')}
            onChange={(title) => change((d) => ({ ...d, title }))}
          />

          <section className="team-roles" aria-labelledby={`${id}-steps`}>
            <h3 id={`${id}-steps`} className="sr-only">
              {t('pipeSteps')}
            </h3>
            <ol className="team-row" aria-describedby={`${id}-review`}>
              {draft.steps.map((botId, index) => {
                const picked = bots.find((b) => b.id === botId);
                const wrong = stepError !== null && picked === undefined;
                return (
                  <li key={index}>
                    <button
                      type="button"
                      className="team-role"
                      data-focus={`step-${String(index)}`}
                      aria-expanded={openStep === index}
                      aria-controls={openStep === index ? `${id}-pick` : undefined}
                      onClick={() => setOpenStep(openStep === index ? null : index)}
                    >
                      {picked ? <Planet color={picked.avatar} size={96} /> : <span className="team-seat" aria-hidden="true" />}
                      <span className="team-role-name">{stepName(index)}</span>{' '}
                      <span className="team-role-engine team-role-bot" data-bad={wrong || undefined}>
                        {picked ? <bdi>{picked.name}</bdi> : t('pipePick')}
                      </span>
                    </button>
                  </li>
                );
              })}
              {draft.steps.length < PIPELINE_STEPS_MAX && (
                <li>
                  <button type="button" className="team-role team-role-add" onClick={addStep}>
                    <span className="team-seat" aria-hidden="true">
                      <LineIcon name="plus" />
                    </span>
                    <span className="team-role-name">{t('pipeAdd')}</span>
                  </button>
                </li>
              )}
            </ol>
            {openStep !== null && (
              <div key={openStep} id={`${id}-pick`} className="team-panel">
                <fieldset className="field-group" aria-describedby={describe(stepError !== null && draft.steps[openStep] === '' && `${id}-pick-error`)}>
                  <legend className="field-label">{fillTemplate(t('pipeChoose'), { n: String(openStep + 1) })}</legend>
                  {stepError !== null && draft.steps[openStep] === '' && (
                    <p id={`${id}-pick-error`} className="field-error">
                      {stepError}
                    </p>
                  )}
                  <div className="choices">
                    {bots.map((b, index) => (
                      <label key={b.id} className="choice choice-bot">
                        <input
                          type="radio"
                          name={`${id}-pick`}
                          checked={draft.steps[openStep] === b.id}
                          data-focus={(draft.steps[openStep] === '' ? index === 0 : draft.steps[openStep] === b.id) ? 'pick' : undefined}
                          aria-invalid={(stepError !== null && draft.steps[openStep] === '') || undefined}
                          onChange={() => change((d) => ({ ...d, steps: d.steps.map((x, i) => (i === openStep ? b.id : x)) }))}
                        />
                        <Planet color={b.avatar} size={28} reducedMotion />
                        <span className="choice-bot-name" dir="auto">
                          {b.name}
                        </span>
                        <ChoiceCheck />
                      </label>
                    ))}
                  </div>
                </fieldset>
                {draft.steps.length > PIPELINE_STEPS_MIN && (
                  <div className="editor-actions">
                    <button type="button" className="btn btn-bad btn-small" onClick={() => removeStep(openStep)}>
                      {fillTemplate(t('pipeRemove'), { n: String(openStep + 1) })}
                    </button>
                  </div>
                )}
              </div>
            )}
            <p id={`${id}-review`} className="field-hint">
              {openStep === null && `${t('pipeStepsHint')} `}
              {t('pipeReviewNote')}
            </p>
          </section>

          <EditorPart id={`${id}-run`} title={t('teamGroupRun')}>
            <div className="field-group">
              <label htmlFor={`${id}-goal`} className="field-label">
                {t('pipeGoal')}
              </label>
              <textarea
                id={`${id}-goal`}
                className="field"
                dir="auto"
                rows={4}
                maxLength={PIPELINE_GOAL_MAX}
                value={draft.goal}
                data-focus="goal"
                aria-invalid={goalError !== null || undefined}
                aria-describedby={describe(goalError !== null && `${id}-goal-error`, `${id}-goal-hint`)}
                onChange={(e) => change((d) => ({ ...d, goal: e.target.value }))}
              />
              {goalError !== null && (
                <p id={`${id}-goal-error`} className="field-error">
                  {goalError}
                </p>
              )}
              <p id={`${id}-goal-hint`} className="field-hint">
                {t('pipeGoalHint')}
              </p>
            </div>
            {held && <HeldKey busy={busy} onSendAsIs={() => void start(true)} />}
            <div className="editor-actions">
              <button type="submit" className="btn btn-primary" aria-disabled={busy || undefined}>
                {busy ? t('pipeStarting') : t('pipeStart')}
              </button>
            </div>
            {note !== null && (
              <SuhailNote>
                <p className="suhail-note-text">{t(note)}</p>
              </SuhailNote>
            )}
          </EditorPart>
        </form>
      )}
    </section>
  );
}
