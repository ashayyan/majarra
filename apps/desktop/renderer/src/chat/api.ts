import { CHAT_MODES, type ChatMode, type MajarraBridge, type PendingApproval } from '../bridge';
import { TEAM_EFFORTS, type TeamEffort } from '../teams/model';
import { isEngine, type ModelChoice } from './modelChoice';
import { REPLY_WHY_CODES, type CapFigures, type ChatMessage, type EngineErrorCode, type NeverStop, type ReplyWhy, type RunEvent, type ToolEntry } from './chatState';

/** Same limit main applies to a thread title (thread.create). */
export const TITLE_MAX = 60;

const ENGINE_ERROR_CODES: readonly EngineErrorCode[] = [
  'AUTH_REQUIRED',
  'RATE_LIMITED',
  'NETWORK',
  'ENGINE_CRASHED',
  'INVALID_OUTPUT',
  'TEAM_LIMIT',
  'TEAM_REFUSED',
  'UNKNOWN',
];

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const isText = (v: unknown): v is string => typeof v === 'string';
const isId = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

const isUsd = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

const CAP_SCOPES: readonly string[] = ['room', 'routine'];

/** A room or routine cap's figures (P2-B7), as main sends them; null when off-shape. */
function readCap(v: unknown): CapFigures | null {
  if (!isRecord(v) || !(isText(v.scope) && CAP_SCOPES.includes(v.scope)) || !isId(v.scopeId)) return null;
  if (!isUsd(v.capUsd) || !isUsd(v.spentUsd)) return null;
  return { scope: v.scope as CapFigures['scope'], scopeId: v.scopeId, capUsd: v.capUsd, spentUsd: v.spentUsd };
}

/** A budget stop (P2-B5) or a cap stop (P2-B7) as main sends it: only on a cancelled result. */
function isRunStop(v: unknown, status: unknown): boolean {
  if (status !== 'cancelled' || !isRecord(v)) return false;
  if (v.reason === 'cap') return Object.keys(v).length === 5 && readCap(v) !== null;
  return v.reason === 'budget' && isId(v.botId) && isUsd(v.capUsd) && isUsd(v.spentUsd);
}

/** BOT_BUDGET_REACHED's figures (P2-B5); null when main sent none or an off-shape one. */
function readBudget(v: unknown): { capUsd: number; spentUsd: number; botId?: string } | null {
  if (!isRecord(v) || !isUsd(v.capUsd) || !isUsd(v.spentUsd)) return null;
  // In a room the refusal names the member at its cap (P2-B2).
  return { capUsd: v.capUsd, spentUsd: v.spentUsd, ...(isId(v.botId) && { botId: v.botId }) };
}

const FALLBACK_REASONS: readonly string[] = ['AUTH_REQUIRED', 'RATE_LIMITED', 'NETWORK', 'ENGINE_CRASHED', 'UNKNOWN', 'PLAN_FULL'];
const isEngineId = (v: unknown): boolean => isText(v) && v !== '' && v.length <= 200;

/** P3-B7: the backup that answered and why, exactly as main sends it; P3-B12 adds the full plan and its reset. */
function isRunFallback(v: unknown): boolean {
  if (!isRecord(v) || !isEngineId(v.engine) || !isText(v.reason) || !FALLBACK_REASONS.includes(v.reason)) return false;
  const extra = Object.keys(v).filter((k) => k !== 'engine' && k !== 'reason');
  if (!extra.every((k) => k === 'from' || k === 'until')) return false;
  if (v.from !== undefined && !isEngineId(v.from)) return false;
  return v.until === undefined || (typeof v.until === 'number' && Number.isInteger(v.until) && v.until >= 0);
}

function isPlanUnits(v: unknown): boolean {
  return (
    isRecord(v) &&
    (v.unit === 'premium_request' || v.unit === 'acu' || v.unit === 'credit') &&
    typeof v.amount === 'number' &&
    Number.isFinite(v.amount) &&
    v.amount >= 0
  );
}

function readNeverStop(v: unknown): NeverStop | null {
  if (!isRecord(v) || !(v.ruleId === null || isId(v.ruleId))) return null;
  return { ruleId: v.ruleId };
}

function hasEventFields(e: Record<string, unknown>): boolean {
  switch (e.type) {
    case 'text_delta':
      return isText(e.text);
    case 'tool_call':
      return isId(e.toolCallId) && isText(e.name);
    case 'tool_refused':
      return isId(e.toolCallId) && (e.never === undefined || readNeverStop(e.never) !== null);
    case 'approval_request':
      return isId(e.approvalId) && isId(e.toolCallId) && isText(e.tool) && isText(e.summary) && isText(e.risk);
    case 'usage':
      return (
        typeof e.inputTokens === 'number' &&
        typeof e.outputTokens === 'number' &&
        (e.costUsd === undefined || (typeof e.costUsd === 'number' && e.costUsd >= 0)) &&
        // P3-B11: an estimate only with a cost; plan units as one known unit and an amount.
        (e.costEstimated === undefined || (e.costEstimated === true && e.costUsd !== undefined)) &&
        (e.planUnits === undefined || isPlanUnits(e.planUnits))
      );
    case 'result':
      return (
        (e.status === 'completed' || e.status === 'cancelled') &&
        (e.stop === undefined || isRunStop(e.stop, e.status)) &&
        (e.fallback === undefined || isRunFallback(e.fallback))
      );
    case 'error':
      return (
        ENGINE_ERROR_CODES.includes(e.code as EngineErrorCode) && isText(e.message) && typeof e.retryable === 'boolean'
      );
    default:
      return false;
  }
}

/**
 * Check one run.event payload ({ threadId, event }) from main. Anything that does not match
 * the shared RunEvent shape is dropped (null), never half-rendered.
 */
export function readRunEvent(raw: unknown): { threadId: string; event: RunEvent } | null {
  if (!isRecord(raw) || !isId(raw.threadId) || !isRecord(raw.event)) return null;
  const e = raw.event;
  if (!isId(e.runId) || !Number.isInteger(e.seq) || (e.seq as number) < 0) return null;
  if (!hasEventFields(e)) return null;
  // P2-B2: a room member's run names the member on the payload; the reducer reads it on the event.
  if (raw.botId !== undefined && !isId(raw.botId)) return null;
  const event = (isId(raw.botId) ? { ...e, botId: raw.botId } : e) as unknown as RunEvent;
  return { threadId: raw.threadId, event };
}

/** A run that began, from the same channel; null for every other event. */
export function readRunStart(raw: unknown): { threadId: string; runId: string; botId?: string } | null {
  if (!isRecord(raw) || !isId(raw.threadId) || !isRecord(raw.event) || raw.event.type !== 'run_started' || !isId(raw.event.runId)) return null;
  return { threadId: raw.threadId, runId: raw.event.runId, ...(isId(raw.botId) && { botId: raw.botId }) };
}

export type Called = { ok: true; data: unknown } | { ok: false; code: string; budget?: unknown; cap?: unknown };

/** Never throws, and never passes main's error text on: the UI only gets a code. */
export async function call(run: () => Promise<unknown>): Promise<Called> {
  let answer: unknown;
  try {
    answer = await run();
  } catch {
    return { ok: false, code: 'UNAVAILABLE' };
  }
  if (!isRecord(answer) || typeof answer.ok !== 'boolean') return { ok: false, code: 'BAD_RESPONSE' };
  if (!answer.ok) {
    const code = isRecord(answer.error) && isText(answer.error.code) ? answer.error.code : 'BAD_RESPONSE';
    // P2-B5: a budget refusal carries the figures the note shows; nothing else is passed on.
    if (code === 'BOT_BUDGET_REACHED' && isRecord(answer.error)) return { ok: false, code, budget: answer.error.budget };
    // P2-B7: a room (or routine) cap refusal carries the scope and figures, likewise.
    if ((code === 'ROOM_CAP_REACHED' || code === 'ROUTINE_CAP_REACHED') && isRecord(answer.error)) {
      return { ok: false, code, cap: answer.error.cap };
    }
    return { ok: false, code };
  }
  return { ok: true, data: answer.data };
}

export interface LoadedThread {
  id: string;
  title: string;
  messages: ChatMessage[];
  /** Older messages exist before this page (P1.5-F2). */
  hasMore: boolean;
  /** The chat's own model (owner, 2026-12-11; P8-F2 /model); absent: the bot's or the default. */
  model?: string;
  /** The chat's own mode; absent: the bot's level, or a plain chat's default. */
  mode?: ChatMode;
  /** The chat's own engine; absent: the bot's or the default. */
  engine?: string;
  /** How long the engine thinks in this chat; absent: its own level. */
  effort?: TeamEffort;
  /** Set when the chat is a bot's. */
  botId?: string;
  /** The chat's newest run failed: its code and whether it left text. Absent otherwise. */
  runError?: { code: EngineErrorCode; kept: boolean };
}

/** thread.get's lastRunError, or null when absent or off-shape (no note beats a wrong one). */
function readRunError(v: unknown): { code: EngineErrorCode; kept: boolean } | null {
  if (!isRecord(v) || typeof v.kept !== 'boolean' || !isText(v.code)) return null;
  const code = ENGINE_ERROR_CODES.find((c) => c === v.code);
  return code === undefined ? null : { code, kept: v.kept };
}

/** One history page (P1.5-F2): the newest `limit` messages, or those just before `before`. */
export interface HistoryPage {
  limit: number;
  before?: string;
}

const TOOL_RUN_STATUSES = ['pending', 'approved', 'denied', 'done', 'error'];

/** Which run is on a step now: undefined when none is, null when off-shape. */
function readLive(v: unknown): ToolEntry['live'] | null {
  if (v === undefined) return undefined;
  return isRecord(v) && isId(v.runId) && isId(v.toolCallId) ? { runId: v.runId, toolCallId: v.toolCallId } : null;
}

/** A stored tool row from a history page: name, target and status; the input is fetched on open. */
function readStoredTool(v: unknown): ToolEntry | null {
  if (!isRecord(v) || !isId(v.id) || !isText(v.name) || !TOOL_RUN_STATUSES.includes(v.status as string)) return null;
  if (v.target !== null && !isText(v.target)) return null;
  const never = v.status === 'denied' ? readNeverStop(v.never) : null;
  const live = readLive(v.live);
  if (live === null) return null;
  // done and approved (the engine reported no end) ran; error and pending (never decided) did not finish.
  const state = v.status === 'done' || v.status === 'approved' || live ? 'done' : 'stopped';
  return {
    toolCallId: v.id,
    name: v.name,
    input: undefined,
    state,
    storedId: v.id,
    target: v.target,
    ...(v.status === 'denied' && { denied: true }),
    ...(never && { never }),
    ...(v.status === 'denied' && v.unanswered === true && { unanswered: true }),
    ...(live && { live }),
    ...(live && v.status === 'approved' && { allowed: true }),
  };
}

/** A reply's stored steps: the run at work is on the last of those that are not over. */
function readStoredTools(rows: readonly unknown[]): (ToolEntry | null)[] {
  const tools = rows.map(readStoredTool);
  const at = tools.length - 1;
  return tools[at]?.live ? tools.with(at, { ...(tools[at] as ToolEntry), state: 'running' }) : tools;
}

/** Why a stored reply came from elsewhere, or null when absent or off-shape. */
function readWhy(v: unknown): ReplyWhy | null {
  if (!isRecord(v) || !isText(v.detail)) return null;
  const code = REPLY_WHY_CODES.find((c) => c === v.code);
  return code === undefined ? null : { code, detail: v.detail };
}

export async function getThread(
  bridge: MajarraBridge,
  threadId: string,
  page?: HistoryPage,
): Promise<{ ok: true; thread: LoadedThread } | { ok: false; code: string }> {
  const r = await call(() => bridge.invoke('thread.get', page ? { threadId, ...page } : { threadId }));
  if (!r.ok) return r;
  if (r.data === null) return { ok: false, code: 'NOT_FOUND' };
  const d = r.data;
  if (!isRecord(d) || !isId(d.id) || !isText(d.title) || !Array.isArray(d.messages)) {
    return { ok: false, code: 'BAD_RESPONSE' };
  }
  const messages: ChatMessage[] = [];
  for (const m of d.messages as unknown[]) {
    if (!isRecord(m) || !isId(m.id) || !isText(m.text)) return { ok: false, code: 'BAD_RESPONSE' };
    // Tool and system rows belong to P1-F2b; the chat view shows the conversation only.
    if (m.role !== 'user' && m.role !== 'assistant') continue;
    const message: ChatMessage = { id: m.id, role: m.role, text: m.text, ...(isText(m.createdAt) && { at: m.createdAt }) };
    // P2-B2: who wrote a reply in a room.
    if (m.role === 'assistant' && isId(m.botId)) message.botId = m.botId;
    const why = m.role === 'assistant' ? readWhy(m.why) : null;
    if (why) message.why = why;
    // P7-B1: a note the person handed a run while it worked.
    if (m.role === 'user' && m.steering === true) message.steering = true;
    if (m.role === 'user' && m.fromBot === true) message.fromBot = true;
    if (m.role === 'assistant' && m.tools !== undefined) {
      if (!Array.isArray(m.tools)) return { ok: false, code: 'BAD_RESPONSE' };
      const tools = readStoredTools(m.tools);
      if (tools.some((t) => t === null)) return { ok: false, code: 'BAD_RESPONSE' };
      if (tools.length > 0) message.tools = tools as ToolEntry[];
    }
    messages.push(message);
  }
  const runError = readRunError(d.lastRunError);
  const mode = readMode(d.mode);
  const effort = readEffort(d.effort);
  return {
    ok: true,
    thread: {
      id: d.id,
      title: d.title,
      messages,
      hasMore: d.hasMore === true,
      ...(isText(d.model) && d.model !== '' && { model: d.model }),
      ...(isText(d.engine) && d.engine !== '' && { engine: d.engine }),
      ...(effort !== undefined && { effort }),
      ...(mode !== null && { mode }),
      ...(isId(d.botId) && { botId: d.botId }),
      ...(runError && { runError }),
    },
  };
}

const readEffort = (v: unknown): TeamEffort | undefined => TEAM_EFFORTS.find((e) => e === v);

/**
 * What a chat runs on for its later messages. Main is told what changes from `now`: the engine and the
 * thinking level stay as they are when they are left out. Never throws.
 */
export async function setThreadModel(
  bridge: MajarraBridge,
  threadId: string,
  next: ModelChoice,
  now: ModelChoice,
): Promise<{ ok: true; choice: ModelChoice } | { ok: false; code: string }> {
  const r = await call(() =>
    bridge.invoke('thread.setModel', {
      threadId,
      model: next.model === '' ? null : next.model,
      ...(next.engine !== now.engine && { engine: next.engine }),
      ...(next.effort !== now.effort && { effort: next.effort }),
    }),
  );
  if (!r.ok) return r;
  const d = r.data;
  if (!isRecord(d) || d.id !== threadId) return { ok: false, code: 'BAD_RESPONSE' };
  return { ok: true, choice: { engine: isEngine(d.engine) ? d.engine : null, model: isText(d.model) ? d.model : '', effort: readEffort(d.effort) ?? null } };
}

const readMode = (v: unknown): ChatMode | null => CHAT_MODES.find((m) => m === v) ?? null;

/** A chat's mode for its later messages; null is the bot's level, or a plain chat's default. Never throws. */
export async function setThreadMode(
  bridge: MajarraBridge,
  threadId: string,
  mode: ChatMode | null,
): Promise<{ ok: true; mode: ChatMode | null } | { ok: false; code: string }> {
  const r = await call(() => bridge.invoke('thread.setMode', { threadId, mode }));
  if (!r.ok) return r;
  if (!isRecord(r.data) || r.data.id !== threadId) return { ok: false, code: 'BAD_RESPONSE' };
  return { ok: true, mode: readMode(r.data.mode) };
}

/** An opened stored tool row's full input (tool.get, P1.5-F2). Never throws. */
export async function getToolDetail(
  bridge: MajarraBridge,
  toolRunId: string,
): Promise<{ ok: true; input: string } | { ok: false; code: string }> {
  const r = await call(() => bridge.invoke('tool.get', { toolRunId }));
  if (!r.ok) return r;
  if (r.data === null) return { ok: false, code: 'NOT_FOUND' };
  if (!isRecord(r.data) || r.data.id !== toolRunId || !isText(r.data.input)) return { ok: false, code: 'BAD_RESPONSE' };
  return { ok: true, input: r.data.input };
}

/** A chat's name from the words it starts with. By code point, so a cut never lands inside a surrogate pair. */
export const titleFrom = (words: string): string => Array.from(words.trim().replace(/\s+/g, ' ')).slice(0, TITLE_MAX).join('');

export async function createThread(
  bridge: MajarraBridge,
  prompt: string,
  /** P2-F2: the thread belongs to this bot (thread.create {botId}) or room ({roomId}), never both. */
  owner?: string | { botId?: string; roomId?: string },
  /** The chat's own mode and model; a room keeps its members' own, so they are dropped there. */
  picks?: { mode?: ChatMode; model?: string },
  /** The person read that the words hold a key and wants them sent as they are; the chat's name still leaves it out. */
  secretOk = false,
): Promise<{ ok: true; threadId: string } | { ok: false; code: string }> {
  const title = titleFrom(prompt);
  // Main looks for a key in all the words, also in what the name leaves out.
  const said = { title, ...(title !== prompt.trim() && { words: prompt }), ...(secretOk && { secretOk: true as const }) };
  const { botId, roomId } = typeof owner === 'string' ? { botId: owner, roomId: undefined } : (owner ?? {});
  const own = {
    ...(picks?.mode !== undefined && { mode: picks.mode }),
    ...(picks?.model !== undefined && picks.model !== '' && { model: picks.model }),
  };
  const payload = roomId ? { ...said, roomId } : botId ? { ...said, botId, ...own } : { ...said, ...own };
  const r = await call(() => bridge.invoke('thread.create', payload));
  if (!r.ok) return r;
  if (!isRecord(r.data) || !isId(r.data.id)) return { ok: false, code: 'BAD_RESPONSE' };
  return { ok: true, threadId: r.data.id };
}

export type ApprovalDecision = 'approve' | 'deny';
export type ApprovalOutcome = 'approved' | 'denied';

/**
 * Answer an approval a run is waiting on (P1-F2b). Main finds the run from the approval id, so
 * the request is just { approvalId, decision } (shared ipc.ts, strict). The answer is what main
 * recorded, which is what the card then shows. Never throws; failures come back as a code.
 */
export async function decideApproval(
  bridge: MajarraBridge,
  request: { approvalId: string; decision: ApprovalDecision; always?: true },
): Promise<{ ok: true; outcome: ApprovalOutcome; saved?: boolean } | { ok: false; code: string }> {
  const { approvalId, decision } = request;
  // P12-L2: always is sent only with an approve, and only when the person chose Always allow.
  const always = request.always === true && decision === 'approve';
  const r = await call(() => bridge.invoke('approval.decide', always ? { approvalId, decision, always: true } : { approvalId, decision }));
  if (!r.ok) return r;
  const d = r.data;
  if (!isRecord(d) || d.approvalId !== approvalId || (d.decision !== 'approved' && d.decision !== 'denied')) {
    return { ok: false, code: 'BAD_RESPONSE' };
  }
  if (always) return { ok: true, outcome: d.decision, saved: d.saved === true };
  return { ok: true, outcome: d.decision };
}

/**
 * thread.send stores the prompt and starts the run; the reply arrives on run.event. A bot at its
 * daily budget (P2-B5) answers BOT_BUDGET_REACHED with its cap and today's spend; a room at its
 * daily cap (P2-B7) answers ROOM_CAP_REACHED with the room id, its cap and today's spend.
 */
export async function sendPrompt(
  bridge: MajarraBridge,
  threadId: string,
  text: string,
  attachments?: readonly string[],
  extra: { research?: boolean; secretOk?: boolean } = {},
): Promise<
  | { ok: true; messageId?: string }
  | { ok: false; code: string; budget?: { capUsd: number; spentUsd: number; botId?: string }; cap?: CapFigures }
> {
  // P12-O3: attached files go by id only; main reads their text as outside text.
  const payload = {
    threadId,
    text,
    ...(attachments && attachments.length > 0 && { attachments: [...attachments] }),
    ...(extra.research && { research: true as const }),
    ...(extra.secretOk && { secretOk: true as const }),
  };
  const r = await call(() => bridge.invoke('thread.send', payload));
  // P7-B1: the stored prompt's id, so the person can edit from it without reopening the chat.
  if (r.ok) return isRecord(r.data) && isId(r.data.id) ? { ok: true, messageId: r.data.id } : { ok: true };
  const cap = readCap(r.cap);
  if (cap) return { ok: false, code: r.code, cap };
  const budget = readBudget(r.budget);
  return budget ? { ok: false, code: r.code, budget } : { ok: false, code: r.code };
}

/**
 * P7-B1: edit from here. Main copies the words before `messageId` into a new chat and sends `text`
 * there; the reply streams on run.event under the new chat's id. The source chat is left alone.
 */
export async function forkThread(
  bridge: MajarraBridge,
  threadId: string,
  messageId: string,
  text: string,
  secretOk = false,
): Promise<{ ok: true; threadId: string; title: string; messageId: string } | { ok: false; code: string }> {
  const r = await call(() => bridge.invoke('thread.fork', { threadId, messageId, text, ...(secretOk && { secretOk: true as const }) }));
  if (!r.ok) return { ok: false, code: r.code };
  const d = r.data;
  if (!isRecord(d) || !isRecord(d.thread) || !isRecord(d.message)) return { ok: false, code: 'BAD_RESPONSE' };
  if (!isId(d.thread.id) || !isText(d.thread.title) || !isId(d.message.id)) return { ok: false, code: 'BAD_RESPONSE' };
  return { ok: true, threadId: d.thread.id, title: d.thread.title, messageId: d.message.id };
}

/**
 * Tell main a run's first text is on screen (P1.5-F1); main stamps t_first_paint on arrival and
 * keeps only the first report. Telemetry only: never throws and the answer is not used.
 */
export async function reportPaint(bridge: MajarraBridge, runId: string): Promise<void> {
  await call(() => bridge.invoke('run.reportPaint', { runId }));
}

const RISKS: readonly PendingApproval['risk'][] = ['low', 'medium', 'high'];

function isPendingApproval(v: unknown): v is PendingApproval {
  return (
    isRecord(v) &&
    isId(v.approvalId) &&
    isId(v.runId) &&
    isId(v.toolCallId) &&
    isText(v.tool) &&
    isText(v.summary) &&
    RISKS.includes(v.risk as PendingApproval['risk'])
  );
}

/**
 * The thread's approvals still waiting on the person (P1-B9), oldest first, so their cards show
 * again after a thread switch or reload (P1-F2c). Never throws: a failure or an off-shape answer
 * is none, and the run still ends at main's timeout Deny, which fails closed.
 */
export async function listPendingApprovals(bridge: MajarraBridge, threadId: string): Promise<PendingApproval[]> {
  const r = await call(() => bridge.invoke('approval.listPending', { threadId }));
  if (!r.ok || !isRecord(r.data) || !Array.isArray(r.data.approvals)) return [];
  const approvals: unknown[] = r.data.approvals;
  if (!approvals.every(isPendingApproval)) return [];
  return approvals.map(({ approvalId, runId, toolCallId, tool, summary, risk }) => ({
    approvalId,
    runId,
    toolCallId,
    tool,
    summary,
    risk,
  }));
}
