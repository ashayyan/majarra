import { useEffect, useId } from 'react';
import type { MajarraBridge } from '../bridge';
import { useT } from '../i18n';
import type { UsageEngineView } from '../usage/api';
import { RunCostLine } from '../usage/RunCostLine';
import { atLevel, engineOf, sameModel, type ModelChoice } from './modelChoice';
import { useModelOptions } from './useModelOptions';

interface ModelSlashProps {
  bridge: MajarraBridge;
  botId: string | null;
  choice: ModelChoice;
  costs: readonly UsageEngineView[] | null | undefined;
  onPick: (next: ModelChoice) => void;
}

/**
 * P8-F2: the inline picker `/model` opens in the composer. One button per model this chat can run on,
 * the current one pressed, each of Claude's with what a run on it really cost lately (P3-F1). A press
 * sets it for the next messages; nothing is sent.
 */
export function ModelSlash({ bridge, botId, choice, costs, onPick }: ModelSlashProps) {
  const t = useT();
  const id = useId();
  const forBot = botId !== null;
  const { options, look } = useModelOptions(bridge, botId, choice);
  useEffect(look, [look]);
  return (
    <div className="model-slash" role="group" aria-labelledby={`${id}-h`} data-testid="model-slash">
      <p id={`${id}-h`} className="small model-slash-title">
        {t('slashModelTitle')}
      </p>
      <ul className="model-slash-list">
        {options.map((o, i) => (
          <li key={`${o.choice.engine ?? ''}:${o.choice.model}`}>
            <button
              type="button"
              className="btn model-slash-option"
              aria-pressed={sameModel(o.choice, choice, forBot)}
              aria-describedby={`${id}-${String(i)}`}
              onClick={() => onPick(atLevel(o.choice, choice.effort, forBot))}
            >
              {o.label}
            </button>
            {engineOf(o.choice, forBot) === 'claude' && (
              <RunCostLine id={`${id}-${String(i)}`} rows={costs} engine="claude" model={o.choice.model === '' ? null : o.choice.model} />
            )}
          </li>
        ))}
      </ul>
      <p className="muted small">{t('slashModelHint')}</p>
    </div>
  );
}
