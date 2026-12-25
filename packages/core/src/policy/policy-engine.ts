import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  DEFAULT_YES_RULES,
  LOCKED_ACTION_CLASSES,
  toolTarget,
  type APPROVAL_RISKS,
  type AllowScope,
  type EngineInput,
  type NeverStop,
  type PendingApproval,
  type PolicyLevel,
  type PrivateDataKind,
  type YesRules,
} from '@majarra/shared';
import type { AuditLog } from '../audit/audit-log.js';
import { patternRedactor, type Redactor } from '../secrets/redact.js';
import type { McpToolHints } from '../mcp/client/mcp-client.js';
import { actionClassFor, decideApproval, isUntrustedSource, personOnlyTool, type ApprovalCall, type ApprovalVerdict } from './approval-policy.js';
import { callFingerprint, EarlierYes, EARLIER_YES_MS } from './earlier-yes.js';
import { AUTO_REVIEW_TIMEOUT_MS, runAutoReview, runLowRiskReview, type AutoReviewModel, type AutoReviewStep } from './auto-review.js';
import { engineRunsUnasked, mayBeLowRisk } from './low-risk.js';
import { allowScopeFor, ANY, sameScope, type AllowRuleStore } from './always-allow.js';
import { publicPostFindings } from './public-check.js';
import type { GodCallContext, GodFloor, GodHold, GodJudgement } from './god-mode.js';
import type { GodPlace } from './god-places.js';
import { surelyReads } from './plan-mode.js';
import { placeHere, ruleCovers, StepReading, type Covered } from './rule-steps.js';

/** How long a pending approval waits for the user before it is denied. */
export const APPROVAL_TIMEOUT_MS = 5 * 60_000;
/**
 * How long a routine's message waits on its card for the person's Send (P12-S8) before it is
 * dropped unsent. Longer than APPROVAL_TIMEOUT_MS: nobody was watching when the routine ran.
 */
export const ROUTINE_SEND_WAIT_MS = 60 * 60_000;

/** Tool input above this size is not stored; the row keeps a marker instead. */
const MAX_INPUT_JSON = 16_000;
const TRUNCATED = '{"truncated":true}';
/** Longest approval card summary (the engine event's cap). */
export const APPROVAL_SUMMARY_MAX = 4_000;

export type ApprovalChoice = 'approve' | 'deny';
export type ApprovalOutcome = 'approved' | 'denied';
/**
 * Who settled an approval, as stored in approval.decided_by. 'policy': the bot's approval level
 * or the chat's mode let the call run without asking (P2-B8 just_do_it, or Full access).
 * 'earlier_yes': the person already said yes to this exact call in the same job (P12-L5).
 * 'always_allow': a rule the person saved with Always allow covers the step (P12-L2).
 * 'god_mode': God mode (2026-12-17) let the step run, or did not.
 * 'plan_mode': the chat is only making a plan, and this is not a sure read.
 * 'never': a rule the person saved with Never covers the step; stored with that rule's id.
 * 'low_risk': the auto review found the step low risk, and the person lets it say yes to those.
 */
export type ApprovalDecider = 'user' | 'timeout' | 'run_ended' | 'policy' | 'earlier_yes' | 'always_allow' | 'god_mode' | 'plan_mode' | 'never' | 'low_risk';

/** What one run's approvals are judged by (P2-B8). Fixed when the run starts. */
export interface RunPolicy {
  readonly level: PolicyLevel;
  /** The thread read untrusted content before this run (see PolicyEngine.threadTainted). */
  readonly tainted: boolean;
  readonly workspaceDirs: readonly string[];
  /**
   * The job a yes is remembered in (P12-L5): the thread, so a later run of the same job is not
   * asked twice for the same call. Absent: the run alone.
   */
  readonly job?: string;
  /** What the person asked in this run, for the auto review's second opinion (P12-L3). */
  readonly request?: string;
  /** The bot answering this run, for its Always allow rules (P12-L2); null or absent: no bot. */
  readonly botId?: string | null;
  /**
   * A routine started this run with nobody watching (P12-S8). Every message it would send or post
   * then waits on its card for the person's press, whatever the level, an earlier yes or a rule.
   */
  readonly unattended?: boolean;
  /** The chat this run belongs to, for God mode (2026-12-17). Absent: God mode never covers the run. */
  readonly threadId?: string;
  /** The turn only makes a plan: whatever is not a sure read is denied, before every other rule. */
  readonly planOnly?: true;
  /**
   * The engine sends every step here for God mode or the person's rules, not because the level asks
   * for each: a step it would have run by itself needs no card.
   */
  readonly everyStep?: true;
}

/** A run that never got a RunPolicy is judged as ask_risky: every routed call asks. */
const DEFAULT_RUN_POLICY: RunPolicy = { level: 'ask_risky', tainted: false, workspaceDirs: [] };

export interface ReviewResult {
  /** Our approval id. For an ask, the id the renderer gets; for an allow, already settled. */
  readonly approvalId: string;
  readonly verdict: ApprovalVerdict;
  /** Set once the step is settled: what the engine was told (an allow that cannot be recorded is a Deny). No card then. */
  readonly outcome?: ApprovalOutcome;
  /** The auto review turned an allow into an ask (P12-L3). */
  readonly secondOpinion?: 'ask';
  /** An Ask first rule made this step ask (P12-L4). */
  readonly askFirst?: true;
  /** A public post holds what looks like private data, so the step asks (P12-L9). */
  readonly privateData?: readonly PrivateDataKind[];
  /** A routine's message waits on its card for the person's Send (P12-S8). */
  readonly routineSend?: true;
  /** God mode refused the step at one of its floors; it was denied with no card (2026-12-17). */
  readonly godRefused?: GodFloor;
  /** God mode sent the step back to the bot, or set it aside for the person; it was denied with no card. */
  readonly godHeld?: 'send_back' | 'park';
  /** God mode let the step run with no yes (2026-12-17). */
  readonly godAllowed?: true;
  /** A Never rule stopped the step; it was denied with no card. */
  readonly never?: NeverStop;
}

/** approval.decided_by of a step a Never rule stopped. */
const neverBy = (ruleId: string): string => `never:${ruleId}`;
/** The Never rule in approval.decided_by; null for any other decision. */
export function neverStopOf(decidedBy: string): NeverStop | null {
  if (decidedBy === 'never') return { ruleId: null };
  return decidedBy.startsWith('never:') ? { ruleId: decidedBy.slice('never:'.length) } : null;
}

/** What PolicyEngine asks God mode (core policy/god-mode.ts GodMode). */
export interface GodModeGate {
  judge(context: GodCallContext, call: ApprovalCall, hold?: GodHold): Promise<GodJudgement>;
  toolEnded(runId: string, toolCallId: string, ok: boolean): void;
  runEnded(runId: string): void;
  /** Where the chat's commands run and its files are; null when that cannot be told. */
  placeOf(threadId: string): Promise<GodPlace | null>;
}

/** What the bot is told when a step did not run, with no person to ask. */
const NOTES = {
  plan: 'This chat is only making a plan now. Put this step in the plan and do not run it.',
  never: 'The person said this never runs. Do not try it another way; go on without it.',
  neverUnread: 'The person said some commands or sites never run, and Majarra cannot read this step well enough to tell that it is none of them. Write it out plainly, without a variable, an alias or a hidden script.',
  ended: 'The run was stopped.',
  failed: 'Majarra could not check this step, so it did not run.',
} as const;

/** Why a step the person kept for themself waits, in a run that God mode covers. */
const HOLDS = {
  unseen: 'Majarra did not see what this step would do.',
  person: 'Only you can say yes to this step.',
  first: 'You asked to be asked before this step.',
  private: 'This public post looks like it holds private data.',
} as const;

interface RunState {
  policy: RunPolicy;
  /** Set once this run called an untrusted source; never cleared during the run. */
  tainted: boolean;
  /** toolCallId → the tool and input the engine announced, for the floor checks. */
  readonly inputs: Map<string, { readonly name: string; readonly input: unknown }>;
  /** Untrusted calls already counted as the job's outside reads (P12-L5). */
  readonly counted: Set<string>;
  readonly startedAt: number;
  /** Aborted when the run ends, so a step still being judged is dropped. */
  readonly over: AbortController;
}

/** What a settled step says besides its outcome. */
type Settled = Partial<Pick<ReviewResult, 'godAllowed' | 'godRefused' | 'godHeld' | 'never'>>;

/** A send or a public post (P12-S8): what a routine may only draft. */
function sendsAMessage(call: ApprovalCall, floor: ApprovalVerdict['floor']): boolean {
  const action = actionClassFor(call, floor);
  return action?.cls === 'send' || action?.cls === 'publish';
}

export class ApprovalNotFoundError extends Error {
  constructor() {
    super('No pending approval with that id');
    this.name = 'ApprovalNotFoundError';
  }
}

export interface PolicyEngineOptions {
  db: DatabaseSync;
  /** Delivers the decision into the live run (engine.send). Failures are swallowed: the run is gone. */
  send: (runId: string, input: EngineInput) => Promise<void>;
  timeoutMs?: number;
  now?: () => Date;
  newId?: () => string;
  /**
   * Masks secrets in tool inputs before tool_run stores them and in approval summaries (P4-B3).
   * Default: token shapes only; main adds the SecretStore's values.
   */
  redactor?: Redactor;
  /** Audit log (P4-B3): tool calls and approval decisions. Absent: nothing is audited. */
  audit?: AuditLog;
  /**
   * A connector tool's hints, by its full name (`mcp__<server>__<tool>`), from the MCP client's
   * tools/list (P6-B4); trusted only for a tested connector (P11-B3). Absent: names alone decide.
   */
  connectorHints?: (tool: string) => { readonly hints: McpToolHints; readonly trusted: boolean } | undefined;
  /** The person's rules for which actions need a yes (P12-L1), read at every review. Absent: the defaults. */
  yesRules?: () => YesRules;
  /** How long a person's yes covers the same call again in the same job (P12-L5). */
  earlierYesMs?: number;
  /**
   * The auto review's model (P12-L3), read at every review; null or absent while the setting is
   * off. It is asked only about a step the level would let run unasked, and can only make it ask.
   */
  autoReview?: () => AutoReviewModel | null;
  autoReviewTimeoutMs?: number;
  /** The person lets the auto review say yes to a low-risk step that would ask. Read at every review; absent: no. */
  autoReviewAllowsLow?: () => boolean;
  /** Always allow rules (P12-L2). Absent: never offered, never applied. */
  allowRules?: AllowRuleStore;
  /**
   * God mode (2026-12-17). In a run it covers no step raises a card or starts a timer: what the
   * person's own stricter rules keep for them (a step only they can say yes to, Ask first, a public
   * post with private data) waits in its report instead. Absent: never on.
   */
  godMode?: GodModeGate;
}

export interface ToolCallRecord {
  readonly toolCallId: string;
  readonly name: string;
  readonly input: unknown;
}

export interface ApprovalRecord {
  readonly approvalId: string;
  readonly toolCallId: string;
  readonly tool: string;
  /** The text the approval card shows (approval_request.summary). */
  readonly summary: string;
  readonly risk: (typeof APPROVAL_RISKS)[number];
}

interface Pending {
  readonly runId: string;
  /** The id the engine used; decisions go back to it under this id. */
  readonly engineApprovalId: string;
  readonly toolRunId: string;
  readonly timer: ReturnType<typeof setTimeout>;
  /** What the card was built from, so it can be shown again (P1-B9). */
  readonly request: ApprovalRecord;
  /** Set when the person's answer may be remembered for the same call (P12-L5). */
  readonly remember?: Remember;
  /** Set when the card may offer Always allow, for this bot and scope (P12-L2). */
  readonly offer?: Offer;
  /** P12-L9: kinds of private data found in a public post. */
  readonly privateData?: readonly PrivateDataKind[];
}

interface Offer {
  readonly botId: string | null;
  readonly scope: AllowScope;
}

interface Remember {
  readonly job: string;
  readonly fingerprint: string;
  /** The job's outside reads once this call has run. */
  readonly reads: number;
}

function engineKey(runId: string, engineApprovalId: string): string {
  return `${runId}\u0000${engineApprovalId}`;
}

function inputJson(input: unknown): string | null {
  if (input === undefined) return null;
  let json: string | undefined;
  try {
    json = JSON.stringify(input);
  } catch {
    return TRUNCATED;
  }
  if (json === undefined) return null;
  return json.length > MAX_INPUT_JSON ? TRUNCATED : json;
}

/**
 * Whether the thread read outside content: a message that carried outside text (P12-B4), or an
 * earlier run that called an untrusted source (web, MCP/connector) that was not denied (P4-B2).
 */
export function threadTaintedIn(db: DatabaseSync, threadId: string): boolean {
  const marked = db.prepare('SELECT untrusted_at FROM thread WHERE id = ?').get(threadId) as
    | { untrusted_at: string | null }
    | undefined;
  if (marked?.untrusted_at != null) return true;
  const rows = db
    .prepare(
      `SELECT DISTINCT tr.tool AS tool FROM tool_run tr JOIN run r ON r.id = tr.run_id
       WHERE r.thread_id = ? AND tr.status != 'denied'`,
    )
    .all(threadId) as { tool: string }[];
  return rows.some((r) => isUntrustedSource(r.tool));
}

/**
 * PolicyEngine v0 (P1-B6). Every approval request the engine raises becomes a pending
 * tool_run that only an explicit decision can release. Deny is the default: an approval
 * nobody answers within the timeout is denied, and so is one still open when its run ends.
 * P2-B8: review() applies the run's approval level (approval-policy.ts); only just_do_it ever
 * lets a call through unasked, recorded with decided_by 'policy'.
 */
export class PolicyEngine {
  readonly #db: DatabaseSync;
  readonly #send: PolicyEngineOptions['send'];
  readonly #timeoutMs: number;
  readonly #now: () => Date;
  readonly #newId: () => string;
  readonly #redactor: Redactor;
  readonly #audit: AuditLog | undefined;
  readonly #connectorHints: PolicyEngineOptions['connectorHints'];
  readonly #yesRules: PolicyEngineOptions['yesRules'];
  /** toolCallId → tool_run id, per run. */
  readonly #toolRuns = new Map<string, Map<string, string>>();
  /** Our approval id (the one the renderer sees) → pending approval, in the order raised. */
  readonly #pending = new Map<string, Pending>();
  /** runId + engine approval id → our approval id, so a repeated request is not held twice. */
  readonly #byEngineId = new Map<string, string>();
  /** Per-run approval level and taint (P2-B8). */
  readonly #runs = new Map<string, RunState>();
  /** The person's own yeses per job (P12-L5). */
  readonly #earlierYes: EarlierYes;
  /** Outside reads per job since the app started (P12-L5): a new one ends an earlier yes's cover. */
  readonly #jobReads = new Map<string, number>();
  readonly #autoReview: PolicyEngineOptions['autoReview'];
  readonly #autoReviewTimeoutMs: number;
  readonly #autoReviewAllowsLow: () => boolean;
  readonly #allowRules: AllowRuleStore | undefined;
  readonly #godMode: GodModeGate | undefined;

  constructor(options: PolicyEngineOptions) {
    this.#db = options.db;
    this.#send = options.send;
    this.#timeoutMs = options.timeoutMs ?? APPROVAL_TIMEOUT_MS;
    this.#now = options.now ?? (() => new Date());
    this.#newId = options.newId ?? (() => randomUUID());
    this.#redactor = options.redactor ?? patternRedactor;
    this.#audit = options.audit;
    this.#connectorHints = options.connectorHints;
    this.#yesRules = options.yesRules;
    this.#earlierYes = new EarlierYes(options.earlierYesMs ?? EARLIER_YES_MS);
    this.#autoReview = options.autoReview;
    this.#autoReviewTimeoutMs = options.autoReviewTimeoutMs ?? AUTO_REVIEW_TIMEOUT_MS;
    this.#autoReviewAllowsLow = options.autoReviewAllowsLow ?? (() => false);
    this.#allowRules = options.allowRules;
    this.#godMode = options.godMode;
  }

  /** Forget the remembered yeses of one job, or of all (P12-L5): the kill switch, a reset. */
  forgetEarlierYes(job?: string): void {
    this.#earlierYes.clear(job);
  }

  #countRead(state: RunState, runId: string, toolCallId: string): void {
    if (state.counted.has(toolCallId)) return;
    state.counted.add(toolCallId);
    const job = state.policy.job ?? runId;
    this.#jobReads.set(job, (this.#jobReads.get(job) ?? 0) + 1);
  }

  /** A tool input with its secrets masked (P4-B3): what is stored and what leaves main. */
  redactInput(input: unknown): unknown {
    return input === undefined ? undefined : this.#redactor.value(input);
  }

  /** An approval card's summary with its secrets masked, within the event's cap. */
  redactSummary(summary: string): string {
    const text = this.#redactor.text(summary);
    return text.length > APPROVAL_SUMMARY_MAX ? `${text.slice(0, APPROVAL_SUMMARY_MAX - 1)}…` : text;
  }

  isPending(approvalId: string): boolean {
    return this.#pending.has(approvalId);
  }

  /**
   * The run's approvals still waiting on a decision, oldest first, with the fields their cards
   * show (P1-B9). Decided, timed-out and ended ones are gone from the map, so never listed.
   * Never the tool input.
   */
  pendingFor(runId: string): PendingApproval[] {
    const list: PendingApproval[] = [];
    for (const [approvalId, pending] of this.#pending) {
      if (pending.runId !== runId) continue;
      const { toolCallId, tool, summary, risk } = pending.request;
      list.push({ approvalId, runId, toolCallId, tool, summary, risk });
    }
    return list;
  }

  /** The engine's id of each step of a run, by the id of its tool_run. */
  stepsOf(runId: string): ReadonlyMap<string, string> {
    return new Map([...(this.#toolRuns.get(runId) ?? [])].map(([toolCallId, id]) => [id, toolCallId]));
  }

  /**
   * Fix the run's approval level, taint and workspace (P2-B8) before its first event. Neither the
   * engine nor the model can change it afterwards; only the run's own untrusted reads add taint.
   */
  beginRun(runId: string, policy: RunPolicy): void {
    this.#runs.set(runId, this.#newState(policy));
  }

  /** True once this run called an untrusted source, or started on a tainted thread. */
  isTainted(runId: string): boolean {
    const state = this.#runs.get(runId);
    return state ? state.policy.tainted || state.tainted : false;
  }

  /**
   * Whether any earlier run of the thread called an untrusted source (web, MCP/connector) that was
   * not denied (P4-B2). Kept in tool_run, so it survives restarts and warm-process recovery: what
   * the model read stays in its context or in the recovered history.
   */
  threadTainted(threadId: string): boolean {
    return threadTaintedIn(this.#db, threadId);
  }

  /** Store a tool call the engine announced, its input redacted (P4-B3). Returns the tool_run id. */
  recordToolCall(runId: string, call: ToolCallRecord): string {
    // Kept for review(): the floor checks read the input the engine announced for this call.
    this.#stateOf(runId).inputs.set(call.toolCallId, { name: call.name, input: call.input });
    const id = this.#newId();
    const at = this.#stamp();
    const input = this.redactInput(call.input);
    this.#db
      .prepare(
        "INSERT INTO tool_run (id, run_id, tool, input_json, risk_class, status, created_at, updated_at) VALUES (?, ?, ?, ?, NULL, 'pending', ?, ?)",
      )
      .run(id, runId, call.name, inputJson(input), at, at);
    this.#callsOf(runId).set(call.toolCallId, id);
    const target = toolTarget(input);
    this.#audit?.record({ kind: 'tool_call', runId, summary: target === null ? call.name : `${call.name}: ${target}` });
    return id;
  }

  /**
   * Hold the tool until decide(), the timeout (deny) or endRun (deny). Returns our own approval
   * id: engines may reuse theirs across runs (FakeEngine always says ap-shell), so the renderer
   * only ever sees ours.
   */
  requestApproval(
    runId: string,
    raw: ApprovalRecord,
    remember?: Remember,
    offer?: Offer,
    privateData?: readonly PrivateDataKind[],
    waitMs?: number,
  ): string {
    const request: ApprovalRecord = { ...raw, summary: this.redactSummary(raw.summary) };
    const key = engineKey(runId, request.approvalId);
    const existing = this.#byEngineId.get(key);
    if (existing !== undefined) return existing;
    const approvalId = this.#newId();
    const toolRunId = this.#toolRunFor(runId, request);
    const timer = setTimeout(() => {
      void this.#settle(approvalId, 'deny', 'timeout');
    }, waitMs ?? this.#timeoutMs);
    timer.unref?.();
    this.#pending.set(approvalId, {
      runId,
      engineApprovalId: request.approvalId,
      toolRunId,
      timer,
      request,
      ...(remember && { remember }),
      ...(offer && { offer }),
      ...(privateData && privateData.length > 0 && { privateData: [...privateData] }),
    });
    this.#byEngineId.set(key, approvalId);
    return approvalId;
  }

  /** The row of the call an approval is about, its risk set; made here when no tool_call came first. */
  #toolRunFor(runId: string, request: ApprovalRecord): string {
    const at = this.#stamp();
    let toolRunId = this.#callsOf(runId).get(request.toolCallId);
    if (toolRunId === undefined) {
      toolRunId = this.#newId();
      this.#db
        .prepare(
          "INSERT INTO tool_run (id, run_id, tool, input_json, risk_class, status, created_at, updated_at) VALUES (?, ?, ?, NULL, ?, 'pending', ?, ?)",
        )
        .run(toolRunId, runId, request.tool, request.risk, at, at);
      this.#callsOf(runId).set(request.toolCallId, toolRunId);
      // No tool_call came first: the approval is the only record of the call.
      this.#audit?.record({ kind: 'tool_call', runId, summary: `${request.tool}: ${request.summary}` });
    } else {
      this.#db
        .prepare("UPDATE tool_run SET risk_class = ?, status = 'pending', updated_at = ? WHERE id = ?")
        .run(request.risk, at, toolRunId);
    }
    return toolRunId;
  }

  /**
   * Judge an approval request. A step that is settled here is recorded, audited and answered at
   * once, with no card and no timer; an ask is held exactly like requestApproval (the caller shows
   * the card). The input checked is the one the engine announced in its tool_call for the same id
   * and tool; without one, the call asks.
   *
   * The order is fixed, and nothing below can loosen what is above: a chat that only plans; a Never
   * rule; God mode, when it covers the run, with its floors and with what the person kept for
   * themself (an input nobody saw, a step only they can say yes to, Ask first, private data in a
   * public post) set aside; the same four with a card when it does not; then the run's level.
   */
  async review(runId: string, request: ApprovalRecord): Promise<ReviewResult> {
    const state = this.#stateOf(runId);
    const seen = state.inputs.get(request.toolCallId);
    const inputKnown = seen !== undefined && seen.name === request.tool;
    const known = this.#connectorHints?.(request.tool);
    const yesRules = this.#yesRules?.() ?? DEFAULT_YES_RULES;
    const call: ApprovalCall = {
      tool: request.tool,
      engineRisk: request.risk,
      input: inputKnown ? seen.input : undefined,
      ...(known && { hints: known.hints, trustHints: known.trusted }),
    };
    const tainted = state.policy.tainted || state.tainted;
    const verdict = decideApproval({ ...state.policy, tainted, yesRules }, call);
    const job = state.policy.job ?? runId;
    const readsBefore = this.#jobReads.get(job) ?? 0;
    const refused = (by: ApprovalDecider, note: string, more: Settled = {}): Promise<ReviewResult> =>
      this.#settleNow(runId, request, { ...verdict, action: 'ask' }, 'deny', by, { note, ...more });

    if (state.policy.planOnly === true && !surelyReads(call.tool, known)) return refused('plan_mode', NOTES.plan);
    // The call about to run reads untrusted content: every later call of the run is judged tainted
    // (also when the person approves it; a Deny leaves the flag on, which only asks more).
    if (isUntrustedSource(request.tool)) {
      state.tainted = true;
      this.#countRead(state, runId, request.toolCallId);
    }
    const botId = state.policy.botId ?? null;
    const row = this.#runRow(runId);
    // A bot's own chat names it only on the run's row; the rules set for that bot hold there too.
    const { rule: ruled, never } = await this.#ruleFor([botId, row.botId], call, state.policy);
    if (never) return refused('never', never.unread ? NOTES.neverUnread : NOTES.never, { never: { ruleId: never.id } });
    if (state.over.signal.aborted) return refused('run_ended', NOTES.ended);

    const reads = this.#jobReads.get(job) ?? 0;
    const privateData = publicPostFindings(call);
    const personOnly = personOnlyTool(call.tool);

    if (this.#godMode !== undefined && state.policy.threadId !== undefined) {
      const why = !inputKnown || call.input === undefined ? HOLDS.unseen : personOnly ? HOLDS.person : ruled === 'ask' ? HOLDS.first : privateData.length > 0 ? HOLDS.private : null;
      const context: GodCallContext = {
        threadId: state.policy.threadId,
        botId: botId ?? row.botId,
        runId,
        toolCallId: request.toolCallId,
        engine: row.engine,
        unattended: state.policy.unattended === true,
        startedAt: state.startedAt,
        signal: state.over.signal,
      };
      let god: GodJudgement | null;
      try {
        god = await this.#godMode.judge(context, call, why === null ? undefined : { why });
      } catch {
        god = null;
      }
      if (state.over.signal.aborted) return refused('run_ended', NOTES.ended);
      if (god === null) return refused('god_mode', NOTES.failed);
      if (god.action === 'allow') {
        const done = await this.#settleNow(runId, request, { ...verdict, action: 'allow' }, 'approve', 'god_mode', { godAllowed: true });
        // It could not be written down, so it did not run.
        if (done.outcome !== 'approved') this.#godMode.toolEnded(runId, request.toolCallId, false);
        return done;
      }
      if (god.action === 'refuse') return refused('god_mode', god.note, { godRefused: god.floor });
      if (god.action !== 'off') return refused('god_mode', god.note, { godHeld: god.action });
    }

    // P12-C3: a step only the person can say yes to asks, with nothing offered or remembered.
    if (personOnly) return { approvalId: this.requestApproval(runId, request), verdict: { ...verdict, action: 'ask' } };
    // P12-L4: an Ask first rule wins over every way a step could run unasked, and offers nothing.
    if (ruled === 'ask') return { approvalId: this.requestApproval(runId, request), verdict: { ...verdict, action: 'ask' }, askFirst: true };
    // P12-L9: a public post that looks like it holds private data asks, like an Ask first rule.
    if (privateData.length > 0) {
      const held = this.requestApproval(runId, request, undefined, undefined, privateData);
      return { approvalId: held, verdict: { ...verdict, action: 'ask' }, privateData };
    }
    // P12-S8: a routine's message or post waits for the person's Send, with nothing offered.
    if (state.policy.unattended === true && sendsAMessage(call, verdict.floor)) {
      const held = this.requestApproval(runId, request, undefined, undefined, undefined, Math.max(this.#timeoutMs, ROUTINE_SEND_WAIT_MS));
      return { approvalId: held, verdict: { ...verdict, action: 'ask' }, routineSend: true };
    }
    if (state.policy.everyStep === true && inputKnown && verdict.floor === null && (await engineRunsUnasked(call, row.engine, state.policy.workspaceDirs))) {
      return this.#settleNow(runId, request, { ...verdict, action: 'allow' }, 'approve', 'policy', {});
    }
    const remember = this.#rememberable(job, state.policy, call, inputKnown, verdict, yesRules, reads);
    const offer = this.#alwaysOfferFor(state.policy, call, inputKnown, verdict, yesRules, tainted);
    const approvalId = this.requestApproval(runId, request, remember, offer);
    let decider: ApprovalDecider = 'policy';
    if (verdict.action !== 'allow') {
      if (remember && this.#earlierYes.covers(job, remember.fingerprint, this.#now().getTime(), readsBefore)) {
        const outcome = (await this.#settle(approvalId, 'approve', 'earlier_yes')) ?? 'denied';
        if (outcome === 'approved') this.#earlierYes.ranAgain(job, remember.fingerprint, reads);
        return { approvalId, verdict: { ...verdict, action: 'allow' }, outcome };
      }
      if (!offer || !this.#ruleCovers(offer)) {
        if (!(await this.#lowRisk(state.policy, call, verdict, yesRules, tainted))) return { approvalId, verdict };
        const outcome = await this.#settle(approvalId, 'approve', 'low_risk');
        // Null: the person, the timer or the end of the run was first, and there is nothing to ask any more.
        return { approvalId, verdict: { ...verdict, action: outcome === 'approved' ? 'allow' : 'ask' }, outcome: outcome ?? 'denied' };
      }
      // P12-L2: a saved Always allow rule stands in for the person's yes; the auto review below
      // can still make it ask.
      decider = 'always_allow';
    }
    // P12-L3: a second opinion on a step about to run with nobody's yes. Reads are left alone.
    if (verdict.risk !== 'low' && (await this.#secondOpinionAsks(state.policy, call))) {
      return { approvalId, verdict: { ...verdict, action: 'ask' }, secondOpinion: 'ask' };
    }
    const outcome = (await this.#settle(approvalId, 'approve', decider)) ?? 'denied';
    return { approvalId, verdict: { ...verdict, action: 'allow' }, outcome };
  }

  /**
   * The user's decision. With runId, only an approval of that run matches. Returns what the
   * engine was told: an Approve that cannot be recorded is sent as Deny and returns 'denied'.
   * Throws ApprovalNotFoundError when nothing with that id is pending.
   */
  async decide(approvalId: string, choice: ApprovalChoice, runId?: string): Promise<ApprovalOutcome> {
    const pending = this.#pending.get(approvalId);
    if (!pending || (runId !== undefined && pending.runId !== runId)) throw new ApprovalNotFoundError();
    const outcome = await this.#settle(approvalId, choice, 'user');
    if (outcome === null) throw new ApprovalNotFoundError();
    return outcome;
  }

  /** Kinds of private data found in this approval's public post (P12-L9); empty when none. */
  privateCheck(approvalId: string, runId?: string): PrivateDataKind[] {
    const pending = this.#pending.get(approvalId);
    if (!pending || (runId !== undefined && pending.runId !== runId)) return [];
    return [...(pending.privateData ?? [])];
  }

  /** The Always allow scope this approval's card may offer (P12-L2); null when none. */
  alwaysOffer(approvalId: string, runId?: string): AllowScope | null {
    const pending = this.#pending.get(approvalId);
    if (!pending || (runId !== undefined && pending.runId !== runId)) return null;
    return pending.offer ? { ...pending.offer.scope } : null;
  }

  /**
   * Approve with Always allow (P12-L2): save a rule for the scope the card offered, then approve
   * this step. saved is false when nothing was offered, the rules are full or saving failed;
   * the step is approved either way. Throws ApprovalNotFoundError like decide().
   */
  async decideAlways(approvalId: string, runId?: string): Promise<{ outcome: ApprovalOutcome; saved: boolean }> {
    const pending = this.#pending.get(approvalId);
    if (!pending || (runId !== undefined && pending.runId !== runId)) throw new ApprovalNotFoundError();
    let saved = false;
    if (pending.offer && this.#allowRules) {
      try {
        saved = this.#allowRules.add(pending.offer.botId, pending.offer.scope) !== 'full';
      } catch {
        saved = false;
      }
    }
    const outcome = await this.#settle(approvalId, 'approve', 'user');
    if (outcome === null) throw new ApprovalNotFoundError();
    return { outcome, saved };
  }

  /**
   * The engine reports a tool finished running. Moves its tool_run from 'approved' (or
   * 'pending', for a tool that needed no approval) to 'done' or 'error'. A denied tool, or one
   * still waiting on the user, is never moved. Returns true when a row changed.
   */
  completeToolCall(runId: string, toolCallId: string, status: 'done' | 'error'): boolean {
    // An untrusted source the engine ran without asking us still taints the run (P4-B2).
    const state = this.#runs.get(runId);
    const name = state?.inputs.get(toolCallId)?.name;
    if (state && name !== undefined && isUntrustedSource(name)) {
      state.tainted = true;
      this.#countRead(state, runId, toolCallId);
    }
    this.#godMode?.toolEnded(runId, toolCallId, status === 'done');
    const toolRunId = this.#toolRuns.get(runId)?.get(toolCallId);
    if (toolRunId === undefined) return false;
    for (const pending of this.#pending.values()) {
      if (pending.toolRunId === toolRunId) return false;
    }
    const result = this.#db
      .prepare("UPDATE tool_run SET status = ?, updated_at = ? WHERE id = ? AND status IN ('approved', 'pending')")
      .run(status, this.#stamp(), toolRunId);
    return Number(result.changes) > 0;
  }

  /** The run is over: deny what is still open (the engine is already gone) and forget the run. */
  endRun(runId: string): void {
    for (const [approvalId, pending] of this.#pending) {
      if (pending.runId !== runId) continue;
      this.#forget(approvalId, pending);
      clearTimeout(pending.timer);
      try {
        this.#write(pending.toolRunId, 'denied', 'run_ended');
        this.#auditDecision(pending, 'denied', 'run_ended');
      } catch {
        // Store already closed (app quit): nothing left to record.
      }
    }
    this.#runs.get(runId)?.over.abort();
    this.#toolRuns.delete(runId);
    this.#runs.delete(runId);
    try {
      this.#godMode?.runEnded(runId);
    } catch {
      // Store already closed (app quit): a purchase with no result is found again at the next start.
    }
  }

  /**
   * Whether the person's answer to this call may cover the same call again (P12-L5). Never on
   * Always ask, never past a floor (credentials, outside the workspace and the rest), never for
   * spend or passwords, never for a class the person set to Always ask, and never without the
   * exact input the engine announced.
   */
  #rememberable(
    job: string,
    policy: RunPolicy,
    call: ApprovalCall,
    inputKnown: boolean,
    verdict: ApprovalVerdict,
    yesRules: YesRules,
    reads: number,
  ): Remember | undefined {
    if (!inputKnown || call.input === undefined) return undefined;
    if (policy.level === 'ask_always' || verdict.floor !== null) return undefined;
    const action = actionClassFor(call, verdict.floor);
    if (action) {
      if ((LOCKED_ACTION_CLASSES as readonly string[]).includes(action.cls)) return undefined;
      if (yesRules[action.cls] === 'ask') return undefined;
    }
    const fingerprint = callFingerprint(call.tool, call.input);
    if (fingerprint === null) return undefined;
    return { job, fingerprint, reads };
  }

  /**
   * The Always allow scope for this call, if one may be offered or applied (P12-L2). Never on
   * Always ask, never past a floor, never for spend, passwords or deletes, never for a class the
   * person set to Always ask, never once the chat read outside content, never without the exact
   * input, and never for a step that cannot be scoped safely.
   */
  #alwaysOfferFor(
    policy: RunPolicy,
    call: ApprovalCall,
    inputKnown: boolean,
    verdict: ApprovalVerdict,
    yesRules: YesRules,
    tainted: boolean,
  ): Offer | undefined {
    if (!this.#allowRules || !inputKnown || call.input === undefined || tainted) return undefined;
    if (policy.level === 'ask_always' || verdict.floor !== null) return undefined;
    const action = actionClassFor(call, verdict.floor);
    if (action) {
      if ((LOCKED_ACTION_CLASSES as readonly string[]).includes(action.cls) || action.cls === 'delete') return undefined;
      if (yesRules[action.cls] === 'ask') return undefined;
    }
    const scope = allowScopeFor(call.tool, call.input);
    // A rule is written to a file and read out on the card: none is made of a step that names itself with a key.
    const masked = allowScopeFor(this.#redactor.text(call.tool), this.redactInput(call.input));
    return scope && masked && sameScope(scope, masked) ? { botId: policy.botId ?? null, scope } : undefined;
  }

  /** A saved rule for this bot covers the scope. A store that throws covers nothing. */
  #ruleCovers(offer: Offer): boolean {
    try {
      return (
        this.#allowRules?.list().some((rule) => rule.effect === 'allow' && rule.botId === offer.botId && sameScope(rule.scope, offer.scope)) ??
        false
      );
    } catch {
      return false;
    }
  }

  /**
   * Whether an Ask first or Never rule for one of these bots may cover a step the engine runs
   * without asking, so the engine must send every step here. Rules for one tool of a connected app
   * never do: those are always sent. Rules that cannot be read may cover anything.
   */
  rulesNeedEveryStep(botIds: readonly (string | null)[]): boolean {
    try {
      return this.#allowRules?.list().some((rule) => rule.effect !== 'allow' && (rule.botId === ANY || botIds.includes(rule.botId)) && !rule.scope.tool.startsWith('mcp__')) ?? false;
    } catch {
      return true;
    }
  }

  /** The strictest rule for one of these bots, or for every bot, that covers the call: Never (denied) before Ask first (P12-L4). A store that throws asks. */
  async #ruleFor(botIds: readonly (string | null)[], call: ApprovalCall, { threadId, workspaceDirs }: RunPolicy): Promise<{ readonly rule: 'never' | 'ask' | null; readonly never?: { readonly id: string; readonly unread: boolean } }> {
    if (!this.#allowRules) return { rule: null };
    try {
      const rules = this.#allowRules.list().filter((rule) => rule.effect !== 'allow' && (rule.botId === ANY || botIds.includes(rule.botId)));
      if (rules.length === 0) return { rule: null };
      const step = new StepReading(call, async () => (threadId === undefined ? null : await this.#godMode?.placeOf(threadId)) ?? placeHere(workspaceDirs[0]));
      const covering: { readonly id: string; readonly never: boolean; readonly covered: Covered }[] = [];
      for (const rule of rules) covering.push({ id: rule.id, never: rule.effect === 'never', covered: await ruleCovers(rule.scope, step) });
      const never = covering.filter((c) => c.never && c.covered !== 'no');
      const first = never.find((c) => c.covered !== 'unread') ?? never[0];
      if (first) return { rule: 'never', never: { id: first.id, unread: first.covered === 'unread' } };
      return { rule: covering.some((c) => c.covered !== 'no') ? 'ask' : null };
    } catch {
      return { rule: 'ask' };
    }
  }

  /** The bot and the engine this run was started with. */
  #runRow(runId: string): { readonly engine: string | null; readonly botId: string | null } {
    const row = this.#db.prepare('SELECT engine, bot_id AS botId FROM run WHERE id = ?').get(runId) as { engine: string; botId: string | null } | undefined;
    return row ?? { engine: null, botId: null };
  }

  /** True when the person lets the auto review say yes to low-risk steps, this can be one, and it said so. */
  async #lowRisk(policy: RunPolicy, call: ApprovalCall, verdict: ApprovalVerdict, yesRules: YesRules, tainted: boolean): Promise<boolean> {
    try {
      const model = this.#autoReviewAllowsLow() ? this.#autoReview?.() : null;
      if (!model || policy.unattended === true || policy.level === 'ask_always' || tainted || verdict.floor !== null) return false;
      if (!(await mayBeLowRisk(call, yesRules, policy.workspaceDirs))) return false;
      return (await runLowRiskReview(model, this.#reviewStep(policy, call), this.#autoReviewTimeoutMs)) === 'ok';
    } catch {
      return false;
    }
  }

  #reviewStep(policy: RunPolicy, call: ApprovalCall): AutoReviewStep {
    return { tool: call.tool, input: this.redactInput(call.input), ...(policy.request !== undefined && { request: this.#redactor.text(policy.request) }) };
  }

  /** True when the auto review is on and anything but a plain OK came back. */
  async #secondOpinionAsks(policy: RunPolicy, call: ApprovalCall): Promise<boolean> {
    let model: AutoReviewModel | null | undefined;
    try {
      model = this.#autoReview?.();
    } catch {
      return true;
    }
    if (!model) return false;
    return (await runAutoReview(model, this.#reviewStep(policy, call), this.#autoReviewTimeoutMs)) !== 'ok';
  }

  #newState(policy: RunPolicy): RunState {
    return { policy, tainted: policy.tainted, inputs: new Map(), counted: new Set(), startedAt: this.#now().getTime(), over: new AbortController() };
  }

  #stateOf(runId: string): RunState {
    let state = this.#runs.get(runId);
    if (!state) {
      state = this.#newState(DEFAULT_RUN_POLICY);
      this.#runs.set(runId, state);
    }
    return state;
  }

  async #settle(approvalId: string, choice: ApprovalChoice, by: ApprovalDecider): Promise<ApprovalOutcome | null> {
    const pending = this.#pending.get(approvalId);
    if (!pending) return null;
    // Take it out first so a second decision, or the timer, cannot settle it again.
    this.#forget(approvalId, pending);
    const outcome = this.#record(pending, choice, by);
    // Only the person's own answer is remembered (P12-L5); a no forgets an earlier yes.
    if (pending.remember && by === 'user') {
      const { job, fingerprint, reads } = pending.remember;
      if (outcome === 'approved') this.#earlierYes.remember(job, fingerprint, this.#now().getTime(), reads);
      else this.#earlierYes.forget(job, fingerprint);
    }
    await this.#tell(pending.runId, pending.engineApprovalId, outcome);
    return outcome;
  }

  /** Settles a step that nobody is asked about: recorded and answered at once, never pending. */
  async #settleNow(
    runId: string,
    raw: ApprovalRecord,
    verdict: ApprovalVerdict,
    choice: ApprovalChoice,
    by: ApprovalDecider,
    { note, ...more }: Settled & { readonly note?: string },
  ): Promise<ReviewResult> {
    const request: ApprovalRecord = { ...raw, summary: this.redactSummary(raw.summary) };
    let outcome: ApprovalOutcome = 'denied';
    try {
      // The rows of a run that ended are closed: nothing is added to them.
      if (by !== 'run_ended') outcome = this.#record({ runId, toolRunId: this.#toolRunFor(runId, request), request }, choice, by, more.never);
    } catch {
      // No row, so no yes.
    }
    await this.#tell(runId, raw.approvalId, outcome, outcome === 'denied' ? note : undefined);
    return { approvalId: this.#newId(), verdict, outcome, ...more };
  }

  /** Writes the decision down. A tool must never run unrecorded, so an Approve that fails becomes a Deny. */
  #record(step: Pick<Pending, 'runId' | 'toolRunId' | 'request'>, choice: ApprovalChoice, by: ApprovalDecider, never?: NeverStop): ApprovalOutcome {
    let outcome: ApprovalOutcome = choice === 'approve' ? 'approved' : 'denied';
    const decidedBy = never?.ruleId ? neverBy(never.ruleId) : by;
    try {
      this.#write(step.toolRunId, outcome, decidedBy);
    } catch {
      if (outcome === 'approved') {
        outcome = 'denied';
        try {
          this.#write(step.toolRunId, outcome, decidedBy);
        } catch {
          // Store unusable: the deny still keeps the tool from running.
        }
      }
    }
    this.#auditDecision(step, outcome, by);
    return outcome;
  }

  async #tell(runId: string, approvalId: string, outcome: ApprovalOutcome, note?: string): Promise<void> {
    try {
      await this.#send(runId, { type: 'approval_decision', approvalId, decision: outcome === 'approved' ? 'approve' : 'deny', ...(note !== undefined && { note }) });
    } catch {
      // The run already ended; its tool never ran.
    }
  }

  #auditDecision(step: Pick<Pending, 'runId' | 'request'>, outcome: ApprovalOutcome, by: ApprovalDecider): void {
    this.#audit?.record({
      kind: 'approval_decision',
      runId: step.runId,
      summary: `${step.request.tool}: ${outcome} by ${by}`,
    });
  }

  #forget(approvalId: string, pending: Pending): void {
    this.#pending.delete(approvalId);
    this.#byEngineId.delete(engineKey(pending.runId, pending.engineApprovalId));
    clearTimeout(pending.timer);
  }

  /**
   * Both rows or neither: a status without its approval row would be an unexplained decision.
   * A SAVEPOINT, not BEGIN, so a caller's open transaction is joined rather than broken: BEGIN
   * inside one throws, and a ROLLBACK here would undo the caller's work too.
   */
  #write(toolRunId: string, outcome: ApprovalOutcome, by: string): void {
    const at = this.#stamp();
    this.#db.exec('SAVEPOINT policy_write');
    try {
      this.#db.prepare('UPDATE tool_run SET status = ?, updated_at = ? WHERE id = ?').run(outcome, at, toolRunId);
      this.#db
        .prepare('INSERT INTO approval (id, tool_run_id, decision, decided_by, decided_at) VALUES (?, ?, ?, ?, ?)')
        .run(this.#newId(), toolRunId, outcome, by, at);
      this.#db.exec('RELEASE policy_write');
    } catch (err) {
      try {
        // Undo only this write, then close the savepoint; an outer transaction stays open.
        this.#db.exec('ROLLBACK TO policy_write');
        this.#db.exec('RELEASE policy_write');
      } catch {
        // Savepoint already gone: nothing of ours left to undo.
      }
      throw err;
    }
  }

  #callsOf(runId: string): Map<string, string> {
    let calls = this.#toolRuns.get(runId);
    if (!calls) {
      calls = new Map();
      this.#toolRuns.set(runId, calls);
    }
    return calls;
  }

  #stamp(): string {
    return this.#now().toISOString();
  }
}
