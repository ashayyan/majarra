import { createHash, randomUUID } from 'node:crypto';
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
import { riskFor } from '../../policy/approval-policy.js';
import { WORKSPACE_READS, type WorkspaceTools } from '../../workspace-tools/workspace-tools.js';
import { LiveThreads, threadsOf } from '../live-threads.js';
import { PICTURE_BYTES_MAX, PICTURE_CHARS, PICTURES_MAX, pictureSupport, withoutPictures } from '../pictures.js';
import { buildRecoveryPrompt } from '../recovery-prompt.js';
import { CANCEL_DEADLINE_MS, EngineInputError, type EngineAdapter, type EnginePicture, type EngineRunRequest } from '../types.js';
import { providerEndpoint, providerUrlProblem, type ProviderPlace } from './provider-url.js';
import { readSse } from './sse.js';

/**
 * API engines (P3-B2 to P3-B5): a bot runs on a model through a provider's API with the person's
 * own key, or on a local server on this PC, with no agent CLI in between. The wire format is a
 * dialect (OpenAI Chat Completions, Anthropic Messages); the loop here is the same for all.
 *
 * What a model can do is what Majarra's own bridge offers (BridgeTools: connected apps, the
 * browser, documents, skills, team), under the names Claude sees them by (`mcp__majarra__<tool>`),
 * and files and commands in the chat's folder (WorkspaceTools), under Claude Code's own names, so
 * the approval policy judges a call here exactly as it would there. A read inside the folder runs
 * at once, as it does in Claude Code. Every other call goes to the policy as an approval_request
 * before it runs: the policy lets the safe ones through at the bot's level and asks the person for
 * the rest. The model never sees a key, and the key goes only to the provider's own address
 * (providerUrlProblem), never through a redirect.
 *
 * A turn that uses up its tool steps, or takes the same step with the same result again and
 * again, gets one last request without tools and ends with what the model says is done and left.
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
  | { readonly role: 'user'; readonly text: string; readonly pictures?: readonly EnginePicture[] }
  | {
      readonly role: 'assistant';
      readonly text: string;
      readonly calls: readonly WireCall[];
      /** The reply's content blocks as the provider sent them, signed thinking included, to send back unchanged. */
      readonly replay?: readonly unknown[];
    }
  | { readonly role: 'tool'; readonly results: readonly ToolResult[] };

export interface ToolResult {
  readonly id: string;
  readonly text: string;
  readonly isError: boolean;
  /** A picture the tool gave, only for a model that sees them. */
  readonly pictures?: readonly EnginePicture[];
}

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
      /** The reply is not whole: the provider stopped at its own limit for one reply, or the conversation fills the model's context. */
      readonly cutOff?: 'reply' | 'context';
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
  /** The tools may no longer be used: the model is to answer in words. */
  readonly toolsOff?: boolean;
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
  /** Files and commands in the chat's folder. Absent: the model has none. */
  readonly workspace?: WorkspaceTools;
  /** Injected in tests to replay recorded streams. */
  readonly fetch?: typeof globalThis.fetch;
  /** Tool steps one turn may take before it stops. */
  readonly maxToolSteps?: number;
}

/** A bridge tool's result longer than this is cut before the model sees it. */
export const API_TOOL_RESULT_MAX = 20_000;
/** Board tools cut rows themselves, and a diagram or a note must reach the model whole: it is sent back whole. */
const WHOLE_RESULT = /^boards__/;
export const API_MAX_TOOL_STEPS = 25;
/** With files and commands: reading and changing code takes many small steps. */
export const API_MAX_WORKSPACE_STEPS = 100;
/** Tool arguments longer than this end the turn: a Write of 1,000,000 characters fits with its escapes. */
export const API_TOOL_ARGS_MAX = 2_500_000;
/** The same step with the same result, and no change between: how often until the model is told, and until its tools end. */
const REPEATS_TOLD = 3;
const REPEATS_MAX = 5;
/** Inside a turn, a conversation past this many characters loses its oldest tool results… */
const TURN_MAX_CHARS = 300_000;
/** …down to this many, so the provider's cache holds for a while before the next cut. */
const TURN_CUT_TO_CHARS = 200_000;
/** The newest results always stay. */
const RESULTS_KEPT = 10;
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

/** The same, when the one who judged it says why or how to do it safely. */
const DENIED_BECAUSE = 'This step was not allowed, so it did not run.';

const WRITES_FILES: ReadonlySet<string> = new Set(['Write', 'Edit']);
/** What the card shows of a step's command or path. */
const SUMMARY_MAX = 4_000;

const RESULT_LEFT_OUT = '[This result was left out to save room. Take the step again if you need it.]';
const REPEATED = 'You have now taken the same step with the same result several times. Do something else, or tell the person what stops you.';
const LAST_WORDS = 'No more tools can run in this turn. Tell the person what is done and what is left.';

/** Words the model reads when a tool gave a picture it cannot be shown (P4-B4). */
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

type Decision = Extract<EngineInput, { type: 'approval_decision' }>;

/** What a tool call gave the model. */
interface StepResult {
  readonly text: string;
  readonly isError: boolean;
  /** It changed something, so a step taken again after it is not a repeat. */
  readonly changed: boolean;
  readonly pictures?: readonly EnginePicture[];
}

/** A call that is ready to be asked about and run. */
interface ReadyCall {
  /** The name and input the policy judges and the person sees. */
  readonly name: string;
  readonly input: Readonly<Record<string, unknown>>;
  readonly risk: 'low' | 'medium' | 'high';
  readonly summary: string;
  readonly quiet: boolean;
  run(signal: AbortSignal, more: { readonly seesPictures: boolean; readonly onOutput: (text: string) => void }): Promise<StepResult>;
}

interface Run {
  pending: { readonly approvalId: string; readonly resolve: (decision: Decision) => void } | null;
  /** P7-B1: notes the person sent while the turn works, given to the model before its next call. */
  notes: string[];
}

export interface ToolName {
  /** The name the model calls it by: letters, digits, _ and - only. */
  readonly wire: string;
  /** Majarra's name for it, as Claude would show it and the policy judges it. */
  readonly full: string;
  /** The bridge's own name, for BridgeTools.call; null for a workspace tool. */
  readonly bridge: string | null;
}

export const cut = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max)}…` : text);
export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);

/** Function names the APIs accept: 1-64 of letters, digits, _ and -. Clashes, also with a name in `taken`, get a number. */
export function wireToolNames(bridgeNames: readonly string[], taken: Iterable<string> = []): ToolName[] {
  const used = new Set<string>(taken);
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

/** What the model hears about a call its reply was cut off in. */
const cutOffWords = (tool: string): string =>
  WRITES_FILES.has(tool)
    ? 'The file was too long to send at once. Write it in parts: the first part with Write, then each next part with Edit.'
    : 'The call was too long to send at once, so it did not run. Send less at a time.';

/** The arguments the model sent, or null when they are not one whole JSON object. */
function readArgs(raw: string): Record<string, unknown> | null {
  if (raw.trim() === '') return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return isObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

const picturesIn = (turn: Turn): readonly EnginePicture[] =>
  turn.role === 'user' ? (turn.pictures ?? []) : turn.role === 'tool' ? turn.results.flatMap((r) => r.pictures ?? []) : [];

/** How long a conversation is, a picture counted for what it costs the model rather than for its bytes. */
const charsOf = (turns: readonly Turn[]): number =>
  JSON.stringify(turns, (key, value: unknown) => (key === 'pictures' ? undefined : value)).length +
  PICTURE_CHARS * turns.reduce((n, t) => n + picturesIn(t).length, 0);

/** Gives the turn without its pictures, `say` having the last word on each part that had some. */
function dropPictures(turn: Turn, say: (text: string, pictures: readonly EnginePicture[]) => string): Turn {
  if (turn.role === 'user' && turn.pictures) return { role: 'user', text: say(turn.text, turn.pictures) };
  if (turn.role !== 'tool' || picturesIn(turn).length === 0) return turn;
  return { role: 'tool', results: turn.results.map(({ pictures, ...r }) => (pictures ? { ...r, text: say(r.text, pictures) } : r)) };
}

const leftOut = (text: string, pictures: readonly EnginePicture[]): string =>
  [text, ...pictures.map((p) => `[The picture ${p.name} was here. It was left out to save room.]`)].join('\n\n');

/** Keeps the newest pictures and says where an older one was. */
function keepNewestPictures(turns: Turn[]): void {
  let kept = 0;
  for (let i = turns.length - 1; i >= 0; i -= 1) {
    const turn = turns[i];
    if (turn === undefined) continue;
    kept += picturesIn(turn).length;
    if (kept > PICTURES_MAX) turns[i] = dropPictures(turn, leftOut);
  }
}

/** Swaps the oldest tool results for a line, once the conversation is too long to go on with. What the person said always stays. */
function makeRoom(turns: Turn[]): void {
  let over = charsOf(turns) - TURN_MAX_CHARS;
  if (over <= 0) return;
  over += TURN_MAX_CHARS - TURN_CUT_TO_CHARS;
  let old = turns.reduce((n, t) => n + (t.role === 'tool' ? t.results.length : 0), 0) - RESULTS_KEPT;
  for (const [i, turn] of turns.entries()) {
    if (over <= 0 || old <= 0) return;
    if (turn.role !== 'tool') continue;
    const results = turn.results.map((result) => {
      old -= 1;
      if (old < 0 || over <= 0 || result.text.length <= RESULT_LEFT_OUT.length) return result;
      over -= result.text.length - RESULT_LEFT_OUT.length + PICTURE_CHARS * (result.pictures?.length ?? 0);
      return { id: result.id, text: RESULT_LEFT_OUT, isError: result.isError };
    });
    turns[i] = { role: 'tool', results };
  }
}

/** Resolves when the signal fires, and `afterMs` later when given. */
const onceAborted = (signal: AbortSignal, afterMs = 0): Promise<'cancelled'> =>
  new Promise((resolve) => {
    const end = (): void => void setTimeout(() => resolve('cancelled'), afterMs);
    if (signal.aborted) end();
    else signal.addEventListener('abort', end, { once: true });
  });

export class ApiEngine implements EngineAdapter {
  readonly id: string;
  readonly #provider: ApiProvider;
  readonly #dialect: ApiDialect;
  readonly #tools: BridgeTools | undefined;
  readonly #workspace: WorkspaceTools | undefined;
  readonly #fetch: typeof globalThis.fetch;
  readonly #maxSteps: number;
  readonly #sessions = new Map<string, Session>();
  readonly #busy = new LiveThreads();
  readonly #runs = new Map<string, Run>();
  readonly #controllers = new Set<AbortController>();
  /** Models that refused a picture and took the same message without it, until the app closes. */
  readonly #blind = new Set<string>();
  /** Chats whose conversation grew too long to keep: the next turn starts over from their summary. */
  readonly #outgrown = new Set<string>();

  constructor(options: ApiEngineOptions) {
    this.id = options.id;
    this.#provider = options.provider;
    this.#dialect = options.dialect;
    this.#tools = options.tools;
    this.#workspace = options.workspace;
    this.#fetch = options.fetch ?? globalThis.fetch;
    this.#maxSteps = options.maxToolSteps ?? (options.workspace ? API_MAX_WORKSPACE_STEPS : API_MAX_TOOL_STEPS);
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
    pending.resolve(value);
    return Promise.resolve();
  }

  async forgetThread(threadId: string): Promise<void> {
    await this.#busy.ended(threadId);
    for (const id of threadsOf(threadId, [...this.#sessions.keys(), ...this.#outgrown])) {
      this.#sessions.delete(id);
      this.#outgrown.delete(id);
    }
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
      const { access } = request;
      const fingerprint = JSON.stringify([model, system ?? null, access ?? null]);
      const support = this.#blind.has(model) ? 'no' : pictureSupport(provider.id, model);
      const pictures = request.pictures ?? [];
      const asked = (text: string): Turn => {
        if (pictures.length === 0) return { role: 'user', text };
        return support === 'no' ? { role: 'user', text: withoutPictures(text, pictures) } : { role: 'user', text, pictures };
      };
      const warm = this.#sessions.get(request.threadId);
      let turns: Turn[];
      // P3-Q1: a fresh turn (another engine answered since) starts over from the history.
      if (warm?.fingerprint === fingerprint && request.fresh !== true) {
        turns = [...warm.turns, asked(request.prompt)];
      } else {
        let first: string;
        try {
          first = request.recoveryPrompt ? request.recoveryPrompt(request.prompt) : buildRecoveryPrompt(request.history ?? [], request.prompt);
        } catch {
          first = buildRecoveryPrompt(request.history ?? [], request.prompt);
        }
        turns = [asked(first)];
      }
      this.#sessions.delete(request.threadId);
      let startedOver = this.#outgrown.delete(request.threadId);

      const { tools, byWire } = await this.#offered(request.threadId, access);

      // Every tool call the model makes counts, run or not; past the limit none is shown or run.
      let steps = 0;
      let toolsOff = false;
      /** The model refused a picture, so the message went once more without it. */
      let withheld = false;
      const taken = new Map<string, number>();
      /** The calls shown in this turn: a server may name every one of them alike. */
      const named = new Set<string>();
      for (;;) {
        if (controller.signal.aborted) {
          yield stamp({ type: 'result', status: 'cancelled' });
          return;
        }
        keepNewestPictures(turns);
        makeRoom(turns);
        let end: RoundEnd | null = null;
        let answered = false;
        const round = { provider, key, model, system, turns, tools, ...(reasoningEffort !== null && { reasoningEffort }), ...(toolsOff && { toolsOff }) };
        for await (const item of this.#round(round, controller.signal)) {
          if ('kind' in item) end = item;
          else {
            answered = true;
            yield stamp(item);
          }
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
          // A local server says no to a picture with a failure of its own (5xx) as often as with a 4xx.
          const refused = end.code === 'UNKNOWN' || (end.code === 'NETWORK' && provider.place === 'local');
          if (support === 'try' && !withheld && !answered && refused && turns.some((t) => picturesIn(t).length > 0)) {
            turns = turns.map((t) => dropPictures(t, withoutPictures));
            withheld = true;
            continue;
          }
          yield fail(end.code, end.message, end.retryable);
          return;
        }
        // It was the picture: this model gets none from now on.
        if (withheld) this.#blind.add(model);
        if (end.usage) yield stamp(this.#usageBody(end.usage, request.model === undefined ? (end.model ?? model) : model));
        if (end.usage) {
          const { input, cacheRead, cacheWrite, output } = end.usage;
          request.onContext?.({ usedTokens: input + cacheRead + cacheWrite + output, windowTokens: null, ...(startedOver && { compacted: true as const }) });
          startedOver = false;
        }
        if (end.cutOff === 'context') this.#outgrown.add(request.threadId);
        if (end.cutOff === 'context' || (end.cutOff === 'reply' && (end.calls.length === 0 || toolsOff))) {
          // Not a finished reply, and no tool call to send again in parts: the thread starts over.
          yield fail('UNKNOWN', `${provider.id} cut the reply off at its length limit`, false);
          return;
        }
        if (toolsOff && end.calls.length > 0) {
          // A model that calls a tool all the same gets none, and its call is not kept: nothing would answer it.
          const said = end.text !== '' ? end.text : `I stopped after ${String(steps)} tool steps, before the work was done.`;
          if (end.text === '') yield stamp({ type: 'text_delta', text: said });
          end = { kind: 'done', text: said, calls: [], usage: null, model: null };
        }
        turns.push({
          role: 'assistant',
          text: end.text,
          // Arguments that are no JSON object would make some servers refuse the next request.
          calls: end.calls.map((c) => (readArgs(c.args) === null ? { ...c, args: '{}' } : c)),
          ...(end.replay !== undefined && { replay: end.replay }),
        });
        if (end.calls.length === 0 && run.notes.length > 0) {
          // P7-B1: a note came while this answer was written: the model answers it too, in this run.
          turns.push({ role: 'user', text: run.notes.splice(0).join('\n\n') });
          if (end.text !== '') yield stamp({ type: 'text_delta', text: '\n\n' });
          continue;
        }
        if (end.calls.length === 0) {
          // Kept before the result goes out: the caller closes the stream as soon as it sees it.
          if (charsOf(turns) <= SESSION_MAX_CHARS) {
            this.#sessions.set(request.threadId, { fingerprint, turns });
            kept = true;
          } else {
            this.#outgrown.add(request.threadId);
          }
          yield stamp({ type: 'result', status: 'completed' });
          return;
        }

        const results: { id: string; text: string; isError: boolean; pictures?: readonly EnginePicture[] }[] = [];
        for (const [i, call] of end.calls.entries()) {
          if (steps >= this.#maxSteps) {
            results.push({ id: call.id, text: 'Error: this step did not run. The turn has used all its tool steps.', isError: true });
            continue;
          }
          steps += 1;
          const toolCallId = named.has(call.id) ? `${call.id.slice(0, 50)}-${randomUUID()}` : call.id;
          named.add(toolCallId);
          const cutOff = end.cutOff === 'reply' && i === end.calls.length - 1;
          const ready = cutOff ? { problem: cutOffWords(call.name) } : await this.#prepare(request.threadId, byWire.get(call.name), call);
          if ('problem' in ready) {
            // The call shows, so the person sees what the model tried; nothing runs and the model hears why.
            const shown = byWire.get(call.name)?.full ?? (call.name.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64) || 'unknown_tool');
            yield stamp({ type: 'tool_call', toolCallId, name: shown, input: cutOff ? {} : (readArgs(call.args) ?? {}) });
            request.onToolResult?.(toolCallId, 'error');
          } else {
            yield stamp({ type: 'tool_call', toolCallId, name: ready.name, input: ready.input });
          }
          let result: StepResult;
          if ('problem' in ready) {
            result = { text: `Error: ${ready.problem}`, isError: true, changed: false };
          } else {
            let decision: Decision | 'quiet' | 'cancelled' = 'quiet';
            if (!ready.quiet || request.askEveryTool === true) {
              const approvalId = `${request.runId}:${toolCallId}`.slice(0, 128);
              const answered = new Promise<Decision>((resolve) => {
                run.pending = { approvalId, resolve };
              });
              yield stamp({ type: 'approval_request', approvalId, toolCallId, tool: ready.name, summary: ready.summary, risk: ready.risk });
              decision = await Promise.race([answered, onceAborted(controller.signal)]);
              run.pending = null;
            }
            if (decision === 'cancelled') {
              yield stamp({ type: 'result', status: 'cancelled' });
              return;
            }
            if (decision !== 'quiet' && decision.decision === 'deny') {
              result = { text: decision.note === undefined ? DENIED : `${DENIED_BECAUSE} ${decision.note}`, isError: true, changed: false };
            } else {
              // A tool that does not heed the signal must not hold the end of the turn up.
              const out = await Promise.race([
                ready.run(controller.signal, { seesPictures: support === 'yes', onOutput: (chunk) => request.onToolOutput?.(toolCallId, chunk) }).catch((): StepResult => ({ text: 'Error: the tool failed.', isError: true, changed: false })),
                onceAborted(controller.signal, CANCEL_DEADLINE_MS - 50),
              ]);
              if (out !== 'cancelled') request.onToolResult?.(toolCallId, out.isError ? 'error' : 'done');
              if (out === 'cancelled' || controller.signal.aborted) {
                yield stamp({ type: 'result', status: 'cancelled' });
                return;
              }
              result = out;
            }
          }
          if (result.changed) taken.clear();
          const step = createHash('sha256').update(JSON.stringify([call.name, call.args, result.text])).digest('base64');
          const times = (taken.get(step) ?? 0) + 1;
          taken.set(step, times);
          if (times >= REPEATS_MAX) toolsOff = true;
          results.push({
            id: call.id,
            text: times >= REPEATS_TOLD ? `${result.text}\n\n${REPEATED}` : result.text,
            isError: result.isError,
            ...(result.pictures && { pictures: result.pictures }),
          });
        }
        const last = results.at(-1);
        if (last && steps >= this.#maxSteps) {
          toolsOff = true;
          last.text += `\n\nThis turn has used all its ${String(this.#maxSteps)} tool steps.`;
        }
        if (last && toolsOff) last.text += `\n\n${LAST_WORDS}`;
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

  /** The tools this turn may call: files and commands first, then the bridge's. A bridge that fails to list has none. */
  async #offered(threadId: string, access: EngineRunRequest['access']): Promise<{ tools: WireTool[]; byWire: Map<string, ToolName> }> {
    if (access === 'none') return { tools: [], byWire: new Map() };
    const own = (this.#workspace?.list(threadId) ?? []).filter((t) => access !== 'read' || WORKSPACE_READS.has(t.name));
    const bridge = await (this.#tools?.list({ threadId }) ?? Promise.resolve([])).catch(() => []);
    const names = [
      ...own.map(({ name }): ToolName => ({ wire: name, full: name, bridge: null })),
      ...wireToolNames(bridge.map((t) => t.name), own.map((t) => t.name)),
    ];
    const tools = [...own, ...bridge].map((t, i) => ({ name: names[i]?.wire ?? 'tool', description: t.description, inputSchema: t.inputSchema }));
    return { tools, byWire: new Map(names.map((n) => [n.wire, n])) };
  }

  async #prepare(threadId: string, tool: ToolName | undefined, call: WireCall): Promise<ReadyCall | { readonly problem: string }> {
    if (!tool) return { problem: `there is no tool named ${cut(call.name, 64)}.` };
    const args = readArgs(call.args);
    if (args === null) return { problem: 'the arguments were not a JSON object.' };
    if (tool.bridge === null) {
      const prepared = await this.#workspace?.prepare(threadId, tool.full, args).catch(() => undefined);
      if (prepared === undefined) return { problem: 'the tool failed.' };
      if ('problem' in prepared) return prepared;
      return {
        ...prepared,
        name: tool.full,
        summary: cut(prepared.summary, SUMMARY_MAX),
        run: async (signal, more) => {
          const { text, isError, image } = await prepared.run(signal, more);
          return { text, isError, changed: prepared.changes && !isError, ...(image && { pictures: [image] }) };
        },
      };
    }
    const { bridge, full } = tool;
    return {
      name: full,
      input: args,
      risk: 'medium',
      summary: cut(`${bridge} ${JSON.stringify(args)}`, 1_000),
      quiet: false,
      run: async (signal, { seesPictures }) => {
        const out = await this.#tools?.call(bridge, args, signal, { threadId });
        const isError = out?.isError ?? true;
        const image = out?.image && { data: Buffer.from(out.image.data, 'base64'), mimeType: out.image.mimeType, name: `${bridge}.png` };
        const picture = seesPictures && image && image.data.length <= PICTURE_BYTES_MAX ? image : undefined;
        const text = `${out?.text ?? ''}${image && !picture ? `\n${PICTURE_NOT_SENT}` : ''}`;
        const changed = !isError && riskFor({ tool: full, engineRisk: 'medium', input: args }, []) !== 'low';
        return { text: WHOLE_RESULT.test(bridge) ? text : cut(text, API_TOOL_RESULT_MAX), isError, changed, ...(picture && { pictures: [picture] }) };
      },
    };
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
