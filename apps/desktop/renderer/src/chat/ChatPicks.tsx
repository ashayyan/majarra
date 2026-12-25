import { use, useRef } from 'react';
import { CHAT_MODES, type ChatMode } from '../bridge';
import { GodDoorContext } from '../godmode/door';
import { useT, type MessageKey } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import type { ModelChoice } from './modelChoice';
import { PickMenu, type PickHandle } from './PickMenu';

/**
 * What the composer picks for a chat (owner, 2026-12-11): when it asks before acting, and what it runs
 * on. A bot's chat may keep the bot's own of both ("As the bot is set"). A room has no picks: its
 * members keep their own.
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
  readonly choice: ModelChoice;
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
  return { mode: forBot ? null : 'ask_risky', choice: { engine: null, model: '', effort: null } };
}

/** thread.create takes a plain chat's model and nothing more; any other pick is set on the new chat before its first run. */
export const needsSetting = ({ engine, model, effort }: ModelChoice, forBot: boolean): boolean => engine !== null || effort !== null || (forBot && model !== '');

/**
 * What thread.create gets from the picks. A plain chat that keeps Ask for risky steps sends no
 * mode: that is already a plain chat's level, so the chat stays as it always was.
 */
export function picksPayload(value: ChatPicksValue, forBot: boolean): { mode?: ChatMode; model?: string } {
  const keepsDefault = !forBot && value.mode === 'ask_risky';
  return {
    ...(value.mode !== null && !keepsDefault && { mode: value.mode }),
    ...(value.choice.model !== '' && !needsSetting(value.choice, forBot) && { model: value.choice.model }),
  };
}

/** When this chat asks before it acts, in the composer's row. Full access warns first and needs a second press; God mode is a form of its own. */
export function AskPick({ mode, forBot, god, onPick }: { mode: ChatMode | null; forBot: boolean; /** God mode is on here: nothing is asked by the pick below it. */ god: boolean; onPick: (mode: ChatMode | null) => void }) {
  const t = useT();
  const openGod = use(GodDoorContext);
  const menu = useRef<PickHandle>(null);
  const word = (m: ChatMode | null) => t(m === null ? 'chatModeBot' : MODE_KEYS[m]);
  const modes: readonly (ChatMode | null)[] = forBot ? [null, ...CHAT_MODES] : CHAT_MODES;
  return (
    <PickMenu
      ref={menu}
      name={t('chatModeLabel')}
      icon="shield"
      current={god ? t('logKindGod') : word(mode)}
      value={god ? undefined : mode}
      options={modes.map((m) => ({ value: m, label: word(m) }))}
      onPick={onPick}
      more={
        openGod && (
          <>
            <div role="separator" className="plus-sep" />
            <button
              type="button"
              {...(god ? { role: 'menuitemradio', 'aria-checked': true } : { role: 'menuitem' })}
              tabIndex={-1}
              className="row"
              onClick={() => {
                menu.current?.close();
                openGod();
              }}
            >
              {t('godOpen')}
              {god && <LineIcon name="check" size={16} className="row-end pick-on" />}
            </button>
          </>
        )
      }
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
