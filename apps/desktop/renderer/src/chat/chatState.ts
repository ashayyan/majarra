/**
 * Chat state for one thread (P1-F1b): stored messages, the prompt just sent and the reply
 * streaming in on run.event. Pure, so ordering and end-of-run rules are tested without React.
 *
 * Event shapes mirror RunEvent in @majarra/shared (packages/shared/src/run-event.ts).
 * seq counts every event of a run, so ordering is done across all types, not just text.
 */
import type { PendingApproval } from '../bridge';
import { tokensPerSecond } from './speed';
import { endActivity, resumedActivity, startActivity, stepActivity, type ActivityStep, type RunActivity } from './activity';
import type { WaitingMessage } from './queue';

export type EngineErrorCode =
  | 'AUTH_REQUIRED'
  | 'RATE_LIMITED'
  | 'NETWORK'
  | 'ENGINE_CRASHED'
  | 'INVALID_OUTPUT'
  | 'TEAM_LIMIT'
  | 'TEAM_REFUSED'
  | 'UNKNOWN';

/** A room's (or routine's) spending cap and today's spend, as main sends it (P2-B7). */
export interface CapFigures {
  scope: 'room' | 'routine';
  /** The room id for scope 'room'. */
  scopeId: string;
  capUsd: number;
  spentUsd: number;
}

/** Why main stopped a run, as on the shared result event: a bot's budget (P2-B5) or a cap (P2-B7). */
export type RunStop =
  | {
      reason: 'budget';
      botId: string;
      capUsd: number;
      spentUsd: number;
    }
  | ({ reason: 'cap' } & CapFigures);

/**
 * A bot's daily budget (P2-B5) or a room's daily cap (P2-B7) was reached: before the run
 * (refused) or during it (stopped). `cap` names the room (or routine) when it was a cap.
 */
export interface BudgetNote {
  when: 'before' | 'during';
  capUsd: number;
  spentUsd: number;
  cap?: { scope: CapFigures['scope']; scopeId: string };
  /** The bot at its budget, when main named it (in a room: which member). Never on a cap. */
  botId?: string;
}

function budgetNote(
  when: BudgetNote['when'],
  figures: RunStop | CapFigures | { capUsd: number; spentUsd: number; botId?: string },
): BudgetNote {
  const { capUsd, spentUsd } = figures;
  if ('scope' in figures) return { when, capUsd, spentUsd, cap: { scope: figures.scope, scopeId: figures.scopeId } };
  return 'botId' in figures && figures.botId !== undefined ? { when, capUsd, spentUsd, botId: figures.botId } : { when, capUsd, spentUsd };
}

/** The Never rule that stopped a step; null when main did not keep which. */
export interface NeverStop {
  readonly ruleId: string | null;
}

interface Envelope {
  runId: string;
  seq: number;
  /** The room member whose run this is (P2-B2, from the run.event payload); absent outside rooms. */
  botId?: string;
}

export type RunEvent = Envelope &
  (
    | { type: 'text_delta'; text: string }
    | { type: 'tool_call'; toolCallId: string; name: string; input: unknown }
    /** A step refused with no card. */
    | { type: 'tool_refused'; toolCallId: string; never?: NeverStop }
    | {
        type: 'approval_request';
        approvalId: string;
        toolCallId: string;
        tool: string;
        summary: string;
        risk: string;
      }
    | {
        type: 'usage';
        inputTokens: number;
        outputTokens: number;
        cacheReadTokens?: number;
        cacheWriteTokens?: number;
        /** Only some engines report it; a reply without it shows no cost chip. */
        costUsd?: number;
        /** P3-B11: costUsd is the engine's own estimate; the chip marks it. */
        costEstimated?: true;
        /** P3-B11: plan units the turn used (premium requests, ACUs, credits). */
        planUnits?: { unit: 'premium_request' | 'acu' | 'credit'; amount: number };
      }
    | {
        type: 'result';
        status: 'completed' | 'cancelled';
        /** Main stopped the run (P2-B5: the bot's daily budget; P2-B7: a room's cap). Only on cancelled. */
        stop?: RunStop;
        /** Main says a bot's backup answered this turn, and why (P3-B7). */
        fallback?: RunFallback;
      }
    | { type: 'error'; code: EngineErrorCode; message: string; retryable: boolean }
  );

/**
 * One tool call of a run (UX-3 tool rows). running: the latest step and the run is still on it.
 * done: a later event arrived, or the run completed. stopped: the run was cancelled or failed on it.
 * notStarted: asked for together with a step before it that waits for the person.
 */
export type ToolState = 'running' | 'done' | 'stopped' | 'notStarted';

export interface ToolEntry {
  /** The engine's tool call id; for a stored tool row, its tool run id. */
  toolCallId: string;
  name: string;
  /** Live rows only: a stored row's input stays in main until the row is opened (P1.5-F2). */
  input: unknown;
  state: ToolState;
  /** Stored rows (P1.5-F2): the tool run whose input tool.get hands over. */
  storedId?: string;
  /** Stored rows: the short target main read from the input. */
  target?: string | null;
  /** It was refused: by the person, or with no card. */
  denied?: boolean;
  /** Set when a Never rule refused it. */
  never?: NeverStop;
  /** Refused because nobody answered, not by a no. */
  unanswered?: boolean;
  /** Stored rows: the run that is on it now, and the id its events and its question name it by. */
  live?: { runId: string; toolCallId: string };
  /** Stored rows of a run at work: this one was allowed already. */
  allowed?: true;
}

/**
 * What a finished live run measured (UX-3 chips). Each field is there only when the engine
 * reported it (tokens, cost) or the run completed with a send time known (ms).
 */
/** P3-B7: why a bot's own engine handed the turn to a backup. P3-B12: PLAN_FULL, its plan was out of room. */
export type FallbackReason = 'AUTH_REQUIRED' | 'RATE_LIMITED' | 'NETWORK' | 'ENGINE_CRASHED' | 'UNKNOWN' | 'PLAN_FULL';
export interface RunFallback {
  engine: string;
  reason: FallbackReason;
  /** P3-B12: the engine whose plan was out of room. */
  from?: string;
  /** P3-B12: when that plan has room again, as its tool said (ms since 1970). */
  until?: number;
}

export interface ReplyMeta {
  /** P3-B7: a backup engine wrote this reply. */
  answeredBy?: RunFallback;
  tokens?: number;
  costUsd?: number;
  /** P3-B11: part of costUsd is an estimate, so the chip marks it. */
  costEstimated?: true;
  /** From the prompt going out to the end of the reply, in ms. */
  ms?: number;
  /**
   * P11-F4: the engine's output tokens over the time from the reply's first text to its end.
   * Only when the engine reported output tokens and the writing took long enough to measure.
   */
  tokensPerSecond?: number;
}

/** Why a reply came from another model or bot than the chat's own (shared team-live.ts, ReplyWhy). */
export const REPLY_WHY_CODES = ['backup', 'plan_full', 'short_message', 'room_match', 'team'] as const;
export interface ReplyWhy {
  code: (typeof REPLY_WHY_CODES)[number];
  detail: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  /** Tool calls the run made, in order. Only replies streamed in this view have them. */
  tools?: readonly ToolEntry[];
  meta?: ReplyMeta;
  /** The bot that wrote a reply (P2-B2: who answered in a room). */
  botId?: string;
  /** P7-B1: the person's note handed to a run while it worked (read at its next step). */
  steering?: true;
  /** A task another bot gave this one, kept as the person's message. */
  fromBot?: true;
  why?: ReplyWhy;
  /** A goal's turn, written by main around the person's words: not theirs to edit. Set only for the log. */
  byMain?: true;
  /** When main stored it. A message sent or streamed in this view has none yet. */
  at?: string;
}

/**
 * Where one approval card stands (P1-F2b). pending: waiting on the person. sending: their choice
 * is on its way on approval.decide. approved/denied: what main recorded. expired: the run moved
 * past the gate without a decision from this card (timed out, ended, or main no longer holds it).
 */
export type ApprovalStatus = 'pending' | 'sending' | 'approved' | 'denied' | 'expired';

/** One approval_request, kept in the thread after it is settled so the outcome stays visible. */
export interface ApprovalEntry {
  runId: string;
  approvalId: string;
  toolCallId: string;
  tool: string;
  summary: string;
  risk: string;
  status: ApprovalStatus;
  /** approval.decide calls that did not go through; each one gives the person a fresh card. */
  failures: number;
  /** A later event of the run arrived, so the run is no longer stopped at this gate. */
  passed: boolean;
  /**
   * The prompt that started the run, when known: a card whose run left no reply sits right after
   * it, not below later turns (#35 MINOR).
   */
  promptId: string | null;
  /** Shown again from approval.listPending (P1-F2c), not streamed into this view. */
  restored: boolean;
}

export interface RunState {
  /** Unknown until the first event arrives: thread.send answers before the run starts. */
  runId: string | null;
  nextSeq: number;
  text: string;
  /** Events that arrived ahead of their turn, keyed by seq. */
  pending: ReadonlyMap<number, RunEvent>;
  tools: readonly ToolEntry[];
  /** The steps it named since its last words, in the order it named them: what it asked for at once. */
  named?: readonly string[];
  /** Sum of the run's usage events; null until one arrives. */
  usage: { tokens: number; costUsd: number | null; costEstimated?: true } | null;
  /** P11-F4: output tokens summed from the run's usage events. */
  outputTokens: number;
  /** P11-F4: performance.now() when the reply's first text arrived; null before it, or untimed. */
  firstTextAt: number | null;
  /** performance.now() when the prompt went out, when the view passed it. */
  startedAt: number | null;
  /** The prompt that started this run: its user message id. */
  promptId: string | null;
  /**
   * Picked up part way through, from a pending approval after a reload (P1-F2c): the events
   * before were never seen here, so the first one to arrive sets nextSeq.
   */
  resumed: boolean;
  /** The room member answering (P2-F2); null outside rooms or until known. */
  botId: string | null;
  /**
   * A room member's turn that has not started yet: the activity of the turn before, shown again
   * if main skips this member (a cap reached meanwhile) and nothing arrives.
   */
  handoff: RunActivity | null;
  /**
   * P7-B1: notes the person handed this run while it works, shown under its reply as it streams;
   * when it ends they go into the thread after the reply.
   */
  notes: readonly ChatMessage[];
  /** Started elsewhere (a routine, the ask bar, the phone) or before this view opened; its prompt is read from main. */
  adopted?: true;
  /** An adopted run whose prompt main has handed over. */
  prompted?: true;
  /** What it did before was never seen here: the chat is read again when it ends. */
  partial?: true;
  /** Followed in the middle of its words: the first ones here say that they go on from others. */
  midText?: true;
}

export type Notice = 'writing' | 'done' | 'cancelled' | 'budget' | 'cap' | null;

export interface ChatState {
  threadId: string | null;
  load: 'loading' | 'ready' | 'error';
  messages: readonly ChatMessage[];
  run: RunState | null;
  notice: Notice;
  runError: EngineErrorCode | null;
  /** The failed run left part of a reply on screen (UX-6: the alert says it is kept). */
  runErrorKept: boolean;
  sendError: string | null;
  /** The bot's daily budget (P2-B5) or the room's cap (P2-B7) stopped or refused the last prompt; null otherwise. */
  budget: BudgetNote | null;
  /** Approval cards in this thread, oldest first. */
  approvals: readonly ApprovalEntry[];
  /**
   * The latest run whose text is on screen, streaming or finished; null until a run shows text.
   * The view reports that run's first paint to main once (P1.5-F1).
   */
  textRunId: string | null;
  /** Step log of the current or last run, for the run panel (UX-4); null before the first prompt. */
  activity: RunActivity | null;
  /** History pages (P1.5-F2): older messages exist, one page is on its way, or the last try failed. */
  history: HistoryState;
  /** Room members still to answer the last message, in order, after the one in `run` (P2-F2). */
  queue: readonly string[];
  /** A room message is being answered: a member's run may still start after `run` ends. */
  chain: boolean;
  /**
   * P7-B1: the person's messages waiting behind the live run, oldest first. When the run ends done,
   * main sends the first; this view starts waiting for its run at once so it streams in here.
   */
  waiting: readonly WaitingMessage[];
  /** Counts the runs that ended without their reply on screen: the view reads the chat again for each. */
  missed: number;
  /** The last run that ended without ever being followed here. */
  missedRunId: string | null;
}

/**
 * Local ids of a waiting message on screen. `queued:` main sends it on its own after the run
 * before it ends done (it may refuse, e.g. a cap: the view then checks and puts it back).
 * `sent:` main already started its run.
 */
export const QUEUED_ID = 'queued:';
export const SENT_ID = 'sent:';

export interface HistoryState {
  hasMore: boolean;
  loading: boolean;
  failed: boolean;
}

const NO_HISTORY: HistoryState = { hasMore: false, loading: false, failed: false };

export type ChatAction =
  /** `pending`: the thread's approvals still waiting (approval.listPending), shown again. */
  | {
      type: 'loaded';
      messages: readonly ChatMessage[];
      pending?: readonly PendingApproval[];
      hasMore?: boolean;
      /** The chat's newest run failed (thread.get's lastRunError): say why again on opening. */
      runError?: { code: EngineErrorCode; kept: boolean };
    }
  /** P1.5-F2: an older history page was asked for, arrived (put in front), or failed. */
  | { type: 'olderLoading' }
  | { type: 'olderLoaded'; messages: readonly ChatMessage[]; hasMore: boolean }
  | { type: 'olderFailed' }
  | { type: 'loadFailed' }
  | { type: 'reload' }
  | { type: 'created'; threadId: string }
  /** `at` is performance.now() at send, for the reply time chip. */
  /** `route`: in a room, the members who answer, in order (mentions, else the lead). */
  | { type: 'submit'; localId: string; text: string; at?: number; route?: readonly string[] }
  /**
   * `budget`: main refused with BOT_BUDGET_REACHED and sent the figures (P2-B5). `cap`: main
   * refused with ROOM_CAP_REACHED and sent the room and figures (P2-B7).
   */
  | {
      type: 'sendFailed';
      localId: string;
      code: string;
      budget?: { capUsd: number; spentUsd: number; botId?: string };
      cap?: CapFigures;
    }
  /**
   * P7-B1: edit from here. The view keeps only the messages before `editedId` and sends `text` as
   * a new prompt; main answers in a new chat, adopted with `created`. Older pages are not offered:
   * they belong to the source chat, and the new chat holds them when it is opened again.
   */
  | { type: 'forkStart'; editedId: string; localId: string; text: string; at?: number }
  /** The fork was refused: the source chat comes back as it was, with the code. */
  | {
      type: 'forkFailed';
      messages: readonly ChatMessage[];
      approvals: readonly ApprovalEntry[];
      waiting: readonly WaitingMessage[];
      history: HistoryState;
      code: string;
    }
  /** The next room member's run never started (main skipped it): stop waiting for it. */
  | { type: 'handoffLapsed' }
  /**
   * The app knows of a run in this chat that this view never saw begin (it was opened, or came back
   * to, part way through): follow it now, not from its next event. `at`: when it began, on performance.now().
   */
  | { type: 'follow'; runId: string; botId: string | null; doing: 'thinking' | 'writing' | 'tool'; tool?: Pick<ToolEntry, 'toolCallId' | 'name' | 'input'>; at: number }
  /** A run followed that way is over for the app, and nothing here said so. */
  | { type: 'lost'; runId: string }
  /** A run this view did not start is on: the chat as main has it, for the prompt that started it. */
  | { type: 'adopted'; runId: string; messages: readonly ChatMessage[] }
  | { type: 'event'; event: RunEvent; at?: number }
  /**
   * Events gathered over one animation frame, applied in arrival order (P1.5-F1). `at` is
   * performance.now() at commit: a run's end commits at once, so it times the reply.
   */
  | { type: 'events'; events: readonly RunEvent[]; at?: number }
  | { type: 'deciding'; approvalId: string }
  /** The person's answer, given here or elsewhere (the phone, the ask bar); or the time for one was over. */
  | { type: 'decided'; approvalId: string; outcome: 'approved' | 'denied' | 'expired' }
  | { type: 'decideFailed'; approvalId: string; code: string }
  /** P7-B1: main's list of waiting messages (thread.queue.*). */
  | { type: 'waiting'; waiting: readonly WaitingMessage[] }
  /** P7-B1: main started a waiting message's run (sendNext, or add with no run live in main). */
  | { type: 'queuedSent'; localId: string; text: string; at?: number }
  /** P7-B1: main did not send the message this view expected next; it waits again. */
  | { type: 'queueLapsed'; waiting: readonly WaitingMessage[] }
  /** P7-B1: main handed this note to the live run; it shows under the reply, or last if the run is gone. */
  | { type: 'steered'; id: string; text: string };

export function initialChat(threadId: string | null): ChatState {
  return {
    threadId,
    load: threadId ? 'loading' : 'ready',
    messages: [],
    run: null,
    notice: null,
    runError: null,
    runErrorKept: false,
    sendError: null,
    budget: null,
    approvals: [],
    textRunId: null,
    activity: null,
    history: NO_HISTORY,
    queue: [],
    chain: false,
    waiting: [],
    missed: 0,
    missedRunId: null,
  };
}

/** A run that has not started yet: waiting for its first event. */
function freshRun(promptId: string | null, botId: string | null, at: number | null, handoff: RunActivity | null): RunState {
  return {
    runId: null,
    nextSeq: 0,
    text: '',
    pending: new Map(),
    tools: [],
    usage: null,
    outputTokens: 0,
    firstTextAt: null,
    startedAt: at,
    promptId,
    resumed: false,
    botId,
    handoff,
    notes: [],
  };
}

const turnOf = (botId: string | null, queue: readonly string[]) => (botId === null ? undefined : { botId, queued: queue });

/**
 * Mark the run's open gates as passed, except `keep`. A card still waiting on the person when
 * its gate passes is expired; one whose decision is on its way waits for main's answer.
 */
function passGates(approvals: readonly ApprovalEntry[], runId: string, keep?: string): readonly ApprovalEntry[] {
  if (!approvals.some((a) => a.runId === runId && !a.passed && a.approvalId !== keep)) return approvals;
  return approvals.map((a) =>
    a.runId !== runId || a.passed || a.approvalId === keep
      ? a
      : { ...a, passed: true, status: a.status === 'pending' ? 'expired' : a.status },
  );
}

function measured(run: RunState, end: RunEvent, at: number | undefined): ReplyMeta | undefined {
  const meta: ReplyMeta = {};
  if (run.usage) {
    meta.tokens = run.usage.tokens;
    if (run.usage.costUsd !== null) {
      meta.costUsd = run.usage.costUsd;
      if (run.usage.costEstimated) meta.costEstimated = true;
    }
  }
  if (end.type === 'result' && end.fallback) meta.answeredBy = end.fallback;
  // Only a completed reply is timed: a cancelled or failed one has no meaningful reply time.
  if (end.type === 'result' && end.status === 'completed' && run.startedAt !== null && at !== undefined) {
    meta.ms = Math.max(0, at - run.startedAt);
  }
  // P11-F4: the engine's own count over the writing time; nothing when either is missing.
  if (end.type === 'result' && end.status === 'completed' && run.firstTextAt !== null && at !== undefined) {
    const rate = tokensPerSecond(run.outputTokens, at - run.firstTextAt);
    if (rate !== null) meta.tokensPerSecond = rate;
  }
  return Object.keys(meta).length > 0 ? meta : undefined;
}

function finish(
  state: ChatState,
  run: RunState,
  end: RunEvent,
  approvals: readonly ApprovalEntry[],
  at: number | undefined,
  activity: RunActivity,
): ChatState {
  const id = run.runId ?? end.runId;
  const completed = end.type === 'result' && end.status === 'completed';
  const tools = run.tools.map((t) => (isOpen(t) ? { ...t, state: completed ? 'done' : 'stopped' } : t)) as ToolEntry[];
  const meta = measured(run, end, at);
  const reply: ChatMessage = {
    id,
    role: 'assistant',
    text: run.text,
    ...(tools.length > 0 ? { tools } : {}),
    ...(meta ? { meta } : {}),
    ...(run.botId !== null ? { botId: run.botId } : {}),
  };
  const kept = run.text !== '' || tools.length > 0;
  // P7-B1: the notes it read during the reply follow it.
  const messages = [...state.messages, ...(kept ? [reply] : []), ...run.notes];
  // The chat is still being read, and what comes may be from before this reply: read it once more.
  // So is a run whose beginning, or whose prompt, only main has.
  if (state.load === 'loading' || run.partial || (run.adopted && !run.prompted)) state = { ...state, missed: state.missed + 1 };
  const settled = passGates(approvals, end.runId);
  const textRunId = run.text ? id : state.textRunId;
  const ended = endActivity(activity, end, at);
  let next: ChatState;
  if (end.type === 'error') {
    next = {
      ...state,
      messages,
      run: null,
      notice: null,
      runError: end.code,
      runErrorKept: run.text !== '',
      approvals: settled,
      textRunId,
      activity: ended,
    };
  } else {
    const stop = end.type === 'result' && end.status === 'cancelled' ? end.stop : undefined;
    // A room member's earlier budget note stays while the others answer; a new stop replaces it.
    const budget: BudgetNote | null = stop ? budgetNote('during', stop) : state.budget;
    const cancelled = end.type === 'result' && end.status === 'cancelled' && !stop;
    const notice = stop ? (stop.reason === 'cap' ? 'cap' : 'budget') : cancelled ? 'cancelled' : 'done';
    next = { ...state, messages, run: null, notice, budget, approvals: settled, textRunId, activity: ended };
    // The person (or Stop all) stopped the message, or the room's cap was reached: the members
    // still waiting never start (main does not run them either).
    if (cancelled || stop?.reason === 'cap') return nextWaiting({ ...next, queue: [], chain: false }, at);
  }
  // P2-F2: in a room the next member answers now; a budget stop or an error ends this one only.
  const [following, ...rest] = state.queue;
  if (!state.chain || following === undefined) return nextWaiting({ ...next, queue: [], chain: false }, at);
  return {
    ...next,
    run: freshRun(run.promptId, following, at ?? null, ended),
    queue: rest,
    notice: 'writing',
    activity: startActivity(`${run.promptId ?? id}:${following}`, at, turnOf(following, rest)),
  };
}

/**
 * P7-B1: the run ended. Main sends the oldest waiting message that is not held only after a run that ended done;
 * one main already started goes on screen whatever this run's end. Its user message shows now and
 * the view waits for its run, so the first event is adopted as before.
 */
function nextWaiting(state: ChatState, at: number | undefined): ChatState {
  const first = state.waiting.find((w) => w.held !== true);
  if (state.run !== null || first === undefined) return state;
  const sent = first.id.startsWith(SENT_ID);
  if (!sent && state.notice !== 'done') return state;
  return { ...startWaiting(state, sent ? first.id : `${QUEUED_ID}${first.id}`, first.text, at), waiting: state.waiting.filter((w) => w !== first) };
}

/** A waiting message going out: on screen as the person's, with a run waiting for main's events. */
function startWaiting(state: ChatState, localId: string, text: string, at: number | undefined): ChatState {
  return {
    ...state,
    messages: [...state.messages, { id: localId, role: 'user', text }],
    run: freshRun(localId, null, at ?? null, null),
    notice: 'writing',
    activity: startActivity(localId, at),
    runError: null,
    runErrorKept: false,
    sendError: null,
  };
}

/** Not over yet: at work, or not begun. */
const isOpen = (t: ToolEntry): boolean => t.state === 'running' || t.state === 'notStarted';

/** What the run named at once, after this event. */
function namedAfter(named: readonly string[], e: RunEvent): readonly string[] {
  if (e.type === 'tool_call') return [...named.filter((id) => id !== e.toolCallId), e.toolCallId];
  return e.type === 'text_delta' ? [] : named;
}

/** The steps named together with the one this event asks about, after it: none of them has begun, but for one with a question of its own. */
function notBegun(named: readonly string[], e: RunEvent, approvals: readonly ApprovalEntry[]): ReadonlySet<string> {
  if (e.type !== 'approval_request' || !named.includes(e.toolCallId)) return new Set();
  return new Set(named.slice(named.indexOf(e.toolCallId) + 1).filter((id) => !approvals.some((a) => a.runId === e.runId && a.toolCallId === id)));
}

/** How a step stands once the run asks about a step: this one, one after it that has not begun, or one that is past. */
const stateAtAsk = (t: ToolEntry, is: 'asked' | 'later' | 'past'): ToolState => (t.state === 'stopped' ? t.state : is === 'asked' ? 'running' : is === 'later' ? 'notStarted' : 'done');

/** Every tool call before the latest event is past, but the one a question is about and the ones named after it. */
function stepTools(tools: readonly ToolEntry[], e: RunEvent, later: ReadonlySet<string>): readonly ToolEntry[] {
  if (e.type === 'tool_refused') {
    return tools.map((t) => (t.toolCallId === e.toolCallId ? { ...t, state: 'stopped' as const, denied: true, ...(e.never && { never: e.never }) } : t));
  }
  if (e.type === 'approval_request') {
    return changed(tools, (t) => stateAtAsk(t, t.toolCallId === e.toolCallId ? 'asked' : later.has(t.toolCallId) ? 'later' : 'past'));
  }
  // What a call used says nothing about the ones that wait for their turn.
  const past = changed(tools, (t) => (t.state === 'running' || (t.state === 'notStarted' && e.type !== 'usage') ? 'done' : t.state));
  if (e.type !== 'tool_call' || past.some((t) => t.toolCallId === e.toolCallId)) return past;
  return [...past, { toolCallId: e.toolCallId, name: e.name, input: e.input, state: 'running' }];
}

/** The rows with their new states; the same list when none changed. */
function changed(tools: readonly ToolEntry[], stateOf: (t: ToolEntry, at: number) => ToolState): readonly ToolEntry[] {
  const next = tools.map((t, i) => (stateOf(t, i) === t.state ? t : { ...t, state: stateOf(t, i) }));
  return next.every((t, i) => t === tools[i]) ? tools : next;
}

/** Whether a stored row is this step of the run at work. */
export const isStep = (t: ToolEntry, runId: string, toolCallId: string): boolean => t.live?.runId === runId && t.live.toolCallId === toolCallId;

/** The words main stored of a run at work, with their steps, go on with the run as the ones that stream do. */
function stepStored(messages: readonly ChatMessage[], e: RunEvent): readonly ChatMessage[] {
  const at = messages.findLastIndex((m) => m.role === 'assistant');
  const reply = messages[at];
  if (!reply?.tools?.some((t) => t.live?.runId === e.runId)) return messages;
  if (e.type === 'approval_request') return askedStored(messages, e);
  const over = e.type === 'error' || (e.type === 'result' && e.status !== 'completed');
  const tools = reply.tools.map((t): ToolEntry => {
    if (t.live?.runId !== e.runId) return t;
    if (e.type === 'tool_refused') return t.live.toolCallId === e.toolCallId ? { ...t, state: 'stopped', denied: true, ...(e.never && { never: e.never }) } : t;
    if (!isOpen(t) || (e.type === 'usage' && t.state === 'notStarted')) return t;
    return { ...t, state: over ? 'stopped' : 'done' };
  });
  return tools.every((t, i) => t === reply.tools?.[i]) ? messages : messages.map((m, i) => (i === at ? { ...reply, tools } : m));
}

/** Main's rows of a run that asks about one of its steps: the ones after it have not begun, but for one that was allowed. */
function askedStored(messages: readonly ChatMessage[], asked: { readonly runId: string; readonly toolCallId: string }): readonly ChatMessage[] {
  return messages.map((m) => {
    const at = m.tools?.findIndex((t) => isStep(t, asked.runId, asked.toolCallId)) ?? -1;
    if (!m.tools || at < 0) return m;
    const tools = changed(m.tools, (t, i) => (t.live?.runId !== asked.runId ? t.state : stateAtAsk(t, i === at ? 'asked' : i > at && !t.allowed ? 'later' : 'past')));
    return tools === m.tools ? m : { ...m, tools };
  });
}

function addUsage(usage: RunState['usage'], e: RunEvent): RunState['usage'] {
  if (e.type !== 'usage') return usage;
  const tokens = (usage?.tokens ?? 0) + e.inputTokens + e.outputTokens;
  const cost = typeof e.costUsd === 'number' ? (usage?.costUsd ?? 0) + e.costUsd : (usage?.costUsd ?? null);
  const estimated = usage?.costEstimated === true || (typeof e.costUsd === 'number' && e.costEstimated === true);
  return { tokens, costUsd: cost, ...(estimated && { costEstimated: true as const }) };
}

/**
 * The first event of a room member's run names the member (run.event botId). If main skipped a
 * member we queued (a cap reached meanwhile), follow main: drop it and any before it.
 */
function adoptMember(state: ChatState, run: RunState, event: RunEvent): ChatState {
  if (run.runId !== null || event.botId === undefined || event.botId === run.botId) return state;
  const at = state.queue.indexOf(event.botId);
  const queue = at >= 0 ? state.queue.slice(at + 1) : state.queue;
  const activity = state.activity && { ...state.activity, turn: { botId: event.botId, queued: queue } };
  return { ...state, run: { ...run, botId: event.botId }, queue, activity };
}

/** The run ended in this view already. */
const wasHere = (state: ChatState, runId: string) =>
  state.run === null && (state.activity?.runId === runId || state.missedRunId === runId || state.messages.some((m) => m.id === runId));

/** The run, joined part way through: whatever its next event is numbered, it goes on from there. */
function joined(state: ChatState, runId: string, botId: string | null, activity: RunActivity): ChatState {
  const promptId = state.messages.findLast((m) => m.role === 'user')?.id ?? null;
  const run: RunState = { ...freshRun(promptId, botId, activity.startedAt, null), runId, resumed: true, adopted: true, partial: true };
  return { ...state, run, notice: 'writing', activity: { ...activity, runId }, runError: null, runErrorKept: false, budget: null };
}

/**
 * An event while this view follows no run. The run is followed from there, its beginning or not; a
 * question brings its card back; and a run that ends unseen left its reply in main.
 */
function unexpected(state: ChatState, event: RunEvent, at: number | undefined): ChatState {
  if (state.threadId === null || wasHere(state, event.runId)) return state;
  if (event.type === 'approval_request' && event.seq > 0) {
    const asked = restore(state, [event]);
    return asked.run ? { ...asked, run: { ...asked.run, adopted: true } } : asked;
  }
  if (event.seq === 0) {
    const promptId = state.messages.findLast((m) => m.role === 'user')?.id ?? null;
    const run: RunState = { ...freshRun(promptId, event.botId ?? null, at ?? null, null), adopted: true };
    const activity = startActivity(event.runId, at, turnOf(event.botId ?? null, []));
    return applyEvent({ ...state, run, notice: 'writing', activity, runError: null, runErrorKept: false, budget: null }, event, at);
  }
  if (event.type === 'result' || event.type === 'error') return { ...state, missed: state.missed + 1, missedRunId: event.runId };
  const at0 = startActivity(event.runId, at, turnOf(event.botId ?? null, []));
  const next = joined(state, event.runId, event.botId ?? null, at0);
  return applyEvent(event.type === 'text_delta' ? { ...next, run: { ...(next.run as RunState), midText: true } } : next, event, at);
}

/** The run now has its prompt: `promptId` starts it, and the cards it already raised sit after it. */
function withPrompt(state: ChatState, run: RunState, promptId: string): ChatState {
  const approvals = state.approvals.map((a) => (a.runId === run.runId ? { ...a, promptId } : a));
  return { ...state, run: { ...run, promptId }, approvals };
}

function applyEvent(state: ChatState, event: RunEvent, at?: number): ChatState {
  if (!state.run) {
    // A member's run that started after we stopped waiting for it (handoffLapsed): pick it up.
    if (!state.chain || event.botId === undefined || event.seq !== 0) return unexpected(state, event, at);
    const promptId = state.messages.findLast((m) => m.role === 'user')?.id ?? null;
    const idx = state.queue.indexOf(event.botId);
    const queue = idx >= 0 ? state.queue.slice(idx + 1) : [];
    state = {
      ...state,
      run: freshRun(promptId, event.botId, at ?? null, null),
      queue,
      notice: 'writing',
      activity: startActivity(`${promptId ?? event.runId}:${event.botId}`, at, turnOf(event.botId, queue)),
    };
  }
  state = adoptMember(state, state.run as RunState, event);
  const run = state.run as RunState;
  const runId = run.runId ?? event.runId;
  if (event.runId !== runId) return state;
  const from = run.resumed ? event.seq : run.nextSeq;
  if (event.seq < from || run.pending.has(event.seq)) return state;

  const pending = new Map(run.pending);
  pending.set(event.seq, event);
  let next: RunState = { ...run, runId, pending, nextSeq: from, resumed: false, handoff: null };
  let approvals = state.approvals;
  let activity = state.activity ?? startActivity(runId, undefined);
  for (let e = pending.get(next.nextSeq); e; e = pending.get(next.nextSeq)) {
    pending.delete(next.nextSeq);
    state = { ...state, messages: stepStored(state.messages, e) };
    if (e.type === 'result' || e.type === 'error') return finish(state, next, e, approvals, at, activity);
    const named = namedAfter(next.named ?? [], e);
    const later = notBegun(named, e, approvals);
    activity = stepActivity(activity, e, at, later);
    // Any event after a gate means the run is past it.
    approvals = passGates(approvals, runId, e.type === 'approval_request' ? e.approvalId : undefined);
    if (e.type === 'approval_request' && !approvals.some((a) => a.approvalId === e.approvalId)) {
      const { approvalId, toolCallId, tool, summary, risk } = e;
      approvals = [
        ...approvals,
        {
          runId,
          approvalId,
          toolCallId,
          tool,
          summary,
          risk,
          status: 'pending',
          failures: 0,
          passed: false,
          promptId: next.promptId,
          restored: false,
        },
      ];
    }
    const { midText, ...on } = next;
    next = {
      ...on,
      ...(midText && e.type === 'usage' && { midText }),
      nextSeq: next.nextSeq + 1,
      text: e.type !== 'text_delta' ? next.text : midText ? `… ${e.text.trimStart()}` : next.text + e.text,
      tools: stepTools(next.tools, e, later),
      named,
      usage: addUsage(next.usage, e),
      outputTokens: e.type === 'usage' ? next.outputTokens + e.outputTokens : next.outputTokens,
      firstTextAt: next.firstTextAt === null && e.type === 'text_delta' && e.text.length > 0 && at !== undefined ? at : next.firstTextAt,
    };
  }
  const textRunId = next.text ? runId : state.textRunId;
  return { ...state, run: next, approvals, textRunId, activity };
}

/** What a card needs, from main's list or from the event that asks. */
type Question = Omit<PendingApproval, 'risk' | 'threadId' | 'roleLabel'> & { risk: string; botId?: string };

/**
 * Show a thread's pending approvals again (P1-F2c), skipping any card already here. A thread
 * runs one turn at a time, so they belong to its latest prompt, and that run is still live:
 * follow it, so the composer holds and what comes after the decision streams in.
 */
function restore(state: ChatState, pending: readonly Question[]): ChatState {
  const fresh = pending.filter((p) => !state.approvals.some((a) => a.approvalId === p.approvalId));
  if (fresh.length === 0) return state;
  const promptId = state.messages.findLast((m) => m.role === 'user')?.id ?? null;
  const approvals: ApprovalEntry[] = [
    ...state.approvals,
    ...fresh.map((p) => ({
      runId: p.runId,
      approvalId: p.approvalId,
      toolCallId: p.toolCallId,
      tool: p.tool,
      summary: p.summary,
      risk: p.risk,
      status: 'pending' as const,
      failures: 0,
      passed: false,
      promptId,
      restored: true,
    })),
  ];
  const last = fresh[fresh.length - 1] as Question;
  const run: RunState = state.run ?? {
    runId: last.runId,
    nextSeq: 0,
    text: '',
    pending: new Map(),
    tools: [],
    usage: null,
    outputTokens: 0,
    firstTextAt: null,
    startedAt: null,
    promptId,
    resumed: true,
    partial: true,
    botId: last.botId ?? null,
    handoff: null,
    notes: [],
  };
  const activity = state.run ? state.activity : resumedActivity(last.runId, last);
  return { ...state, messages: fresh.reduce(askedStored, state.messages), approvals, run, activity };
}

function settle(state: ChatState, approvalId: string, change: (a: ApprovalEntry) => ApprovalEntry): ChatState {
  if (!state.approvals.some((a) => a.approvalId === approvalId)) return state;
  return { ...state, approvals: state.approvals.map((a) => (a.approvalId === approvalId ? change(a) : a)) };
}

export function chatReducer(state: ChatState, action: ChatAction): ChatState {
  switch (action.type) {
    case 'adopted': {
      const prompt = action.messages.findLast((m) => m.role === 'user');
      if (!state.run?.adopted || state.run.runId !== action.runId || !prompt) return state;
      const run: RunState = { ...state.run, prompted: true };
      if (state.messages.some((m) => m.id === prompt.id)) return withPrompt(state, run, prompt.id);
      return withPrompt({ ...state, messages: [...state.messages, prompt] }, run, prompt.id);
    }
    case 'loaded':
      return restore(
        {
          ...state,
          load: 'ready',
          messages: action.messages,
          history: { hasMore: action.hasMore ?? false, loading: false, failed: false },
          runError: action.runError?.code ?? null,
          runErrorKept: action.runError?.kept ?? false,
        },
        action.pending ?? [],
      );
    case 'olderLoading':
      return { ...state, history: { ...state.history, loading: true, failed: false } };
    case 'olderLoaded': {
      // A page edge may repeat a message already here; the copy in place wins.
      const have = new Set(state.messages.map((m) => m.id));
      const older = action.messages.filter((m) => !have.has(m.id));
      return {
        ...state,
        messages: [...older, ...state.messages],
        history: { hasMore: action.hasMore, loading: false, failed: false },
      };
    }
    case 'olderFailed':
      return { ...state, history: { ...state.history, loading: false, failed: true } };
    case 'loadFailed':
      return { ...state, load: 'error' };
    case 'reload':
      return { ...state, load: 'loading' };
    case 'created':
      return { ...state, threadId: action.threadId };
    case 'submit':
      return {
        ...state,
        messages: [...state.messages, { id: action.localId, role: 'user', text: action.text }],
        run: freshRun(action.localId, action.route?.[0] ?? null, action.at ?? null, null),
        queue: action.route?.slice(1) ?? [],
        chain: (action.route?.length ?? 0) > 0,
        notice: 'writing',
        activity: startActivity(action.localId, action.at, turnOf(action.route?.[0] ?? null, action.route?.slice(1) ?? [])),
        runError: null,
        runErrorKept: false,
        sendError: null,
        budget: null,
      };
    case 'forkStart': {
      const at = state.messages.findIndex((m) => m.id === action.editedId);
      if (at < 0 || state.run) return state;
      // Approvals and waiting messages belong to the source chat and stay with it.
      const kept = { ...state, messages: state.messages.slice(0, at), approvals: [], waiting: [], history: NO_HISTORY };
      return chatReducer(kept, {
        type: 'submit',
        localId: action.localId,
        text: action.text,
        ...(action.at !== undefined && { at: action.at }),
      });
    }
    case 'forkFailed':
      return {
        ...state,
        messages: action.messages,
        approvals: action.approvals,
        waiting: action.waiting,
        history: action.history,
        run: null,
        notice: null,
        activity: null,
        queue: [],
        chain: false,
        sendError: action.code,
      };
    case 'sendFailed':
      return {
        ...state,
        messages: state.messages.filter((m) => m.id !== action.localId),
        run: null,
        notice: null,
        activity: null,
        queue: [],
        chain: false,
        sendError: action.code,
        budget: action.cap ? budgetNote('before', action.cap) : action.budget ? budgetNote('before', action.budget) : null,
      };
    case 'event':
      return applyEvent(state, action.event, action.at);
    case 'handoffLapsed': {
      const run = state.run;
      if (!run || run.runId !== null || !run.handoff) return state;
      return { ...state, run: null, queue: [], notice: 'done', activity: run.handoff };
    }
    case 'follow': {
      const { runId, botId, doing, tool, at } = action;
      if (state.run !== null || state.load !== 'ready' || state.threadId === null || wasHere(state, runId)) return state;
      const next = joined(state, runId, botId, startActivity(runId, at, turnOf(botId, [])));
      const run = next.run as RunState;
      const activity = next.activity as RunActivity;
      const [first] = activity.steps;
      if (doing === 'writing') {
        const steps = [{ ...(first as ActivityStep), id: 'reply-joined', kind: 'reply' as const }];
        return { ...next, run: { ...run, midText: true }, activity: { ...activity, steps } };
      }
      if (!tool) return next;
      const steps = [{ ...(first as ActivityStep), id: tool.toolCallId, kind: 'tool' as const, tool }];
      // Main's own row of this step gives way to the one that follows the run.
      const messages = next.messages.map((m) => (m.tools?.some((x) => isStep(x, runId, tool.toolCallId)) ? { ...m, tools: m.tools.filter((x) => !isStep(x, runId, tool.toolCallId)) } : m));
      return { ...next, messages, run: { ...run, tools: [{ ...tool, state: 'running' }] }, activity: { ...activity, steps } };
    }
    case 'lost':
      if (state.run?.runId !== action.runId || !state.run.partial) return state;
      return { ...state, run: null, notice: null, activity: null, missed: state.missed + 1, missedRunId: action.runId };
    case 'events':
      return action.events.reduce((s, e) => applyEvent(s, e, action.at), state);
    case 'deciding':
      return settle(state, action.approvalId, (a) => (a.status === 'pending' ? { ...a, status: 'sending' } : a));
    case 'decided':
      return settle(state, action.approvalId, (a) => (a.status === 'pending' || a.status === 'sending' ? { ...a, status: action.outcome } : a));
    case 'decideFailed':
      return settle(state, action.approvalId, (a) => {
        if (a.status !== 'sending') return a;
        // Main no longer holds it, or the run already moved on: this card can't decide anything now.
        if (action.code === 'NOT_FOUND' || a.passed) return { ...a, status: 'expired' };
        return { ...a, status: 'pending', failures: a.failures + 1 };
      });
    case 'waiting': {
      // A message already on screen went out (main may answer before it removed it); a `sent:` one
      // is this view's own and stays until its run starts.
      const shown = new Set(state.messages.map((m) => m.id));
      const local = state.waiting.filter((w) => w.id.startsWith(SENT_ID));
      const fresh = action.waiting.filter((w) => !shown.has(`${QUEUED_ID}${w.id}`));
      return { ...state, waiting: [...local, ...fresh] };
    }
    case 'queuedSent': {
      // Its run may be faster than main's answer. Over already: the chat is read again. On: that run is this message's.
      const runId = action.localId.startsWith(SENT_ID) ? action.localId.slice(SENT_ID.length) : null;
      if (runId !== null && wasHere(state, runId)) return { ...state, missed: state.missed + 1 };
      if (state.run?.adopted && state.run.runId === runId) {
        const run = { ...state.run };
        delete run.adopted;
        const last = state.messages.findLast((m) => m.role === 'user');
        // Its prompt was read from main meanwhile.
        if (last && last.id === run.promptId && last.text === action.text) return { ...state, run };
        return withPrompt({ ...state, messages: [...state.messages, { id: action.localId, role: 'user', text: action.text }] }, run, action.localId);
      }
      if (state.run !== null) return { ...state, waiting: [{ id: action.localId, text: action.text }, ...state.waiting] };
      return startWaiting(state, action.localId, action.text, action.at);
    }
    case 'steered': {
      const note: ChatMessage = { id: action.id, role: 'user', text: action.text, steering: true };
      const run = state.run;
      if (state.messages.some((m) => m.id === action.id) || run?.notes.some((m) => m.id === action.id)) return state;
      if (!run) return { ...state, messages: [...state.messages, note] };
      return { ...state, run: { ...run, notes: [...run.notes, note] } };
    }
    case 'queueLapsed': {
      const run = state.run;
      if (!run || run.runId !== null || !run.promptId?.startsWith(QUEUED_ID)) return state;
      const promptId = run.promptId;
      return {
        ...state,
        messages: state.messages.filter((m) => m.id !== promptId),
        run: null,
        notice: null,
        activity: null,
        waiting: action.waiting,
      };
    }
  }
}

/** The run stopped at its plan's limit or its bot's daily cap. A room's or a routine's cap is not the bot's limit. */
export const endedAtLimit = (event: RunEvent): boolean =>
  event.type === 'error' ? event.code === 'RATE_LIMITED' : event.type === 'result' && event.stop?.reason === 'budget';

/** What the run line says while a run is live (UX-3). Null when nothing runs. */
export type RunPhase =
  | { kind: 'thinking' }
  | { kind: 'writing' }
  | { kind: 'tool'; name: string }
  | { kind: 'waiting' };

export function runPhase(state: ChatState): RunPhase | null {
  const run = state.run;
  if (!run) return null;
  const open = state.approvals.some(
    (a) => !a.passed && (a.status === 'pending' || a.status === 'sending') && (run.runId === null || a.runId === run.runId),
  );
  if (open) return { kind: 'waiting' };
  const active = run.tools.findLast((t) => t.state === 'running');
  if (active) return { kind: 'tool', name: active.name };
  return run.text ? { kind: 'writing' } : { kind: 'thinking' };
}
