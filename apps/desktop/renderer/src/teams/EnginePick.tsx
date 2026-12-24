import { useId, useState } from 'react';
import { AccountLogo } from '../accounts/AccountLogo';
import { Popover, anchorFor } from '../boards/Popover';
import { BOT_ENGINE_CHOICES, type BotEngineChoice } from '../bridge';
import { ENGINE_OWN_MODEL } from '../bots/draft';
import { describe } from '../bots/editorFields';
import { Choice } from '../bots/EditorSheet';
import { engineName } from '../bots/engineNames';
import { CHAT_MODELS, MODEL_KEYS } from '../chat/ChatPicks';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import type { EngineFacts } from './engineFacts';
import { effortLevels, isModelName, type TeamEffort } from './model';
import { EFFORT_TEXT, ENGINE_STATE_TEXT, runsOn } from './roleWords';

export interface PickedEngine {
  engine: BotEngineChoice;
  /** As typed; blank: the engine's own default. */
  model: string;
  effort: TeamEffort | null;
}

interface EnginePickProps {
  /** Who it is for: "Reviewer", "Backup 1 for Reviewer". */
  name: string;
  value: PickedEngine;
  facts: EngineFacts;
  onEngine: (engine: BotEngineChoice) => void;
  onModel: (model: string) => void;
  /** A backup has no thinking level of its own. */
  onEffort?: ((effort: TeamEffort | null) => void) | undefined;
  /** What a run on this pick took lately. */
  estimate?: string | undefined;
  focusKey?: string | undefined;
}

/** The model on that engine: Claude's own in one press, any other by its name. */
function ModelField({ id, engine, model, onModel }: { id: string; engine: BotEngineChoice; model: string; onModel: (model: string) => void }) {
  const t = useT();
  const picks: readonly string[] = engine === 'claude' ? CHAT_MODELS : [];
  const [typed, setTyped] = useState(() => (picks.includes(model.trim()) ? '' : model));
  const bad = !isModelName(typed);
  return (
    <div className="field-group">
      <label className="field-label" htmlFor={`${id}-typed`}>
        {t('teamModel')}
      </label>
      {picks.length > 0 && (
        <div role="radiogroup" aria-label={t('teamModel')} className="choices">
          {CHAT_MODELS.map((m) => (
            <Choice
              key={m}
              name={`${id}-model`}
              checked={typed.trim() === '' && model.trim() === m}
              onChange={() => {
                setTyped('');
                onModel(m);
              }}
            >
              {t(MODEL_KEYS[m])}
            </Choice>
          ))}
        </div>
      )}
      <input
        id={`${id}-typed`}
        className="field"
        autoComplete="off"
        spellCheck={false}
        placeholder={t(picks.length > 0 ? 'teamModelTyped' : 'teamModelDefault')}
        value={typed}
        aria-invalid={bad || undefined}
        aria-describedby={describe(bad && `${id}-model-bad`, engine === 'antigravity' && `${id}-model-hint`)}
        onChange={(e) => {
          setTyped(e.target.value);
          onModel(e.target.value);
        }}
      />
      {bad && (
        <p id={`${id}-model-bad`} className="field-error">
          {t('teamProblemModel')}
        </p>
      )}
      {engine === 'antigravity' && (
        <p id={`${id}-model-hint`} className="field-hint">
          {t('botModelHintAntigravity')}
        </p>
      )}
    </div>
  );
}

/** What a role runs on, as a chip; pressing it opens the engines, the model and the thinking level beside it. */
export function EnginePick({ name, value, facts, onEngine, onModel, onEffort, estimate, focusKey }: EnginePickProps) {
  const t = useT();
  const id = useId();
  const anchor = `pick${id.replace(/\W/g, '')}`;
  const [open, setOpen] = useState(false);
  const words = [runsOn(t, value), value.effort !== null && t(EFFORT_TEXT[value.effort])].filter(Boolean).join(', ');
  const title = fillTemplate(t('teamPickFor'), { role: name });
  const levels = onEffort ? effortLevels(value.engine) : [];
  const ready = BOT_ENGINE_CHOICES.filter((e) => facts[e].state === 'ready' && facts[e].allowed);
  const other = BOT_ENGINE_CHOICES.filter((e) => !ready.includes(e));
  const row = (engine: BotEngineChoice) => {
    const { state, allowed, alone } = facts[engine];
    const says = !allowed ? t('teamEngineNoTerms') : state === 'ready' ? (alone ? null : t('teamEngineAttended')) : state === 'unknown' ? null : t(ENGINE_STATE_TEXT[state]);
    return (
      <label key={engine} className="row team-engine">
        <input type="radio" name={`${id}-engine`} checked={value.engine === engine} aria-describedby={says === null ? undefined : `${id}-${engine}`} onChange={() => onEngine(engine)} />
        <AccountLogo engine={engine} />
        <span className="row-text">{engineName(engine)}</span>
        {says !== null && (
          <span id={`${id}-${engine}`} className="row-end">
            {says}
          </span>
        )}
        <LineIcon name="check" size={16} className="team-engine-on" />
      </label>
    );
  };
  return (
    <>
      <button
        type="button"
        className="chip team-pick"
        style={anchorFor(anchor)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`${title}: ${words}`}
        title={words}
        data-focus={focusKey}
        onClick={() => setOpen(!open)}
      >
        <AccountLogo engine={value.engine} />
        <span className="team-pick-words">{words}</span>
        <LineIcon name="down" size={14} />
      </button>
      {open && (
        <Popover anchor={anchor} label={title} onClose={() => setOpen(false)}>
          <div className="team-pick-pop">
            <div role="radiogroup" aria-label={t('teamEngine')} className="team-engines">
              {ready.map(row)}
              {ready.length === 0 ? (
                other.map(row)
              ) : (
                <details open={other.includes(value.engine) || undefined}>
                  <summary className="row">
                    <LineIcon name="chevron" size={16} />
                    {t('teamEnginesOther')}
                  </summary>
                  {other.map(row)}
                </details>
              )}
            </div>
            {ENGINE_OWN_MODEL.includes(value.engine) ? (
              <p className="field-hint">{fillTemplate(t('teamModelOwn'), { engine: engineName(value.engine) })}</p>
            ) : (
              <ModelField key={value.engine} id={id} engine={value.engine} model={value.model} onModel={onModel} />
            )}
            {onEffort &&
              (levels.length > 0 ? (
                <fieldset className="field-group">
                  <legend className="field-label">{t('teamEffort')}</legend>
                  <div className="choices">
                    {[null, ...levels].map((level) => (
                      <Choice key={level ?? 'default'} name={`${id}-effort`} checked={value.effort === level} onChange={() => onEffort(level)}>
                        {level === null ? t('teamEffortDefault') : t(EFFORT_TEXT[level])}
                      </Choice>
                    ))}
                  </div>
                </fieldset>
              ) : (
                <p className="field-hint">{t('teamEffortNone')}</p>
              ))}
            {estimate !== undefined && <p className="field-hint">{estimate}</p>}
          </div>
        </Popover>
      )}
    </>
  );
}
