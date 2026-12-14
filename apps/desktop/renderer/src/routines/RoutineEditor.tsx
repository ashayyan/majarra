import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal, flushSync } from 'react-dom';
import {
  EVENT_NAME,
  EVENT_SOURCES,
  ROUTINE_CAP_MAX_USD,
  ROUTINE_NAME_MAX,
  ROUTINE_PROMPT_MAX,
  SCHEDULE_TEXT_MAX,
  type BotSummary,
  type EventSource,
  type MajarraBridge,
  type RoomSummary,
  type RoutineOptions,
  type RoutineSchedule,
  type RoutineSummary,
  type WorkWeek,
} from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useLocale, useT, type Locale, type MessageKey } from '../i18n';
import { SHORTCUTS } from '../keymap/keymap';
import { Keys } from '../palette/CommandPalette';
import { Constellation, Moon, Orbit, PixelIcon, Planet, Starfield, Suhail, useReducedMotion } from '../sprites';
import type { Token } from '../sprites/art';
import { SuhailNote } from '../states/SuhailNote';
import { BotTitle } from '../bots/BotTitle';
import { parseBudget } from '../bots/draft';
import { createRoutine, deleteRoutine, parseSchedule, previewSchedule, runRoutineNow, updateRoutine, type ParsedSchedule } from './api';
import { RoutineForecastLine } from './RoutineForecastLine';
import { EVENT_SOURCE_TEXT, formatWhen, isTimeZone, parseMinutes, systemTimeZone, timeZoneChoices } from './schedule';

/** C0/C1 controls and bidi embedding, override and isolate marks, as main refuses them (routine.ts). */
// eslint-disable-next-line no-control-regex
const UNSAFE_NAME_CHARS = /[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/;

const TABBABLE = 'button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]';

/** How long the sentence, a cron or an interval rests before main reads it (ms). */
export const PARSE_DEBOUNCE_MS = 400;

/** An event name to show as the example (a name, not words to translate). */
const EVENT_EXAMPLE = 'deploy-done';

/** How the schedule is written: one sentence (main reads it), or directly in Advanced. */
export type ScheduleMode = 'sentence' | 'cron' | 'interval' | 'event';


export interface RoutineDraft {
  name: string;
  /** 'bot:<id>' or 'room:<id>'; null until picked. */
  target: string | null;
  prompt: string;
  mode: ScheduleMode;
  sentence: string;
  cron: string;
  minutes: string;
  /** P12-S6: the event that starts the routine, in event mode. */
  eventSource: EventSource;
  eventName: string;
  timezone: string;
  workWeek: WorkWeek;
  catchUp: NonNullable<RoutineOptions['catchUp']>;
  threadMode: NonNullable<RoutineOptions['threadMode']>;
  enabled: boolean;
  notify: boolean;
  noCap: boolean;
  cap: string;
}

/**
 * What main is asked about the schedule (main is the only judge of one): the sentence to read, or a
 * schedule set directly in Advanced, or the stored one, to preview. Both answer the schedule, its
 * echo in both languages and its next times.
 */
export type ScheduleAsk =
  | { kind: 'sentence'; text: string; timezone: string; workWeek: WorkWeek }
  | { kind: 'preview'; schedule: RoutineSchedule; timezone: string };

/** What main said about the current ask; `key` names the ask (scheduleAskKey). */
export type ParseState =
  | { status: 'idle' }
  | { status: 'pending'; key: string }
  | { status: 'ok'; key: string; parsed: ParsedSchedule }
  | { status: 'error'; key: string; code: string };

/** The ask for the draft, or null when there is nothing to ask (no sentence and no stored schedule, a blank cron, a bad number). */
export function scheduleAskOf(draft: RoutineDraft, stored: RoutineSchedule | null): ScheduleAsk | null {
  const { timezone } = draft;
  if (draft.mode === 'cron') {
    const expr = draft.cron.trim().replace(/\s+/g, ' ');
    return expr === '' ? null : { kind: 'preview', schedule: { kind: 'cron', expr }, timezone };
  }
  if (draft.mode === 'interval') {
    const minutes = parseMinutes(draft.minutes);
    return minutes === null ? null : { kind: 'preview', schedule: { kind: 'interval', minutes }, timezone };
  }
  if (draft.mode === 'event') {
    const name = draft.eventName.trim().toLowerCase();
    return EVENT_NAME.test(name) ? { kind: 'preview', schedule: { kind: 'event', source: draft.eventSource, name }, timezone } : null;
  }
  const text = draft.sentence.trim();
  if (text !== '') return { kind: 'sentence', text, timezone, workWeek: draft.workWeek };
  return stored ? { kind: 'preview', schedule: stored, timezone } : null;
}

export const scheduleAskKey = (ask: ScheduleAsk | null): string => (ask ? JSON.stringify(ask) : '');

export type RoutineProblem =
  | 'nameBlank'
  | 'nameUnsafe'
  | 'noTarget'
  | 'promptBlank'
  | 'scheduleMissing'
  | 'scheduleNotUnderstood'
  | 'scheduleOutOfRange'
  | 'cronInvalid'
  | 'minutesInvalid'
  | 'eventInvalid'
  | 'capInvalid';

const PROBLEM_TEXT: Readonly<Record<RoutineProblem, MessageKey>> = {
  nameBlank: 'routineNameBlank',
  nameUnsafe: 'routineNameUnsafe',
  noTarget: 'routineNoTarget',
  promptBlank: 'routinePromptBlank',
  scheduleMissing: 'routineScheduleMissing',
  scheduleNotUnderstood: 'routineScheduleNotUnderstood',
  scheduleOutOfRange: 'routineScheduleOutOfRange',
  cronInvalid: 'routineCronInvalid',
  minutesInvalid: 'routineMinutesInvalid',
  eventInvalid: 'routineEventInvalid',
  capInvalid: 'routineCapInvalid',
};

/** Sentences main reads, offered when one was not understood (and as the field's examples). */
export const SCHEDULE_EXAMPLES: Readonly<Record<Locale, readonly string[]>> = {
  ar: ['كل يوم الساعة 9 صباحًا', 'كل يوم عمل الساعة 7 مساءً', 'كل ساعتين'],
  en: ['every day at 9am', 'every weekday at 7pm', 'every 2 hours'],
};

const targetOf = (r: RoutineSummary | null): string | null =>
  r?.botId ? `bot:${r.botId}` : r?.roomId ? `room:${r.roomId}` : null;

/** The draft for a stored routine, or a new one (enabled, catch up once, same thread, no cap). */
export function routineDraftFor(routine: RoutineSummary | null, timezone = systemTimeZone()): RoutineDraft {
  const s = routine?.schedule;
  return {
    name: routine?.name ?? '',
    target: targetOf(routine),
    prompt: routine?.prompt ?? '',
    mode: s?.kind === 'event' ? 'event' : 'sentence',
    sentence: '',
    cron: s?.kind === 'cron' ? s.expr : '',
    minutes: s?.kind === 'interval' ? String(s.minutes) : '',
    eventSource: s?.kind === 'event' ? s.source : 'webhook',
    eventName: s?.kind === 'event' ? s.name : '',
    timezone: routine?.timezone ?? timezone,
    workWeek: 'sun_thu',
    catchUp: routine?.catchUp ?? 'run_once',
    threadMode: routine?.threadMode ?? 'same',
    enabled: routine?.enabled ?? true,
    notify: routine?.notify ?? true,
    noCap: (routine?.capDaily ?? null) === null,
    cap: routine?.capDaily == null ? '' : String(routine.capDaily),
  };
}

/** The draft's daily cap: null for no cap, undefined when the typed amount is not 0 to 1000. */
export function routineCapOf(draft: RoutineDraft): number | null | undefined {
  if (draft.noCap) return null;
  const n = parseBudget(draft.cap);
  return n !== null && n <= ROUTINE_CAP_MAX_USD ? n : undefined;
}

/**
 * The schedule the draft would save, or the problem with it. In sentence mode an empty sentence
 * keeps a stored routine's schedule. Anything else counts once main has answered that exact ask:
 * a sentence it read, or a cron or interval it checked.
 */
export function scheduleOf(
  draft: RoutineDraft,
  parse: ParseState,
  stored: RoutineSchedule | null,
): { schedule: RoutineSchedule } | { problem: RoutineProblem } {
  const ask = scheduleAskOf(draft, stored);
  const invalid: RoutineProblem =
    draft.mode === 'cron' ? 'cronInvalid' : draft.mode === 'interval' ? 'minutesInvalid' : draft.mode === 'event' ? 'eventInvalid' : 'scheduleMissing';
  if (!ask) return { problem: invalid };
  if (ask.kind === 'preview' && draft.mode === 'sentence') return { schedule: ask.schedule };
  const key = scheduleAskKey(ask);
  if (parse.status === 'ok' && parse.key === key) return { schedule: parse.parsed.schedule };
  if (parse.status === 'error' && parse.key === key) {
    if (draft.mode !== 'sentence') return { problem: invalid };
    return { problem: parse.code === 'SCHEDULE_OUT_OF_RANGE' ? 'scheduleOutOfRange' : 'scheduleNotUnderstood' };
  }
  return { problem: 'scheduleMissing' };
}

/** What stops a save, by field; checked before any call so main never sees a broken routine. */
export function routineProblems(
  draft: RoutineDraft,
  parse: ParseState,
  stored: RoutineSchedule | null,
  targets: ReadonlySet<string>,
): Partial<Record<'name' | 'target' | 'prompt' | 'schedule' | 'cap', RoutineProblem>> {
  const name = draft.name.trim();
  const schedule = scheduleOf(draft, parse, stored);
  return {
    ...(name === '' ? { name: 'nameBlank' as const } : UNSAFE_NAME_CHARS.test(name) ? { name: 'nameUnsafe' as const } : {}),
    ...(draft.target === null || !targets.has(draft.target) ? { target: 'noTarget' as const } : {}),
    ...(draft.prompt.trim() === '' ? { prompt: 'promptBlank' as const } : {}),
    ...('problem' in schedule ? { schedule: schedule.problem } : {}),
    ...(routineCapOf(draft) === undefined ? { cap: 'capInvalid' as const } : {}),
  };
}

const splitTarget = (target: string): { botId: string } | { roomId: string } =>
  target.startsWith('bot:') ? { botId: target.slice(4) } : { roomId: target.slice(5) };

type RoutineFields = {
  name?: string;
  botId?: string;
  roomId?: string;
  prompt?: string;
  schedule?: RoutineSchedule;
} & RoutineOptions;

/** routine.update fields that changed, or null when nothing did. */
export function routinePatch(routine: RoutineSummary, draft: RoutineDraft, schedule: RoutineSchedule): RoutineFields | null {
  const patch: RoutineFields = {};
  const name = draft.name.trim();
  if (name !== routine.name) patch.name = name;
  if (draft.target !== null && draft.target !== targetOf(routine)) Object.assign(patch, splitTarget(draft.target));
  if (draft.prompt !== routine.prompt) patch.prompt = draft.prompt;
  if (JSON.stringify(schedule) !== JSON.stringify(routine.schedule)) patch.schedule = schedule;
  if (draft.timezone !== routine.timezone) patch.timezone = draft.timezone;
  if (draft.enabled !== routine.enabled) patch.enabled = draft.enabled;
  if (draft.notify !== routine.notify) patch.notify = draft.notify;
  if (draft.catchUp !== routine.catchUp) patch.catchUp = draft.catchUp;
  if (draft.threadMode !== routine.threadMode) patch.threadMode = draft.threadMode;
  const cap = routineCapOf(draft);
  if (cap !== undefined && cap !== routine.capDaily) patch.capDaily = cap;
  return Object.keys(patch).length > 0 ? patch : null;
}

export type RoutineEditorDone =
  | { kind: 'created'; routine: RoutineSummary }
  | { kind: 'saved'; routine: RoutineSummary }
  | { kind: 'deleted'; routine: RoutineSummary }
  /** The routine was deleted elsewhere: the owner re-reads the list. */
  | { kind: 'gone' };

interface RoutineEditorProps {
  bridge: MajarraBridge;
  /** null: a new routine. */
  routine: RoutineSummary | null;
  /** Live bots and rooms: what a routine can send its prompt to. */
  bots: readonly BotSummary[];
  rooms: readonly RoomSummary[];
  onDone: (done: RoutineEditorDone) => void;
  onClose: () => void;
  /** Run now went through: the list re-reads (its last run changed). */
  onRan?: () => void;
  /** Injectable clock for the next-run preview (tests). */
  now?: () => number;
  /** P12-S7: a new routine's name, prompt and bot, from a recording the person tried. */
  start?: RoutineStart;
}

/** P12-S7: what a new routine starts with; the person still picks when it runs and saves it. */
export interface RoutineStart {
  name: string;
  prompt: string;
  botId: string | null;
}

/** Codes Run now and save may answer, in words. */
const RUN_NOW_TEXT: Readonly<Record<string, MessageKey>> = {
  BUSY: 'routineRunBusy',
  BOT_BUDGET_REACHED: 'routineRunBudget',
  ROOM_CAP_REACHED: 'routineRunRoomCap',
  ROUTINE_CAP_REACHED: 'routineRunCap',
  ROOM_EMPTY: 'routineRunRoomEmpty',
};

/**
 * Routine editor (P5-F4): a comet set on its orbit round a bot or a room. The bot and room
 * editors' sheet (the memory panel's modal from the inline-start side) with the routine on top:
 * its target in the middle of a dotted orbit, a gold comet going round, the name and when it runs.
 * Fields: name, target, the prompt, the schedule as one sentence read live by main (echo in the
 * UI language + the next 3 runs, or examples to pick), Advanced (cron or interval directly, time
 * zone, work week, catch-up, thread, daily cap), on/off, Run now, delete with a question first.
 */
export function RoutineEditor({ bridge, routine, bots, rooms, onDone, onClose, onRan, now = Date.now, start }: RoutineEditorProps) {
  const t = useT();
  const locale = useLocale();
  const still = useReducedMotion();
  const ids = {
    title: useId(),
    name: useId(),
    nameHint: useId(),
    nameCount: useId(),
    nameError: useId(),
    targetError: useId(),
    prompt: useId(),
    promptHint: useId(),
    promptCount: useId(),
    promptError: useId(),
    sentence: useId(),
    sentenceHint: useId(),
    scheduleError: useId(),
    echo: useId(),
    honest: useId(),
    advanced: useId(),
    cron: useId(),
    cronHint: useId(),
    minutes: useId(),
    minutesHint: useId(),
    eventSource: useId(),
    eventName: useId(),
    eventHint: useId(),
    zone: useId(),
    cap: useId(),
    capHint: useId(),
    capError: useId(),
    enabled: useId(),
    notify: useId(),
    confirm: useId(),
  };
  const sheet = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const focusNext = useRef<string | null>(null);

  const [draft, setDraft] = useState<RoutineDraft>(() => {
    const blank = routineDraftFor(routine);
    if (routine !== null || start === undefined) return blank;
    return {
      ...blank,
      name: start.name.slice(0, ROUTINE_NAME_MAX),
      prompt: start.prompt,
      target: start.botId === null ? null : `bot:${start.botId}`,
    };
  });
  // main's last answer, for the ask it answered.
  const [answer, setAnswer] = useState<{ key: string; state: ParseState } | null>(null);
  const parseSeq = useRef(0);
  const ask = scheduleAskOf(draft, routine?.schedule ?? null);
  const askKey = scheduleAskKey(ask);
  const parse: ParseState = !ask ? { status: 'idle' } : answer?.key === askKey ? answer.state : { status: 'pending', key: askKey };
  const [advanced, setAdvanced] = useState(false);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ key: MessageKey; tone: 'error' | 'notice' } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [zones] = useState(() => timeZoneChoices(routine?.timezone ?? systemTimeZone()));

  const creating = routine === null;
  const stored = routine?.schedule ?? null;
  const targets = new Set([...bots.map((b) => `bot:${b.id}`), ...rooms.map((r) => `room:${r.id}`)]);
  const problems = routineProblems(draft, parse, stored, targets);
  const shown = (key: keyof typeof problems) => (tried && problems[key] ? t(PROBLEM_TEXT[problems[key]]) : null);
  const nameError = shown('name');
  const targetError = shown('target');
  const promptError = shown('prompt');
  const capError = shown('cap');
  // The sentence's own answer shows as soon as main gives it; the others after a save attempt.
  const sentenceLive = draft.mode === 'sentence' && (problems.schedule === 'scheduleNotUnderstood' || problems.schedule === 'scheduleOutOfRange');
  // Nothing is said about a schedule main is still reading.
  const scheduleError = problems.schedule && parse.status !== 'pending' && (tried || sentenceLive) ? t(PROBLEM_TEXT[problems.schedule]) : null;

  useLayoutEffect(() => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    focusNext.current = 'name';
  }, []);

  useEffect(() => {
    const key = focusNext.current;
    if (!key) return;
    const target = sheet.current?.querySelector<HTMLElement>(`[data-focus="${CSS.escape(key)}"]`);
    if (!target) return;
    focusNext.current = null;
    target.focus();
  });

  /** Ask main about the schedule; a later question wins over an earlier answer. */
  const read = async (question: ScheduleAsk): Promise<ParseState> => {
    const seq = ++parseSeq.current;
    const key = scheduleAskKey(question);
    const timezone = isTimeZone(question.timezone) ? { timezone: question.timezone } : {};
    const result =
      question.kind === 'sentence'
        ? await parseSchedule(bridge, { text: question.text, ...timezone, workWeek: question.workWeek })
        : await previewSchedule(bridge, { schedule: question.schedule, ...timezone });
    const next: ParseState = result.ok ? { status: 'ok', key, parsed: result.value } : { status: 'error', key, code: result.code };
    if (seq === parseSeq.current) setAnswer({ key, state: next });
    return next;
  };

  // What was typed is read once typing rests; a stored schedule is previewed at once.
  const answered = answer?.key === askKey;
  const typed = draft.mode !== 'sentence' || ask?.kind === 'sentence';
  useEffect(() => {
    if (!ask || answered) return;
    const timer = setTimeout(() => void read(ask), typed ? PARSE_DEBOUNCE_MS : 0);
    return () => clearTimeout(timer);
    // The key names the whole ask: only it changes what main reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [askKey, answered]);

  const change = (next: (d: RoutineDraft) => RoutineDraft) => {
    setDraft(next);
    setNote(null);
  };

  const close = (openerGone = false) => {
    const back =
      !openerGone && opener.current?.isConnected ? opener.current : document.querySelector<HTMLElement>('[data-routine-add]');
    back?.focus();
    onClose();
  };
  const finish = (done: RoutineEditorDone) => {
    const gone = done.kind === 'deleted' || done.kind === 'gone';
    close(gone && opener.current?.closest('.routine') !== null);
    onDone(done);
  };

  const failed = (code: string) => {
    if (code === 'NOT_FOUND') {
      // The routine itself, or its bot or room, is gone.
      if (routine) return finish({ kind: 'gone' });
      setNote({ key: 'routineTargetGone', tone: 'error' });
      return;
    }
    if (code === 'SCHEDULE_OUT_OF_RANGE') {
      setNote({ key: 'routineScheduleOutOfRange', tone: 'error' });
      return;
    }
    setNote({ key: code === 'ROUTINE_LIMIT' ? 'routineLimit' : 'routineSaveError', tone: 'error' });
  };

  // The submit button is aria-disabled, not disabled, so a second Enter or click can come while
  // the first save still waits on main; the ref sees it where the rendered `busy` can be stale.
  const saving = useRef(false);
  const save = async () => {
    if (busy || saving.current) return;
    saving.current = true;
    try {
      await saveNow();
    } finally {
      saving.current = false;
    }
  };

  const saveNow = async () => {
    setTried(true);
    setNote(null);
    let state = parse;
    // A schedule still resting (or still on its way) is read now, so Enter never saves a stale one.
    if (state.status === 'pending' && ask) {
      setBusy(true);
      state = await read(ask);
      setBusy(false);
    }
    const issues = routineProblems(draft, state, stored, targets);
    const order = ['name', 'target', 'prompt', 'schedule', 'cap'] as const;
    const first = order.find((k) => issues[k]);
    if (first) {
      const firstTarget = [...targets][0] ?? '';
      const direct = draft.mode !== 'sentence';
      const scheduleFocus = direct ? draft.mode : 'sentence';
      const key = { name: 'name', target: `target:${firstTarget}`, prompt: 'prompt', schedule: scheduleFocus, cap: 'cap' }[first];
      // A field inside Advanced opens it first. The section is only hidden while closed, so its
      // fields are in the page but refuse focus: open it now and focus here, rather than leave the
      // focus to an effect that may run before the open section is on screen.
      flushSync(() => {
        if (first === 'cap' || (first === 'schedule' && direct)) setAdvanced(true);
        setDraft((d) => ({ ...d }));
      });
      const field = sheet.current?.querySelector<HTMLElement>(`[data-focus="${CSS.escape(key)}"]`);
      field?.focus();
      if (!field || document.activeElement !== field) focusNext.current = key;
      return;
    }
    const result = scheduleOf(draft, state, stored);
    if (!('schedule' in result) || draft.target === null) return;
    const capDaily = routineCapOf(draft) ?? null;
    if (routine) {
      const patch = routinePatch(routine, draft, result.schedule);
      if (!patch) return close();
      setBusy(true);
      const answer = await updateRoutine(bridge, { routineId: routine.id, ...patch });
      setBusy(false);
      return answer.ok ? finish({ kind: 'saved', routine: answer.value }) : failed(answer.code);
    }
    setBusy(true);
    const answer = await createRoutine(bridge, {
      name: draft.name.trim(),
      ...splitTarget(draft.target),
      prompt: draft.prompt,
      schedule: result.schedule,
      timezone: draft.timezone,
      enabled: draft.enabled,
      notify: draft.notify,
      catchUp: draft.catchUp,
      threadMode: draft.threadMode,
      ...(capDaily !== null && { capDaily }),
    });
    setBusy(false);
    return answer.ok ? finish({ kind: 'created', routine: answer.value }) : failed(answer.code);
  };

  const runNow = async () => {
    if (!routine || busy) return;
    setBusy(true);
    const answer = await runRoutineNow(bridge, routine.id);
    setBusy(false);
    if (answer.ok) {
      onRan?.();
      setNote({ key: 'routineRunStarted', tone: 'notice' });
      return;
    }
    if (answer.code === 'NOT_FOUND') return finish({ kind: 'gone' });
    setNote({ key: RUN_NOW_TEXT[answer.code] ?? 'routineRunError', tone: 'error' });
  };

  const remove = async () => {
    if (!routine || busy) return;
    setBusy(true);
    const answer = await deleteRoutine(bridge, routine.id);
    setBusy(false);
    if (answer.ok) return finish({ kind: 'deleted', routine });
    if (answer.code === 'NOT_FOUND') return finish({ kind: 'gone' });
    setConfirming(false);
    setNote({ key: 'routineDeleteError', tone: 'error' });
    focusNext.current = 'delete';
  };

  const onSheetKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (confirming) {
        setConfirming(false);
        focusNext.current = 'delete';
      } else close();
    } else if (e.key === 'Tab') {
      const stops = Array.from(sheet.current?.querySelectorAll<HTMLElement>(TABBABLE) ?? []).filter((el) => el.tabIndex >= 0);
      const first = stops[0];
      const last = stops.at(-1);
      if (!first || !last) return;
      if (e.shiftKey && (document.activeElement === first || !sheet.current?.contains(document.activeElement))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  };

  const pickExample = (text: string) => {
    change((d) => ({ ...d, sentence: text }));
    focusNext.current = 'sentence';
  };

  const setMode = (next: ScheduleMode) => {
    change((d) => {
      // Going direct starts from what the sentence said, so a tweak is one edit away.
      const parsed = parse.status === 'ok' ? parse.parsed.schedule : stored;
      return {
        ...d,
        mode: next,
        cron: d.cron === '' && parsed?.kind === 'cron' ? parsed.expr : d.cron,
        minutes: d.minutes === '' && parsed?.kind === 'interval' ? String(parsed.minutes) : d.minutes,
        eventSource: parsed?.kind === 'event' && d.eventName === '' ? parsed.source : d.eventSource,
        eventName: d.eventName === '' && parsed?.kind === 'event' ? parsed.name : d.eventName,
      };
    });
    focusNext.current = next === 'sentence' ? 'sentence' : next;
  };

  const at = now();
  // The echo and the next times are main's answer for exactly this ask.
  const runs = parse.status === 'ok' ? parse.parsed.nextRuns : [];
  const echo = parse.status === 'ok' ? parse.parsed.echo[locale] : null;
  const reading = parse.status === 'pending';
  const describe = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ') || undefined;

  const pickedBot = draft.target?.startsWith('bot:') ? bots.find((b) => `bot:${b.id}` === draft.target) : undefined;
  const pickedRoom = draft.target?.startsWith('room:') ? rooms.find((r) => `room:${r.id}` === draft.target) : undefined;
  const roomStars = (room: RoomSummary): Token[] =>
    room.memberIds.flatMap((id) => bots.filter((b) => b.id === id)).map((b): Token => `var(--art-${b.avatar})`);
  const shownName = draft.name.trim();

  const radio = (name: string, checked: boolean, onPick: () => void, label: ReactNode, focus?: string) => (
    <label className="chip">
      <input type="radio" name={`${ids.title}-${name}`} checked={checked} data-focus={focus} onChange={onPick} />
      <span>{label}</span>
    </label>
  );

  return createPortal(
    <div className="memory-layer bot-layer routine-layer">
      <div className="memory-backdrop" data-testid="routine-backdrop" onClick={() => close()} />
      <div
        ref={sheet}
        role="dialog"
        aria-modal="true"
        aria-labelledby={ids.title}
        className="memory-sheet bot-sheet routine-sheet"
        data-motion={still ? 'still' : 'step'}
        onKeyDown={onSheetKey}
      >
        <header className="memory-head">
          <Suhail scale={3} className="memory-suhail" />
          <h2 id={ids.title} className="memory-title">
            {creating ? t('routineEditorNew') : <BotTitle template={t('routineEditorEdit')} name={routine.name} />}
          </h2>
          <button
            type="button"
            className="btn btn-ghost btn-small memory-close"
            aria-keyshortcuts={SHORTCUTS.cancelRun.aria}
            onClick={() => close()}
          >
            {t('memoryClose')}
            <span aria-hidden="true">
              <Keys keys={SHORTCUTS.cancelRun.keys} />
            </span>
          </button>
        </header>

        <form
          className="bot-form"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="bot-body">
            {/* The routine on its orbit: the target in the middle, the comet going round it. */}
            <div className="routine-hero" data-paused={!draft.enabled || undefined}>
              <Starfield scale={2} className="bot-hero-stars" />
              <Orbit
                className="routine-hero-orbit"
                radius={16}
                scale={2}
                reach={10}
                startAngle={-60}
                spinning={draft.enabled}
                center={
                  pickedBot ? (
                    <Planet color={pickedBot.avatar} scale={2} reducedMotion />
                  ) : pickedRoom ? (
                    <Constellation stars={roomStars(pickedRoom)} scale={2} />
                  ) : (
                    <span className="routine-hero-dot" />
                  )
                }
              >
                <span className="routine-hero-comet" />
              </Orbit>
              <span className="routine-hero-text" aria-hidden="true">
                <span className="routine-hero-name" dir="auto" data-empty={shownName === '' || undefined}>
                  {shownName === '' ? t('routinePreviewUnnamed') : shownName}
                </span>
                <span className="routine-hero-when">
                  {!draft.enabled ? t('routinePaused') : runs[0] !== undefined ? formatWhen(runs[0], locale, at) : t('routineNoTimeYet')}
                </span>
              </span>
            </div>

            {targets.size === 0 && (
              <SuhailNote tone="notice">
                <p className="suhail-note-text">{t('routineNeedsTarget')}</p>
              </SuhailNote>
            )}

            <div className="bot-field">
              <label htmlFor={ids.name} className="field-label">
                {t('routineNameLabel')}
              </label>
              <input
                id={ids.name}
                className="bot-input bot-input--name"
                dir="auto"
                autoComplete="off"
                spellCheck={false}
                maxLength={ROUTINE_NAME_MAX}
                value={draft.name}
                data-focus="name"
                aria-invalid={nameError !== null || undefined}
                aria-describedby={describe(nameError !== null && ids.nameError, ids.nameHint, ids.nameCount)}
                onChange={(e) => change((d) => ({ ...d, name: e.target.value }))}
              />
              {nameError !== null && (
                <p id={ids.nameError} className="field-error">
                  {nameError}
                </p>
              )}
              <div className="bot-field-row">
                <p id={ids.nameHint} className="field-hint">
                  {t('routineNameHint')}
                </p>
                <span id={ids.nameCount} className="field-count num-small" dir="ltr">
                  {fillTemplate(t('fieldCount'), { count: String(draft.name.length), max: String(ROUTINE_NAME_MAX) })}
                </span>
              </div>
            </div>

            <fieldset className="bot-field bot-choices" aria-describedby={describe(targetError !== null && ids.targetError)}>
              <legend className="field-label">{t('routineTargetLabel')}</legend>
              <p className="field-hint">{t('routineTargetHint')}</p>
              {bots.length > 0 && (
                <div className="routine-targets" role="group" aria-label={t('botsNav')}>
                  {bots.map((bot) => (
                    <label key={bot.id} className="chip routine-target">
                      <input
                        type="radio"
                        name={`${ids.title}-target`}
                        checked={draft.target === `bot:${bot.id}`}
                        data-focus={`target:bot:${bot.id}`}
                        aria-invalid={targetError !== null || undefined}
                        onChange={() => change((d) => ({ ...d, target: `bot:${bot.id}` }))}
                      />
                      <span className="speaker-planet" data-planet={bot.avatar} aria-hidden="true" />
                      <span className="routine-target-name" dir="auto">
                        {bot.name}
                      </span>
                    </label>
                  ))}
                </div>
              )}
              {rooms.length > 0 && (
                <div className="routine-targets" role="group" aria-label={t('roomsNav')}>
                  {rooms.map((room) => (
                    <label key={room.id} className="chip routine-target">
                      <input
                        type="radio"
                        name={`${ids.title}-target`}
                        checked={draft.target === `room:${room.id}`}
                        data-focus={`target:room:${room.id}`}
                        aria-invalid={targetError !== null || undefined}
                        onChange={() => change((d) => ({ ...d, target: `room:${room.id}` }))}
                      />
                      <Constellation stars={roomStars(room)} scale={1} />
                      <span className="routine-target-name" dir="auto">
                        {room.name}
                      </span>
                    </label>
                  ))}
                </div>
              )}
              {targetError !== null && (
                <p id={ids.targetError} className="field-error">
                  {targetError}
                </p>
              )}
            </fieldset>

            <div className="bot-field">
              <label htmlFor={ids.prompt} className="field-label">
                {t('routinePromptLabel')}
              </label>
              <textarea
                id={ids.prompt}
                className="bot-input bot-role"
                dir="auto"
                rows={4}
                maxLength={ROUTINE_PROMPT_MAX}
                value={draft.prompt}
                data-focus="prompt"
                aria-invalid={promptError !== null || undefined}
                aria-describedby={describe(promptError !== null && ids.promptError, ids.promptHint, ids.promptCount)}
                onChange={(e) => change((d) => ({ ...d, prompt: e.target.value }))}
              />
              {promptError !== null && (
                <p id={ids.promptError} className="field-error">
                  {promptError}
                </p>
              )}
              <div className="bot-field-row">
                <p id={ids.promptHint} className="field-hint">
                  {t('routinePromptHint')}
                </p>
                <span id={ids.promptCount} className="field-count num-small" dir="ltr">
                  {fillTemplate(t('fieldCount'), { count: String(draft.prompt.length), max: String(ROUTINE_PROMPT_MAX) })}
                </span>
              </div>
            </div>

            {/* When: one sentence, read live by main and told back in the UI language. */}
            <div className="bot-field routine-when">
              {draft.mode === 'sentence' ? (
                <>
                  <label htmlFor={ids.sentence} className="field-label">
                    {t('routineScheduleLabel')}
                  </label>
                  <input
                    id={ids.sentence}
                    className="bot-input"
                    dir="auto"
                    autoComplete="off"
                    spellCheck={false}
                    maxLength={SCHEDULE_TEXT_MAX}
                    value={draft.sentence}
                    placeholder={SCHEDULE_EXAMPLES[locale][0]}
                    data-focus="sentence"
                    aria-invalid={scheduleError !== null || undefined}
                    aria-describedby={describe(scheduleError !== null && ids.scheduleError, ids.sentenceHint, ids.echo)}
                    onChange={(e) => change((d) => ({ ...d, sentence: e.target.value }))}
                  />
                  <p id={ids.sentenceHint} className="field-hint">
                    {creating || draft.sentence.trim() !== '' ? t('routineScheduleHint') : t('routineScheduleKeepHint')}
                  </p>
                </>
              ) : (
                <>
                  <p className="field-label">{t('routineScheduleLabel')}</p>
                  <div className="routine-direct">
                    <p className="field-hint">{t(draft.mode === 'cron' ? 'routineDirectCron' : draft.mode === 'event' ? 'routineDirectEvent' : 'routineDirectInterval')}</p>
                    <button type="button" className="btn btn-ghost btn-small" onClick={() => setMode('sentence')}>
                      {t('routineUseSentence')}
                    </button>
                  </div>
                </>
              )}

              {scheduleError !== null && (
                <div id={ids.scheduleError} className="routine-schedule-error">
                  <p className="field-error">{scheduleError}</p>
                  {problems.schedule === 'scheduleNotUnderstood' && (
                    <div className="routine-examples" role="group" aria-label={t('routineExamplesLabel')}>
                      {SCHEDULE_EXAMPLES[locale].map((example) => (
                        <button key={example} type="button" className="btn btn-ghost btn-small routine-example" dir="auto" onClick={() => pickExample(example)}>
                          {example}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* What was understood, then the next three runs: the person checks it before saving. */}
              <div className="routine-echo" data-ready={echo !== null || undefined}>
                <p id={ids.echo} role="status" className="routine-echo-line">
                  {reading ? (
                    t('routineReading')
                  ) : echo !== null ? (
                    <>
                      <span className="routine-echo-label">{t('routineUnderstood')}</span> <bdi>{echo}</bdi>
                    </>
                  ) : (
                    ''
                  )}
                </p>
                {echo !== null && !reading && (
                  <div className="routine-next">
                    <p className="routine-next-label">{t('routineNextRuns')}</p>
                    {runs.length > 0 ? (
                      <ol className="routine-next-list">
                        {runs.map((run) => (
                          <li key={run} className="routine-next-item">
                            <span className="routine-next-dot" aria-hidden="true" />
                            {formatWhen(run, locale, at)}
                          </li>
                        ))}
                      </ol>
                    ) : (
                      <p className="field-hint">{t('routineNoRunAhead')}</p>
                    )}
                  </div>
                )}
              </div>

              <p id={ids.honest} className="routine-honest">
                <span className="routine-honest-moon" aria-hidden="true">
                  <Moon scale={2} />
                </span>
                <span>
                  {t('routineHonest')} {t(draft.catchUp === 'run_once' ? 'routineHonestCatchUp' : 'routineHonestSkip')}
                </span>
              </p>
            </div>

            <label className="memory-check routine-switch">
              <input
                id={ids.enabled}
                type="checkbox"
                role="switch"
                checked={draft.enabled}
                onChange={(e) => change((d) => ({ ...d, enabled: e.target.checked }))}
              />
              <span className="routine-switch-text">
                <span className="routine-switch-label">{t('routineEnabledLabel')}</span>
                <span className="field-hint">{t(draft.enabled ? 'routineEnabledOn' : 'routineEnabledOff')}</span>
              </span>
            </label>

            <label className="memory-check routine-switch">
              <input
                id={ids.notify}
                type="checkbox"
                role="switch"
                checked={draft.notify}
                onChange={(e) => change((d) => ({ ...d, notify: e.target.checked }))}
              />
              <span className="routine-switch-text">
                <span className="routine-switch-label">{t('routineNotifyLabel')}</span>
                <span className="field-hint">{t(draft.notify ? 'routineNotifyOn' : 'routineNotifyOff')}</span>
              </span>
            </label>

            {/* P5-B2: how often it runs, what a run has cost lately, and whether it would pass its cap today. */}
            <RoutineForecastLine bridge={bridge} routineId={routine?.id ?? null} />

            {/* Advanced: the schedule written directly, and how missed runs, threads and money go. */}
            <div className="routine-advanced">
              <button
                type="button"
                className="routine-advanced-toggle"
                aria-expanded={advanced}
                aria-controls={ids.advanced}
                data-focus="advanced"
                onClick={() => setAdvanced((a) => !a)}
              >
                <PixelIcon name="chevron" scale={2} className="routine-advanced-chevron" />
                {t('routineAdvanced')}
              </button>
              <div id={ids.advanced} className="routine-advanced-body" hidden={!advanced}>
                <fieldset className="bot-field bot-choices">
                  <legend className="field-label">{t('routineModeLabel')}</legend>
                  <div className="chip-row">
                    {radio('mode', draft.mode === 'sentence', () => setMode('sentence'), t('routineModeSentence'))}
                    {radio('mode', draft.mode === 'cron', () => setMode('cron'), t('routineModeCron'))}
                    {radio('mode', draft.mode === 'interval', () => setMode('interval'), t('routineModeInterval'))}
                    {radio('mode', draft.mode === 'event', () => setMode('event'), t('routineModeEvent'))}
                  </div>
                  {draft.mode === 'event' && (
                    <div className="bot-subfield routine-event">
                      <label htmlFor={ids.eventSource} className="field-label">
                        {t('routineEventSourceLabel')}
                      </label>
                      <select
                        id={ids.eventSource}
                        className="bot-input"
                        value={draft.eventSource}
                        data-focus="event"
                        onChange={(e) => {
                          const picked = EVENT_SOURCES.find((source) => source === e.target.value);
                          if (picked) change((d) => ({ ...d, eventSource: picked }));
                        }}
                      >
                        {EVENT_SOURCES.map((source) => (
                          <option key={source} value={source}>
                            {t(EVENT_SOURCE_TEXT[source])}
                          </option>
                        ))}
                      </select>
                      <label htmlFor={ids.eventName} className="field-label">
                        {t('routineEventNameLabel')}
                      </label>
                      <input
                        id={ids.eventName}
                        className="bot-input routine-code"
                        dir="ltr"
                        lang="en"
                        autoComplete="off"
                        spellCheck={false}
                        maxLength={40}
                        value={draft.eventName}
                        placeholder={EVENT_EXAMPLE}
                        aria-invalid={(tried && problems.schedule === 'eventInvalid') || undefined}
                        aria-describedby={describe(scheduleError !== null && ids.scheduleError, ids.eventHint, ids.echo)}
                        onChange={(e) => change((d) => ({ ...d, eventName: e.target.value }))}
                      />
                      <p id={ids.eventHint} className="field-hint">
                        {t('routineEventHint')}
                      </p>
                    </div>
                  )}
                  {draft.mode === 'cron' && (
                    <div className="bot-subfield">
                      <label htmlFor={ids.cron} className="field-label">
                        {t('routineCronLabel')}
                      </label>
                      <input
                        id={ids.cron}
                        className="bot-input routine-code"
                        dir="ltr"
                        lang="en"
                        autoComplete="off"
                        spellCheck={false}
                        maxLength={100}
                        value={draft.cron}
                        placeholder="0 9 * * *"
                        data-focus="cron"
                        aria-invalid={(tried && problems.schedule === 'cronInvalid') || undefined}
                        aria-describedby={describe(scheduleError !== null && ids.scheduleError, ids.cronHint, ids.echo)}
                        onChange={(e) => change((d) => ({ ...d, cron: e.target.value }))}
                      />
                      <p id={ids.cronHint} className="field-hint">
                        {t('routineCronHint')}
                      </p>
                    </div>
                  )}
                  {draft.mode === 'interval' && (
                    <div className="bot-subfield">
                      <label htmlFor={ids.minutes} className="field-label">
                        {t('routineMinutesLabel')}
                      </label>
                      <input
                        id={ids.minutes}
                        className="bot-input bot-input--money num-small"
                        inputMode="numeric"
                        autoComplete="off"
                        value={draft.minutes}
                        data-focus="interval"
                        aria-invalid={(tried && problems.schedule === 'minutesInvalid') || undefined}
                        aria-describedby={describe(scheduleError !== null && ids.scheduleError, ids.minutesHint, ids.echo)}
                        onChange={(e) => change((d) => ({ ...d, minutes: e.target.value }))}
                      />
                      <p id={ids.minutesHint} className="field-hint">
                        {t('routineMinutesHint')}
                      </p>
                    </div>
                  )}
                </fieldset>

                <div className="bot-field">
                  <label htmlFor={ids.zone} className="field-label">
                    {t('routineZoneLabel')}
                  </label>
                  <select
                    id={ids.zone}
                    className="bot-input routine-zone"
                    dir="ltr"
                    value={draft.timezone}
                    onChange={(e) => change((d) => ({ ...d, timezone: e.target.value }))}
                  >
                    {zones.map((zone) => (
                      <option key={zone} value={zone}>
                        {zone}
                      </option>
                    ))}
                  </select>
                </div>

                <fieldset className="bot-field bot-choices">
                  <legend className="field-label">{t('routineWorkWeekLabel')}</legend>
                  <p className="field-hint">{t('routineWorkWeekHint')}</p>
                  <div className="chip-row">
                    {radio('week', draft.workWeek === 'sun_thu', () => change((d) => ({ ...d, workWeek: 'sun_thu' })), t('routineWorkWeekSunThu'))}
                    {radio('week', draft.workWeek === 'mon_fri', () => change((d) => ({ ...d, workWeek: 'mon_fri' })), t('routineWorkWeekMonFri'))}
                  </div>
                </fieldset>

                <fieldset className="bot-field bot-choices">
                  <legend className="field-label">{t('routineCatchUpLabel')}</legend>
                  <div className="approval-choices">
                    <Choice
                      name={`${ids.title}-catch`}
                      checked={draft.catchUp === 'run_once'}
                      onPick={() => change((d) => ({ ...d, catchUp: 'run_once' }))}
                      label={t('routineCatchUpOnce')}
                      hint={t('routineCatchUpOnceHint')}
                    />
                    <Choice
                      name={`${ids.title}-catch`}
                      checked={draft.catchUp === 'skip'}
                      onPick={() => change((d) => ({ ...d, catchUp: 'skip' }))}
                      label={t('routineCatchUpSkip')}
                      hint={t('routineCatchUpSkipHint')}
                    />
                  </div>
                </fieldset>

                <fieldset className="bot-field bot-choices">
                  <legend className="field-label">{t('routineThreadLabel')}</legend>
                  <div className="approval-choices">
                    <Choice
                      name={`${ids.title}-thread`}
                      checked={draft.threadMode === 'same'}
                      onPick={() => change((d) => ({ ...d, threadMode: 'same' }))}
                      label={t('routineThreadSame')}
                      hint={t('routineThreadSameHint')}
                    />
                    <Choice
                      name={`${ids.title}-thread`}
                      checked={draft.threadMode === 'new'}
                      onPick={() => change((d) => ({ ...d, threadMode: 'new' }))}
                      label={t('routineThreadNew')}
                      hint={t('routineThreadNewHint')}
                    />
                  </div>
                </fieldset>

                {/* P2-B7 scope 'routine': the room editor's cap control. */}
                <fieldset className="bot-field bot-choices">
                  <legend className="field-label">{t('routineCapLabel')}</legend>
                  <div className="chip-row">
                    {radio('cap', draft.noCap, () => change((d) => ({ ...d, noCap: true })), t('botBudgetNoCap'))}
                    {radio(
                      'cap',
                      !draft.noCap,
                      () => {
                        change((d) => ({ ...d, noCap: false }));
                        focusNext.current = 'cap';
                      },
                      t('botBudgetCap'),
                    )}
                  </div>
                  {!draft.noCap && (
                    <div className="bot-subfield bot-budget">
                      <label htmlFor={ids.cap} className="field-label">
                        {t('botBudgetAmount')}
                      </label>
                      <div className="bot-budget-row" dir="ltr">
                        <span className="bot-budget-unit" aria-hidden="true">
                          $
                        </span>
                        <input
                          id={ids.cap}
                          className="bot-input bot-input--money num-small"
                          inputMode="decimal"
                          autoComplete="off"
                          value={draft.cap}
                          data-focus="cap"
                          aria-invalid={capError !== null || undefined}
                          aria-describedby={describe(capError !== null && ids.capError, ids.capHint)}
                          onChange={(e) => change((d) => ({ ...d, cap: e.target.value }))}
                        />
                      </div>
                      <p id={ids.capHint} className="field-hint">
                        {t('routineCapHint')}
                      </p>
                      {capError !== null && (
                        <p id={ids.capError} className="field-error">
                          {capError}
                        </p>
                      )}
                    </div>
                  )}
                </fieldset>
              </div>
            </div>

            {note && (
              <SuhailNote tone={note.tone}>
                <p className="suhail-note-text">{t(note.key)}</p>
              </SuhailNote>
            )}
          </div>

          <footer className="memory-foot bot-foot">
            {confirming && routine ? (
              <div className="fact-forget bot-confirm" role="group" aria-labelledby={ids.confirm}>
                <p id={ids.confirm} className="fact-forget-title">
                  <BotTitle template={t('routineDeleteTitle')} name={routine.name} />
                </p>
                <p className="fact-forget-body">{t('routineDeleteBody')}</p>
                <div className="fact-actions">
                  <button
                    type="button"
                    className="btn btn-ghost btn-small"
                    data-focus="keep"
                    onClick={() => {
                      setConfirming(false);
                      focusNext.current = 'delete';
                    }}
                  >
                    {t('routineDeleteKeep')}
                  </button>
                  <button type="button" className="btn btn-ember btn-small" aria-disabled={busy || undefined} onClick={() => void remove()}>
                    {t('routineDeleteConfirm')}
                  </button>
                </div>
              </div>
            ) : (
              <div className="bot-actions">
                <button type="submit" className="btn btn-primary" aria-disabled={busy || targets.size === 0 || undefined}>
                  {creating ? t('routineCreate') : t('botSave')}
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => close()}>
                  {t('botCancel')}
                </button>
                {routine && (
                  <span className="bot-actions-more">
                    <button type="button" className="btn btn-ghost btn-small" aria-disabled={busy || undefined} onClick={() => void runNow()}>
                      {t('routineRunNow')}
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-small bot-delete"
                      data-focus="delete"
                      onClick={() => {
                        setNote(null);
                        setConfirming(true);
                        focusNext.current = 'keep';
                      }}
                    >
                      {t('routineDelete')}
                    </button>
                  </span>
                )}
              </div>
            )}
          </footer>
        </form>
      </div>
    </div>,
    document.body,
  );
}

/** A radio row with its plain consequence under it (the bot editor's approval rows). */
function Choice({ name, checked, onPick, label, hint }: { name: string; checked: boolean; onPick: () => void; label: string; hint: string }) {
  return (
    <label className="approval-choice">
      <input type="radio" name={name} checked={checked} onChange={onPick} />
      <span className="approval-choice-text">
        <span className="approval-choice-label">{label}</span>
        <span className="approval-choice-hint">{hint}</span>
      </span>
    </label>
  );
}
