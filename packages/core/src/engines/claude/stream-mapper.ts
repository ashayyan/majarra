import type { EngineErrorCode, EngineEventBody } from '@majarra/shared';
import type { EngineContextReading } from '../types.js';

/**
 * Maps Claude Code `--output-format stream-json` lines (CLI 2.1.x, see docs/trials/T1.md)
 * to engine event bodies. Pure and line-by-line, so it is tested on recorded streams.
 */
const MAX_TEXT = 64_000;
const MAX_SUMMARY = 4_000;
const MAX_ERROR = 2_000;

export type ClaudeToolRisk = 'low' | 'medium' | 'high';

const LOW = new Set(['Read', 'Grep', 'Glob', 'NotebookRead']);
const HIGH = new Set(['Bash', 'PowerShell', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit']);

/** Claude Code's question tool (P8-F2): the person answers it in the chat, never Majarra. */
export const ASK_PERSON_TOOL = 'AskUserQuestion';

/**
 * Tools that never get an ask rule, even at ask_always (P8-F2): TodoWrite only keeps the run's
 * own checklist, and AskUserQuestion is handed to the person whatever the level.
 */
export const NEVER_ASK_TOOLS: ReadonlySet<string> = new Set(['TodoWrite', ASK_PERSON_TOOL]);

/** Risk shown on the approval card. Unknown and MCP tools are medium, never low. */
export function classifyClaudeTool(name: string): ClaudeToolRisk {
  if (LOW.has(name)) return 'low';
  if (HIGH.has(name)) return 'high';
  return 'medium';
}

export interface PendingApproval {
  readonly approvalId: string;
  /** The tool input exactly as the CLI sent it; echoed back as `updatedInput` on allow. */
  readonly input: unknown;
}

/** A tool the CLI finished running, read from a `user` line's tool_result block. */
export interface ToolResult {
  readonly toolCallId: string;
  readonly status: 'done' | 'error';
}

export interface MapResult {
  readonly events: EngineEventBody[];
  /** True once the line ended the run (result line, or output we cannot read). */
  readonly terminal: boolean;
  readonly approval?: PendingApproval;
  /** request_id of a control request we do not handle; the adapter answers it with an error. */
  readonly unsupportedControl?: string;
  /**
   * request_id of an AskUserQuestion permission prompt (P8-F2). Its tool call already went out
   * and shows as a clarify card; the adapter never answers the question, it tells Claude that the
   * person answers in their next message. No approval card: there is nothing to approve.
   */
  readonly askPerson?: string;
  /** Tools that finished on this line. Never an engine event: the run.event contract stays as it is. */
  readonly toolResults?: readonly ToolResult[];
  /** A result line's `total_cost_usd` as reported: the process's running total, the next turn's baseline. */
  readonly costTotalUsd?: number;
  /** P3-B12: a rate_limit_event's plan window. Never an engine event; never anything but these fields. */
  readonly planReading?: ClaudePlanReading;
  /** How full the chat is after its last model call. Never an engine event. */
  readonly context?: EngineContextReading;
}

/** P3-B12: what Claude Code's rate_limit_event says of the plan (times in ms since 1970). */
export interface ClaudePlanReading {
  /** Share of the window used, 0 to 100; null when not sent. */
  readonly usedPercent: number | null;
  readonly windowMins: number | null;
  readonly resetsAt: number | null;
  /** The CLI said the plan is out of room (status `rejected`). */
  readonly limited: boolean;
}

/** Window lengths of the rate limit types the CLI names (docs/trials/T1.md). */
const WINDOW_MINS: Readonly<Record<string, number>> = { five_hour: 300, seven_day: 10_080, seven_day_opus: 10_080, seven_day_sonnet: 10_080 };

export interface ClaudeStreamMapperOptions {
  /**
   * The `total_cost_usd` this process reported on its previous turn (0 for a new process).
   * In stream-json, `total_cost_usd` (like `duration_api_ms` and `modelUsage`) is a running total
   * for the process, while `usage` is per turn; a warm process's turn costs the difference.
   */
  readonly costBaselineUsd?: number;
  /** The model's context window as a turn before this one heard it: only a result line names it. */
  readonly contextWindow?: number | null;
}

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const count = (v: unknown): number => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : 0);
const cap = (s: string, n: number): string => (s.length > n ? s.slice(0, n) : s);

const none: MapResult = { events: [], terminal: false };

function error(code: EngineErrorCode, message: string, retryable: boolean): MapResult {
  return { events: [{ type: 'error', code, message: cap(message, MAX_ERROR), retryable }], terminal: true };
}

function errorFromStatus(status: unknown): { code: EngineErrorCode; retryable: boolean } {
  if (status === 401 || status === 403) return { code: 'AUTH_REQUIRED', retryable: false };
  if (status === 429) return { code: 'RATE_LIMITED', retryable: true };
  if (typeof status === 'number' && status >= 500) return { code: 'NETWORK', retryable: true };
  return { code: 'UNKNOWN', retryable: false };
}

function summarize(tool: string, input: unknown): string {
  if (isObject(input)) {
    const direct = str(input['command']) ?? str(input['file_path']) ?? str(input['notebook_path']);
    if (direct !== undefined) return cap(direct, MAX_SUMMARY);
  }
  let json: string;
  try {
    json = JSON.stringify(input) ?? tool;
  } catch {
    json = tool;
  }
  return cap(json, MAX_SUMMARY);
}

function textDeltas(text: string, events: EngineEventBody[]): void {
  for (let i = 0; i < text.length; i += MAX_TEXT) {
    events.push({ type: 'text_delta', text: text.slice(i, i + MAX_TEXT) });
  }
}

export class ClaudeStreamMapper {
  readonly #costBaselineUsd: number;
  /** Set when the CLI reported an auth failure; the result line then becomes AUTH_REQUIRED. */
  #authFailed = false;
  /** API message id from the latest `message_start` stream event. */
  #messageId: string | undefined;
  #contextWindow: number | null;
  /** The last model call of the chat itself: its model and the tokens it took. */
  #lastCall: { readonly model: string | undefined; readonly usedTokens: number } | undefined;
  /** Claude Code has summed the chat up, and no call since has said how long it is now. */
  #compacted = false;
  /** Message ids whose text already went out as stream deltas; their assistant lines add no text. */
  readonly #streamedText = new Set<string>();

  constructor(options: ClaudeStreamMapperOptions = {}) {
    const baseline = options.costBaselineUsd ?? 0;
    this.#costBaselineUsd = Number.isFinite(baseline) && baseline > 0 ? baseline : 0;
    this.#contextWindow = options.contextWindow ?? null;
  }

  map(line: string): MapResult {
    let msg: unknown;
    try {
      msg = JSON.parse(line);
    } catch {
      return error('INVALID_OUTPUT', 'Claude Code printed a line that is not JSON', false);
    }
    if (!isObject(msg)) return error('INVALID_OUTPUT', 'Claude Code printed a non-object JSON line', false);
    switch (msg['type']) {
      case 'assistant':
        return this.#assistant(msg);
      case 'control_request':
        return this.#control(msg);
      case 'result':
        return this.#result(msg);
      case 'user':
        return this.#toolResults(msg);
      case 'stream_event':
        return this.#streamEvent(msg);
      case 'rate_limit_event':
        return this.#rateLimit(msg);
      case 'system':
        if (msg['subtype'] === 'compact_boundary') this.#compacted = true;
        return none;
      default:
        return none;
    }
  }

  /**
   * P3-B12: `rate_limit_info` carries the plan's status, the named window's reset and, on newer
   * CLIs, `unifiedWindows` with each window's utilization (0 to 1). A rejected window is the one
   * that counts; else the one named by `rateLimitType`.
   */
  #rateLimit(msg: Json): MapResult {
    const info = msg['rate_limit_info'];
    if (!isObject(info)) return none;
    const windows: Json = isObject(info['unifiedWindows']) ? info['unifiedWindows'] : {};
    const named = str(info['rateLimitType']);
    let key = Object.keys(windows).find((k) => isObject(windows[k]) && windows[k]['status'] === 'rejected') ?? named;
    if (key !== undefined && !isObject(windows[key]) && key !== named) key = named;
    const found = key === undefined ? undefined : windows[key];
    const window: Json | undefined = isObject(found) ? found : undefined;
    const utilization = num(window?.['utilization']);
    const resets = num(window?.['resetsAt']) ?? (key === named ? num(info['resetsAt']) : undefined);
    const planReading: ClaudePlanReading = {
      usedPercent: utilization === undefined ? null : Math.round(Math.max(0, utilization) * 10_000) / 100,
      windowMins: key === undefined ? null : (WINDOW_MINS[key] ?? null),
      resetsAt: resets === undefined || resets < 0 ? null : Math.round(resets * 1000),
      limited: info['status'] === 'rejected' || window?.['status'] === 'rejected',
    };
    return { events: [], terminal: false, planReading };
  }

  #assistant(msg: Json): MapResult {
    if (msg['is_api_error_message'] === true || msg['error'] !== undefined) {
      // Synthetic text the CLI writes for API errors; the result line carries the error.
      if (msg['error'] === 'authentication_failed') this.#authFailed = true;
      return none;
    }
    const message = msg['message'];
    const content = isObject(message) ? message['content'] : undefined;
    const reading = isObject(message) && typeof msg['parent_tool_use_id'] !== 'string' ? this.#call(message) : undefined;
    const context = reading && { context: reading };
    if (!Array.isArray(content)) return { ...none, ...context };
    const id = isObject(message) ? str(message['id']) : undefined;
    // With --include-partial-messages the text already went out as deltas. Older streams
    // (and messages that streamed no text) still get their text from this line.
    const textStreamed = id !== undefined && this.#streamedText.has(id);
    const events: EngineEventBody[] = [];
    for (const block of content) {
      if (!isObject(block)) continue;
      if (block['type'] === 'text') {
        if (!textStreamed) textDeltas(str(block['text']) ?? '', events);
      } else if (block['type'] === 'tool_use') {
        const id = str(block['id']);
        const name = str(block['name']);
        if (id && name) events.push({ type: 'tool_call', toolCallId: id, name, input: block['input'] ?? {} });
      }
    }
    return { events, terminal: false, ...context };
  }

  /** One call's tokens are the whole chat so far; the result line adds the turn's calls up. */
  #call(message: Json): EngineContextReading | undefined {
    const u = message['usage'];
    if (!isObject(u)) return undefined;
    const usedTokens = count(u['input_tokens']) + count(u['cache_read_input_tokens']) + count(u['cache_creation_input_tokens']) + count(u['output_tokens']);
    if (usedTokens === 0) return undefined;
    this.#lastCall = { model: str(message['model']), usedTokens };
    const compacted = this.#compacted;
    this.#compacted = false;
    return { usedTokens, windowTokens: this.#contextWindow, ...(compacted && { compacted: true as const }) };
  }

  /** `modelUsage` names each model's window, a small helper model's too: only the chat's own counts. */
  #window(modelUsage: unknown): EngineContextReading | undefined {
    const last = this.#lastCall;
    if (last?.model === undefined || !isObject(modelUsage)) return undefined;
    // The long-context variant of a model carries a suffix in brackets here only.
    const key = Object.keys(modelUsage).find((k) => k.replace(/\[.*\]$/, '') === last.model);
    const usage = key === undefined ? undefined : modelUsage[key];
    const window = isObject(usage) ? count(usage['contextWindow']) : 0;
    if (window === 0) return undefined;
    this.#contextWindow = window;
    return { usedTokens: last.usedTokens, windowTokens: window };
  }

  /**
   * `--include-partial-messages` lines: raw API stream events. Only text deltas become engine
   * events; tool calls still come from the assistant line, which has the whole input.
   * message_start only records the message id; every other event is ignored.
   */
  #streamEvent(msg: Json): MapResult {
    const event = msg['event'];
    if (!isObject(event)) return none;
    if (event['type'] === 'message_start') {
      this.#messageId = isObject(event['message']) ? str(event['message']['id']) : undefined;
      return none;
    }
    if (event['type'] !== 'content_block_delta') return none;
    const delta = event['delta'];
    if (!isObject(delta) || delta['type'] !== 'text_delta') return none;
    const text = str(delta['text']) ?? '';
    if (text.length === 0) return none;
    if (this.#messageId !== undefined) this.#streamedText.add(this.#messageId);
    const events: EngineEventBody[] = [];
    textDeltas(text, events);
    return { events, terminal: false };
  }

  #toolResults(msg: Json): MapResult {
    const message = msg['message'];
    const content = isObject(message) ? message['content'] : undefined;
    if (!Array.isArray(content)) return none;
    const toolResults: ToolResult[] = [];
    for (const block of content) {
      if (!isObject(block) || block['type'] !== 'tool_result') continue;
      const id = str(block['tool_use_id']);
      if (id) toolResults.push({ toolCallId: id, status: block['is_error'] === true ? 'error' : 'done' });
    }
    return toolResults.length > 0 ? { events: [], terminal: false, toolResults } : none;
  }

  #control(msg: Json): MapResult {
    const requestId = str(msg['request_id']);
    const request = msg['request'];
    if (!requestId) return none;
    if (!isObject(request) || request['subtype'] !== 'can_use_tool') {
      return { events: [], terminal: false, unsupportedControl: requestId };
    }
    const tool = str(request['tool_name']) ?? 'unknown';
    if (tool === ASK_PERSON_TOOL) return { events: [], terminal: false, askPerson: requestId };
    const input = request['input'] ?? {};
    return {
      events: [
        {
          type: 'approval_request',
          approvalId: requestId,
          toolCallId: str(request['tool_use_id']) ?? requestId,
          tool,
          summary: summarize(tool, input),
          risk: classifyClaudeTool(tool),
        },
      ],
      terminal: false,
      approval: { approvalId: requestId, input },
    };
  }

  /** This turn's share of the running total; a total below the baseline means a new count (never negative). */
  #turnCost(total: number | undefined): number {
    if (total === undefined) return 0;
    return total >= this.#costBaselineUsd ? total - this.#costBaselineUsd : total;
  }

  #result(msg: Json): MapResult {
    const u = isObject(msg['usage']) ? msg['usage'] : {};
    const reported = msg['total_cost_usd'];
    const total = typeof reported === 'number' && Number.isFinite(reported) && reported >= 0 ? reported : undefined;
    const context = this.#window(msg['modelUsage']);
    const cost = { ...(total !== undefined && { costTotalUsd: total }), ...(context && { context }) };
    const usage: EngineEventBody = {
      type: 'usage',
      inputTokens: count(u['input_tokens']),
      outputTokens: count(u['output_tokens']),
      cacheReadTokens: count(u['cache_read_input_tokens']),
      cacheWriteTokens: count(u['cache_creation_input_tokens']),
      costUsd: this.#turnCost(total),
    };
    const spent =
      usage.inputTokens + usage.outputTokens + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0) > 0;
    const failed = msg['is_error'] === true || (str(msg['subtype']) ?? 'success') !== 'success';
    if (!failed) return { events: [usage, { type: 'result', status: 'completed' }], terminal: true, ...cost };

    const message = str(msg['result']) ?? str(msg['subtype']) ?? 'Claude Code reported an error';
    const { code, retryable } = this.#authFailed
      ? { code: 'AUTH_REQUIRED' as const, retryable: false }
      : errorFromStatus(msg['api_error_status']);
    const failure = error(code, message, retryable);
    return { events: spent ? [usage, ...failure.events] : failure.events, terminal: true, ...cost };
  }
}
