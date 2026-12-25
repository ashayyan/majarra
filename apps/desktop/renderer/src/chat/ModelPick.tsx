import { useEffect, useId, useRef, useState, type FormEvent, type Ref } from 'react';
import type { BotEngineChoice, MajarraBridge } from '../bridge';
import { ENGINE_OWN_MODEL } from '../bots/draft';
import { engineName } from '../bots/engineNames';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { useLocalStore } from '../shell/localStore';
import { mayKeepWords } from '../teams/api';
import { isModelName } from '../teams/model';
import type { UsageEngineView } from '../usage/api';
import { RunCostLine } from '../usage/RunCostLine';
import { atLevel, choiceWords, effortWords, engineOf, keepModel, keptModels, levelsOf, modelWords, sameModel, type ModelChoice } from './modelChoice';
import { PickMenu, type PickHandle } from './PickMenu';
import { useModelOptions } from './useModelOptions';

interface ModelPickProps {
  ref?: Ref<PickHandle> | undefined;
  bridge: MajarraBridge;
  /** The chat's bot: its own model is one of the choices. */
  botId: string | null;
  choice: ModelChoice;
  /** P3-F1: runs and cost per engine and model lately. */
  costs?: readonly UsageEngineView[] | null | undefined;
  onPick: (next: ModelChoice) => void;
}

/** What the chat runs on, in the composer's row: the engine, its model and how long it thinks, in one menu. */
export function ModelPick({ ref, bridge, botId, choice, costs, onPick }: ModelPickProps) {
  const t = useT();
  const id = useId();
  const forBot = botId !== null;
  const kept = useLocalStore(keptModels);
  const [typing, setTyping] = useState(false);
  const { options, ready, look } = useModelOptions(bridge, botId, choice);
  const at = options.findIndex((o) => sameModel(o.choice, choice, forBot));
  const levels = levelsOf(choice, forBot);
  const engine = engineOf(choice, forBot);
  const onTop = engine !== null && kept.some((k) => sameModel(k, choice, false));
  /** The name goes on the disk of this computer: main first says that it holds no key. */
  const toggleTop = async (model: ModelChoice) => {
    if (onTop || (await mayKeepWords(bridge, model.model))) keepModel(model, !onTop);
  };

  return (
    <PickMenu
      ref={ref}
      name={t('chatModelLabel')}
      align="end"
      current={choiceWords(choice, forBot)}
      value={at < 0 ? undefined : String(at)}
      options={options.map((o, i) => ({ value: String(i), label: o.label, group: o.group }))}
      onPick={(i) => {
        const next = options[Number(i)];
        if (next) onPick(atLevel(next.choice, choice.effort, forBot));
      }}
      onOpen={look}
      note={
        <>
          {engine === 'claude' && <RunCostLine rows={costs} engine="claude" model={choice.model === '' ? null : choice.model} />}
          {ready.every((e) => e === 'claude') && <p>{t('chatModelConnect')}</p>}
        </>
      }
      more={
        <>
          {levels.length > 0 && (
            <div role="group" aria-labelledby={`${id}-level`}>
              <div id={`${id}-level`} role="presentation" className="pick-group">
                {t('teamEffort')}
              </div>
              <div className="pick-levels" data-beside="">
                {[null, ...levels].map((level) => (
                  <button
                    key={level ?? ''}
                    type="button"
                    role="menuitemradio"
                    aria-checked={choice.effort === level}
                    tabIndex={-1}
                    className="pick-level"
                    onClick={() => {
                      if (choice.effort !== level) onPick({ ...choice, effort: level });
                    }}
                  >
                    {effortWords(level)}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div role="separator" className="plus-sep" />
          {engine !== null && (
            <button type="button" role="menuitemcheckbox" aria-checked={onTop} tabIndex={-1} className="row" onClick={() => void toggleTop({ ...choice, engine })}>
              {fillTemplate(t('chatModelKeep'), { model: modelWords(choice, forBot) })}
              {onTop && <LineIcon name="check" size={16} className="row-end pick-on" />}
            </button>
          )}
          <button type="button" role="menuitem" tabIndex={-1} className="row" onClick={() => setTyping(true)}>
            {t('chatModelType')}
          </button>
        </>
      }
      panel={
        typing
          ? {
              onBack: () => setTyping(false),
              show: (
                <OtherModel
                  engines={ready.length > 0 ? ready : ['claude']}
                  engine={engine ?? 'claude'}
                  onUse={(next) => {
                    setTyping(false);
                    onPick(atLevel(!forBot && next.engine === 'claude' ? { ...next, engine: null } : next, choice.effort, forBot));
                  }}
                />
              ),
            }
          : undefined
      }
    />
  );
}

/** In place of the menu while a team works in the chat, whose roles each have a model of their own: the way to that team. */
export function TeamModel({ onOpen }: { onOpen: () => void }) {
  const t = useT();
  return (
    <button type="button" className="chip pick-button" aria-haspopup="dialog" aria-label={`${t('chatModelLabel')}: ${t('chatModelInTeam')}`} title={t('chatModelTeam')} onClick={onOpen}>
      <span className="pick-words">{t('chatModelInTeam')}</span>
    </button>
  );
}

/** A model the menu does not list, by its exact name. */
function OtherModel({ engines, engine: now, onUse }: { engines: readonly BotEngineChoice[]; engine: BotEngineChoice; onUse: (choice: ModelChoice) => void }) {
  const t = useT();
  const id = useId();
  const offered = [...new Set([...(ENGINE_OWN_MODEL.includes(now) ? [] : [now]), ...engines.filter((e) => !ENGINE_OWN_MODEL.includes(e))])];
  const [engine, setEngine] = useState<BotEngineChoice>(offered[0] ?? 'claude');
  const [model, setModel] = useState('');
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => field.current?.focus(), []);
  const bad = !isModelName(model);
  const use = (e: FormEvent) => {
    e.preventDefault();
    // The composer around it is a form as well.
    e.stopPropagation();
    if (!bad && model.trim() !== '') onUse({ engine, model: model.trim(), effort: null });
  };
  return (
    <div role="group" aria-labelledby={`${id}-title`} className="pick-ask">
      <p id={`${id}-title`} className="pick-ask-title">
        {t('chatModelType')}
      </p>
      {offered.length > 1 && (
        <select className="field" aria-label={t('teamEngine')} value={engine} onChange={(e) => setEngine(e.target.value as BotEngineChoice)}>
          {offered.map((e) => (
            <option key={e} value={e}>
              {engineName(e)}
            </option>
          ))}
        </select>
      )}
      <input
        ref={field}
        className="field"
        autoComplete="off"
        spellCheck={false}
        aria-label={t('chatModelName')}
        aria-invalid={bad || undefined}
        aria-describedby={`${id}-hint`}
        value={model}
        onChange={(e) => setModel(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) use(e);
        }}
      />
      <p id={`${id}-hint`} className={bad ? 'field-error' : 'field-hint'}>
        {t(bad ? 'teamProblemModel' : 'chatModelNameHint')}
      </p>
      <div className="pick-ask-answers">
        <button type="button" className="btn btn-small" disabled={bad || model.trim() === ''} onClick={use}>
          {t('chatModelUse')}
        </button>
      </div>
    </div>
  );
}
