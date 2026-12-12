import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { toolTarget, type APPROVAL_RISKS, type EngineInput, type PendingApproval, type PolicyLevel, type YesRules } from '@majarra/shared';
import type { AuditLog } from '../audit/audit-log.js';
import { patternRedactor, type Redactor } from '../secrets/redact.js';
import type { McpToolHints } from '../mcp/client/mcp-client.js';
import { decideApproval, isUntrustedSource, type ApprovalVerdict } from './approval-policy.js';

/** How long a pending approval waits for the user before it is denied. */
export const APPROVAL_TIMEOUT_MS = 5 * 60_000;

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
 */
export type ApprovalDecider = 'user' | 'timeout' | 'run_ended' | 'policy';

/** What one run's approvals are judged by (P2-B8). Fixed when the run starts. */
export interface RunPolicy {
  readonly level: PolicyLevel;
  /** The thread read untrusted content before this run (see PolicyEngine.threadTainted). */
  readonly tainted: boolean;
  readonly workspaceDirs: readonly string[];
}

/** A run that never got a RunPolicy is judged as ask_risky: every routed call asks. */
const DEFAULT_RUN_POLICY: RunPolicy = { level: 'ask_risky', tainted: false, workspaceDirs: [] };

export interface ReviewResult {
  /** Our approval id. For an ask, the id the renderer gets; for an allow, already settled. */
  readonly approvalId: string;
  readonly verdict: ApprovalVerdict;
  /** Set for an allow: what the engine was told (an allow that cannot be recorded is a Deny). */
  readonly outcome?: ApprovalOutcome;
}

interface RunState {
  policy: RunPolicy;
  /** Set once this run called an untrusted source; never cleared during the run. */
  tainted: boolean;
  /** toolCallId → the tool and input the engine announced, for the floor checks. */
  readonly inputs: Map<string, { readonly name: string; readonly input: unknown }>;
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

  /**
   * Fix the run's approval level, taint and workspace (P2-B8) before its first event. Neither the
   * engine nor the model can change it afterwards; only the run's own untrusted reads add taint.
   */
  beginRun(runId: string, policy: RunPolicy): void {
    this.#runs.set(runId, { policy, tainted: policy.tainted, inputs: new Map() });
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
    // P12-B4: outside text handed in with a message (the ask bar's item) taints the thread too.
    const marked = this.#db.prepare('SELECT untrusted_at FROM thread WHERE id = ?').get(threadId) as
      | { untrusted_at: string | null }
      | undefined;
    if (marked?.untrusted_at != null) return true;
    const rows = this.#db
      .prepare(
        `SELECT DISTINCT tr.tool AS tool FROM tool_run tr JOIN run r ON r.id = tr.run_id
         WHERE r.thread_id = ? AND tr.status != 'denied'`,
      )
      .all(threadId) as { tool: string }[];
    return rows.some((r) => isUntrustedSource(r.tool));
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
  requestApproval(runId: string, raw: ApprovalRecord): string {
    const request: ApprovalRecord = { ...raw, summary: this.redactSummary(raw.summary) };
    const key = engineKey(runId, request.approvalId);
    const existing = this.#byEngineId.get(key);
    if (existing !== undefined) return existing;
    const approvalId = this.#newId();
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
    const timer = setTimeout(() => {
      void this.#settle(approvalId, 'deny', 'timeout');
    }, this.#timeoutMs);
    timer.unref?.();
    this.#pending.set(approvalId, { runId, engineApprovalId: request.approvalId, toolRunId, timer, request });
    this.#byEngineId.set(key, approvalId);
    return approvalId;
  }

  /**
   * Judge an approval request by the run's level (P2-B8). An ask is held exactly like
   * requestApproval (the caller shows the card). An allow is recorded as approved by 'policy' and
   * the engine is told at once; the caller shows no card. The input checked is the one the
   * engine announced in its tool_call for the same id and tool; without one, the call asks.
   */
  async review(runId: string, request: ApprovalRecord): Promise<ReviewResult> {
    const state = this.#stateOf(runId);
    const seen = state.inputs.get(request.toolCallId);
    const known = this.#connectorHints?.(request.tool);
    const verdict = decideApproval(
      {
        ...state.policy,
        tainted: state.policy.tainted || state.tainted,
        ...(this.#yesRules && { yesRules: this.#yesRules() }),
      },
      {
        tool: request.tool,
        engineRisk: request.risk,
        input: seen?.name === request.tool ? seen.input : undefined,
        ...(known && { hints: known.hints, trustHints: known.trusted }),
      },
    );
    // The call about to run reads untrusted content: every later call of the run is judged tainted
    // (also when the person approves it; a Deny leaves the flag on, which only asks more).
    if (isUntrustedSource(request.tool)) state.tainted = true;
    const approvalId = this.requestApproval(runId, request);
    if (verdict.action !== 'allow') return { approvalId, verdict };
    const outcome = (await this.#settle(approvalId, 'approve', 'policy')) ?? 'denied';
    return { approvalId, verdict, outcome };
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

  /**
   * The engine reports a tool finished running. Moves its tool_run from 'approved' (or
   * 'pending', for a tool that needed no approval) to 'done' or 'error'. A denied tool, or one
   * still waiting on the user, is never moved. Returns true when a row changed.
   */
  completeToolCall(runId: string, toolCallId: string, status: 'done' | 'error'): boolean {
    // An untrusted source the engine ran without asking us still taints the run (P4-B2).
    const state = this.#runs.get(runId);
    const name = state?.inputs.get(toolCallId)?.name;
    if (state && name !== undefined && isUntrustedSource(name)) state.tainted = true;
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
    this.#toolRuns.delete(runId);
    this.#runs.delete(runId);
  }

  #stateOf(runId: string): RunState {
    let state = this.#runs.get(runId);
    if (!state) {
      state = { policy: DEFAULT_RUN_POLICY, tainted: false, inputs: new Map() };
      this.#runs.set(runId, state);
    }
    return state;
  }

  async #settle(approvalId: string, choice: ApprovalChoice, by: ApprovalDecider): Promise<ApprovalOutcome | null> {
    const pending = this.#pending.get(approvalId);
    if (!pending) return null;
    // Take it out first so a second decision, or the timer, cannot settle it again.
    this.#forget(approvalId, pending);
    let decision = choice;
    try {
      this.#write(pending.toolRunId, decision === 'approve' ? 'approved' : 'denied', by);
    } catch {
      // Nothing was recorded. A tool must never run unrecorded, so an Approve becomes a Deny.
      if (decision === 'approve') {
        decision = 'deny';
        try {
          this.#write(pending.toolRunId, 'denied', by);
        } catch {
          // Store unusable: the deny below still keeps the tool from running.
        }
      }
    }
    const outcome: ApprovalOutcome = decision === 'approve' ? 'approved' : 'denied';
    this.#auditDecision(pending, outcome, by);
    try {
      await this.#send(pending.runId, {
        type: 'approval_decision',
        approvalId: pending.engineApprovalId,
        decision,
      });
    } catch {
      // The run already ended; its tool never ran.
    }
    return outcome;
  }

  #auditDecision(pending: Pending, outcome: ApprovalOutcome, by: ApprovalDecider): void {
    this.#audit?.record({
      kind: 'approval_decision',
      runId: pending.runId,
      summary: `${pending.request.tool}: ${outcome} by ${by}`,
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
  #write(toolRunId: string, outcome: ApprovalOutcome, by: ApprovalDecider): void {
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
