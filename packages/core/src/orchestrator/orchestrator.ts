import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  parseEngineEvent,
  type EngineErrorCode,
  type EngineEvent,
  type EngineInput,
  type RunEventPayload,
  type ThreadMessage,
} from '@majarra/shared';
import type { EngineAdapter, HistoryTurn } from '../engines/types.js';
import { PolicyEngine, type ApprovalChoice, type ApprovalOutcome } from '../policy/policy-engine.js';
import type { ThreadStore } from '../store/threads.js';

/**
 * Most recent messages handed to the engine as history. The engine keeps only what fits its
 * own budget (Claude: RECOVERY_BUDGET_CHARS), so this only bounds the read.
 */
export const HISTORY_MESSAGE_LIMIT = 200;

/** Final state of a run, as stored in run.status. */
export type RunOutcome = 'done' | 'error' | 'cancelled';

export class ThreadBusyError extends Error {
  constructor() {
    super('A run is already live on this thread');
    this.name = 'ThreadBusyError';
  }
}

export interface OrchestratorOptions {
  db: DatabaseSync;
  threads: ThreadStore;
  engine: EngineAdapter;
  /** Called once per event, in seq order, after that event's rows are written. Errors are swallowed. */
  onEvent: (payload: RunEventPayload) => void;
  botId?: string | null;
  model?: string | null;
  now?: () => Date;
  newId?: () => string;
  /** How long an approval waits before it is denied. Default APPROVAL_TIMEOUT_MS (5 min). */
  approvalTimeoutMs?: number;
}

export interface StartedRun {
  /** The stored user message. */
  readonly message: ThreadMessage;
  readonly runId: string;
  /** Settles (never rejects) once the run row has its final status. */
  readonly done: Promise<RunOutcome>;
}

interface LiveRun {
  readonly threadId: string;
  readonly controller: AbortController;
  readonly done: Promise<RunOutcome>;
}

/**
 * User message → run → engine stream → rows. One live run per thread. Every engine event is
 * checked (schema, runId, seq) before it touches the database or the renderer; a bad stream
 * ends as an INVALID_OUTPUT or ENGINE_CRASHED error with the next seq.
 */
export class Orchestrator {
  readonly #db: DatabaseSync;
  readonly #threads: ThreadStore;
  readonly #engine: EngineAdapter;
  readonly #onEvent: (payload: RunEventPayload) => void;
  readonly #botId: string | null;
  readonly #model: string | null;
  readonly #now: () => Date;
  readonly #newId: () => string;
  readonly #live = new Map<string, LiveRun>();
  readonly #policy: PolicyEngine;

  constructor(options: OrchestratorOptions) {
    this.#db = options.db;
    this.#threads = options.threads;
    this.#engine = options.engine;
    this.#onEvent = options.onEvent;
    this.#botId = options.botId ?? null;
    this.#model = options.model ?? null;
    this.#now = options.now ?? (() => new Date());
    this.#newId = options.newId ?? (() => randomUUID());
    this.#policy = new PolicyEngine({
      db: this.#db,
      send: (runId, input) => this.#engine.send(runId, input),
      now: this.#now,
      newId: this.#newId,
      ...(options.approvalTimeoutMs !== undefined && { timeoutMs: options.approvalTimeoutMs }),
    });
  }

  /** Store the user message and start a run. Throws ThreadNotFoundError or ThreadBusyError, writing nothing. */
  send(input: { threadId: string; text: string }): StartedRun {
    for (const run of this.#live.values()) {
      if (run.threadId === input.threadId) throw new ThreadBusyError();
    }
    const message = this.#threads.send(input);
    const runId = this.#newId();
    this.#db
      .prepare(
        "INSERT INTO run (id, thread_id, bot_id, engine, model, status, started_at) VALUES (?, ?, ?, ?, ?, 'running', ?)",
      )
      .run(runId, input.threadId, this.#botId, this.#engine.id, this.#model, this.#stamp());

    const history = this.#history(input.threadId, message.id);
    const controller = new AbortController();
    const done = this.#drive(runId, input.threadId, input.text, history, controller.signal).finally(() => {
      this.#live.delete(runId);
      this.#policy.endRun(runId);
    });
    this.#live.set(runId, { threadId: input.threadId, controller, done });
    return { message, runId, done };
  }

  /** Abort a live run. False when it is not live. */
  cancel(runId: string): boolean {
    const run = this.#live.get(runId);
    if (!run || run.controller.signal.aborted) return false;
    run.controller.abort();
    return true;
  }

  /**
   * Forward input into a live run. Approval decisions go through the PolicyEngine so they are
   * recorded; other input goes straight to the engine, whose errors propagate.
   */
  async respond(runId: string, input: EngineInput): Promise<void> {
    if (input.type === 'approval_decision') {
      await this.#policy.decide(input.approvalId, input.decision, runId);
      return;
    }
    await this.#engine.send(runId, input);
  }

  /** Settle a pending approval (IPC approval.decide). Throws ApprovalNotFoundError when none is pending. */
  decide(approvalId: string, choice: ApprovalChoice): Promise<ApprovalOutcome> {
    return this.#policy.decide(approvalId, choice);
  }

  /** Abort every live run and wait for their rows to settle (app quit). */
  async cancelAll(): Promise<void> {
    const runs = [...this.#live.values()];
    for (const run of runs) run.controller.abort();
    await Promise.all(runs.map((r) => r.done));
  }

  /**
   * Abort every live run and mark it cancelled now, synchronously, so the caller can close the
   * database right after (app quit). Drive loops that wake later settle without rejecting.
   * Also tells the engine to kill every process it keeps warm (ADR 0001).
   */
  abortAll(): void {
    void this.#engine.closeAll?.().catch(() => undefined);
    for (const [runId, run] of this.#live) {
      run.controller.abort();
      this.#policy.endRun(runId);
      try {
        this.#db
          .prepare("UPDATE run SET status = 'cancelled', ended_at = ? WHERE id = ? AND status = 'running'")
          .run(this.#stamp(), runId);
      } catch {
        // Store already gone: nothing left to record.
      }
    }
    this.#live.clear();
  }

  #stamp(): string {
    return this.#now().toISOString();
  }

  /** The thread's earlier user and assistant turns, oldest first, without the message just sent. */
  #history(threadId: string, currentMessageId: string): HistoryTurn[] {
    const rows = this.#db
      .prepare(
        `SELECT role, text FROM message
         WHERE thread_id = ? AND id != ? AND role IN ('user', 'assistant') AND text != ''
         ORDER BY rowid DESC LIMIT ?`,
      )
      .all(threadId, currentMessageId, HISTORY_MESSAGE_LIMIT) as unknown as HistoryTurn[];
    return rows.reverse().map((r) => ({ role: r.role, text: r.text }));
  }

  async #drive(
    runId: string,
    threadId: string,
    prompt: string,
    history: readonly HistoryTurn[],
    signal: AbortSignal,
  ): Promise<RunOutcome> {
    let seq = 0;
    let assistantId: string | null = null;

    const push = (event: EngineEvent): void => {
      try {
        this.#onEvent({ threadId, event });
      } catch {
        // A closed window must not break the run or its rows.
      }
    };

    const fail = (code: EngineErrorCode, message: string, retryable: boolean): RunOutcome => {
      const event: EngineEvent = { type: 'error', runId, seq, code, message, retryable };
      try {
        this.#finish(runId, 'error', code);
      } catch {
        // The store itself is failing; still tell the renderer the run is over.
      }
      push(event);
      return 'error';
    };

    const onToolResult = (toolCallId: string, status: 'done' | 'error'): void => {
      try {
        this.#policy.completeToolCall(runId, toolCallId, status);
      } catch {
        // Store gone (app quit): the tool already ran, nothing left to record.
      }
    };
    const stream = this.#engine.start({ runId, threadId, prompt, history, onToolResult }, signal)[Symbol.asyncIterator]();
    try {
      for (;;) {
        let next: IteratorResult<EngineEvent>;
        try {
          next = await stream.next();
        } catch {
          return fail('ENGINE_CRASHED', 'Engine stream failed', true);
        }
        if (next.done) return fail('ENGINE_CRASHED', 'Engine stream ended without a result', true);

        const parsed = parseEngineEvent(next.value);
        if (!parsed.ok || parsed.event.runId !== runId || parsed.event.seq !== seq) {
          return fail('INVALID_OUTPUT', 'Engine sent an invalid event', false);
        }
        let event = parsed.event;

        switch (event.type) {
          case 'text_delta':
            assistantId = this.#appendAssistant(runId, threadId, assistantId, event.text);
            break;
          case 'usage':
            this.#db
              .prepare(
                `INSERT INTO usage_event (id, run_id, bot_id, engine, model, source, input_tokens, output_tokens,
                   cache_read_tokens, cache_write_tokens, cost_usd, created_at)
                 VALUES (?, ?, ?, ?, ?, 'result', ?, ?, ?, ?, ?, ?)`,
              )
              .run(
                this.#newId(),
                runId,
                this.#botId,
                this.#engine.id,
                this.#model,
                event.inputTokens,
                event.outputTokens,
                event.cacheReadTokens ?? 0,
                event.cacheWriteTokens ?? 0,
                event.costUsd ?? null,
                this.#stamp(),
              );
            break;
          case 'result':
            this.#finish(runId, event.status === 'completed' ? 'done' : 'cancelled', null);
            break;
          case 'error':
            this.#finish(runId, 'error', event.code);
            break;
          case 'tool_call':
            this.#policy.recordToolCall(runId, event);
            break;
          case 'approval_request':
            // Registered before the renderer sees it, so an instant decision finds it pending.
            // The renderer gets our approval id, never the engine's (engines may reuse theirs).
            event = { ...event, approvalId: this.#policy.requestApproval(runId, event) };
            break;
        }
        seq += 1;
        push(event);
        if (event.type === 'error') return 'error';
        if (event.type === 'result') return event.status === 'completed' ? 'done' : 'cancelled';
      }
    } catch {
      // A database write failed. The error text may hold paths, so it is not passed on.
      return fail('UNKNOWN', 'Run could not be saved', false);
    } finally {
      // Stop the engine if we left early (bad event); a finished generator ignores this.
      void stream.return?.(undefined)?.catch(() => undefined);
    }
  }

  #appendAssistant(runId: string, threadId: string, id: string | null, text: string): string {
    if (id) {
      this.#db.prepare('UPDATE message SET text = text || ? WHERE id = ?').run(text, id);
      return id;
    }
    const newId = this.#newId();
    const at = this.#stamp();
    this.#db
      .prepare(
        "INSERT INTO message (id, thread_id, run_id, bot_id, role, text, created_at) VALUES (?, ?, ?, ?, 'assistant', ?, ?)",
      )
      .run(newId, threadId, runId, this.#botId, text, at);
    this.#db.prepare('UPDATE thread SET updated_at = ? WHERE id = ?').run(at, threadId);
    return newId;
  }

  #finish(runId: string, status: RunOutcome, errorCode: EngineErrorCode | null): void {
    this.#db
      .prepare('UPDATE run SET status = ?, error_code = ?, ended_at = ? WHERE id = ?')
      .run(status, errorCode, this.#stamp(), runId);
  }
}
