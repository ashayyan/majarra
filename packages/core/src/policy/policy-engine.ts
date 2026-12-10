import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { EngineInput } from '@majarra/shared';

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
  readonly risk: string;
}

interface Pending {
  readonly runId: string;
  readonly toolRunId: string;
  readonly timer: ReturnType<typeof setTimeout>;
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
  readonly #pending = new Map<string, Pending>();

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

  /** Hold the tool until decide(), the timeout (deny) or endRun (deny). */
  requestApproval(runId: string, request: ApprovalRecord): void {
    if (this.#pending.has(request.approvalId)) return;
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
      void this.#settle(request.approvalId, 'deny', 'timeout');
    }, this.#timeoutMs);
    timer.unref?.();
    this.#pending.set(request.approvalId, { runId, toolRunId, timer });
  }

  /** The user's decision. Throws ApprovalNotFoundError when nothing with that id is pending. */
  async decide(approvalId: string, choice: ApprovalChoice): Promise<ApprovalOutcome> {
    const outcome = await this.#settle(approvalId, choice, 'user');
    if (outcome === null) throw new ApprovalNotFoundError();
    return outcome;
  }

  /** The run is over: deny what is still open (the engine is already gone) and forget the run. */
  endRun(runId: string): void {
    for (const [approvalId, pending] of this.#pending) {
      if (pending.runId !== runId) continue;
      this.#pending.delete(approvalId);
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
    this.#pending.delete(approvalId);
    clearTimeout(pending.timer);
    const outcome: ApprovalOutcome = choice === 'approve' ? 'approved' : 'denied';
    try {
      this.#write(pending.toolRunId, outcome, by);
    } catch {
      // Recording failed; the decision still reaches the run below.
    }
    try {
      await this.#send(pending.runId, { type: 'approval_decision', approvalId, decision: choice });
    } catch {
      // The run already ended; its tool never ran.
    }
    return outcome;
  }

  #write(toolRunId: string, outcome: ApprovalOutcome, by: ApprovalDecider): void {
    const at = this.#stamp();
    this.#db.prepare('UPDATE tool_run SET status = ?, updated_at = ? WHERE id = ?').run(outcome, at, toolRunId);
    this.#db
      .prepare('INSERT INTO approval (id, tool_run_id, decision, decided_by, decided_at) VALUES (?, ?, ?, ?, ?)')
      .run(this.#newId(), toolRunId, outcome, by, at);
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
