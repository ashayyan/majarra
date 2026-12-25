/**
 * Run activity (UX-4, docs/UX.md §2 "Run panel"): the step log of a thread's current or last run,
 * kept in chatState and fed by the same ordered events the thread renders. Pure, like chatState.
 *
 * Steps: thinking (prompt out → first event), a stretch of reply text, a tool call, an approval
 * gate, and how the run ended. A step is open until a later event of the run arrives; usage
 * events close nothing. Text deltas after the first of a stretch return the same object, so a
 * view that keys on it never renders for streamed text (P1.5-F1 budget).
 */
import type { ApprovalEntry, ApprovalStatus, ChatState, EngineErrorCode, RunEvent } from './chatState';
import { toolKind, toolTarget, type ToolKind } from './tools';

export type StepKind = 'thinking' | 'reply' | 'tool' | 'approval';

export interface ActivityStep {
  /** Stable within a run: 'thinking', 'reply-<seq>', the toolCallId or the approvalId. */
  id: string;
  kind: StepKind;
  startedAt: number | null;
  /** null while the step is open. */
  endedAt: number | null;
  open: boolean;
  /** Still open when the run was cancelled or failed. */
  cut: boolean;
  tool?: { toolCallId: string; name: string; input: unknown };
  approval?: { approvalId: string; toolCallId: string; summary: string };
  /** A tool call refused with no card, by a Never rule or otherwise. */
  refused?: 'never' | 'denied';
  /** Asked for together with a step before it that waits for the person: it has not begun. */
  notBegun?: true;
}

export type RunOutcome = { kind: 'completed' } | { kind: 'cancelled' } | { kind: 'error'; code: EngineErrorCode };

export interface UsageTotals {
  inputTokens: number;
  outputTokens: number;
  /** Cache reads and writes together. */
  cacheTokens: number;
  /** null until an engine reports a cost. */
  costUsd: number | null;
  /** P3-B11: part of costUsd is the engine's own estimate. */
  costEstimated: boolean;
  /** P3-B11: plan units so far, one entry per unit, in the order they arrived. */
  planUnits: readonly { unit: 'premium_request' | 'acu' | 'credit'; amount: number }[];
}

export interface RunActivity {
  /** Tells runs apart before the first event names the run: the prompt's id, or the runId. */
  key: string;
  runId: string | null;
  startedAt: number | null;
  endedAt: number | null;
  steps: readonly ActivityStep[];
  usage: UsageTotals | null;
  outcome: RunOutcome | null;
  /** A room message (P2-F2): the member answering in this run and those still waiting, in order. */
  turn?: RoomTurn;
}

export interface RoomTurn {
  botId: string;
  queued: readonly string[];
}

export function startActivity(key: string, at: number | undefined, turn?: RoomTurn): RunActivity {
  const startedAt = at ?? null;
  return {
    ...(turn && { turn }),
    key,
    runId: null,
    startedAt,
    endedAt: null,
    steps: [{ id: 'thinking', kind: 'thinking', startedAt, endedAt: null, open: true, cut: false }],
    usage: null,
    outcome: null,
  };
}

/** A run followed from a pending approval after a reload (P1-F2c): what came before is unknown. */
export function resumedActivity(runId: string, gate: { approvalId: string; toolCallId: string; summary: string }): RunActivity {
  return {
    key: runId,
    runId,
    startedAt: null,
    endedAt: null,
    steps: [
      { id: gate.approvalId, kind: 'approval', startedAt: null, endedAt: null, open: true, cut: false, approval: gate },
    ],
    usage: null,
    outcome: null,
  };
}

const known = (at: number | undefined) => at ?? null;

/** A step that had not begun: whatever comes next, its turn has come. */
function begun({ notBegun, ...step }: ActivityStep): ActivityStep {
  return notBegun ? { ...step, startedAt: null } : step;
}

function closeOpen(steps: readonly ActivityStep[], at: number | undefined, keep?: string, cut = false): ActivityStep[] {
  return steps.map((s) =>
    s.open && s.id !== keep ? { ...s, open: false, endedAt: known(at), cut } : s,
  );
}

function addPlanUnits(
  list: UsageTotals['planUnits'],
  add: { unit: 'premium_request' | 'acu' | 'credit'; amount: number } | undefined,
): UsageTotals['planUnits'] {
  if (!add) return list;
  const at = list.findIndex((u) => u.unit === add.unit);
  if (at < 0) return [...list, { unit: add.unit, amount: add.amount }];
  return list.map((u, i) => (i === at ? { unit: u.unit, amount: Math.round((u.amount + add.amount) * 1e6) / 1e6 } : u));
}

function addUsage(usage: UsageTotals | null, e: Extract<RunEvent, { type: 'usage' }>): UsageTotals {
  const cost = typeof e.costUsd === 'number' ? (usage?.costUsd ?? 0) + e.costUsd : (usage?.costUsd ?? null);
  return {
    inputTokens: (usage?.inputTokens ?? 0) + e.inputTokens,
    outputTokens: (usage?.outputTokens ?? 0) + e.outputTokens,
    cacheTokens: (usage?.cacheTokens ?? 0) + (e.cacheReadTokens ?? 0) + (e.cacheWriteTokens ?? 0),
    costUsd: cost,
    costEstimated: (usage?.costEstimated ?? false) || (typeof e.costUsd === 'number' && e.costEstimated === true),
    planUnits: addPlanUnits(usage?.planUnits ?? [], e.planUnits),
  };
}

/** One in-order, non-final event of the run. */
export function stepActivity(activity: RunActivity, e: RunEvent, at: number | undefined, later: ReadonlySet<string> = new Set()): RunActivity {
  const own = activity.runId === e.runId ? activity : { ...activity, runId: e.runId };
  const base = e.type === 'usage' || e.type === 'tool_refused' || !own.steps.some((s) => s.notBegun) ? own : { ...own, steps: own.steps.map(begun) };
  switch (e.type) {
    case 'usage':
      return { ...base, usage: addUsage(base.usage, e) };
    case 'text_delta': {
      const last = base.steps.at(-1);
      if (last?.kind === 'reply' && last.open) return base;
      const step: ActivityStep = { id: `reply-${e.seq}`, kind: 'reply', startedAt: known(at), endedAt: null, open: true, cut: false };
      return { ...base, steps: [...closeOpen(base.steps, at), step] };
    }
    case 'tool_call': {
      if (base.steps.some((s) => s.id === e.toolCallId)) return base;
      const step: ActivityStep = {
        id: e.toolCallId,
        kind: 'tool',
        startedAt: known(at),
        endedAt: null,
        open: true,
        cut: false,
        tool: { toolCallId: e.toolCallId, name: e.name, input: e.input },
      };
      return { ...base, steps: [...closeOpen(base.steps, at), step] };
    }
    case 'tool_refused': {
      const refused = e.never ? 'never' : 'denied';
      return { ...base, steps: base.steps.map((s) => (s.id === e.toolCallId ? { ...s, open: false, endedAt: known(at), refused } : s)) };
    }
    case 'approval_request': {
      if (base.steps.some((s) => s.id === e.approvalId)) return base;
      const step: ActivityStep = {
        id: e.approvalId,
        kind: 'approval',
        startedAt: known(at),
        endedAt: null,
        open: true,
        cut: false,
        approval: { approvalId: e.approvalId, toolCallId: e.toolCallId, summary: e.summary },
      };
      // The gate's own tool stays open: it runs once the person allows it.
      const steps = closeOpen(base.steps, at, e.toolCallId).map((s): ActivityStep => {
        if (s.kind !== 'tool' || s.refused) return s;
        if (later.has(s.id)) return { ...s, open: false, endedAt: null, notBegun: true };
        return s.id === e.toolCallId ? { ...s, open: true, startedAt: s.startedAt ?? known(at), endedAt: null } : s;
      });
      return { ...base, steps: [...steps, step] };
    }
    default:
      return base;
  }
}

/** The run's result or error. */
export function endActivity(activity: RunActivity, e: RunEvent, at: number | undefined): RunActivity {
  const outcome: RunOutcome =
    e.type === 'error' ? { kind: 'error', code: e.code } : e.type === 'result' && e.status === 'cancelled' ? { kind: 'cancelled' } : { kind: 'completed' };
  return {
    ...activity,
    runId: activity.runId ?? e.runId,
    endedAt: known(at),
    steps: closeOpen(activity.steps.map((s) => (s.notBegun ? { ...begun(s), open: true } : s)), at, undefined, outcome.kind !== 'completed'),
    outcome,
  };
}

// ---------- View: what the panel shows ----------

export type StepStatus =
  | 'active'
  | 'running'
  | 'done'
  | 'notStarted'
  | 'waiting'
  | 'approved'
  | 'denied'
  | 'never'
  | 'expired'
  | 'stopped'
  | 'completed'
  | 'cancelled'
  | 'error';

export interface StepView {
  id: string;
  kind: StepKind | 'end';
  status: StepStatus;
  /** How long the step took; null while open or when a time is unknown. */
  ms: number | null;
  tool?: { name: string; target: string | null; kind: ToolKind };
  /** What an approval gate asked to run. */
  summary?: string;
  error?: EngineErrorCode;
}

export interface ActivityView {
  key: string;
  runId: string | null;
  live: boolean;
  steps: readonly StepView[];
  /** The step Suhail stands on; -1 once the run has ended. */
  activeIndex: number;
  startedAt: number | null;
  /** Whole run time once it ended (null while live or unknown). */
  elapsedMs: number | null;
  usage: UsageTotals | null;
  /** Room turn (P2-F2): who answers in this run and who waits. */
  turn?: RoomTurn;
}

const OPEN_GATE: ReadonlySet<ApprovalStatus> = new Set(['pending', 'sending']);

function stepStatus(step: ActivityStep, runId: string | null, approvals: readonly ApprovalEntry[]): StepStatus {
  if (step.kind === 'approval') {
    const gate = approvals.find((a) => a.approvalId === step.approval?.approvalId);
    if (!gate || OPEN_GATE.has(gate.status)) return step.open ? 'waiting' : step.cut ? 'stopped' : 'expired';
    return gate.status as 'approved' | 'denied' | 'expired';
  }
  if (step.kind === 'tool') {
    if (step.refused) return step.refused;
    const gate = approvals.find((a) => a.runId === runId && a.toolCallId === step.tool?.toolCallId);
    if (gate?.status === 'denied' || gate?.status === 'expired') return gate.status;
    if (step.notBegun) return 'notStarted';
    if (step.open) return gate && OPEN_GATE.has(gate.status) ? 'waiting' : 'running';
    return step.cut ? 'stopped' : 'done';
  }
  if (step.open) return 'active';
  return step.cut ? 'stopped' : 'done';
}

const span = (from: number | null, to: number | null) => (from !== null && to !== null ? Math.max(0, to - from) : null);

function build(activity: RunActivity, approvals: readonly ApprovalEntry[]): ActivityView {
  const steps: StepView[] = activity.steps.map((step) => {
    const view: StepView = { id: step.id, kind: step.kind, status: stepStatus(step, activity.runId, approvals), ms: span(step.startedAt, step.endedAt) };
    if (step.tool) view.tool = { name: step.tool.name, target: toolTarget(step.tool.input), kind: toolKind(step.tool.name) };
    if (step.approval) view.summary = step.approval.summary;
    return view;
  });
  const outcome = activity.outcome;
  if (outcome) {
    const end: StepView = { id: 'end', kind: 'end', status: outcome.kind, ms: null };
    if (outcome.kind === 'error') end.error = outcome.code;
    steps.push(end);
  }
  const live = outcome === null;
  return {
    key: activity.key,
    runId: activity.runId,
    live,
    steps,
    activeIndex: live ? activity.steps.findLastIndex((s) => s.open) : -1,
    startedAt: activity.startedAt,
    elapsedMs: live ? null : span(activity.startedAt, activity.endedAt),
    usage: activity.usage,
    ...(activity.turn && { turn: activity.turn }),
  };
}

const views = new WeakMap<RunActivity, { approvals: readonly ApprovalEntry[]; view: ActivityView }>();

/**
 * The panel's view of a chat state. The same object comes back while the activity and the
 * approvals are the same objects, so a panel fed by it renders only when a step changes.
 */
export function activityView(state: Pick<ChatState, 'activity' | 'approvals'>): ActivityView | null {
  const activity = state.activity;
  if (!activity) return null;
  const cached = views.get(activity);
  if (cached && cached.approvals === state.approvals) return cached.view;
  const view = build(activity, state.approvals);
  views.set(activity, { approvals: state.approvals, view });
  return view;
}
