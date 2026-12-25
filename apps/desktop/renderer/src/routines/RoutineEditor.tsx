import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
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
import { AddBotButton } from '../bots/AddBotButton';
import { BotTitle } from '../bots/BotTitle';
import { botSpendsMoney, parseBudget, usesOpenCode } from '../bots/draft';
import { CapField, capWords, describe, EditorConfirm, KeptCap } from '../bots/editorFields';
import { Choice, ChoiceCheck, ChoiceRow, EditorPart, EditorSheet, FieldCount, useSheetFocus } from '../bots/EditorSheet';
import { fillTemplate } from '../galaxy/model';
import { HELD } from '../godmode/HeldKey';
import { PastedKeyNotice } from '../godmode/PastedKeyNotice';
import { useT, type MessageKey } from '../i18n';
import { withClock } from '../i18n/clock';
import { LineIcon } from '../icons/LineIcon';
import { Planet } from '../planets/Planet';
import { EmptyNote } from '../states/Blocks';
import { SuhailNote } from '../states/SuhailNote';
import { createRoutine, deleteRoutine, parseSchedule, previewSchedule, runRoutineNow, updateRoutine, type ParsedSchedule } from './api';
import { RoutineForecastLine } from './RoutineForecastLine';
import { EVENT_SOURCE_TEXT, formatThere, formatWhen, isTimeZone, parseMinutes, placeOf, systemTimeZone, timeZoneChoices } from './schedule';

/** C0/C1 controls and bidi embedding, override and isolate marks, as main refuses them (routine.ts). */
// eslint-disable-next-line no-control-regex
const UNSAFE_NAME_CHARS = /[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/;

/** How long the sentence, a cron or an interval rests before main reads it (ms). */
export const PARSE_DEBOUNCE_MS = 400;

/** The words main reads as the work days: only then does it matter which days those are. */
const SAYS_WORK_DAYS = /\b(?:week|work|working|business) ?days?\b/i;

/** An event name to show as the example (a name, not words to translate). */
const EVENT_EXAMPLE = 'deploy-done';

/** How the schedule is written: one sentence (main reads it), or set directly under it. */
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
 * schedule set directly, or the stored one, to preview. Both answer the schedule, its
 * echo and its next times.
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
export const SCHEDULE_EXAMPLES = ['every day at 9am', 'every weekday at 7pm', 'every 2 hours'];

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

/** A half-typed cap is dropped where no money is spent: nothing on the page could fix it. */
export const settleRoutineCap = (d: RoutineDraft, money: boolean): RoutineDraft => (!money && routineCapOf(d) === undefined ? { ...d, noCap: true, cap: '' } : d);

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
  /** With no bot or room at all: the way to the first bot (the page closes first). */
  onAddBot?: () => void;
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
 * Routine editor (P5-F4), on the page the bot editor uses. It starts from one sentence saying when,
 * read live by main and told back with the next three runs, beside the bot or room it wakes. Then
 * who gets the message, the message and its name, how it keeps going, and a fold for the rest. A
 * cron, an interval or an event can be set directly under the sentence. A money cap is there only
 * when a bot it wakes runs on a key. Deleting asks first.
 */
export function RoutineEditor({ bridge, routine, bots, rooms, onDone, onClose, onAddBot, onRan, now = Date.now, start }: RoutineEditorProps) {
  const t = useT();
  const id = useId();
  const { sheet, opener, focusOn, giveBack } = useSheetFocus(routine?.schedule.kind === 'event' ? 'event' : 'sentence', '[data-routine-add]');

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
  const [timeOpen, setTimeOpen] = useState(draft.mode !== 'sentence');
  const [moreOpen, setMoreOpen] = useState(false);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ key: MessageKey; tone: 'error' | 'notice' } | null>(null);
  /** Main held the save back: a key stands in the words. */
  const [held, setHeld] = useState(false);
  const [confirming, setConfirming] = useState(false);
  // Some four hundred names: made once, not on every key.
  const [zones] = useState(() =>
    timeZoneChoices(routine?.timezone ?? systemTimeZone()).map((zone) => (
      <option key={zone} value={zone}>
        {zone}
      </option>
    )),
  );

  const creating = routine === null;
  const stored = routine?.schedule ?? null;
  const targets = new Set([...bots.map((b) => `bot:${b.id}`), ...rooms.map((r) => `room:${r.id}`)]);
  const pickedBot = bots.find((b) => `bot:${b.id}` === draft.target);
  const pickedRoom = rooms.find((r) => `room:${r.id}` === draft.target);
  // The bots it wakes: their planets stand beside the sentence, and one on a key brings the cap.
  const wakes = pickedBot ? [pickedBot] : (pickedRoom?.memberIds.flatMap((m) => bots.filter((b) => b.id === m)) ?? []);
  const money = wakes.some(botSpendsMoney);
  const problemsNow = (state: ParseState) => routineProblems(settleRoutineCap(draft, money), state, stored, targets);
  const problems = problemsNow(parse);
  const shown = (key: keyof typeof problems) => (tried && problems[key] ? t(PROBLEM_TEXT[problems[key]]) : null);
  const nameError = shown('name');
  const targetError = shown('target');
  const promptError = shown('prompt');
  // The sentence's own answer shows as soon as main gives it; the others after a save attempt.
  const sentenceLive = draft.mode === 'sentence' && (problems.schedule === 'scheduleNotUnderstood' || problems.schedule === 'scheduleOutOfRange');
  // Nothing is said about a schedule main is still reading.
  const scheduleError = problems.schedule && parse.status !== 'pending' && (tried || sentenceLive) ? t(PROBLEM_TEXT[problems.schedule]) : null;
  const directError = (problem: RoutineProblem) => (tried && problems.schedule === problem) || undefined;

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
    setHeld(false);
  };
  const set = <K extends keyof RoutineDraft>(key: K, value: RoutineDraft[K]) => change((d) => ({ ...d, [key]: value }));

  const close = (openerGone = false) => {
    giveBack(openerGone);
    onClose();
  };
  const finish = (done: RoutineEditorDone) => {
    // A deleted routine's row leaves the list with it.
    const gone = done.kind === 'deleted' || done.kind === 'gone';
    close(gone && opener.current?.closest('.routine, .routine-row') != null);
    onDone(done);
  };

  const failed = (code: string) => {
    if (code === HELD) return setHeld(true);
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
  const save = async (secretOk = false) => {
    if (busy || saving.current) return;
    saving.current = true;
    try {
      await saveNow(secretOk);
    } finally {
      saving.current = false;
    }
  };

  const saveNow = async (secretOk: boolean) => {
    setTried(true);
    setNote(null);
    setHeld(false);
    const said = secretOk && { secretOk: true as const };
    let state = parse;
    // A schedule still resting (or still on its way) is read now, so Enter never saves a stale one.
    if (state.status === 'pending' && ask) {
      setBusy(true);
      state = await read(ask);
      setBusy(false);
    }
    const issues = problemsNow(state);
    const first = (['schedule', 'target', 'prompt', 'name', 'cap'] as const).find((k) => issues[k]);
    if (first) {
      // A field inside a fold opens it, so it can take focus.
      if (first === 'cap') setMoreOpen(true);
      if (first === 'schedule' && draft.mode !== 'sentence') setTimeOpen(true);
      focusOn({ schedule: draft.mode, target: `target:${[...targets][0] ?? ''}`, prompt: 'prompt', name: 'name', cap: 'budget' }[first]);
      return;
    }
    const result = scheduleOf(draft, state, stored);
    if (!('schedule' in result) || draft.target === null) return;
    const ready = settleRoutineCap(draft, money);
    const capDaily = routineCapOf(ready) ?? null;
    if (routine) {
      const patch = routinePatch(routine, ready, result.schedule);
      if (!patch) return close();
      setBusy(true);
      const saved = await updateRoutine(bridge, { routineId: routine.id, ...patch, ...said });
      setBusy(false);
      return saved.ok ? finish({ kind: 'saved', routine: saved.value }) : failed(saved.code);
    }
    setBusy(true);
    const made = await createRoutine(bridge, {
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
      ...said,
    });
    setBusy(false);
    return made.ok ? finish({ kind: 'created', routine: made.value }) : failed(made.code);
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
    focusOn('delete');
  };

  const keepIt = () => {
    setConfirming(false);
    focusOn('delete');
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
    focusOn(next);
  };

  const at = now();
  // The echo and the next times are main's answer for exactly this ask.
  const runs = parse.status === 'ok' ? parse.parsed.nextRuns : [];
  // A time of day is read in the routine's own zone; where that is not this computer's, both clocks are said.
  const elsewhere = runs.some((run) => formatThere(run, draft.timezone) !== null);
  const said = parse.status === 'ok' ? withClock(parse.parsed.echo) : null;
  const echo = said !== null && elsewhere && parse.status === 'ok' && parse.parsed.schedule.kind === 'cron' ? fillTemplate(t('routineEchoThere'), { echo: said, place: placeOf(draft.timezone) }) : said;
  const workDays = draft.mode === 'sentence' && SAYS_WORK_DAYS.test(draft.sentence);
  const reading = parse.status === 'pending';
  // Nothing typed yet on a stored routine: what is told back is the time it has now.
  const keepsTime = !creating && ask?.kind === 'preview' && draft.mode === 'sentence';
  const count = (used: number, max: number) => fillTemplate(t('fieldCount'), { count: String(used), max: String(max) });
  // Main offers examples for words it could not read; a new page offers them before the first word.
  const examples = draft.mode === 'sentence' && (problems.schedule === 'scheduleNotUnderstood' || (creating && draft.sentence.trim() === ''));

  // Right under the field it is about: the sentence, or the one set directly.
  const whenError = scheduleError !== null && (
    <p id={`${id}-when-error`} className="field-error">
      {scheduleError}
    </p>
  );

  const target = (key: string, name: string, mark: ReactNode) => (
    <label key={key} className="choice choice-bot">
      <input
        type="radio"
        name={`${id}-target`}
        checked={draft.target === key}
        data-focus={`target:${key}`}
        aria-invalid={targetError !== null || undefined}
        onChange={() => set('target', key)}
      />
      {mark}
      <span className="choice-bot-name" dir="auto">
        {name}
      </span>
      <ChoiceCheck />
    </label>
  );

  return (
    <EditorSheet
      sheet={sheet}
      titleId={`${id}-title`}
      title={creating ? t('routineEditorNew') : <BotTitle template={t('routineEditorEdit')} name={routine.name} />}
      veilId="routine-backdrop"
      color={wakes[0]?.avatar ?? null}
      onSave={() => void save()}
      onClose={() => close()}
      onBack={() => {
        if (!confirming) return false;
        keepIt();
        return true;
      }}
      foot={
        confirming && routine ? (
          <EditorConfirm
            title={<BotTitle template={t('routineDeleteTitle')} name={routine.name} />}
            body={t('routineDeleteBody')}
            keep={t('routineDeleteKeep')}
            confirm={t('routineDeleteConfirm')}
            busy={busy}
            onKeep={keepIt}
            onConfirm={() => void remove()}
          />
        ) : (
          <>
            {note && (
              <SuhailNote tone={note.tone}>
                <p className="suhail-note-text">{t(note.key)}</p>
              </SuhailNote>
            )}
            <PastedKeyNotice
              bridge={bridge}
              saves
              draft={`${draft.name}\n${draft.prompt}`}
              setDraft={(edit) => change((d) => ({ ...d, name: edit(d.name), prompt: edit(d.prompt) }))}
              refused={held}
              onSendAsIs={() => void save(true)}
            />
            <div className="editor-actions">
              <button type="submit" className="btn btn-primary" aria-disabled={busy || targets.size === 0 || undefined}>
                {creating ? t('routineCreate') : t('botSave')}
              </button>
              <button type="button" className="btn btn-quiet" onClick={() => close()}>
                {t('botCancel')}
              </button>
            </div>
          </>
        )
      }
    >
      {/* When: one sentence, read live by main and told back, beside the bots it wakes. */}
      <div className="routine-top">
        <span className="routine-wakes" data-paused={!draft.enabled || undefined} aria-hidden="true">
          {wakes.length === 0 ? (
            <span className="routine-seat" />
          ) : (
            wakes.slice(0, 3).map((b) => <Planet key={b.id} color={b.avatar} size={wakes.length === 1 ? 168 : 96} />)
          )}
        </span>
        <div className="routine-when">
          <div className="field-group">
            {draft.mode === 'sentence' ? (
              <>
                <label htmlFor={`${id}-sentence`} className="field-hint">
                  {t('routineScheduleLabel')}
                </label>
                <input
                  id={`${id}-sentence`}
                  className="editor-name routine-sentence"
                  dir="auto"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={SCHEDULE_TEXT_MAX}
                  value={draft.sentence}
                  placeholder={creating ? SCHEDULE_EXAMPLES[0] : t('routineScheduleNew')}
                  data-focus="sentence"
                  aria-invalid={scheduleError !== null || undefined}
                  aria-describedby={describe(scheduleError !== null && `${id}-when-error`, `${id}-when-hint`, `${id}-echo`)}
                  onChange={(e) => set('sentence', e.target.value)}
                />
                {whenError}
                <p id={`${id}-when-hint`} className="field-hint">
                  {t(keepsTime ? 'routineScheduleKeepHint' : 'routineScheduleHint')}
                </p>
              </>
            ) : (
              <>
                <p className="field-hint">{t('routineScheduleLabel')}</p>
                <div className="routine-direct">
                  <p>{t(draft.mode === 'cron' ? 'routineDirectCron' : draft.mode === 'event' ? 'routineDirectEvent' : 'routineDirectInterval')}</p>
                  <button type="button" className="btn btn-small" onClick={() => setMode('sentence')}>
                    {t('routineUseSentence')}
                  </button>
                </div>
              </>
            )}
            {examples && (
              <div className="routine-examples" role="group" aria-label={t('routineExamplesLabel')}>
                {SCHEDULE_EXAMPLES.map((example) => (
                  <button
                    key={example}
                    type="button"
                    className="btn btn-small"
                    dir="auto"
                    onClick={() => {
                      set('sentence', example);
                      focusOn('sentence');
                    }}
                  >
                    {example}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* What was understood, then the next three runs: the person checks it before saving. */}
          <div className="routine-echo">
            {!draft.enabled && <p className="routine-paused">{t('routinePaused')}</p>}
            <p id={`${id}-echo`} role="status" className="routine-echo-line" data-reading={reading || undefined}>
              {reading ? (
                t('routineReading')
              ) : echo !== null ? (
                <>
                  <span className="routine-echo-label">{t(keepsTime ? 'routineSetTo' : 'routineUnderstood')}</span> <bdi>{echo}</bdi>
                </>
              ) : (
                ''
              )}
            </p>
            {echo !== null && !reading && draft.mode !== 'event' && (
              <div className="routine-next">
                {runs.length > 0 ? (
                  <>
                    <p className="field-hint">{t(elsewhere ? 'routineNextRunsHere' : 'routineNextRuns')}</p>
                    <ol className="routine-next-list">
                      {runs.map((run) => {
                        const there = formatThere(run, draft.timezone);
                        return (
                          <li key={run} className="routine-next-item">
                            {formatWhen(run, at)}
                            {there !== null && ` (${there})`}
                          </li>
                        );
                      })}
                    </ol>
                  </>
                ) : (
                  <p className="field-hint">{t('routineNoRunAhead')}</p>
                )}
              </div>
            )}
          </div>

          {/* Which days "weekday" means, where the answer to it is read. */}
          {workDays && (
            <fieldset className="field-group">
              <legend className="field-label">{t('routineWorkWeekLabel')}</legend>
              <div className="choices">
                <Choice name={`${id}-week`} checked={draft.workWeek === 'sun_thu'} onChange={() => set('workWeek', 'sun_thu')}>
                  {t('routineWorkWeekSunThu')}
                </Choice>
                <Choice name={`${id}-week`} checked={draft.workWeek === 'mon_fri'} onChange={() => set('workWeek', 'mon_fri')}>
                  {t('routineWorkWeekMonFri')}
                </Choice>
              </div>
            </fieldset>
          )}

          <details className="editor-fold routine-time" open={timeOpen} onToggle={(e) => setTimeOpen(e.currentTarget.open)}>
            <summary className="row">
              <LineIcon name="chevron" size={16} className="editor-more-mark" />
              <span className="row-text">
                <span>{t('routineTimeAnother')}</span>
                <span>{t('routineTimeAnotherHint')}</span>
              </span>
            </summary>
            <div className="routine-time-body">
              <fieldset className="field-group">
                <legend className="field-label">{t('routineModeLabel')}</legend>
                <div className="choices">
                  <Choice name={`${id}-mode`} checked={draft.mode === 'sentence'} onChange={() => setMode('sentence')}>
                    {t('routineModeSentence')}
                  </Choice>
                  <Choice name={`${id}-mode`} checked={draft.mode === 'interval'} onChange={() => setMode('interval')}>
                    {t('routineModeInterval')}
                  </Choice>
                  <Choice name={`${id}-mode`} checked={draft.mode === 'event'} onChange={() => setMode('event')}>
                    {t('routineModeEvent')}
                  </Choice>
                  <Choice name={`${id}-mode`} checked={draft.mode === 'cron'} onChange={() => setMode('cron')}>
                    {t('routineModeCron')}
                  </Choice>
                </div>
              </fieldset>
              {draft.mode === 'event' && (
                <div className="routine-event">
                  <div className="field-group">
                    <label htmlFor={`${id}-source`} className="field-label">
                      {t('routineEventSourceLabel')}
                    </label>
                    <select
                      id={`${id}-source`}
                      className="field"
                      value={draft.eventSource}
                      data-focus="event"
                      onChange={(e) => {
                        const picked = EVENT_SOURCES.find((source) => source === e.target.value);
                        if (picked) set('eventSource', picked);
                      }}
                    >
                      {EVENT_SOURCES.map((source) => (
                        <option key={source} value={source}>
                          {t(EVENT_SOURCE_TEXT[source])}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field-group">
                    <label htmlFor={`${id}-event`} className="field-label">
                      {t('routineEventNameLabel')}
                    </label>
                    <input
                      id={`${id}-event`}
                      className="field routine-code"
                      autoComplete="off"
                      spellCheck={false}
                      maxLength={40}
                      value={draft.eventName}
                      placeholder={EVENT_EXAMPLE}
                      aria-invalid={directError('eventInvalid')}
                      aria-describedby={describe(scheduleError !== null && `${id}-when-error`, `${id}-event-hint`, `${id}-echo`)}
                      onChange={(e) => set('eventName', e.target.value)}
                    />
                  </div>
                  {whenError}
                  <p id={`${id}-event-hint`} className="field-hint">
                    {t('routineEventHint')}
                  </p>
                </div>
              )}
              {draft.mode === 'cron' && (
                <div className="field-group">
                  <label htmlFor={`${id}-cron`} className="field-label">
                    {t('routineCronLabel')}
                  </label>
                  <input
                    id={`${id}-cron`}
                    className="field routine-code"
                    autoComplete="off"
                    spellCheck={false}
                    maxLength={100}
                    value={draft.cron}
                    placeholder="0 9 * * *"
                    data-focus="cron"
                    aria-invalid={directError('cronInvalid')}
                    aria-describedby={describe(scheduleError !== null && `${id}-when-error`, `${id}-cron-hint`, `${id}-echo`)}
                    onChange={(e) => set('cron', e.target.value)}
                  />
                  {whenError}
                  <p id={`${id}-cron-hint`} className="field-hint">
                    {t('routineCronHint')}
                  </p>
                </div>
              )}
              {draft.mode === 'interval' && (
                <div className="field-group">
                  <label htmlFor={`${id}-minutes`} className="field-label">
                    {t('routineMinutesLabel')}
                  </label>
                  <input
                    id={`${id}-minutes`}
                    className="field routine-minutes"
                    inputMode="numeric"
                    autoComplete="off"
                    value={draft.minutes}
                    data-focus="interval"
                    aria-invalid={directError('minutesInvalid')}
                    aria-describedby={describe(scheduleError !== null && `${id}-when-error`, `${id}-minutes-hint`, `${id}-echo`)}
                    onChange={(e) => set('minutes', e.target.value)}
                  />
                  {whenError}
                  <p id={`${id}-minutes-hint`} className="field-hint">
                    {t('routineMinutesHint')}
                  </p>
                </div>
              )}
              <div className="field-group">
                <label htmlFor={`${id}-zone`} className="field-label">
                  {t('routineZoneLabel')}
                </label>
                <select id={`${id}-zone`} className="field routine-zone" value={draft.timezone} onChange={(e) => set('timezone', e.target.value)}>
                  {zones}
                </select>
              </div>
            </div>
          </details>
        </div>
      </div>

      <EditorPart id={`${id}-who`} title={t('routineTargetLabel')}>
        {targets.size === 0 ? (
          <EmptyNote
            icon="person"
            action={
              onAddBot && (
                <AddBotButton
                  onPress={() => {
                    onClose();
                    onAddBot();
                  }}
                />
              )
            }
          >
            {t('routineNeedsTarget')}
          </EmptyNote>
        ) : (
          <div role="group" aria-labelledby={`${id}-who`} aria-describedby={describe(targetError !== null && `${id}-who-error`, `${id}-who-hint`)} className="field-group">
            {/* A group's error stands at its top, where the focus lands. */}
            {targetError !== null && (
              <p id={`${id}-who-error`} className="field-error">
                {targetError}
              </p>
            )}
            <p id={`${id}-who-hint`} className="field-hint">
              {t('routineTargetHint')}
            </p>
            {bots.length > 0 && (
              <div className="choices" role="group" aria-label={t('botsNav')}>
                {bots.map((b) => target(`bot:${b.id}`, b.name, <Planet color={b.avatar} size={28} reducedMotion />))}
              </div>
            )}
            {rooms.length > 0 && (
              <div className="choices" role="group" aria-label={t('roomsNav')}>
                {rooms.map((r) => target(`room:${r.id}`, r.name, <LineIcon name="room" />))}
              </div>
            )}
          </div>
        )}
      </EditorPart>

      <EditorPart id={`${id}-sends`} title={t('routineGroupSends')}>
        <div className="field-group">
          <label htmlFor={`${id}-prompt`} className="field-label">
            {t('routinePromptLabel')}
          </label>
          <textarea
            id={`${id}-prompt`}
            className="field"
            dir="auto"
            rows={4}
            maxLength={ROUTINE_PROMPT_MAX}
            value={draft.prompt}
            data-focus="prompt"
            aria-invalid={promptError !== null || undefined}
            aria-describedby={describe(promptError !== null && `${id}-prompt-error`, `${id}-prompt-hint`, `${id}-prompt-count`)}
            onChange={(e) => set('prompt', e.target.value)}
          />
          {promptError !== null && (
            <p id={`${id}-prompt-error`} className="field-error">
              {promptError}
            </p>
          )}
          <div className="editor-under">
            <p id={`${id}-prompt-hint`} className="field-hint">
              {t('routinePromptHint')}
            </p>
            <FieldCount id={`${id}-prompt-count`} text={count(draft.prompt.length, ROUTINE_PROMPT_MAX)} used={draft.prompt.length} max={ROUTINE_PROMPT_MAX} />
          </div>
        </div>
        <div className="field-group">
          <label htmlFor={`${id}-name`} className="field-label">
            {t('routineNameLabel')}
          </label>
          <input
            id={`${id}-name`}
            className="field"
            dir="auto"
            autoComplete="off"
            spellCheck={false}
            maxLength={ROUTINE_NAME_MAX}
            value={draft.name}
            data-focus="name"
            aria-invalid={nameError !== null || undefined}
            aria-describedby={describe(nameError !== null && `${id}-name-error`, `${id}-name-hint`, `${id}-name-count`)}
            onChange={(e) => set('name', e.target.value)}
          />
          {nameError !== null && (
            <p id={`${id}-name-error`} className="field-error">
              {nameError}
            </p>
          )}
          <div className="editor-under">
            <p id={`${id}-name-hint`} className="field-hint">
              {t('routineNameHint')}
            </p>
            <FieldCount id={`${id}-name-count`} text={count(draft.name.length, ROUTINE_NAME_MAX)} used={draft.name.length} max={ROUTINE_NAME_MAX} />
          </div>
        </div>
      </EditorPart>

      <EditorPart id={`${id}-keeps`} title={t('routineGroupKeeps')}>
        <p className="routine-honest">
          {t('routineHonest')} {t(draft.catchUp === 'run_once' ? 'routineHonestCatchUp' : 'routineHonestSkip')}
        </p>
        {/* P5-B2: how often it runs, what a run has cost lately, and whether it would pass its cap today. */}
        <RoutineForecastLine bridge={bridge} routineId={routine?.id ?? null} money={money} />
        <div className="routine-switches">
          <label className="setting">
            <span className="routine-switch-text">
              <span className="field-label">{t('routineEnabledLabel')}</span>
              <span className="field-hint">{t(draft.enabled ? 'routineEnabledOn' : 'routineEnabledOff')}</span>
            </span>
            <input type="checkbox" role="switch" checked={draft.enabled} onChange={(e) => set('enabled', e.target.checked)} />
          </label>
          <label className="setting">
            <span className="routine-switch-text">
              <span className="field-label">{t('routineNotifyLabel')}</span>
              <span className="field-hint">{t(draft.notify ? 'routineNotifyOn' : 'routineNotifyOff')}</span>
            </span>
            <input type="checkbox" role="switch" checked={draft.notify} onChange={(e) => set('notify', e.target.checked)} />
          </label>
        </div>
        {wakes.some(usesOpenCode) && <p className="field-hint">{t('openCodeSpending')}</p>}
        {/* A cap saved before its bots left their key does nothing now: said, and it can go. */}
        {!money && !draft.noCap && (
          <KeptCap
            text={fillTemplate(t('routineCapKept'), { amount: capWords(draft.cap) })}
            onRemove={() => {
              change((d) => ({ ...d, noCap: true, cap: '' }));
              focusOn('more');
            }}
          />
        )}
      </EditorPart>

      <details className="editor-fold editor-more" open={moreOpen} onToggle={(e) => setMoreOpen(e.currentTarget.open)}>
        <summary className="row" data-focus="more">
          <LineIcon name="chevron" size={16} className="editor-more-mark" />
          <span className="row-text">
            <span>{t('botMoreOptions')}</span>
            <span>{t(money ? 'routineMoreHint' : 'routineMoreHintPlan')}</span>
          </span>
        </summary>
        <div className="editor-more-body">
          <fieldset className="field-group">
            <legend className="field-label">{t('routineCatchUpLabel')}</legend>
            <div className="choice-rows">
              <ChoiceRow
                name={`${id}-catch`}
                checked={draft.catchUp === 'run_once'}
                onChange={() => set('catchUp', 'run_once')}
                label={t('routineCatchUpOnce')}
                hint={t('routineCatchUpOnceHint')}
              />
              <ChoiceRow
                name={`${id}-catch`}
                checked={draft.catchUp === 'skip'}
                onChange={() => set('catchUp', 'skip')}
                label={t('routineCatchUpSkip')}
                hint={t('routineCatchUpSkipHint')}
              />
            </div>
          </fieldset>
          <fieldset className="field-group">
            <legend className="field-label">{t('routineThreadLabel')}</legend>
            <div className="choice-rows">
              <ChoiceRow
                name={`${id}-thread`}
                checked={draft.threadMode === 'same'}
                onChange={() => set('threadMode', 'same')}
                label={t('routineThreadSame')}
                hint={t('routineThreadSameHint')}
              />
              <ChoiceRow
                name={`${id}-thread`}
                checked={draft.threadMode === 'new'}
                onChange={() => set('threadMode', 'new')}
                label={t('routineThreadNew')}
                hint={t('routineThreadNewHint')}
              />
            </div>
          </fieldset>
          {/* P2-B7 scope 'routine': the same cap a room has. */}
          {money && (
            <CapField
              legend={t('routineCapLabel')}
              hint={t('routineCapHint')}
              amountHint={t('botBudgetHint')}
              noCap={draft.noCap}
              amount={draft.cap}
              error={shown('cap')}
              onNoCap={() => set('noCap', true)}
              onCap={() => {
                set('noCap', false);
                focusOn('budget');
              }}
              onAmount={(cap) => set('cap', cap)}
            />
          )}
        </div>
      </details>

      {routine && (
        <EditorPart id={`${id}-this`} title={t('routineGroupThis')}>
          <div className="editor-actions">
            <button type="button" className="btn btn-small" aria-disabled={busy || undefined} onClick={() => void runNow()}>
              {t('routineRunNow')}
            </button>
            <button
              type="button"
              className="btn btn-bad btn-small"
              data-focus="delete"
              onClick={() => {
                setNote(null);
                setConfirming(true);
                focusOn('keep');
              }}
            >
              {t('routineDelete')}
            </button>
          </div>
        </EditorPart>
      )}
    </EditorSheet>
  );
}
