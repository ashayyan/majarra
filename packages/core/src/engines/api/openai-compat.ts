import {
  engineInputSchema,
  type EngineDetectResult,
  type EngineErrorCode,
  type EngineEvent,
  type EngineEventBody,
  type EngineInput,
} from '@majarra/shared';
import { listPriceUsd } from '../../ledger/prices.js';
import { MCP_SERVER_NAME, type BridgeTools } from '../../mcp/mcp-bridge.js';
import { buildRecoveryPrompt } from '../recovery-prompt.js';
import { EngineInputError, type EngineAdapter, type EngineRunRequest } from '../types.js';
import { providerEndpoint, providerUrlProblem, type ProviderPlace } from './provider-url.js';
import { readSse } from './sse.js';

/**
 * API engines (P3-B4, P3-B5): a bot runs on a model through an OpenAI-compatible Chat Completions
 * API (OpenAI, DeepSeek, Groq, OpenRouter, Mistral, xAI, Together…) or a local server on this PC
 * (Ollama, LM Studio, llama.cpp), with no agent CLI in between.
 *
 * What it can do is only what Majarra's own bridge offers (BridgeTools: connected apps, the
 * browser, documents, skills, team), under the same names Claude sees them by
 * (`mcp__majarra__<tool>`), so the approval policy judges a call here exactly as it would there.
 * It has no shell and no file tools of its own. Every tool call is routed to the policy as an
 * approval_request before it runs: the policy lets the safe ones through at the bot's level and
 * asks the person for the rest. The model never sees a key, and the key goes only to the
 * provider's own address (providerUrlProblem), never through a redirect.
 *
 * A thread keeps its conversation in memory between turns (like a warm process, ADR 0001), so the
 * provider's prompt cache sees the same prefix. A new config (model, instructions) or a cancelled
 * or failed turn starts over from the thread's history.
 *
 * Usage: one usage event per request, from the stream's own usage chunk (exact token counts).
 * Cost: a cloud provider bills per token, so cost is the model's list price, marked as an estimate;
 * a local model costs nothing.
 */

export type ProviderBilling = 'list_price' | 'free';

export interface ApiProvider {
  /** Short id for logs and messages: 'openai', 'deepseek', 'ollama'… */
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

export interface OpenAiCompatEngineOptions {
  /** The engine id runs and usage rows carry. */
  readonly id: string;
  readonly provider: ApiProvider;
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
/** A thread's kept conversation past this many characters starts over at the next turn. */
const SESSION_MAX_CHARS = 400_000;
const TEXT_DELTA_MAX = 64_000;
const ERROR_TEXT_MAX = 300;
const LOCAL_DETECT_MS = 1_500;

/** Words the model reads when the person says no to a step. */
const DENIED =
  'The person declined this step, so it did not run. Do not try to reach the same result another way; say what you would need and stop.';

type ChatMessage =
  | { readonly role: 'system' | 'user'; readonly content: string }
  | {
      readonly role: 'assistant';
      readonly content: string | null;
      readonly tool_calls?: readonly {
        readonly id: string;
        readonly type: 'function';
        readonly function: { readonly name: string; readonly arguments: string };
      }[];
    }
  | { readonly role: 'tool'; readonly tool_call_id: string; readonly content: string };

interface Session {
  readonly fingerprint: string;
  readonly messages: readonly ChatMessage[];
}

interface Pending {
  readonly approvalId: string;
  readonly resolve: (decision: 'approve' | 'deny') => void;
}

interface Run {
  pending: Pending | null;
}

interface ToolName {
  /** The name the model calls it by: letters, digits, _ and - only. */
  readonly wire: string;
  /** Majarra's name for it, as Claude would show it and the policy judges it. */
  readonly full: string;
  /** The bridge's own name, for BridgeTools.call. */
  readonly bridge: string;
}

interface ToolCallDraft {
  id: string;
  name: string;
  args: string;
}

interface Usage {
  readonly prompt: number;
  readonly completion: number;
  readonly cached: number;
}

type RoundEnd =
  | { readonly kind: 'done'; readonly text: string; readonly calls: readonly ToolCallDraft[]; readonly usage: Usage | null; readonly model: string | null }
  | { readonly kind: 'error'; readonly code: EngineErrorCode; readonly message: string; readonly retryable: boolean };

class ProviderError extends Error {
  constructor(
    readonly code: EngineErrorCode,
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
  }
}

const cut = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max)}…` : text);

/** OpenAI-style function names: 1-64 of letters, digits, _ and -. Clashes get a number. */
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

function statusError(provider: string, status: number, detail: string): ProviderError {
  const tail = detail === '' ? '' : `: ${cut(detail, ERROR_TEXT_MAX)}`;
  if (status === 401 || status === 403) return new ProviderError('AUTH_REQUIRED', `${provider} refused the key (${status})${tail}`, false);
  if (status === 429) return new ProviderError('RATE_LIMITED', `${provider} is rate limiting (${status})${tail}`, true);
  if (status >= 500) return new ProviderError('NETWORK', `${provider} failed (${status})${tail}`, true);
  return new ProviderError('UNKNOWN', `${provider} answered ${status}${tail}`, false);
}

/** The message of an OpenAI-style error body, if it has one. */
function errorDetail(body: string): string {
  try {
    const parsed = JSON.parse(body) as { error?: { message?: unknown } | string };
    if (typeof parsed.error === 'string') return parsed.error;
    if (typeof parsed.error?.message === 'string') return parsed.error.message;
  } catch {
    // not JSON
  }
  return '';
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);

/** Token counts from an OpenAI (`prompt_tokens_details.cached_tokens`) or DeepSeek (`prompt_cache_hit_tokens`) usage. */
export function readUsage(raw: unknown): Usage | null {
  if (!isObject(raw)) return null;
  const details = isObject(raw['prompt_tokens_details']) ? raw['prompt_tokens_details'] : {};
  const prompt = count(raw['prompt_tokens']);
  const cached = Math.min(prompt, count(details['cached_tokens']) || count(raw['prompt_cache_hit_tokens']));
  return { prompt, completion: count(raw['completion_tokens']), cached };
}

export class OpenAiCompatEngine implements EngineAdapter {
  readonly id: string;
  readonly #provider: ApiProvider;
  readonly #tools: BridgeTools | undefined;
  readonly #fetch: typeof globalThis.fetch;
  readonly #maxSteps: number;
  readonly #sessions = new Map<string, Session>();
  readonly #busy = new Set<string>();
  readonly #runs = new Map<string, Run>();
  readonly #controllers = new Set<AbortController>();

  constructor(options: OpenAiCompatEngineOptions) {
    this.id = options.id;
    this.#provider = options.provider;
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
      const res = await this.#fetch(providerEndpoint(provider.baseUrl, 'models'), {
        signal: AbortSignal.timeout(LOCAL_DETECT_MS),
        redirect: 'error',
      });
      await res.body?.cancel();
      return { state: res.ok ? 'ready' : 'not_installed' };
    } catch {
      return { state: 'not_installed' };
    }
  }

  async send(runId: string, input: EngineInput): Promise<void> {
    const parsed = engineInputSchema.safeParse(input);
    if (!parsed.success) throw new EngineInputError('INVALID_INPUT', 'Input does not match the schema');
    const run = this.#runs.get(runId);
    if (!run) throw new EngineInputError('UNKNOWN_RUN', 'No live run with that id');
    const value = parsed.data;
    if (value.type !== 'approval_decision') throw new EngineInputError('UNSUPPORTED', 'An API engine takes follow-ups as a new turn');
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

    const run: Run = { pending: null };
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
      const fail = (code: EngineErrorCode, message: string, retryable: boolean): EngineEvent =>
        stamp({ type: 'error', code, message, retryable });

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

      const fingerprint = JSON.stringify([model, request.instructions ?? null]);
      const warm = this.#sessions.get(request.threadId);
      let messages: ChatMessage[];
      if (warm?.fingerprint === fingerprint) {
        messages = [...warm.messages, { role: 'user', content: request.prompt }];
      } else {
        let first: string;
        try {
          first = request.recoveryPrompt ? request.recoveryPrompt(request.prompt) : buildRecoveryPrompt(request.history ?? [], request.prompt);
        } catch {
          first = buildRecoveryPrompt(request.history ?? [], request.prompt);
        }
        messages = [
          ...(request.instructions !== undefined && request.instructions.length > 0
            ? [{ role: 'system' as const, content: request.instructions }]
            : []),
          { role: 'user', content: first },
        ];
      }
      this.#sessions.delete(request.threadId);

      let names: ToolName[] = [];
      let toolDefs: unknown[] = [];
      if (this.#tools) {
        try {
          const listed = await this.#tools.list({ threadId: request.threadId });
          names = wireToolNames(listed.map((t) => t.name));
          toolDefs = listed.map((t, i) => ({
            type: 'function',
            function: { name: names[i]?.wire, description: t.description, parameters: t.inputSchema },
          }));
        } catch {
          names = [];
          toolDefs = [];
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
        for await (const item of this.#round(provider, key, model, messages, toolDefs, controller.signal)) {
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
        messages.push({
          role: 'assistant',
          content: end.text === '' && end.calls.length > 0 ? null : end.text,
          ...(end.calls.length > 0 && {
            tool_calls: end.calls.map((c) => ({ id: c.id, type: 'function' as const, function: { name: c.name, arguments: c.args } })),
          }),
        });
        if (end.calls.length === 0) {
          // Kept before the result goes out: the caller closes the stream as soon as it sees it.
          if (JSON.stringify(messages).length <= SESSION_MAX_CHARS) {
            this.#sessions.set(request.threadId, { fingerprint, messages });
            kept = true;
          }
          yield stamp({ type: 'result', status: 'completed' });
          return;
        }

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
            messages.push({
              role: 'tool',
              tool_call_id: call.id,
              content: tool ? 'Error: the arguments were not a JSON object.' : `Error: there is no tool named ${cut(call.name, 64)}.`,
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
            messages.push({ role: 'tool', tool_call_id: call.id, content: DENIED });
            continue;
          }
          let text: string;
          let isError: boolean;
          try {
            const out = await this.#tools?.call(tool.bridge, args, controller.signal, { threadId: request.threadId });
            text = out?.text ?? '';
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
          messages.push({ role: 'tool', tool_call_id: call.id, content: cut(text, API_TOOL_RESULT_MAX) });
        }
      }
    } finally {
      signal.removeEventListener('abort', onAbort);
      this.#controllers.delete(controller);
      this.#busy.delete(request.threadId);
      this.#runs.delete(request.runId);
      if (!kept) this.#sessions.delete(request.threadId);
    }
  }

  #usageBody(usage: Usage, model: string): EngineEventBody {
    const tokens = { inputTokens: usage.prompt - usage.cached, outputTokens: usage.completion, cacheReadTokens: usage.cached, cacheWriteTokens: 0 };
    const base = {
      type: 'usage' as const,
      inputTokens: tokens.inputTokens,
      outputTokens: tokens.outputTokens,
      ...(usage.cached > 0 && { cacheReadTokens: usage.cached }),
      model: cut(model, 190),
    };
    if (this.#provider.billing === 'free') return { ...base, costUsd: 0 };
    const cost = listPriceUsd(model, tokens);
    return cost === null ? base : { ...base, costUsd: cost, costEstimated: true };
  }

  /** One request: text deltas as they come, then how it ended. */
  async *#round(
    provider: ApiProvider,
    key: string | null,
    model: string,
    messages: readonly ChatMessage[],
    tools: readonly unknown[],
    signal: AbortSignal,
  ): AsyncGenerator<EngineEventBody | RoundEnd> {
    const body = {
      model,
      messages,
      stream: true,
      stream_options: { include_usage: true },
      ...(tools.length > 0 && { tools }),
    };
    let text = '';
    const drafts = new Map<number, ToolCallDraft>();
    let usage: Usage | null = null;
    let seenModel: string | null = null;
    // A reply is whole only with a finish reason or [DONE]; a body that just stops is cut off.
    let finished = false;
    try {
      const res = await this.#fetch(providerEndpoint(provider.baseUrl, 'chat/completions'), {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'text/event-stream',
          ...(key !== null && { authorization: `Bearer ${key}` }),
        },
        body: JSON.stringify(body),
        signal,
        redirect: 'error',
      });
      if (!res.ok) {
        const detail = errorDetail(await res.text().catch(() => ''));
        throw statusError(provider.id, res.status, detail);
      }
      if (!res.body) throw new ProviderError('INVALID_OUTPUT', `${provider.id} sent no stream`, true);
      for await (const data of readSse(res.body as unknown as AsyncIterable<Uint8Array>)) {
        if (data.trim() === '[DONE]') {
          finished = true;
          break;
        }
        let chunk: unknown;
        try {
          chunk = JSON.parse(data);
        } catch {
          throw new ProviderError('INVALID_OUTPUT', `${provider.id} sent a line that is not JSON`, true);
        }
        if (!isObject(chunk)) continue;
        if (chunk['error'] !== undefined) {
          const message = typeof chunk['error'] === 'string' ? chunk['error'] : isObject(chunk['error']) && typeof chunk['error']['message'] === 'string' ? chunk['error']['message'] : 'error';
          throw new ProviderError('ENGINE_CRASHED', `${provider.id} stopped: ${cut(message, ERROR_TEXT_MAX)}`, true);
        }
        if (typeof chunk['model'] === 'string' && chunk['model'].length > 0) seenModel = chunk['model'];
        const read = readUsage(chunk['usage']);
        if (read) usage = read;
        const choices = Array.isArray(chunk['choices']) ? chunk['choices'] : [];
        const choice: unknown = choices[0];
        if (isObject(choice) && typeof choice['finish_reason'] === 'string' && choice['finish_reason'] !== '') finished = true;
        if (!isObject(choice) || !isObject(choice['delta'])) continue;
        const delta = choice['delta'];
        const content = delta['content'];
        if (typeof content === 'string' && content.length > 0) {
          text += content;
          for (let i = 0; i < content.length; i += TEXT_DELTA_MAX) {
            yield { type: 'text_delta', text: content.slice(i, i + TEXT_DELTA_MAX) };
          }
        }
        const calls = Array.isArray(delta['tool_calls']) ? delta['tool_calls'] : [];
        for (const raw of calls) {
          if (!isObject(raw)) continue;
          const index = typeof raw['index'] === 'number' ? raw['index'] : drafts.size;
          const draft = drafts.get(index) ?? { id: '', name: '', args: '' };
          if (typeof raw['id'] === 'string' && raw['id'] !== '') draft.id = raw['id'];
          const fn = isObject(raw['function']) ? raw['function'] : {};
          if (typeof fn['name'] === 'string') draft.name += fn['name'];
          if (typeof fn['arguments'] === 'string') draft.args += fn['arguments'];
          drafts.set(index, draft);
          if (draft.args.length > API_TOOL_RESULT_MAX * 5) {
            throw new ProviderError('INVALID_OUTPUT', `${provider.id} sent tool arguments that are too long`, false);
          }
        }
      }
      if (!finished) throw new ProviderError('INVALID_OUTPUT', `${provider.id} ended the stream before the reply was whole`, true);
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof ProviderError) {
        yield { kind: 'error', code: error.code, message: error.message, retryable: error.retryable };
        return;
      }
      yield { kind: 'error', code: 'NETWORK', message: `Could not reach ${provider.id}`, retryable: true };
      return;
    }
    const calls = [...drafts.entries()]
      .sort(([a], [b]) => a - b)
      .map(([index, d]) => ({ ...d, id: (d.id || `call_${index}`).slice(0, 120) }));
    yield { kind: 'done', text, calls, usage, model: seenModel };
  }
}
