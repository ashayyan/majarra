import { CHAT_MODES, type ChatMode } from '../bridge';
import { useT, type MessageKey } from '../i18n';
import type { UsageEngineView } from '../usage/api';
import { RunCostLine } from '../usage/RunCostLine';
import { PickMenu } from './PickMenu';

/**
 * What the composer picks for a chat (owner, 2026-12-11): when it asks before acting, and for a plain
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

/** When this chat asks before it acts, in the composer's row. Full access warns first and needs a second press. */
export function AskPick({ mode, forBot, onPick }: { mode: ChatMode | null; forBot: boolean; onPick: (mode: ChatMode | null) => void }) {
  const t = useT();
  const word = (m: ChatMode | null) => t(m === null ? 'chatModeBot' : MODE_KEYS[m]);
  const modes: readonly (ChatMode | null)[] = forBot ? [null, ...CHAT_MODES] : CHAT_MODES;
  return (
    <PickMenu
      name={t('chatModeLabel')}
      icon="shield"
      current={word(mode)}
      value={mode}
      options={modes.map((m) => ({ value: m, label: word(m) }))}
      onPick={onPick}
      note={mode === 'full_access' ? <p className="field-hint">{t('chatModeFullHint')}</p> : undefined}
      ask={{
        value: 'full_access',
        title: t('chatModeFullWarning'),
        body: t('chatModeFullWarningBody'),
        yes: t('chatModeFullConfirm'),
        no: t('chatModeFullCancel'),
      }}
    />
  );
}

/** A plain chat's model, in the composer's row, with what a run on it lately cost where runs have a price. */
export function ModelPick({
  model,
  current,
  costs,
  onPick,
}: {
  /** One of the models offered; undefined when the chat runs on another. */
  model: ChatModel | undefined;
  /** What the chip says. */
  current: string;
  /** P3-F1: runs and cost per engine and model lately; a plain chat runs on Claude Code. */
  costs?: readonly UsageEngineView[] | null | undefined;
  onPick: (model: ChatModel) => void;
}) {
  const t = useT();
  return (
    <PickMenu
      name={t('chatModelLabel')}
      align="end"
      current={current}
      value={model}
      options={CHAT_MODELS.map((m) => ({ value: m, label: t(MODEL_KEYS[m]) }))}
      onPick={onPick}
      note={<RunCostLine rows={costs} engine="claude" model={model ? model : null} />}
    />
  );
}
