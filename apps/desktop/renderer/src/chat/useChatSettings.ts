import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { CHAT_MODES, type ChatMode, type MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { APP_LANG, useT } from '../i18n';
import { setThreadMode, setThreadModel } from './api';
import type { ChatNote } from './ChatLog';
import { CHAT_MODELS, initialPicks, MODE_KEYS, MODEL_KEYS, type ChatPicksValue } from './ChatPicks';
import { AS_SET, atLevel, choiceWords, effortWords, engineOf, isEngine, levelsOf, matchOne, refusedWords, sameModel, typedChoice, type ModelChoice } from './modelChoice';
import { matchMode, readSlash, type SlashCommand } from './slash';
import type { ChatRun } from './useChatRun';

const LIST = new Intl.ListFormat(APP_LANG, { type: 'conjunction', style: 'long' });

export interface ChatSettings {
  /** A new chat's own mode and model (owner, 2026-12-11), sent once with thread.create. */
  picks: ChatPicksValue;
  /** What is in force; null is the bot's level. A plain chat that never picked asks for risky steps. */
  mode: ChatMode | null;
  /** What the chat runs on. */
  choice: ModelChoice;
  pickMode: (mode: ChatMode | null) => void;
  pickModel: (next: ModelChoice) => void;
  /** /model and /effort: `typed` goes back in the box when main refuses. */
  typedModel: (next: ModelChoice, typed: string) => Promise<void>;
  /** Main did not take what was picked before the first message: the chat stays as main has it, and the line says why. */
  refused: (code: string) => void;
  /** The lines these changes wrote in the chat. */
  notes: readonly ChatNote[];
  /** What the last command answered, under the box. */
  note: string | null;
  setNote: (note: string | null) => void;
}

interface SettingsInput {
  bridge: MajarraBridge | null;
  chat: ChatRun;
  /** The chat is a bot's, saved or not: its model and mode are the bot's unless one is picked. */
  botChat: boolean;
  setDraft: (change: (now: string) => string) => void;
  boxRef: RefObject<HTMLTextAreaElement | null>;
  toEnd: () => void;
  /** Another model was picked, and main took it. */
  onModel: () => void;
}

/** The chat's mode and model: picked before the first message, changed on main after it. */
export function useChatSettings({ bridge, chat, botChat, setDraft, boxRef, toEnd, onModel }: SettingsInput): ChatSettings {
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
  const choice = useMemo(
    (): ModelChoice => (id ? { engine: isEngine(info?.engine) ? info.engine : null, model: info?.model ?? '', effort: info?.effort ?? null } : picks.choice),
    [id, info, picks.choice],
  );
  const mode = id ? ((info ? info.mode : null) ?? (botChat ? null : 'ask_risky')) : picks.mode;
  const write = (text: string) => {
    setNotes((now) => [...now, { id: crypto.randomUUID(), threadId: id, after: lastMessageId.current, text }]);
    toEnd();
  };
  const blank = { model: '', mode: null };

  const changeModel = async (next: ModelChoice): Promise<boolean> => {
    if (!bridge || !id) return false;
    setNote(null);
    const r = await setThreadModel(bridge, id, next, choice);
    if (!isOpen(id)) return true;
    if (!r.ok) {
      setNote(refusedWords(r.code, next, choice, botChat));
      return false;
    }
    setInfo((now) => ({ ...(now ?? blank), engine: r.choice.engine ?? undefined, model: r.choice.model, effort: r.choice.effort ?? undefined }));
    write(fillTemplate(t('chatModelChanged'), { model: choiceWords(r.choice, botChat) }));
    onModel();
    return true;
  };

  return {
    picks,
    mode,
    choice,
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
      if (!id) {
        setPicks((now) => ({ ...now, choice: next }));
        return onModel();
      }
      if (!sameModel(next, choice, botChat) || next.effort !== choice.effort) void changeModel(next);
    },
    typedModel: async (next, typed) => {
      setDraft(() => '');
      boxRef.current?.focus();
      if (!id) {
        setPicks((now) => ({ ...now, choice: next }));
        setNote(fillTemplate(t('slashModelPicked'), { model: choiceWords(next, botChat) }));
        return;
      }
      if (!(await changeModel(next))) setDraft((now) => (now === '' ? typed : now));
    },
    refused: (code) => {
      setNote(refusedWords(code, picks.choice, AS_SET, botChat));
      setPicks((now) => ({ ...now, choice: AS_SET }));
    },
    notes,
    note,
    setNote,
  };
}

interface SlashInput {
  settings: ChatSettings;
  room: boolean;
  /** A team works in the chat, and each of its roles has its own model. */
  team: boolean;
  botChat: boolean;
  saved: boolean;
  /** The commands this chat offers: one whose screen is not here is left out. */
  commands: readonly SlashCommand[];
  skillNames: ReadonlySet<string>;
  setDraft: (change: (now: string) => string) => void;
  /** What a command that opens something else does, with the words after it. */
  run: Record<'plan' | 'side' | 'compact' | 'new' | 'attach' | 'skills' | 'help', (words: string) => void>;
}

/**
 * P8-F2, composer audit: a slash command in the box is handled here and never sent. The function
 * says true when the words were one.
 */
export function useSlashCommands({ settings, room, team, botChat, saved, commands, skillNames, setDraft, run }: SlashInput): (text: string) => boolean {
  const t = useT();
  const { setNote, choice } = settings;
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
    if (room) return setNote(t('slashModelRoom'));
    if (team) return setNote(t('chatModelTeam'));
    if (arg === '') return setNote(t('slashModelChoose'));
    const next = typedChoice(arg, choice, botChat);
    if (next !== null) return void settings.typedModel(atLevel(next, choice.effort, botChat), text);
    // The person's own words, isolated so they cannot reorder the sentence around them.
    setNote(fillTemplate(t('slashModelUnknown'), { name: isolated(arg.slice(0, 60)), models: LIST.format(CHAT_MODELS.map((m) => t(MODEL_KEYS[m]))) }));
  };

  /** /effort: how long it thinks, where its engine can be told. */
  const runEffort = (arg: string, text: string) => {
    if (room) return setNote(t('slashEffortRoom'));
    if (team) return setNote(t('chatModelTeam'));
    const levels = levelsOf(choice, botChat);
    if (levels.length === 0) return setNote(t(engineOf(choice, botChat) === null ? 'slashEffortBot' : 'teamEffortNone'));
    const all = [null, ...levels];
    const words = LIST.format(all.map(effortWords));
    if (arg === '') return setNote(fillTemplate(t('slashEffortChoose'), { levels: words }));
    const found = matchOne(arg, all.map((level) => ({ level })), ({ level }) => [effortWords(level)]);
    if (found === null) return setNote(fillTemplate(t('slashEffortUnknown'), { name: isolated(arg.slice(0, 60)), levels: words }));
    void settings.typedModel({ ...choice, effort: found.level }, text);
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
    else if (slash.command === 'effort') runEffort(slash.arg, text);
    else {
      setDraft(() => '');
      setNote(null);
      run[slash.command](slash.arg);
    }
    return true;
  };
}
