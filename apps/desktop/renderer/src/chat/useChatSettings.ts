import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { CHAT_MODES, type ChatMode, type MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { APP_LANG, useT } from '../i18n';
import { setThreadMode, setThreadModel } from './api';
import type { ChatNote } from './ChatLog';
import { CHAT_MODELS, initialPicks, MODE_KEYS, MODEL_KEYS, type ChatModel, type ChatPicksValue } from './ChatPicks';
import { matchMode, matchModel, readSlash, type SlashCommand } from './slash';
import type { ChatRun } from './useChatRun';

const LIST = new Intl.ListFormat(APP_LANG, { type: 'conjunction', style: 'long' });

export interface ChatSettings {
  /** A new chat's own mode and model (owner, 2026-12-11), sent once with thread.create. */
  picks: ChatPicksValue;
  /** What is in force; null is the bot's level. A plain chat that never picked asks for risky steps. */
  mode: ChatMode | null;
  /** The chat's model as main names it; '' is the default. */
  model: string;
  /** The same, when it is one of the models offered. */
  modelPick: ChatModel | undefined;
  modelName: string;
  pickMode: (mode: ChatMode | null) => void;
  pickModel: (model: ChatModel) => void;
  /** /model: `typed` goes back in the box when main refuses. */
  typedModel: (model: ChatModel, typed: string) => Promise<void>;
  /** The lines these changes wrote in the chat. */
  notes: readonly ChatNote[];
  /** What the last command answered, under the box. */
  note: string | null;
  setNote: (note: string | null) => void;
}

interface SettingsInput {
  bridge: MajarraBridge | null;
  chat: ChatRun;
  /** The chat is a bot's, saved or not: its model is the bot's, and so is its mode unless one is picked. */
  botChat: boolean;
  setDraft: (change: (now: string) => string) => void;
  boxRef: RefObject<HTMLTextAreaElement | null>;
  toEnd: () => void;
}

/** The chat's mode and model: picked before the first message, changed on main after it. */
export function useChatSettings({ bridge, chat, botChat, setDraft, boxRef, toEnd }: SettingsInput): ChatSettings {
  const t = useT();
  const { state, info, setInfo, isOpen } = chat;
  const [picks, setPicks] = useState(() => initialPicks(botChat));
  const [notes, setNotes] = useState<readonly ChatNote[]>([]);
  const [note, setNote] = useState<string | null>(null);
  /** The last message on screen, which a line goes after. */
  const lastMessageId = useRef<string | null>(null);
  useLayoutEffect(() => {
    lastMessageId.current = state.messages.at(-1)?.id ?? null;
  });

  const id = state.threadId;
  const model = id ? (info?.model ?? '') : picks.model;
  const mode = id ? ((info ? info.mode : null) ?? (botChat ? null : 'ask_risky')) : picks.mode;
  const modelPick = (CHAT_MODELS as readonly string[]).includes(model) ? (model as ChatModel) : undefined;
  const write = (text: string) => {
    setNotes((now) => [...now, { id: crypto.randomUUID(), threadId: id, after: lastMessageId.current, text }]);
    toEnd();
  };
  const blank = { model: '', mode: null };

  const changeModel = async (next: ChatModel): Promise<boolean> => {
    if (!bridge || !id) return false;
    setNote(null);
    const r = await setThreadModel(bridge, id, next === '' ? null : next);
    if (!isOpen(id)) return true;
    if (!r.ok) {
      setNote(t('slashModelFailed'));
      return false;
    }
    setInfo((now) => ({ ...(now ?? blank), model: r.model ?? '' }));
    write(fillTemplate(t('chatModelChanged'), { model: t(MODEL_KEYS[next]) }));
    return true;
  };

  return {
    picks,
    mode,
    model,
    modelPick,
    modelName: modelPick === undefined ? model : t(MODEL_KEYS[modelPick]),
    pickMode: (next) => {
      if (!id) return setPicks((now) => ({ ...now, mode: next ?? (botChat ? null : 'ask_risky') }));
      if (!bridge || next === mode) return;
      setNote(null);
      void setThreadMode(bridge, id, next).then((r) => {
        if (!isOpen(id)) return;
        if (!r.ok) return setNote(t('chatModeFailed'));
        setInfo((now) => ({ ...(now ?? blank), mode: r.mode }));
        write(fillTemplate(t('chatModeChanged'), { mode: t(r.mode === null ? 'chatModeBot' : MODE_KEYS[r.mode]) }));
      });
    },
    pickModel: (next) => {
      if (!id) return setPicks((now) => ({ ...now, model: next }));
      if (next !== modelPick) void changeModel(next);
    },
    typedModel: async (next, typed) => {
      setDraft(() => '');
      boxRef.current?.focus();
      if (!id) {
        setPicks((now) => ({ ...now, model: next }));
        setNote(fillTemplate(t('slashModelPicked'), { model: t(MODEL_KEYS[next]) }));
        return;
      }
      if (!(await changeModel(next))) setDraft((now) => (now === '' ? typed : now));
    },
    notes,
    note,
    setNote,
  };
}

interface SlashInput {
  settings: ChatSettings;
  room: boolean;
  botChat: boolean;
  saved: boolean;
  /** The commands this chat offers: one whose screen is not here is left out. */
  commands: readonly SlashCommand[];
  skillNames: ReadonlySet<string>;
  setDraft: (change: (now: string) => string) => void;
  /** What a command that opens something else does. */
  run: Record<'new' | 'attach' | 'skills' | 'help', () => void>;
}

/**
 * P8-F2, composer audit: a slash command in the box is handled here and never sent. The function
 * says true when the words were one.
 */
export function useSlashCommands({ settings, room, botChat, saved, commands, skillNames, setDraft, run }: SlashInput): (text: string) => boolean {
  const t = useT();
  const { setNote } = settings;
  const isolated = (words: string) => `\u2068${words}\u2069`;

  /** /mode. Full access only turns on from the chip, after its warning. */
  const runMode = (arg: string) => {
    const modes = LIST.format(CHAT_MODES.map((m) => t(MODE_KEYS[m])));
    if (room) return setNote(t('slashModeRoom'));
    if (arg === '') return setNote(fillTemplate(t('slashModeChoose'), { modes }));
    const mode = matchMode(arg);
    if (mode === null) return setNote(fillTemplate(t('slashModeUnknown'), { name: isolated(arg.slice(0, 60)), modes }));
    if (mode === 'full_access') return setNote(t('slashModeFull'));
    setDraft(() => '');
    setNote(saved ? null : fillTemplate(t('slashModePicked'), { mode: t(MODE_KEYS[mode]) }));
    settings.pickMode(mode);
  };

  /** /model. Alone, the picker is open under the box and Enter does nothing more. */
  const runModel = (arg: string, text: string) => {
    if (room || botChat) return setNote(t(room ? 'slashModelRoom' : 'slashModelBot'));
    if (arg === '') return setNote(t('slashModelChoose'));
    const model = matchModel(arg, (m) => [t(MODEL_KEYS[m])]);
    if (model !== null) return void settings.typedModel(model, text);
    // The person's own words, isolated so they cannot reorder the sentence around them.
    setNote(fillTemplate(t('slashModelUnknown'), { name: isolated(arg.slice(0, 60)), models: LIST.format(CHAT_MODELS.map((m) => t(MODEL_KEYS[m]))) }));
  };

  return (text) => {
    const slash = readSlash(text);
    if (!slash) return false;
    if (slash.command === null) {
      // "Use in this chat": `/name …` naming one of the person's skills is a message; main turns it into the skill.
      if (skillNames.has(slash.typed)) return false;
      setNote(fillTemplate(t('slashUnknown'), { name: isolated(`/${slash.typed.slice(0, 40)}`) }));
    } else if (!commands.some((c) => c.name === slash.command)) {
      setNote(fillTemplate(t('slashNotHere'), { name: `/${slash.command}` }));
    } else if (slash.command === 'mode') runMode(slash.arg);
    else if (slash.command === 'model') runModel(slash.arg, text);
    else {
      setDraft(() => '');
      setNote(null);
      run[slash.command]();
    }
    return true;
  };
}
