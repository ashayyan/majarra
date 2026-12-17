/**
 * The logbook's data (P4-F1): which kinds a filter asks main for, entries grouped by local day,
 * live entries merged in at the top, each entry in plain words, and the "on the road now" steps
 * read from run.event. Pure functions; LogbookScreen and useLogbook hold the state.
 *
 * Summaries come from main already redacted (P4-B3). They are English machine text ("created:
 * Rawi", "Bash: approved by user"); the shapes main writes are read back into the UI language
 * here, and anything else is shown as written, never guessed at.
 */
import type { AuditEntry, AuditKind } from '../bridge';
import type { RunEvent } from '../chat/chatState';
import { toolKind } from '../chat/tools';
import { fillTemplate } from '../galaxy/model';
import { translate, type Locale, type MessageKey } from '../i18n';
import type { IconName } from '../sprites';
import { formatDayLong, localDay } from '../usage/format';

/** Entries one audit.list page asks for. */
export const LOG_PAGE = 50;

// ---------- Filters ----------

export type LogKindFilter = 'all' | 'tools' | 'approvals' | 'stops' | 'team' | 'keys' | 'routines' | 'jobs' | 'god';

export const KIND_FILTERS: readonly { id: LogKindFilter; label: MessageKey; kinds: readonly AuditKind[] | null }[] = [
  { id: 'all', label: 'logKindAll', kinds: null },
  { id: 'tools', label: 'logKindTools', kinds: ['tool_call'] },
  { id: 'approvals', label: 'logKindApprovals', kinds: ['approval_decision'] },
  { id: 'stops', label: 'logKindStops', kinds: ['run_stop'] },
  { id: 'team', label: 'logKindTeam', kinds: ['bot_change', 'room_change'] },
  { id: 'keys', label: 'logKindKeys', kinds: ['secret_put', 'secret_delete'] },
  { id: 'routines', label: 'logKindRoutines', kinds: ['routine_change', 'routine_run'] },
  { id: 'jobs', label: 'logKindJobs', kinds: ['job_change'] },
  { id: 'god', label: 'logKindGod', kinds: ['god_mode'] },
];

export interface LogFilter {
  kind: LogKindFilter;
  /** Only entries naming this bot; null: every bot (and entries with none). */
  botId: string | null;
}

export const NO_FILTER: LogFilter = Object.freeze({ kind: 'all', botId: null });

/** The kinds audit.list is asked for; undefined for every kind. */
export function kindsOf(kind: LogKindFilter): AuditKind[] | undefined {
  const kinds = KIND_FILTERS.find((f) => f.id === kind)?.kinds;
  return kinds ? [...kinds] : undefined;
}

/** The audit.list / audit.export filter fields for a logbook filter (absent keys: no filter). */
export function filterPayload(filter: LogFilter): { kinds?: AuditKind[]; botId?: string } {
  const kinds = kindsOf(filter.kind);
  return { ...(kinds && { kinds }), ...(filter.botId !== null && { botId: filter.botId }) };
}

/** Does a live entry belong in the list the filter shows? Same rules as main's query. */
export function matchesFilter(entry: AuditEntry, filter: LogFilter): boolean {
  const kinds = kindsOf(filter.kind);
  if (kinds && !kinds.includes(entry.kind)) return false;
  return filter.botId === null || entry.botId === filter.botId;
}

// ---------- List ----------

/** Newest first by id (the log's own order), each id once: pages and live pushes may overlap. */
export function mergeEntries(current: readonly AuditEntry[], incoming: readonly AuditEntry[]): AuditEntry[] {
  const byId = new Map<number, AuditEntry>();
  for (const e of current) byId.set(e.id, e);
  for (const e of incoming) byId.set(e.id, e);
  return [...byId.values()].sort((a, b) => b.id - a.id);
}

export interface LogDay {
  /** Local day, YYYY-MM-DD; '' for an entry whose time does not parse. */
  day: string;
  entries: AuditEntry[];
}

/** Entries (newest first) in runs of one local day each, in the order given. */
export function groupByDay(entries: readonly AuditEntry[]): LogDay[] {
  const days: LogDay[] = [];
  for (const entry of entries) {
    const day = localDay(entry.at) ?? '';
    const last = days.at(-1);
    if (last && last.day === day) last.entries.push(entry);
    else days.push({ day, entries: [entry] });
  }
  return days;
}

const pad = (n: number) => String(n).padStart(2, '0');
const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** A day's heading: Today, Yesterday, else the date in words. */
export function dayLabel(day: string, locale: Locale, now: Date = new Date()): string {
  if (day === '') return translate(locale, 'logDayUnknown');
  if (day === dayKey(now)) return translate(locale, 'logToday');
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (day === dayKey(yesterday)) return translate(locale, 'logYesterday');
  return formatDayLong(day, locale);
}

// ---------- Words ----------

/** One piece of a line: plain text, or a name or tool shown isolated (bdi), left to right for engine text. */
export interface LinePart {
  text: string;
  /** Engine or system text (a tool name, a key label): written left to right. */
  ltr?: boolean;
}

export interface EntryWords {
  /** The kind in plain words, next to its icon. */
  tag: MessageKey;
  icon: IconName;
  /** A translated template; each {slot} is filled with an isolated part. */
  template: MessageKey;
  parts: Readonly<Record<string, LinePart>>;
  /** Engine text under the line (a tool's target), left to right; null for none. */
  detail: string | null;
}

const TAG: Readonly<Record<AuditKind, MessageKey>> = {
  tool_call: 'logTagTool',
  approval_decision: 'logTagApproval',
  run_stop: 'logTagStop',
  secret_put: 'logTagKey',
  secret_delete: 'logTagKey',
  bot_change: 'logTagPlanet',
  room_change: 'logTagRoom',
  routine_change: 'logTagRoutine',
  routine_run: 'logTagRoutine',
  job_change: 'logTagJob',
  god_mode: 'logTagGod',
};

const ICON: Readonly<Record<AuditKind, IconName>> = {
  tool_call: 'other',
  approval_decision: 'gate',
  run_stop: 'halt',
  secret_put: 'key',
  secret_delete: 'key',
  bot_change: 'planet',
  room_change: 'stars',
  routine_change: 'time',
  routine_run: 'time',
  job_change: 'resume',
  god_mode: 'gate',
};

/** Field names main lists after an update ("updated: Rawi (name, rolePrompt)"), in words. */
const FIELD: Readonly<Record<string, MessageKey>> = {
  name: 'logFieldName',
  avatar: 'logFieldAvatar',
  rolePrompt: 'logFieldRole',
  description: 'logFieldAbout',
  model: 'logFieldModel',
  approvalLevel: 'logFieldApproval',
  budgetDaily: 'logFieldBudget',
  tone: 'logFieldTone',
  engine: 'logFieldEngine',
  memberIds: 'logFieldMembers',
  leadBotId: 'logFieldLead',
  capDaily: 'logFieldCap',
  prompt: 'logFieldPrompt',
  schedule: 'logFieldSchedule',
  timezone: 'logFieldTimezone',
  enabled: 'logFieldEnabled',
  catchUp: 'logFieldCatchUp',
  threadMode: 'logFieldThread',
  notify: 'logFieldNotify',
  botId: 'logFieldBot',
  roomId: 'logFieldRoom',
};

const DECISION: Readonly<Record<string, MessageKey>> = {
  'approved user': 'logApprovedByYou',
  'denied user': 'logDeniedByYou',
  'denied timeout': 'logDeniedTimeout',
  'denied run_ended': 'logDeniedRunEnded',
  'approved policy': 'logApprovedByPolicy',
};

const ROUTINE_STATUS: Readonly<Record<string, MessageKey>> = {
  running: 'logRoutineRunning',
  done: 'logRoutineDone',
  error: 'logRoutineError',
  cancelled: 'logRoutineCancelled',
  refused: 'logRoutineRefused',
  skipped: 'logRoutineSkipped',
  missed: 'logRoutineMissed',
};

const ROUTINE_TRIGGER: Readonly<Record<string, MessageKey>> = {
  schedule: 'logTriggerSchedule',
  catch_up: 'logTriggerCatchUp',
  manual: 'logTriggerManual',
  event: 'logTriggerEvent',
};

/** What a goal-mode job waits on (main's block kinds), in words. */
const JOB_BLOCK: Readonly<Record<string, MessageKey>> = {
  login: 'logJobBlockLogin',
  payment: 'logJobBlockPayment',
  captcha: 'logJobBlockCaptcha',
  decision: 'logJobBlockDecision',
  cap: 'logJobBlockCap',
  stuck: 'logJobBlockStuck',
  run_check: 'logJobBlockRunCheck',
  clarify: 'logJobBlockClarify',
};

const JOB_EVENT: Readonly<Record<string, MessageKey>> = {
  started: 'logJobStarted',
  answered: 'logJobAnswered',
  done: 'logJobDone',
  failed: 'logJobFailed',
  cancelled: 'logJobCancelled',
};

/** "<goal>: <event>" from main's job runner, in words; anything else is shown as written. */
function jobEntry(entry: AuditEntry, tag: MessageKey, icon: IconName, locale: Locale): EntryWords {
  const m = /^(.+): (started|answered|done|failed|cancelled|planned (\d+) steps?|step (\d+) (passed|failed)|blocked \((\w+)\))$/s.exec(entry.summary);
  if (!m) return raw(entry, tag, icon);
  const name = { text: m[1] ?? '' };
  const event = m[2] ?? '';
  const plain = JOB_EVENT[event];
  if (plain) return { tag, icon, template: plain, parts: { name }, detail: null };
  if (m[3] !== undefined) {
    const template: MessageKey = m[3] === '1' ? 'logJobPlannedOne' : 'logJobPlanned';
    return { tag, icon, template, parts: { name, count: { text: m[3], ltr: true } }, detail: null };
  }
  if (m[4] !== undefined) {
    const template: MessageKey = m[5] === 'passed' ? 'logJobStepPassed' : 'logJobStepFailed';
    return { tag, icon, template, parts: { name, step: { text: m[4], ltr: true } }, detail: null };
  }
  const reason = JOB_BLOCK[m[6] ?? ''];
  if (!reason) return raw(entry, tag, icon);
  return { tag, icon, template: 'logJobBlocked', parts: { name, reason: { text: translate(locale, reason) } }, detail: null };
}

const LIST_SEP: Readonly<Record<Locale, string>> = { ar: '، ', en: ', ' };

/** "name, rolePrompt" in words; a field the UI has no word for is shown as main wrote it. */
function fieldList(raw: string, locale: Locale): string {
  return raw
    .split(',')
    .map((f) => f.trim())
    .filter(Boolean)
    .map((f) => {
      const key = FIELD[f];
      return key ? translate(locale, key) : f;
    })
    .join(LIST_SEP[locale]);
}

const raw = (entry: AuditEntry, tag: MessageKey, icon: IconName): EntryWords => ({
  tag,
  icon,
  template: 'logRaw',
  parts: { text: { text: entry.summary, ltr: true } },
  detail: null,
});

/** A change to a bot, room or routine: created / updated (fields) / archived / deleted. */
function change(
  entry: AuditEntry,
  locale: Locale,
  keys: { created: MessageKey; updated: MessageKey; archived?: MessageKey; deleted: MessageKey },
): EntryWords {
  const tag = TAG[entry.kind];
  const icon = ICON[entry.kind];
  const s = entry.summary;
  if (keys.archived && s === 'archived') return { tag, icon, template: keys.archived, parts: {}, detail: null };
  if (s === 'deleted') return { tag, icon, template: keys.deleted, parts: { name: { text: '' } }, detail: null };
  const created = /^created: (.+)$/s.exec(s);
  if (created) return { tag, icon, template: keys.created, parts: { name: { text: created[1] ?? '' } }, detail: null };
  const updated = /^updated: (.+?)(?: \(([^()]*)\))?$/s.exec(s);
  if (updated) {
    return {
      tag,
      icon,
      template: keys.updated,
      parts: { name: { text: updated[1] ?? '' }, fields: { text: fieldList(updated[2] ?? '', locale) } },
      detail: null,
    };
  }
  const deleted = /^deleted: (.+)$/s.exec(s);
  if (deleted) return { tag, icon, template: keys.deleted, parts: { name: { text: deleted[1] ?? '' } }, detail: null };
  return raw(entry, tag, icon);
}

/** One entry in plain words, in the UI language. */
export function describeEntry(entry: AuditEntry, locale: Locale): EntryWords {
  const tag = TAG[entry.kind];
  const icon = ICON[entry.kind];
  const s = entry.summary;
  switch (entry.kind) {
    case 'tool_call': {
      const [tool = s, target = null] = splitTool(s);
      return { tag, icon: toolKind(tool), template: 'logUsedTool', parts: { tool: { text: tool, ltr: true } }, detail: target };
    }
    case 'approval_decision': {
      const m = /^(.+): (approved|denied) by (\w+)$/s.exec(s);
      const key = m ? DECISION[`${m[2]} ${m[3]}`] : undefined;
      if (!m || !key) return raw(entry, tag, icon);
      return { tag, icon, template: key, parts: { tool: { text: m[1] ?? '', ltr: true } }, detail: null };
    }
    case 'run_stop': {
      const kill = /^kill switch: (\d+) running$/.exec(s);
      if (kill) return { tag, icon, template: 'logStopAll', parts: { count: { text: kill[1] ?? '0', ltr: true } }, detail: null };
      const key: MessageKey | undefined = (
        { 'cancelled: app quit': 'logStopQuit', 'stopped: budget': 'logStopBudget', 'stopped: cap': 'logStopCap', cancelled: 'logStopYou' } as const
      )[s];
      return key ? { tag, icon, template: key, parts: {}, detail: null } : raw(entry, tag, icon);
    }
    case 'secret_put':
    case 'secret_delete':
      return {
        tag,
        icon,
        template: entry.kind === 'secret_put' ? 'logKeySaved' : 'logKeyRemoved',
        parts: { label: { text: s, ltr: true } },
        detail: null,
      };
    case 'bot_change':
      return change(entry, locale, { created: 'logBotCreated', updated: 'logChanged', archived: 'logBotArchived', deleted: 'logBotDeleted' });
    case 'room_change':
      return change(entry, locale, { created: 'logRoomCreated', updated: 'logChanged', archived: 'logRoomArchived', deleted: 'logRoomDeleted' });
    case 'routine_change':
      return change(entry, locale, { created: 'logRoutineCreated', updated: 'logChanged', deleted: 'logRoutineDeleted' });
    case 'routine_run': {
      const m = /^(.+): (\w+) \((\w+)(?:, ([A-Z_]+))?\)$/s.exec(s);
      const status = m ? ROUTINE_STATUS[m[2] ?? ''] : undefined;
      const trigger = m ? ROUTINE_TRIGGER[m[3] ?? ''] : undefined;
      if (!m || !status || !trigger) return raw(entry, tag, icon);
      return {
        tag,
        icon,
        template: 'logRoutineRun',
        parts: {
          name: { text: m[1] ?? '' },
          status: { text: translate(locale, status) },
          trigger: { text: translate(locale, trigger) },
        },
        detail: m[4] ?? null,
      };
    }
    case 'job_change':
      return jobEntry(entry, tag, icon, locale);
    // God mode (2026-12-17): on, off and why, each purchase and refusal, as main wrote it.
    case 'god_mode':
      return raw(entry, tag, icon);
  }
}

/** "Bash: git status" → ["Bash", "git status"]; a bare tool name has no target. */
function splitTool(summary: string): [string, string | null] {
  const at = summary.indexOf(': ');
  if (at <= 0) return [summary, null];
  return [summary.slice(0, at), summary.slice(at + 2) || null];
}

/** The line as plain text (tests, the export note, screen reader summaries). */
export function lineText(words: EntryWords, locale: Locale): string {
  const values = Object.fromEntries(Object.entries(words.parts).map(([k, p]) => [k, p.text]));
  return fillTemplate(translate(locale, words.template), values).replace(/\s+/g, ' ').trim();
}

// ---------- On the road now ----------

/** A run's latest tool step or waiting approval, from run.event, while the run lasts. */
export interface LiveStep {
  runId: string;
  threadId: string;
  /** The bot whose run it is (a room member names itself; else the thread's bot); null for a plain chat. */
  botId: string | null;
  kind: 'tool' | 'approval';
  tool: string;
  /** The tool's target or the approval's summary (main redacted both); null for none. */
  target: string | null;
}

/**
 * Approvals that were already waiting when the screen opened (listPendingApprovals), added after
 * the live steps. A run that already has a step, or whose result or error arrived while the
 * question was on its way, is left as it is, so a finished run never comes back.
 */
export function seedPendingSteps(
  steps: readonly LiveStep[],
  seeds: readonly { runId: string; threadId: string; botId: string | null; tool: string; summary: string }[],
  ended: ReadonlySet<string>,
): readonly LiveStep[] {
  const known = new Set(steps.map((s) => s.runId));
  const added: LiveStep[] = [];
  for (const seed of seeds) {
    if (known.has(seed.runId) || ended.has(seed.runId)) continue;
    known.add(seed.runId);
    added.push({ runId: seed.runId, threadId: seed.threadId, botId: seed.botId, kind: 'approval', tool: seed.tool, target: seed.summary || null });
  }
  return added.length === 0 ? steps : [...steps, ...added];
}

/** Newest first; a run's step replaces its earlier one; the run's result or error removes it. */
export function liveStepReducer(
  steps: readonly LiveStep[],
  update: { threadId: string; botId: string | null; event: RunEvent; target?: string | null },
): readonly LiveStep[] {
  const { event } = update;
  const others = () => steps.filter((s) => s.runId !== event.runId);
  switch (event.type) {
    case 'tool_call':
      return [
        { runId: event.runId, threadId: update.threadId, botId: update.botId, kind: 'tool', tool: event.name, target: update.target ?? null },
        ...others(),
      ];
    case 'approval_request':
      return [
        { runId: event.runId, threadId: update.threadId, botId: update.botId, kind: 'approval', tool: event.tool, target: event.summary || null },
        ...others(),
      ];
    case 'result':
    case 'error':
      return steps.some((s) => s.runId === event.runId) ? others() : steps;
    default:
      return steps;
  }
}

/** At most this many runs show on the road at once; the rest wait their turn off screen. */
export const LIVE_MAX = 4;
