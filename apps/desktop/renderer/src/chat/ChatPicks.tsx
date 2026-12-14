import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { CHAT_MODES, type ChatMode } from '../bridge';
import { useT, type MessageKey } from '../i18n';
import type { UsageEngineView } from '../usage/api';
import { RunCostLine } from '../usage/RunCostLine';

/**
 * What a new chat picks before its first prompt (owner, 2026-12-11): its mode, and for a plain
 * chat its model. A bot's chat may keep the bot's own level ("As the bot is set") and always keeps
 * the bot's model, which the bot editor sets. A room has no picks: its members keep their own.
 *
 * These are the permission presets of P7-F2 (ROADMAP R2): Ask for risky steps is Supervised, the
 * default; Full access is the opt-in Full, which only turns on after a warning and a second press.
 */

/** Claude Code's own model names, which always point at the newest of each. Empty: the default. */
export const CHAT_MODELS = Object.freeze(['', 'opus', 'sonnet', 'haiku'] as const);
export type ChatModel = (typeof CHAT_MODELS)[number];

export interface ChatPicksValue {
  /** null: the bot's own level (bot chats only). */
  readonly mode: ChatMode | null;
  readonly model: ChatModel;
}

export const MODE_KEYS: Record<ChatMode, MessageKey> = {
  ask_always: 'chatModeAskAlways',
  ask_risky: 'chatModeAskRisky',
  full_access: 'chatModeFull',
};

export const MODEL_KEYS: Record<ChatModel, MessageKey> = {
  '': 'chatModelDefault',
  opus: 'chatModelOpus',
  sonnet: 'chatModelSonnet',
  haiku: 'chatModelHaiku',
};

/** A plain chat starts asking for risky steps, as before; a bot's chat starts as its bot is set. */
export function initialPicks(forBot: boolean): ChatPicksValue {
  return { mode: forBot ? null : 'ask_risky', model: '' };
}

/**
 * What thread.create gets from the picks. A plain chat that keeps Ask for risky steps sends no
 * mode: that is already a plain chat's level, so the chat stays as it always was.
 */
export function picksPayload(value: ChatPicksValue, forBot: boolean): { mode?: ChatMode; model?: string } {
  const keepsDefault = !forBot && value.mode === 'ask_risky';
  return {
    ...(value.mode !== null && !keepsDefault && { mode: value.mode }),
    ...(!forBot && value.model !== '' && { model: value.model }),
  };
}

export function ChatPicks({
  value,
  onChange,
  forBot,
  costs,
}: {
  value: ChatPicksValue;
  onChange: (next: ChatPicksValue) => void;
  forBot: boolean;
  /** P3-F1: runs and cost per engine and model lately; a plain chat runs on Claude Code. */
  costs?: readonly UsageEngineView[] | null | undefined;
}) {
  const t = useT();
  const modeId = useId();
  const modelId = useId();
  const hintId = useId();
  const costId = useId();
  const warnId = useId();
  // P7-F2: Full access waits here for the second press; the mode in force does not change until then.
  const [confirmingFull, setConfirmingFull] = useState(false);
  const modeSelect = useRef<HTMLSelectElement>(null);
  const confirmButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (confirmingFull) confirmButton.current?.focus();
  }, [confirmingFull]);
  const stepBack = () => {
    setConfirmingFull(false);
    modeSelect.current?.focus();
  };
  const onWarningKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Escape' || e.nativeEvent.isComposing) return;
    e.preventDefault();
    e.stopPropagation();
    stepBack();
  };
  return (
    <div className="chat-picks">
      <div className="chat-pick">
        <label htmlFor={modeId} className="muted small">
          {t('chatModeLabel')}
        </label>
        <select
          id={modeId}
          ref={modeSelect}
          className="bot-input chat-pick-select"
          value={value.mode ?? ''}
          aria-describedby={value.mode === 'full_access' ? hintId : undefined}
          onChange={(e) => {
            const v = e.target.value;
            const mode = (CHAT_MODES as readonly string[]).includes(v) ? (v as ChatMode) : null;
            if (mode === 'full_access' && value.mode !== 'full_access') {
              setConfirmingFull(true);
              return;
            }
            setConfirmingFull(false);
            onChange({ ...value, mode: forBot ? mode : (mode ?? 'ask_risky') });
          }}
        >
          {forBot && <option value="">{t('chatModeBot')}</option>}
          {CHAT_MODES.map((m) => (
            <option key={m} value={m}>
              {t(MODE_KEYS[m])}
            </option>
          ))}
        </select>
      </div>
      {!forBot && (
        <div className="chat-pick">
          <label htmlFor={modelId} className="muted small">
            {t('chatModelLabel')}
          </label>
          <select
            id={modelId}
            className="bot-input chat-pick-select"
            value={value.model}
            aria-describedby={costs ? costId : undefined}
            onChange={(e) => {
              const v = e.target.value;
              onChange({ ...value, model: (CHAT_MODELS as readonly string[]).includes(v) ? (v as ChatModel) : '' });
            }}
          >
            {CHAT_MODELS.map((m) => (
              <option key={m} value={m}>
                {t(MODEL_KEYS[m])}
              </option>
            ))}
          </select>
          <RunCostLine id={costId} rows={costs} engine="claude" model={value.model === '' ? null : value.model} />
        </div>
      )}
      {value.mode === 'full_access' && (
        <p id={hintId} className="muted small chat-pick-hint">
          {t('chatModeFullHint')}
        </p>
      )}
      {confirmingFull && (
        <div className="fact-forget chat-pick-warning" role="group" aria-labelledby={warnId} onKeyDown={onWarningKey}>
          <p id={warnId} className="fact-forget-title">
            {t('chatModeFullWarning')}
          </p>
          <p className="fact-forget-body">{t('chatModeFullWarningBody')}</p>
          <div className="fact-actions">
            <button type="button" className="btn btn-ghost btn-small" onClick={stepBack}>
              {t('chatModeFullCancel')}
            </button>
            <button
              type="button"
              ref={confirmButton}
              className="btn btn-ember btn-small"
              onClick={() => {
                setConfirmingFull(false);
                onChange({ ...value, mode: 'full_access' });
                modeSelect.current?.focus();
              }}
            >
              {t('chatModeFullConfirm')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
