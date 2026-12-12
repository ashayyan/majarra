import { useId } from 'react';
import { useT } from '../i18n';
import type { UsageEngineView } from '../usage/api';
import { RunCostLine } from '../usage/RunCostLine';
import { CHAT_MODELS, MODEL_KEYS, type ChatModel } from './ChatPicks';

/**
 * P8-F2: the inline picker `/model` opens in the composer. One button per model a plain chat's
 * engine (Claude Code) offers, the chat's current one pressed, each with what a run on it really
 * cost lately (P3-F1). A press sets the chat's model for its next messages; nothing is sent.
 */
export function ModelSlash({
  current,
  costs,
  onPick,
}: {
  /** The chat's model now: '' is the default; one not listed here presses no button. */
  current: string;
  costs: readonly UsageEngineView[] | null | undefined;
  onPick: (model: ChatModel) => void;
}) {
  const t = useT();
  const id = useId();
  return (
    <div className="model-slash" role="group" aria-labelledby={`${id}-h`} data-testid="model-slash">
      <p id={`${id}-h`} className="small model-slash-title">
        {t('slashModelTitle')}
      </p>
      <ul className="model-slash-list">
        {CHAT_MODELS.map((m) => (
          <li key={m === '' ? 'default' : m}>
            <button
              type="button"
              className="btn btn-ghost model-slash-option"
              aria-pressed={m === current}
              aria-describedby={`${id}-${m || 'default'}`}
              onClick={() => onPick(m)}
            >
              {t(MODEL_KEYS[m])}
            </button>
            <RunCostLine id={`${id}-${m || 'default'}`} rows={costs} engine="claude" model={m === '' ? null : m} />
          </li>
        ))}
      </ul>
      <p className="muted small">{t('slashModelHint')}</p>
    </div>
  );
}
