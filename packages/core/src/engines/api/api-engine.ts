import {
  engineInputSchema,
  type EngineDetectResult,
  type EngineErrorCode,
  type EngineEvent,
  type EngineEventBody,
  type EngineInput,
  engineEffort,
} from '@majarra/shared';
import { listPriceUsd } from '../../ledger/prices.js';
import { MCP_SERVER_NAME, type BridgeTools } from '../../mcp/mcp-bridge.js';
import { buildRecoveryPrompt } from '../recovery-prompt.js';
import { EngineInputError, type EngineAdapter, type EngineRunRequest } from '../types.js';
import { providerEndpoint, providerUrlProblem, type ProviderPlace } from './provider-url.js';
import { readSse } from './sse.js';

/**
 * API engines (P3-B2 to P3-B5): a bot runs on a model through a provider's API with the person's
 * own key, or on a local server on this PC, with no agent CLI in between. The wire format is a
 * dialect (OpenAI Chat Completions, Anthropic Messages); the loop here is the same for all.
 *
 * What a model can do is only what Majarra's own bridge offers (BridgeTools: connected apps, the
 * browser, documents, skills, team), under the names Claude sees them by (`mcp__majarra__<tool>`),
 * so the approval policy judges a call here exactly as it would there. There is no shell and no
 * file tool of its own. Every tool call goes to the policy as an approval_request before it runs:
 * the policy lets the safe ones through at the bot's level and asks the person for the rest. The
 * model never sees a key, and the key goes only to the provider's own address
 * (providerUrlProblem), never through a redirect.
 *
 * A thread keeps its conversation in memory between turns (like a warm process, ADR 0001), so the
 * provider's prompt cache sees the same prefix. A new config (model, instructions) or a cancelled
 * or failed turn starts over from the thread's history.
 *
 * Usage: one usage event per request, from the stream's own counts. Cost: a cloud provider bills
 * per token, so cost is the model's list price, marked as an estimate; a local model costs nothing.
 */

export type ProviderBilling = 'list_price' | 'free';

export interface ApiProvider {
  /** Short id for logs and messages: 'openai', 'anthropic', 'ollama'… */
  readonly id: string;
  /** Base address the API paths go under, e.g. https://api.openai.com/v1. */
  readonly baseUrl: string;
  readonly place: ProviderPlace;
  /**
   * Reads the key from the vault when a turn starts; null when none is saved. Absent: the
   * provider needs no key (a local server).
   */
  readonly apiKey?: () => Promise<string | null>;
  /** The model a turn uses when the bot names none. */
  readonly defaultModel: string;
  readonly billing: ProviderBilling;
}

/** A tool as the model is told about it. */
export interface WireTool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Readonly<Record<string, unknown>>;
}

export interface WireCall {
  readonly id: string;
  /** The name the model called, as it sent it. */
  readonly name: string;
  /** The arguments as the model sent them: JSON text. */
  readonly args: string;
  /**
   * The provider's own data on this call, sent back with it unchanged: Gemini's thought signature
   * (`extra_content`), which it needs to go on with the same turn. Never shown or run.
   */
  readonly extra?: Readonly<Record<string, unknown>>;
}

/** The conversation, in no provider's format. */
export type Turn =
  | { readonly role: 'user'; readonly text: string }
  | {
      readonly role: 'assistant';
      readonly text: string;
      readonly calls: readonly WireCall[];
      /** The reply's content blocks as the provider sent them, signed thinking included, to send back unchanged. */
      readonly replay?: readonly unknown[];
    }
  | { readonly role: 'tool'; readonly results: readonly { readonly id: string; readonly text: string; readonly isError: boolean }[] };

/** Token counts with cache reads and writes apart from the rest of the input. */
export interface ApiUsage {
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
}

export type RoundEnd =
  | {
      readonly kind: 'done';
      readonly text: string;
      readonly calls: readonly WireCall[];
      readonly usage: ApiUsage | null;
      readonly model: string | null;
      /** See the assistant Turn's replay. Absent: the dialect rebuilds the reply from text and calls. */
      readonly replay?: readonly unknown[];
      /** The provider stopped at its output or context limit: the reply is not whole. */
      readonly cutOff?: boolean;
    }
  | { readonly kind: 'error'; readonly code: EngineErrorCode; readonly message: string; readonly retryable: boolean };

export interface DialectRequest {
  readonly provider: ApiProvider;
  readonly key: string | null;
  readonly model: string;
  /** Model teams: the API's own `reasoning_effort` value; absent: the provider's default. */
  readonly reasoningEffort?: string;
  readonly system: string | undefined;
  readonly turns: readonly Turn[];
  readonly tools: readonly WireTool[];
}

/** One provider API's wire format. */
export interface ApiDialect {
  /** Path under the base address that streams one reply. */
  readonly path: string;
  /** Path that lists models, for a local server's detect(). */
  readonly modelsPath: string;
  headers(provider: ApiProvider, key: string | null): Record<string, string>;
  body(request: DialectRequest): unknown;
  /** Reads one reply's events: text as it comes, then how it ended. Throws ProviderError on a bad stream. */
  read(events: AsyncIterable<string>, provider: ApiProvider): AsyncGenerator<{ readonly text: string } | RoundEnd>;
  /** The message of an error body, if it has one. */
  errorDetail(body: string): string;
}

export interface ApiEngineOptions {
  /** The engine id runs and usage rows carry. */
  readonly id: string;
  readonly provider: ApiProvider;
  readonly dialect: ApiDialect;
  /** What the model may call. Absent: no tools, text only. */
  readonly tools?: BridgeTools;
  /** Injected in tests to replay recorded streams. */
  readonly fetch?: typeof globalThis.fetch;
  /** Tool steps one turn may take before it stops. */
  readonly maxToolSteps?: number;
}

/** A tool result longer than this is cut before the model sees it. */
export const API_TOOL_RESULT_MAX = 20_000;
export const API_MAX_TOOL_STEPS = 25;
/** Tool arguments longer than this end the turn: no tool here takes that much. */
export const API_TOOL_ARGS_MAX = 100_000;
/** A thread's kept conversation past this many characters starts over at the next turn. */
const SESSION_MAX_CHARS = 400_000;
const TEXT_DELTA_MAX = 64_000;
const ERROR_TEXT_MAX = 300;
const LOCAL_DETECT_MS = 1_500;
const CLOUD_CHECK_MS = 8_000;

/** What a health check found (P3-B7), as Settings shows it. */
export type ApiHealth = 'ready' | 'no_key' | 'key_refused' | 'not_running' | 'unreachable';

/** Words the model reads when the person says no to a step. */
const DENIED =
  'The person declined this step, so it did not run. Do not try to reach the same result another way; say what you would need and stop.';

/** Words the model reads when a tool gave a picture this engine cannot pass on (P4-B4). */
const PICTURE_NOT_SENT = 'The picture could not be shown to this model, so it was not sent. Use look instead, or tell the person what you cannot see.';

export class ProviderError extends Error {
  constructor(
    readonly code: EngineErrorCode,
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
  }
}

interface Session {
  readonly fingerprint: string;
  readonly turns: readonly Turn[];
}

interface Run {
  pending: { readonly approvalId: string; readonly resolve: (decision: 'approve' | 'deny') => void } | null;
  /** P7-B1: notes the person sent while the turn works, given to the model before its next call. */
  notes: string[];
}

export interface ToolName {
  /** The name the model calls it by: letters, digits, _ and - only. */
  readonly wire: string;
  /** Majarra's name for it, as Claude would show it and the policy judges it. */
  readonly full: string;
  /** The bridge's own name, for BridgeTools.call. */
  readonly bridge: string;
}

export const cut = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max)}…` : text);
export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);

/** Function names the APIs accept: 1-64 of letters, digits, _ and -. Clashes get a number. */
export function wireToolNames(bridgeNames: readonly string[]): ToolName[] {
  const used = new Set<string>();
  return bridgeNames.map((bridge) => {
    const base = bridge.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 60) || 'tool';
    let wire = base;
    for (let n = 2; used.has(wire); n += 1) wire = `${base.slice(0, 58)}_${n}`;
    used.add(wire);
    return { wire, bridge, full: `mcp__${MCP_SERVER_NAME}__${bridge}` };
  });
}

export function statusError(provider: string, status: number, detail: string): ProviderError {
  const tail = detail === '' ? '' : `: ${cut(detail, ERROR_TEXT_MAX)}`;
  if (status === 401 || status === 403) return new ProviderError('AUTH_REQUIRED', `${provider} refused the key (${status})${tail}`, false);
  if (status === 429) return new ProviderError('RATE_LIMITED', `${provider} is rate limiting (${status})${tail}`, true);
  if (status >= 500) return new ProviderError('NETWORK', `${provider} failed (${status})${tail}`, true);
  return new ProviderError('UNKNOWN', `${provider} answered ${status}${tail}`, false);
}

/** A stream's own error message, cut for the log. */
export function streamError(provider: string, message: string, code: EngineErrorCode = 'ENGINE_CRASHED', retryable = true): ProviderError {
  return new ProviderError(code, `${provider} stopped: ${cut(message, ERROR_TEXT_MAX)}`, retryable);
}

export class ApiEngine implements EngineAdapter {
  readonly id: string;
  readonly #provider: ApiProvider;
  readonly #dialect: ApiDialect;
  readonly #tools: BridgeTools | undefined;
  readonly #fetch: typeof globalThis.fetch;
  readonly #maxSteps: number;
  readonly #sessions = new Map<string, Session>();
  readonly #busy = new Set<string>();
  readonly #runs = new Map<string, Run>();
  readonly #controllers = new Set<AbortController>();

  constructor(options: ApiEngineOptions) {
    this.id = options.id;
    this.#provider = options.provider;
    this.#dialect = options.dialect;
    this.#tools = options.tools;
    this.#fetch = options.fetch ?? globalThis.fetch;
    this.#maxSteps = options.maxToolSteps ?? API_MAX_TOOL_STEPS;
  }

  async detect(): Promise<EngineDetectResult> {
    const provider = this.#provider;
    if (providerUrlProblem(provider.baseUrl, provider.place) !== null) return { state: 'not_installed' };
    if (provider.apiKey) {
      try {
        if ((await provider.apiKey()) === null) return { state: 'signed_out' };
      } catch {
        return { state: 'signed_out' };
      }
    }
    if (provider.place === 'cloud') return { state: 'ready' };
    // A local server: ready only when it answers on this PC.
    try {
      const res = await this.#fetch(providerEndpoint(provider.baseUrl, this.#dialect.modelsPath), {
        signal: AbortSignal.timeout(LOCAL_DETECT_MS),
        redirect: 'error',
      });
      await res.body?.cancel();
      return { state: res.ok ? 'ready' : 'not_installed' };
    } catch {
      return { state: 'not_installed' };
    }
  }

  /**
   * A health check for Settings (P3-B7): lists the provider's models with the saved key, which
   * sends no prompt and costs nothing. Never throws, and never reports the key or the reply.
   */
  async check(): Promise<ApiHealth> {
    const provider = this.#provider;
    if (providerUrlProblem(provider.baseUrl, provider.place) !== null) return 'unreachable';
    let key: string | null = null;
    if (provider.apiKey) {
      try {
        key = await provider.apiKey();
      } catch {
        key = null;
      }
      if (key === null) return 'no_key';
    }
    try {
      const res = await this.#fetch(providerEndpoint(provider.baseUrl, this.#dialect.modelsPath), {
        headers: this.#dialect.headers(provider, key),
        signal: AbortSignal.timeout(provider.place === 'local' ? LOCAL_DETECT_MS : CLOUD_CHECK_MS),
        redirect: 'error',
      });
      await res.body?.cancel();
      if (res.ok) return 'ready';
      if (res.status === 401 || res.status === 403) return 'key_refused';
      return provider.place === 'local' ? 'not_running' : 'unreachable';
    } catch {
      return provider.place === 'local' ? 'not_running' : 'unreachable';
    }
  }

  async send(runId: string, input: EngineInput): Promise<void> {
    const parsed = engineInputSchema.safeParse(input);
    if (!parsed.success) throw new EngineInputError('INVALID_INPUT', 'Input does not match the schema');
    const run = this.#runs.get(runId);
    if (!run) throw new EngineInputError('UNKNOWN_RUN', 'No live run with that id');
    const value = parsed.data;
    if (value.type !== 'approval_decision') {
      // P7-B1 steering: the note goes to the model before its next call. Never while an approval
      // waits: only the person's decision answers it.
      if (run.pending) throw new EngineInputError('AWAITING_APPROVAL', 'The run waits on an approval');
      run.notes.push(value.text);
      return Promise.resolve();
    }
    const pending = run.pending;
    if (pending?.approvalId !== value.approvalId) throw new EngineInputError('NOT_WAITING', 'The run is not waiting for that approval');
    run.pending = null;
    pending.resolve(value.decision);
    return Promise.resolve();
  }

  async closeAll(): Promise<void> {
    for (const controller of this.#controllers) controller.abort();
    this.#sessions.clear();
    return Promise.resolve();
  }

  async *start(request: EngineRunRequest, signal: AbortSignal): AsyncGenerator<EngineEvent> {
    let seq = 0;
    const stamp = (body: EngineEventBody): EngineEvent => ({ ...body, runId: request.runId, seq: seq++ }) as EngineEvent;
    if (signal.aborted) {
      yield stamp({ type: 'result', status: 'cancelled' });
      return;
    }
    if (this.#runs.has(request.runId)) throw new EngineInputError('DUPLICATE_RUN', 'A run with that id is live');
    if (this.#busy.has(request.threadId)) throw new EngineInputError('BUSY', 'A turn is already running on that thread');

    const run: Run = { pending: null, notes: [] };
    const controller = new AbortController();
    const onAbort = (): void => controller.abort();
    signal.addEventListener('abort', onAbort, { once: true });
    this.#controllers.add(controller);
    this.#busy.add(request.threadId);
    this.#runs.set(request.runId, run);
    let kept = false;
    try {
      const provider = this.#provider;
      const model = request.model ?? provider.defaultModel;
      const reasoningEffort = engineEffort(provider.id, request.effort);
      const fail = (code: EngineErrorCode, message: string, retryable: boolean): EngineEvent =>
        stamp({ type: 'error', code, message, retryable });

      if (model === '') {
        yield fail('UNKNOWN', `No model is picked for ${provider.id}: pick one in Settings, or name one on the bot`, false);
        return;
      }
      const urlProblem = providerUrlProblem(provider.baseUrl, provider.place);
      if (urlProblem !== null) {
        yield fail('UNKNOWN', `The ${provider.id} address ${urlProblem}`, false);
        return;
      }
      let key: string | null = null;
      if (provider.apiKey) {
        try {
          key = await provider.apiKey();
        } catch {
          key = null;
        }
        if (key === null) {
          yield fail('AUTH_REQUIRED', `No ${provider.id} key is saved`, false);
          return;
        }
      }

      const system = request.instructions !== undefined && request.instructions.length > 0 ? request.instructions : undefined;
      const fingerprint = JSON.stringify([model, system ?? null]);
      const warm = this.#sessions.get(request.threadId);
      let turns: Turn[];
      // P3-Q1: a fresh turn (another engine answered since) starts over from the history.
      if (warm?.fingerprint === fingerprint && request.fresh !== true) {
        turns = [...warm.turns, { role: 'user', text: request.prompt }];
      } else {
        let first: string;
        try {
          first = request.recoveryPrompt ? request.recoveryPrompt(request.prompt) : buildRecoveryPrompt(request.history ?? [], request.prompt);
        } catch {
          first = buildRecoveryPrompt(request.history ?? [], request.prompt);
        }
        turns = [{ role: 'user', text: first }];
      }
      this.#sessions.delete(request.threadId);

      let names: ToolName[] = [];
      let tools: WireTool[] = [];
      if (this.#tools) {
        try {
          const listed = await this.#tools.list({ threadId: request.threadId });
          names = wireToolNames(listed.map((t) => t.name));
          tools = listed.map((t, i) => ({ name: names[i]?.wire ?? 'tool', description: t.description, inputSchema: t.inputSchema }));
        } catch {
          names = [];
          tools = [];
        }
      }
      const byWire = new Map(names.map((n) => [n.wire, n]));

      // Every tool call the model makes counts, run or not; past the limit none is shown or run.
      let steps = 0;
      for (;;) {
        if (controller.signal.aborted) {
          yield stamp({ type: 'result', status: 'cancelled' });
          return;
        }
        let end: RoundEnd | null = null;
        for await (const item of this.#round({ provider, key, model, system, turns, tools, ...(reasoningEffort !== null && { reasoningEffort }) }, controller.signal)) {
          if ('kind' in item) end = item;
          else yield stamp(item);
        }
        if (controller.signal.aborted) {
          yield stamp({ type: 'result', status: 'cancelled' });
          return;
        }
        if (end === null) {
          yield fail('INVALID_OUTPUT', `${provider.id} ended the stream early`, true);
          return;
        }
        if (end.kind === 'error') {
          yield fail(end.code, end.message, end.retryable);
          return;
        }
        if (end.usage) yield stamp(this.#usageBody(end.usage, request.model === undefined ? (end.model ?? model) : model));
        if (end.cutOff === true) {
          // Not a finished reply, and its tool calls may be cut: nothing runs and the thread starts over.
          yield fail('UNKNOWN', `${provider.id} cut the reply off at its length limit`, false);
          return;
        }
        turns.push({ role: 'assistant', text: end.text, calls: end.calls, ...(end.replay !== undefined && { replay: end.replay }) });
        if (end.calls.length === 0 && run.notes.length > 0) {
          // P7-B1: a note came while this answer was written: the model answers it too, in this run.
          turns.push({ role: 'user', text: run.notes.splice(0).join('\n\n') });
          if (end.text !== '') yield stamp({ type: 'text_delta', text: '\n\n' });
          continue;
        }
        if (end.calls.length === 0) {
          // Kept before the result goes out: the caller closes the stream as soon as it sees it.
          if (JSON.stringify(turns).length <= SESSION_MAX_CHARS) {
            this.#sessions.set(request.threadId, { fingerprint, turns });
            kept = true;
          }
          yield stamp({ type: 'result', status: 'completed' });
          return;
        }

        const results: { id: string; text: string; isError: boolean }[] = [];
        for (const call of end.calls) {
          if (steps >= this.#maxSteps) {
            yield fail('UNKNOWN', `Stopped after ${this.#maxSteps} tool steps in one turn`, false);
            return;
          }
          steps += 1;
          const tool = byWire.get(call.name);
          let args: unknown;
          try {
            args = call.args.trim() === '' ? {} : JSON.parse(call.args);
          } catch {
            args = undefined;
          }
          if (!tool || !isObject(args)) {
            // The call shows, so the person sees what the model tried; nothing runs and the model hears why.
            const shown = tool?.full ?? (call.name.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64) || 'unknown_tool');
            yield stamp({ type: 'tool_call', toolCallId: call.id, name: shown, input: isObject(args) ? args : {} });
            request.onToolResult?.(call.id, 'error');
            results.push({
              id: call.id,
              text: tool ? 'Error: the arguments were not a JSON object.' : `Error: there is no tool named ${cut(call.name, 64)}.`,
              isError: true,
            });
            continue;
          }
          const approvalId = `${request.runId}:${call.id}`.slice(0, 128);
          yield stamp({ type: 'tool_call', toolCallId: call.id, name: tool.full, input: args });
          const decision = new Promise<'approve' | 'deny'>((resolve) => {
            run.pending = { approvalId, resolve };
          });
          yield stamp({
            type: 'approval_request',
            approvalId,
            toolCallId: call.id,
            tool: tool.full,
            summary: cut(`${tool.bridge} ${JSON.stringify(args)}`, 1_000),
            risk: 'medium',
          });
          const answer = await Promise.race([
            decision,
            new Promise<'cancelled'>((resolve) => {
              if (controller.signal.aborted) resolve('cancelled');
              controller.signal.addEventListener('abort', () => resolve('cancelled'), { once: true });
            }),
          ]);
          run.pending = null;
          if (answer === 'cancelled') {
            yield stamp({ type: 'result', status: 'cancelled' });
            return;
          }
          if (answer === 'deny') {
            results.push({ id: call.id, text: DENIED, isError: true });
            continue;
          }
          let text: string;
          let isError: boolean;
          try {
            const out = await this.#tools?.call(tool.bridge, args, controller.signal, { threadId: request.threadId });
            // P4-B4: these engines carry text only, so a picture stays here and the model is told so.
            text = `${out?.text ?? ''}${out?.image ? `\n${PICTURE_NOT_SENT}` : ''}`;
            isError = out?.isError ?? true;
          } catch {
            text = 'Error: the tool failed.';
            isError = true;
          }
          request.onToolResult?.(call.id, isError ? 'error' : 'done');
          if (controller.signal.aborted) {
            yield stamp({ type: 'result', status: 'cancelled' });
            return;
          }
          results.push({ id: call.id, text: cut(text, API_TOOL_RESULT_MAX), isError });
        }
        turns.push({ role: 'tool', results });
        // P7-B1: notes sent during these steps reach the model with their results.
        if (run.notes.length > 0) turns.push({ role: 'user', text: run.notes.splice(0).join('\n\n') });
      }
    } finally {
      signal.removeEventListener('abort', onAbort);
      this.#controllers.delete(controller);
      this.#busy.delete(request.threadId);
      this.#runs.delete(request.runId);
      if (!kept) this.#sessions.delete(request.threadId);
    }
  }

  #usageBody(usage: ApiUsage, model: string): EngineEventBody {
    const base = {
      type: 'usage' as const,
      inputTokens: usage.input,
      outputTokens: usage.output,
      ...(usage.cacheRead > 0 && { cacheReadTokens: usage.cacheRead }),
      ...(usage.cacheWrite > 0 && { cacheWriteTokens: usage.cacheWrite }),
      model: cut(model, 190),
    };
    if (this.#provider.billing === 'free') return { ...base, costUsd: 0 };
    const cost = listPriceUsd(model, {
      inputTokens: usage.input,
      outputTokens: usage.output,
      cacheReadTokens: usage.cacheRead,
      cacheWriteTokens: usage.cacheWrite,
    });
    return cost === null ? base : { ...base, costUsd: cost, costEstimated: true };
  }

  /** One request: text deltas as they come, then how it ended. */
  async *#round(request: DialectRequest, signal: AbortSignal): AsyncGenerator<EngineEventBody | RoundEnd> {
    const { provider } = request;
    try {
      const res = await this.#fetch(providerEndpoint(provider.baseUrl, this.#dialect.path), {
        method: 'POST',
        headers: this.#dialect.headers(provider, request.key),
        body: JSON.stringify(this.#dialect.body(request)),
        signal,
        redirect: 'error',
      });
      if (!res.ok) {
        const detail = this.#dialect.errorDetail(await res.text().catch(() => ''));
        throw statusError(provider.id, res.status, detail);
      }
      if (!res.body) throw new ProviderError('INVALID_OUTPUT', `${provider.id} sent no stream`, true);
      for await (const item of this.#dialect.read(readSse(res.body as unknown as AsyncIterable<Uint8Array>), provider)) {
        if ('kind' in item) {
          yield item;
          return;
        }
        for (let i = 0; i < item.text.length; i += TEXT_DELTA_MAX) {
          yield { type: 'text_delta', text: item.text.slice(i, i + TEXT_DELTA_MAX) };
        }
      }
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof ProviderError) {
        yield { kind: 'error', code: error.code, message: error.message, retryable: error.retryable };
        return;
      }
      yield { kind: 'error', code: 'NETWORK', message: `Could not reach ${provider.id}`, retryable: true };
    }
  }
}
