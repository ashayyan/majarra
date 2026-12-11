import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { APPROVAL_RISKS, EngineInput, PendingApproval } from '@majarra/shared';

/** How long a pending approval waits for the user before it is denied. */
export const APPROVAL_TIMEOUT_MS = 5 * 60_000;

/** Tool input above this size is not stored; the row keeps a marker instead. */
const MAX_INPUT_JSON = 16_000;
const TRUNCATED = '{"truncated":true}';

export type ApprovalChoice = 'approve' | 'deny';
export type ApprovalOutcome = 'approved' | 'denied';
/** Who settled an approval, as stored in approval.decided_by. */
export type ApprovalDecider = 'user' | 'timeout' | 'run_ended';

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
 * Per-bot approval levels and untrusted-content forcing land in P4-B2.
 */
export class PolicyEngine {
  readonly #db: DatabaseSync;
  readonly #send: PolicyEngineOptions['send'];
  readonly #timeoutMs: number;
  readonly #now: () => Date;
  readonly #newId: () => string;
  /** toolCallId → tool_run id, per run. */
  readonly #toolRuns = new Map<string, Map<string, string>>();
  /** Our approval id (the one the renderer sees) → pending approval, in the order raised. */
  readonly #pending = new Map<string, Pending>();
  /** runId + engine approval id → our approval id, so a repeated request is not held twice. */
  readonly #byEngineId = new Map<string, string>();

  constructor(options: PolicyEngineOptions) {
    this.#db = options.db;
    this.#send = options.send;
    this.#timeoutMs = options.timeoutMs ?? APPROVAL_TIMEOUT_MS;
    this.#now = options.now ?? (() => new Date());
    this.#newId = options.newId ?? (() => randomUUID());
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

  /** Store a tool call the engine announced. Returns the tool_run id. */
  recordToolCall(runId: string, call: ToolCallRecord): string {
    const id = this.#newId();
    const at = this.#stamp();
    this.#db
      .prepare(
        "INSERT INTO tool_run (id, run_id, tool, input_json, risk_class, status, created_at, updated_at) VALUES (?, ?, ?, ?, NULL, 'pending', ?, ?)",
      )
      .run(id, runId, call.name, inputJson(call.input), at, at);
    this.#callsOf(runId).set(call.toolCallId, id);
    return id;
  }

  /**
   * Hold the tool until decide(), the timeout (deny) or endRun (deny). Returns our own approval
   * id: engines may reuse theirs across runs (FakeEngine always says ap-shell), so the renderer
   * only ever sees ours.
   */
  requestApproval(runId: string, request: ApprovalRecord): string {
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
      } catch {
        // Store already closed (app quit): nothing left to record.
      }
    }
    this.#toolRuns.delete(runId);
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
