import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import {
  engineInputSchema,
  parseEngineEvent,
  type EngineDetectResult,
  type EngineEvent,
  type EngineEventBody,
  type EngineInput,
} from '@majarra/shared';
import { engineEnv } from '../engine-env.js';
import { killTree, waitForExit } from '../process-tree.js';
import { LiveThreads, threadsOf } from '../live-threads.js';
import { pictureBase64, withoutPictures } from '../pictures.js';
import { modelAllowed } from '../engine-policy.js';
import { buildRecoveryPrompt } from '../recovery-prompt.js';
import {
  CANCEL_DEADLINE_MS,
  EngineInputError,
  type EngineAdapter,
  type EngineRunRequest,
  type EngineWarmRequest,
} from '../types.js';
import {
  ACP_PROTOCOL_VERSION,
  acpFingerprint,
  isRecord,
  mergeToolInfo,
  parseContext,
  parseCostUsd,
  parsePermissionOptions,
  parsePromptUsage,
  parseToolInfo,
  permissionOutcome,
  riskFor,
  splitText,
  summaryFor,
  textOfContent,
  tokenDelta,
  toolInputFor,
  toolNameFor,
  type AcpTokens,
  type AcpToolInfo,
  type PermissionOption,
} from './acp-mapper.js';
import { AcpPeer } from './acp-peer.js';
import { JsonRpcClosedError, JsonRpcError, JSON_RPC_METHOD_NOT_FOUND, type AcpLogEntry } from './json-rpc.js';
import { spawnSpecFor } from './spawn-spec.js';
import type { EngineLauncher } from '../../machines/machine-engines.js';

/** Client-side file access the agent may call (`fs/*`). Every call is approved first. */
export interface AcpClientFs {
  readTextFile(path: string, range: { readonly line?: number; readonly limit?: number }): Promise<string>;
  writeTextFile(path: string, content: string): Promise<void>;
}

/** Where a thread's ACP session id is kept, so a restarted agent can `session/load` it. */
export interface AcpStoredSession {
  readonly sessionId: string;
  /** acpFingerprint the session was created with. */
  readonly fingerprint: string;
}
export interface AcpSessionStore {
  get(threadId: string): AcpStoredSession | undefined;
  set(threadId: string, session: AcpStoredSession): void;
  delete(threadId: string): void;
}

export interface AcpEngineOptions {
  /** Adapter id (e.g. `acp:github-copilot-cli`). Default `acp`. */
  readonly id?: string;
  /** The agent executable (or a Windows .cmd shim, see spawnSpecFor). */
  readonly command: string;
  readonly args?: readonly string[];
  /** Extra environment for the agent, on top of engineEnv. Never vendor credentials (AC5). */
  readonly env?: Readonly<Record<string, string>>;
  /** Working folder of the agent process, and of a session whose turn names none (absolute). Default process.cwd(). */
  readonly cwd?: string;
  /** MCP servers passed to session/new and session/load, in ACP's McpServer shape. Default none. */
  readonly mcpServers?: readonly unknown[];
  /**
   * Answer the agent's `fs/read_text_file` / `fs/write_text_file`. Absent: the fs capability is
   * not advertised, and the agent uses its own file access (asking through request_permission).
   */
  readonly fs?: AcpClientFs;
  /**
   * How to read the (unstable) PromptResponse.usage: per turn (the field's own description), or
   * cumulative per session (turned into deltas). Default `per_turn`.
   */
  readonly promptUsage?: 'per_turn' | 'cumulative';
  /** Model ids (`*` wildcard) the agent's terms let Majarra use; a session on another is not prompted. Default: any. */
  readonly allowedModels?: readonly string[] | null;
  /** Default: in memory, for this engine's lifetime (survives agent restarts, not app restarts). */
  readonly sessionStore?: AcpSessionStore;
  readonly log?: (entry: AcpLogEntry) => void;
  /** For tests: the platform used to build the spawn command. */
  readonly platform?: NodeJS.Platform;
  /**
   * Machines (2026-12-19): start the agent on another machine instead; `command` is then its plain
   * name there and `cwd` this PC's folder. No client file access is offered with it.
   */
  readonly launcher?: EngineLauncher;
}

/** Longest wait for `initialize` (an npx launch may download the agent first). */
export const ACP_INIT_TIMEOUT_MS = 60_000;
/** After the agent exits, how long its output may still be read before the process counts as gone. */
export const ACP_EXIT_DRAIN_MS = 1_000;
/** Part of CANCEL_DEADLINE_MS spent waiting for the agent to end the turn after session/cancel. */
const CANCEL_WAIT_MS = 400;
/** Part of CANCEL_DEADLINE_MS spent waiting for a killed tree to exit. */
const KILL_WAIT_MS = CANCEL_DEADLINE_MS - CANCEL_WAIT_MS - 150;
const MAX_VERSION = 64;
const MAX_MODEL = 200;
const AUTH_REQUIRED = -32000;
const REQUEST_CANCELLED = -32800;
const INVALID_PARAMS = -32602;
const DENIED = -32603;
const DENY_MESSAGE = 'Denied by the user in Majarra.';

type ReadyResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: 'spawn' | 'protocol' | 'init' };

interface InitInfo {
  readonly loadSession: boolean;
  readonly systemPrompt: boolean;
  /** The agent takes image blocks in a prompt. */
  readonly images: boolean;
  readonly authMethods: readonly { readonly id: string; readonly name: string }[];
  readonly version?: string;
}

type Item =
  | { readonly kind: 'update'; readonly update: Record<string, unknown> }
  | { readonly kind: 'permission'; readonly toolCall: unknown; readonly options: readonly PermissionOption[]; readonly answer: (r: unknown) => void }
  | { readonly kind: 'fs'; readonly op: 'read' | 'write'; readonly params: Record<string, unknown>; readonly answer: (r: unknown) => void; readonly fail: (e: JsonRpcError) => void }
  | { readonly kind: 'response'; readonly result: unknown }
  | { readonly kind: 'rpc_error'; readonly code: number }
  | { readonly kind: 'gone' }
  | { readonly kind: 'abort' }
  | { readonly kind: 'cancel_timeout' };

class Inbox {
  readonly #items: Item[] = [];
  #wake: (() => void) | null = null;
  push(item: Item): void {
    this.#items.push(item);
    this.#wake?.();
    this.#wake = null;
  }
  async next(): Promise<Item> {
    for (;;) {
      const item = this.#items.shift();
      if (item) return item;
      await new Promise<void>((resolve) => (this.#wake = resolve));
    }
  }
}

interface Waiting {
  readonly approvalId: string;
  decide(decision: 'approve' | 'deny'): void;
  /** Answer the agent as cancelled (turn cancel or end). */
  cancel(): void;
}

interface Turn {
  readonly runId: string;
  readonly inbox: Inbox;
  waiting: Waiting | null;
}

/** The models a session offers, and the one it is on. */
interface ModelChoice {
  /** The config option that holds the model; null for an agent with the older model list. */
  readonly configId: string | null;
  readonly offered: ReadonlySet<string>;
  readonly current: string;
}

/** What of a turn shapes its session. */
type SessionRequest = Pick<EngineWarmRequest, 'threadId' | 'instructions' | 'cwd'>;

/** One ACP session on one agent process, serving one Majarra thread. */
interface Session {
  readonly sessionId: string;
  readonly threadId: string;
  readonly fingerprint: string;
  readonly proc: AgentProcess;
  /** The agent has seen nothing of the thread yet (new session): the first prompt rebuilds it. */
  fresh: boolean;
  /** Instructions still have to lead the first prompt (agent without systemPrompt support). */
  pendingInstructions: string | null;
  turn: Turn | null;
  /** Last cumulative session cost in USD the agent reported (usage_update), if any. */
  costUsd: number | null;
  /** Last PromptResponse.usage, for cumulative token mode. */
  lastTokens: AcpTokens | null;
  /** Null: the agent says nothing about its models. */
  models: ModelChoice | null;
  /** The model the session opened on: what a turn that names none runs on. */
  defaultModel: string | null;
}

/** The one warm agent process this engine keeps. */
interface AgentProcess {
  readonly child: ChildProcess;
  readonly peer: AcpPeer;
  readonly ready: Promise<ReadyResult>;
  init: InitInfo | null;
  gone: boolean;
  /** We are killing it on purpose (closeAll, cancel timeout): live turns end as cancelled. */
  closing: boolean;
  readonly sessions: Map<string, Session>;
}

const isAbsoluteAnyOs = (p: string): boolean => path.posix.isAbsolute(p) || path.win32.isAbsolute(p);

/** A new session's first message: the caller's context block (P2-B4), else quoted history. */
function firstMessage(request: EngineRunRequest): string {
  if (request.recoveryPrompt) {
    try {
      return request.recoveryPrompt(request.prompt);
    } catch {
      // Fall through to the plain recovery block.
    }
  }
  return buildRecoveryPrompt(request.history ?? [], request.prompt);
}

function memoryStore(): AcpSessionStore {
  const map = new Map<string, AcpStoredSession>();
  return { get: (t) => map.get(t), set: (t, s) => void map.set(t, s), delete: (t) => void map.delete(t) };
}

function parseInit(result: unknown): InitInfo | 'protocol' {
  if (!isRecord(result) || result['protocolVersion'] !== ACP_PROTOCOL_VERSION) return 'protocol';
  const caps = isRecord(result['agentCapabilities']) ? result['agentCapabilities'] : {};
  const sessionCaps = isRecord(caps['sessionCapabilities']) ? caps['sessionCapabilities'] : {};
  const methods = Array.isArray(result['authMethods']) ? result['authMethods'] : [];
  // Only agent-run methods: we never advertise terminal auth, and never handle credentials.
  const authMethods = methods.flatMap((m) =>
    isRecord(m) && typeof m['id'] === 'string' && typeof m['name'] === 'string' && (m['type'] === undefined || m['type'] === 'agent')
      ? [{ id: m['id'], name: m['name'] }]
      : [],
  );
  const info = isRecord(result['agentInfo']) ? result['agentInfo'] : {};
  const version = typeof info['version'] === 'string' && info['version'].length > 0 ? info['version'].slice(0, MAX_VERSION) : undefined;
  return {
    loadSession: caps['loadSession'] === true,
    systemPrompt: isRecord(sessionCaps['systemPrompt']),
    images: isRecord(caps['promptCapabilities']) && caps['promptCapabilities']['image'] === true,
    authMethods,
    ...(version !== undefined && { version }),
  };
}

const idsIn = (list: unknown, key: string): string[] =>
  Array.isArray(list) ? list.flatMap((o) => (isRecord(o) && typeof o[key] === 'string' ? [o[key]] : [])) : [];

/**
 * What an answer says about the session's model: the config option of the `model` category
 * (session/set_config_option), or the model list of agents from before it (session/set_model).
 * Null when it names neither.
 */
function parseModels(result: unknown): ModelChoice | null {
  if (!isRecord(result)) return null;
  const options = Array.isArray(result['configOptions']) ? result['configOptions'].filter(isRecord) : [];
  const option = options.find((o) => o['category'] === 'model') ?? options.find((o) => o['id'] === 'model');
  if (option && typeof option['id'] === 'string' && typeof option['currentValue'] === 'string') {
    const groups = Array.isArray(option['options']) ? option['options'].filter(isRecord).map((g) => g['options']) : [];
    const offered = [...idsIn(option['options'], 'value'), ...groups.flatMap((g) => idsIn(g, 'value'))];
    return { configId: option['id'], offered: new Set(offered), current: option['currentValue'] };
  }
  const list = result['models'];
  if (isRecord(list) && typeof list['currentModelId'] === 'string') {
    return { configId: null, offered: new Set(idsIn(list['availableModels'], 'modelId')), current: list['currentModelId'] };
  }
  return null;
}

const notThatModel = (message: string): SetupError => new SetupError({ type: 'error', code: 'UNKNOWN', message, retryable: false });
const NO_MODEL_CHOICE = 'This agent does not let Majarra pick the model. Choose its default.';

/** Wait for `p`, or for the signal; `aborted` if the signal fired first. */
function raceAbort<T>(p: Promise<T>, signal: AbortSignal): Promise<{ aborted: true } | { aborted: false; value: T }> {
  if (signal.aborted) return Promise.resolve({ aborted: true });
  return new Promise((resolve, reject) => {
    const onAbort = (): void => resolve({ aborted: true });
    signal.addEventListener('abort', onAbort, { once: true });
    p.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve({ aborted: false, value });
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

/** A session could not be set up; becomes the run's error event. */
class SetupError extends Error {
  constructor(readonly body: Extract<EngineEventBody, { type: 'error' }>) {
    super(body.message);
  }
}

/**
 * Generic Agent Client Protocol engine (P3-B8, ADR 0003). Drives any ACP agent (Copilot CLI,
 * Gemini CLI, Antigravity, Grok Build, Cursor, Devin, opencode, Qwen Code, Kimi, goose, the
 * Claude ACP adapter…) over JSON-RPC 2.0 on stdio.
 *
 * - One warm agent process for the engine (started on the first turn, prewarm or detect), one
 *   ACP session per Majarra thread (`session/new`; `session/load` after a restart when the agent
 *   advertises loadSession, else a new session rebuilt from our own history), one
 *   `session/prompt` per run.
 * - `session/update` chunks → text_delta; tool calls → tool_call (+ onToolResult); thoughts,
 *   plans and the other updates carry no reply text and are dropped.
 * - `session/request_permission` → approval_request, judged by the orchestrator's PolicyEngine
 *   with the bot's approval level; approve = `allow_once`, never a standing grant.
 * - `fs/*` (only when `fs` handlers are given) → tool_call + approval_request, then the handler.
 * - The turn's model is set before its prompt, the way the agent offers it; an agent that offers
 *   no choice, or another model than the terms allow, ends the turn with an error instead.
 * - Cancel = `session/cancel` (a pending permission answered `cancelled`); if the turn does not
 *   end within CANCEL_WAIT_MS the process tree is killed (every turn on it ends).
 * - A process that dies fails its running turns with ENGINE_CRASHED; the next turn starts a new one.
 * - Sign-in (AC5): Majarra never reads, stores or passes vendor tokens. `authenticate` only asks
 *   the agent to run an auth method it advertised itself.
 */
export class AcpEngine implements EngineAdapter {
  readonly id: string;
  readonly #options: AcpEngineOptions;
  readonly #store: AcpSessionStore;
  readonly #cwd: string;
  #proc: AgentProcess | null = null;
  /** threadId → its session on the current process. */
  readonly #threads = new Map<string, Session>();
  readonly #runs = new Map<string, Turn>();
  readonly #busy = new LiveThreads();
  #approvals = 0;
  #asked = 0;
  #fsCalls = 0;

  constructor(options: AcpEngineOptions) {
    this.#options = options;
    this.id = options.id ?? 'acp';
    this.#store = options.sessionStore ?? memoryStore();
    // Machines (2026-12-19): on another machine the agent is told the folder as that machine names it.
    this.#cwd = options.launcher ? options.launcher.cwd(options.cwd) : path.resolve(options.cwd ?? process.cwd());
    // Validate the launch now (a shim with unsafe characters throws here, not on the first turn).
    if (!options.launcher) spawnSpecFor({ command: options.command, args: options.args ?? [] }, options.platform);
  }

  async detect(): Promise<EngineDetectResult> {
    const proc = this.#ensureProcess().proc;
    const ready = await proc.ready;
    if (ready.ok) return { state: 'ready', ...(proc.init?.version !== undefined && { version: proc.init.version }) };
    if (ready.reason === 'protocol') return { state: 'unsupported_version' };
    return { state: 'not_installed' };
  }

  /** The sign-in methods the agent itself advertised at initialize (ids and names only). */
  async authMethods(): Promise<readonly { readonly id: string; readonly name: string }[]> {
    const proc = this.#ensureProcess().proc;
    const ready = await proc.ready;
    return ready.ok && proc.init ? proc.init.authMethods : [];
  }

  /**
   * Ask the agent to run one of its own auth methods (it opens the vendor's sign-in). Majarra
   * passes only the method id: no token, password or key ever goes through here (AC5).
   */
  async authenticate(methodId: string): Promise<void> {
    const methods = await this.authMethods();
    if (!methods.some((m) => m.id === methodId)) throw new Error('Auth method not advertised by the agent');
    const proc = this.#ensureProcess().proc;
    await proc.peer.request('authenticate', { methodId });
  }

  /**
   * Whether the agent is signed in (owner, 2026-12-19): start it, `initialize`, then open a
   * throwaway session (`session/new`); an auth_required answer means signed out. Never reads a
   * credential file and sends no prompt. `not_installed` when the CLI could not start; `unknown`
   * when it did not answer in time or answered something else. Never throws.
   */
  async probeSignIn(timeoutMs: number): Promise<'signed_in' | 'signed_out' | 'not_installed' | 'unknown'> {
    const within = <T>(p: Promise<T>): Promise<T | 'timeout'> =>
      new Promise((resolve) => {
        const timer = setTimeout(() => resolve('timeout'), timeoutMs);
        timer.unref?.();
        p.then(
          (v) => {
            clearTimeout(timer);
            resolve(v);
          },
          () => {
            clearTimeout(timer);
            resolve('timeout');
          },
        );
      });
    let proc: AgentProcess;
    try {
      proc = this.#ensureProcess().proc;
    } catch {
      return 'not_installed';
    }
    const ready = await within(proc.ready);
    if (ready === 'timeout') return 'unknown';
    if (!ready.ok) return ready.reason === 'spawn' ? 'not_installed' : 'unknown';
    const answer = await within(
      proc.peer.request('session/new', { cwd: this.#cwd, mcpServers: [] }).then(
        (result) => (isRecord(result) && typeof result['sessionId'] === 'string' ? 'signed_in' : 'unknown'),
        (error: unknown) => (error instanceof JsonRpcError && error.code === AUTH_REQUIRED ? 'signed_out' : 'unknown'),
      ),
    );
    return answer === 'timeout' ? 'unknown' : (answer as 'signed_in' | 'signed_out' | 'unknown');
  }

  start(request: EngineRunRequest, signal: AbortSignal): AsyncIterable<EngineEvent> {
    return this.#run(request, signal);
  }

  send(runId: string, input: EngineInput): Promise<void> {
    const parsed = engineInputSchema.safeParse(input);
    if (!parsed.success) return Promise.reject(new EngineInputError('INVALID_INPUT', 'Invalid engine input'));
    const turn = this.#runs.get(runId);
    if (!turn) return Promise.reject(new EngineInputError('UNKNOWN_RUN', 'No live run with that id'));
    const msg = parsed.data;
    if (msg.type !== 'approval_decision') {
      return Promise.reject(new EngineInputError('UNSUPPORTED', 'ACP runs accept approval decisions only'));
    }
    const waiting = turn.waiting;
    if (!waiting || waiting.approvalId !== msg.approvalId) {
      return Promise.reject(new EngineInputError('NOT_WAITING', 'The run is not waiting for that approval'));
    }
    turn.waiting = null;
    waiting.decide(msg.decision);
    return Promise.resolve();
  }

  /** Kill switch / app quit: kill the agent's process tree. Running turns end as cancelled. */
  async closeAll(): Promise<void> {
    const proc = this.#proc;
    if (!proc) return;
    proc.closing = true;
    this.#forget(proc);
    killTree(proc.child);
    await waitForExit(proc.child, KILL_WAIT_MS);
  }

  async forgetThread(threadId: string): Promise<void> {
    await this.#busy.ended(threadId);
    for (const id of threadsOf(threadId, this.#threads.keys())) {
      const session = this.#threads.get(id);
      this.#threads.delete(id);
      session?.proc.sessions.delete(session.sessionId);
      this.#store.delete(id);
    }
  }

  /** Start the agent and open the thread's session ahead of its first turn; never prompts. */
  async prewarm(request: EngineWarmRequest): Promise<boolean> {
    const existing = this.#threads.get(request.threadId);
    if (existing?.turn) return existing.fingerprint === this.#fingerprintOf(request);
    try {
      const proc = this.#ensureProcess().proc;
      if (!(await proc.ready).ok) return false;
      await this.#sessionFor(proc, request);
      return true;
    } catch {
      return false;
    }
  }

  #log(entry: AcpLogEntry): void {
    this.#options.log?.(entry);
  }

  /** The live process, or a new one. */
  #ensureProcess(): { proc: AgentProcess; spawned: boolean } {
    if (this.#proc && !this.#proc.gone) return { proc: this.#proc, spawned: false };
    const proc = this.#spawn();
    this.#proc = proc;
    return { proc, spawned: true };
  }

  #spawn(): AgentProcess {
    const { command, args = [], env, platform, launcher } = this.#options;
    const there = launcher?.launch(command, args, this.#options.cwd);
    const spec = there ? { file: there.command, args: there.args, windowsVerbatimArguments: false } : spawnSpecFor({ command, args }, platform);
    const child = spawn(spec.file, [...spec.args], {
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: false,
      windowsHide: true,
      windowsVerbatimArguments: spec.windowsVerbatimArguments,
      // Own process group on POSIX so a cancel can kill the whole tree; Windows uses taskkill /T.
      detached: process.platform !== 'win32',
      env: { ...engineEnv(this.id), ...env },
      // On another machine the folder is named in the launch; this one may not exist here.
      ...(there === undefined && { cwd: this.#cwd }),
    });
    let resolveReady: (r: ReadyResult) => void = () => undefined;
    const ready = new Promise<ReadyResult>((resolve) => (resolveReady = resolve));
    const peer = new AcpPeer({
      input: child.stdout,
      output: child.stdin,
      onRequest: (method, params) => this.#onAgentRequest(proc, method, params),
      onNotification: (method, params) => this.#onAgentNotification(proc, method, params),
      // The agent's output ended: treat the process as gone even if its exit event comes later.
      onClose: () => {
        if (proc.gone) return;
        killTree(child);
        this.#gone(proc);
      },
      log: (e) => this.#log(e),
    });
    const proc: AgentProcess = { child, peer, ready, init: null, gone: false, closing: false, sessions: new Map() };
    let started = false;
    child.once('spawn', () => (started = true));
    child.on('error', () => {
      if (!started) {
        this.#log({ event: 'spawn_failed' });
        resolveReady({ ok: false, reason: 'spawn' });
        this.#gone(proc);
      }
    });
    child.on('exit', (code) => {
      this.#log({ event: 'agent_exit', code });
      resolveReady({ ok: false, reason: 'init' });
      // Whatever it started dies with it.
      killTree(child);
      // New turns start a fresh process from now on.
      this.#forget(proc);
      // Let the connection read what the agent wrote before it exited (its last chunks and the
      // prompt result): the peer closes at the end of its output, which marks the process gone.
      // A descendant that keeps the output open cannot hold the run: give up after a short wait.
      const drain = setTimeout(() => this.#gone(proc), ACP_EXIT_DRAIN_MS);
      drain.unref();
    });
    child.stdin.on('error', () => undefined);
    // stderr may carry account details; drain it and never surface it.
    child.stderr.resume();

    const initTimer = setTimeout(() => resolveReady({ ok: false, reason: 'init' }), ACP_INIT_TIMEOUT_MS);
    initTimer.unref();
    peer
      .request('initialize', {
        protocolVersion: ACP_PROTOCOL_VERSION,
        clientCapabilities: {
          fs: { readTextFile: this.#options.fs !== undefined, writeTextFile: this.#options.fs !== undefined },
          terminal: false,
        },
        clientInfo: { name: 'majarra', title: 'Majarra', version: '0.0.0' },
      })
      .then(
        (result) => {
          const init = parseInit(result);
          if (init === 'protocol') {
            this.#log({ event: 'protocol_mismatch' });
            resolveReady({ ok: false, reason: 'protocol' });
            proc.closing = true;
            this.#forget(proc);
            killTree(child);
            return;
          }
          proc.init = init;
          resolveReady({ ok: true });
        },
        () => resolveReady({ ok: false, reason: 'init' }),
      )
      .finally(() => clearTimeout(initTimer));
    return proc;
  }

  /** The process is gone: its sessions die with it; their running turns are told. */
  #gone(proc: AgentProcess): void {
    if (proc.gone) return;
    proc.gone = true;
    proc.peer.close();
    this.#forget(proc);
    for (const session of proc.sessions.values()) session.turn?.inbox.push({ kind: 'gone' });
  }

  /** Stop routing new turns to this process. */
  #forget(proc: AgentProcess): void {
    if (this.#proc === proc) this.#proc = null;
    for (const [threadId, session] of this.#threads) if (session.proc === proc) this.#threads.delete(threadId);
  }

  #onAgentNotification(proc: AgentProcess, method: string, params: unknown): void {
    if (method !== 'session/update' || !isRecord(params)) return;
    const sessionId = params['sessionId'];
    const update = params['update'];
    if (typeof sessionId !== 'string' || !isRecord(update)) return;
    const session = proc.sessions.get(sessionId);
    if (!session) return;
    if (update['sessionUpdate'] === 'usage_update') {
      const cost = parseCostUsd(update);
      if (cost !== undefined) session.costUsd = cost;
    }
    if (update['sessionUpdate'] === 'config_option_update') session.models = parseModels(update) ?? session.models;
    session.turn?.inbox.push({ kind: 'update', update });
  }

  #onAgentRequest(proc: AgentProcess, method: string, params: unknown): unknown {
    const session = isRecord(params) && typeof params['sessionId'] === 'string' ? proc.sessions.get(params['sessionId']) : undefined;
    if (method === 'session/request_permission') {
      if (!isRecord(params)) throw new JsonRpcError(INVALID_PARAMS, 'Invalid params');
      const turn = session?.turn;
      // No turn to show it in: the safe answer is "cancelled" (the tool does not run).
      if (!turn) return { outcome: { outcome: 'cancelled' } };
      return new Promise((resolve) => {
        turn.inbox.push({ kind: 'permission', toolCall: params['toolCall'], options: parsePermissionOptions(params['options']), answer: resolve });
      });
    }
    if ((method === 'fs/read_text_file' || method === 'fs/write_text_file') && this.#options.fs) {
      if (!isRecord(params)) throw new JsonRpcError(INVALID_PARAMS, 'Invalid params');
      const turn = session?.turn;
      if (!turn) throw new JsonRpcError(DENIED, DENY_MESSAGE);
      return new Promise((resolve, reject) => {
        turn.inbox.push({ kind: 'fs', op: method === 'fs/read_text_file' ? 'read' : 'write', params, answer: resolve, fail: reject });
      });
    }
    // terminal/* and everything else: not advertised, so not offered.
    this.#log({ event: 'unhandled_method', method: method.slice(0, 64) });
    throw new JsonRpcError(JSON_RPC_METHOD_NOT_FOUND, 'Method not found');
  }

  /** The folder of a session. The one on another machine is that machine's to name. */
  #cwdOf({ cwd }: SessionRequest): string {
    return cwd === undefined || this.#options.launcher ? this.#cwd : cwd;
  }

  #fingerprintOf(request: SessionRequest): string {
    const cwd = this.#cwdOf(request);
    return acpFingerprint(request.instructions, cwd === this.#cwd ? undefined : cwd);
  }

  /** The thread's session on `proc`: reused, loaded (session/load) or new (session/new). */
  async #sessionFor(proc: AgentProcess, request: SessionRequest, fresh = false): Promise<Session> {
    const { threadId, instructions } = request;
    const fingerprint = this.#fingerprintOf(request);
    const existing = this.#threads.get(threadId);
    // P3-Q1: a fresh turn (another engine answered since) keeps only a session that saw nothing yet.
    const stale = fresh && !(existing?.fresh ?? false);
    if (existing && existing.proc === proc && existing.fingerprint === fingerprint && !stale) return existing;
    if (existing) this.#threads.delete(threadId);
    const init = proc.init as InitInfo;
    const useSystemPrompt = instructions !== undefined && init.systemPrompt;
    const common = {
      cwd: this.#cwdOf(request),
      mcpServers: [...(this.#options.mcpServers ?? [])],
      ...(useSystemPrompt && { systemPrompt: { mode: 'append', content: [{ type: 'text', text: instructions }] } }),
    };
    const make = (sessionId: string, fresh: boolean, opened?: unknown): Session => ({
      sessionId,
      threadId,
      fingerprint,
      proc,
      fresh,
      pendingInstructions: fresh && instructions !== undefined && !useSystemPrompt ? instructions : null,
      turn: null,
      costUsd: fresh ? 0 : null,
      lastTokens: null,
      models: parseModels(opened),
      defaultModel: parseModels(opened)?.current ?? null,
    });

    const stored = stale ? undefined : this.#store.get(threadId);
    if (stored && stored.fingerprint === fingerprint && init.loadSession) {
      // Registered before the call: the replayed history has no turn to go to, so it is dropped,
      // while its usage_update still sets the session's cost baseline.
      const session = make(stored.sessionId, false);
      proc.sessions.set(stored.sessionId, session);
      try {
        const loaded = await proc.peer.request('session/load', { sessionId: stored.sessionId, ...common });
        session.models = parseModels(loaded) ?? session.models;
        session.defaultModel = session.models?.current ?? null;
        this.#threads.set(threadId, session);
        return session;
      } catch (error) {
        proc.sessions.delete(stored.sessionId);
        if (error instanceof JsonRpcClosedError) throw error;
        this.#log({ event: 'session_load_failed', code: error instanceof JsonRpcError ? error.code : null });
      }
    }
    const result = await proc.peer.request('session/new', common);
    const sessionId = isRecord(result) && typeof result['sessionId'] === 'string' ? result['sessionId'] : null;
    if (!sessionId) {
      throw new SetupError({ type: 'error', code: 'INVALID_OUTPUT', message: 'ACP agent returned no session id', retryable: false });
    }
    const session = make(sessionId, true, result);
    proc.sessions.set(sessionId, session);
    this.#threads.set(threadId, session);
    this.#store.set(threadId, { sessionId, fingerprint });
    return session;
  }

  /**
   * Put the session on the turn's model, or on the one it opened on when the turn names none.
   * Nothing is prompted on another model than the one asked for, or on one the terms leave out.
   */
  async #chooseModel(s: Session, wanted: string | undefined): Promise<void> {
    const model = wanted ?? s.defaultModel;
    if (model !== null && model !== s.models?.current) {
      if (!s.models?.offered.has(model)) throw notThatModel(NO_MODEL_CHOICE);
      const { configId } = s.models;
      try {
        const answer = await (configId === null
          ? s.proc.peer.request('session/set_model', { sessionId: s.sessionId, modelId: model })
          : s.proc.peer.request('session/set_config_option', { sessionId: s.sessionId, configId, value: model }));
        s.models = parseModels(answer) ?? { ...s.models, current: model };
      } catch (error) {
        if (error instanceof JsonRpcError && error.code !== AUTH_REQUIRED) throw notThatModel(NO_MODEL_CHOICE);
        throw error;
      }
      if (s.models.current !== model) throw notThatModel(NO_MODEL_CHOICE);
    }
    const current = s.models?.current;
    if (current !== undefined && !modelAllowed(this.#options.allowedModels ?? null, current)) {
      throw notThatModel(`This agent is set to ${current.slice(0, 200)}, which its terms do not let Majarra use. Pick another model for it.`);
    }
  }

  async *#run(request: EngineRunRequest, signal: AbortSignal): AsyncGenerator<EngineEvent> {
    const { runId, threadId } = request;
    if (this.#runs.has(runId)) throw new EngineInputError('DUPLICATE_RUN', 'A run with that id is live');
    if (this.#busy.has(threadId)) throw new EngineInputError('BUSY', 'A turn is already running on that thread');
    let seq = 0;
    const stamp = (body: EngineEventBody): EngineEvent => {
      const parsed = parseEngineEvent({ ...body, runId, seq });
      const event: EngineEvent = parsed.ok
        ? parsed.event
        : { type: 'error', code: 'INVALID_OUTPUT', message: 'ACP agent event failed the schema', retryable: false, runId, seq };
      seq += 1;
      return event;
    };
    if (signal.aborted) {
      yield stamp({ type: 'result', status: 'cancelled' });
      return;
    }
    const turn: Turn = { runId, inbox: new Inbox(), waiting: null };
    this.#runs.set(runId, turn);
    this.#busy.add(threadId);
    let session: Session | null = null;
    let promptOpen = false;
    try {
      // 1. The agent process.
      let ensured: { proc: AgentProcess; spawned: boolean };
      try {
        ensured = this.#ensureProcess();
      } catch {
        yield stamp({ type: 'error', code: 'ENGINE_CRASHED', message: 'ACP agent could not be started', retryable: false });
        return;
      }
      const { proc, spawned } = ensured;
      if (spawned) request.onTiming?.('spawn');
      const ready = await raceAbort(proc.ready, signal);
      if (ready.aborted) {
        yield stamp({ type: 'result', status: 'cancelled' });
        return;
      }
      if (!ready.value.ok) {
        const { reason } = ready.value;
        yield stamp({
          type: 'error',
          code: 'ENGINE_CRASHED',
          message:
            reason === 'spawn'
              ? 'ACP agent could not be started'
              : reason === 'protocol'
                ? `ACP agent speaks another protocol version (Majarra speaks ${ACP_PROTOCOL_VERSION})`
                : 'ACP agent exited or did not answer initialize',
          retryable: reason === 'init',
        });
        return;
      }
      if (spawned) request.onTiming?.('init');

      // 2. The thread's session.
      try {
        const got = await raceAbort(this.#sessionFor(proc, request, request.fresh === true), signal);
        if (got.aborted) {
          yield stamp({ type: 'result', status: 'cancelled' });
          return;
        }
        session = got.value;
        const chosen = await raceAbort(this.#chooseModel(session, request.model), signal);
        if (chosen.aborted) {
          yield stamp({ type: 'result', status: 'cancelled' });
          return;
        }
      } catch (error) {
        yield stamp(this.#setupError(error, proc));
        return;
      }
      const s = session;

      // 3. The prompt.
      let content = s.fresh ? firstMessage(request) : request.prompt;
      if (s.pendingInstructions !== null) {
        content = `Instructions for this conversation:\n${s.pendingInstructions}\n\n---\n\n${content}`;
        s.pendingInstructions = null;
      }
      const pictures = request.pictures ?? [];
      const prompt = proc.init?.images
        ? [{ type: 'text', text: content }, ...pictures.map((p) => ({ type: 'image', data: pictureBase64(p), mimeType: p.mimeType }))]
        : [{ type: 'text', text: withoutPictures(content, pictures) }];
      s.fresh = false;
      s.turn = turn;
      const costAtStart = s.costUsd;
      let costReported = false;
      proc.peer.request('session/prompt', { sessionId: s.sessionId, prompt }).then(
        (result) => turn.inbox.push({ kind: 'response', result }),
        (error: unknown) => turn.inbox.push(error instanceof JsonRpcError ? { kind: 'rpc_error', code: error.code } : { kind: 'gone' }),
      );
      promptOpen = true;
      if (proc.gone) turn.inbox.push({ kind: 'gone' });

      const onAbort = (): void => turn.inbox.push({ kind: 'abort' });
      signal.addEventListener('abort', onAbort, { once: true });
      let cancelTimer: NodeJS.Timeout | undefined;
      let cancelling = false;
      const tools = new Map<string, AcpToolInfo>();
      const cwd = this.#cwdOf(request);
      /** What the app was told of each call: its ids there, and the step as it was last shown. */
      const shown = new Map<string, { readonly ids: readonly string[]; readonly step: string }>();
      const finished = new Set<string>();

      /**
       * A tool_call event for a call not yet announced (with what we know of it). When the agent
       * `asks` for it with something else than it first said, that is a step of its own, so the
       * person and the policy judge what will run.
       */
      const announce = (info: AcpToolInfo, asks = false): EngineEventBody | null => {
        const before = shown.get(info.toolCallId);
        const call = { name: toolNameFor(info), input: toolInputFor(info, cwd) };
        const step = JSON.stringify(call);
        if (before !== undefined && (!asks || before.step === step)) return null;
        const toolCallId = before === undefined ? info.toolCallId : `acp-asked-${++this.#asked}`;
        shown.set(info.toolCallId, { ids: [...(before?.ids ?? []), toolCallId], step });
        return { type: 'tool_call', toolCallId, ...call };
      };
      const report = (info: AcpToolInfo): void => {
        if (finished.has(info.toolCallId)) return;
        if (info.status === 'completed' || info.status === 'failed') {
          finished.add(info.toolCallId);
          for (const id of shown.get(info.toolCallId)?.ids ?? [info.toolCallId]) request.onToolResult?.(id, info.status === 'completed' ? 'done' : 'error');
        }
      };
      const usageBody = (result: unknown): EngineEventBody | null => {
        const reported = isRecord(result) ? parsePromptUsage(result['usage']) : null;
        let tokens = reported;
        if (reported && this.#options.promptUsage === 'cumulative') {
          tokens = tokenDelta(reported, s.lastTokens);
          s.lastTokens = reported;
        }
        // Cost only when the agent reported its session total during this turn: never $0 by default.
        const costUsd =
          costReported && s.costUsd !== null && costAtStart !== null ? Math.max(0, s.costUsd - costAtStart) : undefined;
        const model = s.models?.current.slice(0, MAX_MODEL);
        // With no model asked for, the row also says which one answered.
        if (!tokens && costUsd === undefined && (model === undefined || request.model !== undefined)) return null;
        return {
          type: 'usage',
          ...(model !== undefined && { model }),
          // Tokens the agent did not report stay 0 (the schema needs a number).
          inputTokens: tokens?.inputTokens ?? 0,
          outputTokens: tokens?.outputTokens ?? 0,
          ...(tokens?.cacheReadTokens !== undefined && { cacheReadTokens: tokens.cacheReadTokens }),
          ...(tokens?.cacheWriteTokens !== undefined && { cacheWriteTokens: tokens.cacheWriteTokens }),
          ...(costUsd !== undefined && { costUsd }),
        };
      };

      try {
        for (;;) {
          const item = await turn.inbox.next();
          const out: EngineEventBody[] = [];
          switch (item.kind) {
            case 'abort': {
              if (cancelling) break;
              cancelling = true;
              turn.waiting?.cancel();
              turn.waiting = null;
              proc.peer.notify('session/cancel', { sessionId: s.sessionId });
              cancelTimer = setTimeout(() => turn.inbox.push({ kind: 'cancel_timeout' }), CANCEL_WAIT_MS);
              break;
            }
            case 'cancel_timeout': {
              // The agent did not end the turn: kill the tree (every turn on it ends).
              promptOpen = false;
              proc.closing = true;
              this.#forget(proc);
              killTree(proc.child);
              await waitForExit(proc.child, KILL_WAIT_MS);
              yield stamp({ type: 'result', status: 'cancelled' });
              return;
            }
            case 'gone': {
              promptOpen = false;
              yield cancelling || proc.closing
                ? stamp({ type: 'result', status: 'cancelled' })
                : stamp({ type: 'error', code: 'ENGINE_CRASHED', message: `ACP agent exited with code ${String(proc.child.exitCode)} before finishing`, retryable: true });
              return;
            }
            case 'rpc_error': {
              promptOpen = false;
              if (cancelling || item.code === REQUEST_CANCELLED) {
                yield stamp({ type: 'result', status: 'cancelled' });
              } else if (item.code === AUTH_REQUIRED) {
                yield stamp({ type: 'error', code: 'AUTH_REQUIRED', message: 'The ACP agent needs its own sign-in', retryable: false });
              } else {
                // Only the code: the agent's message can quote anything.
                yield stamp({ type: 'error', code: 'UNKNOWN', message: `ACP agent prompt failed (JSON-RPC ${item.code})`, retryable: false });
              }
              return;
            }
            case 'response': {
              promptOpen = false;
              const stop = isRecord(item.result) ? item.result['stopReason'] : undefined;
              const usage = usageBody(item.result);
              if (usage) yield stamp(usage);
              yield stamp({ type: 'result', status: cancelling || stop === 'cancelled' ? 'cancelled' : 'completed' });
              return;
            }
            case 'update': {
              const u = item.update;
              const kind = u['sessionUpdate'];
              if (kind === 'usage_update') {
                if (parseCostUsd(u) !== undefined) costReported = true;
                const reading = parseContext(u);
                if (reading) request.onContext?.(reading);
                break;
              }
              if (cancelling) break;
              if (kind === 'agent_message_chunk') {
                const text = textOfContent(u['content']);
                if (text) for (const part of splitText(text)) out.push({ type: 'text_delta', text: part });
              } else if (kind === 'tool_call' || kind === 'tool_call_update') {
                const parsed = parseToolInfo(u);
                if (!parsed) break;
                const info = mergeToolInfo(tools.get(parsed.toolCallId), parsed);
                tools.set(info.toolCallId, info);
                const known = kind === 'tool_call' || info.title !== undefined || info.kind !== undefined || info.rawInput !== undefined;
                if (known) {
                  const call = announce(info);
                  if (call) out.push(call);
                }
                report(info);
              }
              // agent_thought_chunk, plan, user_message_chunk, modes, commands…: no reply text.
              break;
            }
            case 'permission': {
              const parsed = parseToolInfo(item.toolCall);
              if (cancelling || !parsed) {
                item.answer({ outcome: { outcome: 'cancelled' } });
                break;
              }
              const info = mergeToolInfo(tools.get(parsed.toolCallId), parsed);
              tools.set(info.toolCallId, info);
              const call = announce(info, true);
              if (call) out.push(call);
              const approvalId = `acp-approval-${++this.#approvals}`;
              const options = item.options;
              turn.waiting = {
                approvalId,
                decide: (decision) => {
                  const { outcome, noAllowOnce } = permissionOutcome(options, decision);
                  if (noAllowOnce) this.#log({ event: 'permission_no_allow_once' });
                  item.answer({ outcome });
                },
                cancel: () => item.answer({ outcome: { outcome: 'cancelled' } }),
              };
              out.push({ type: 'approval_request', approvalId, toolCallId: shown.get(info.toolCallId)?.ids.at(-1) ?? info.toolCallId, tool: toolNameFor(info), summary: summaryFor(info), risk: riskFor(info) });
              break;
            }
            case 'fs': {
              const target = item.params['path'];
              const fsApi = this.#options.fs;
              if (cancelling || !fsApi || typeof target !== 'string' || !isAbsoluteAnyOs(target)) {
                item.fail(new JsonRpcError(INVALID_PARAMS, 'An absolute path is required'));
                break;
              }
              const toolCallId = `acp-fs-${++this.#fsCalls}`;
              const read = item.op === 'read';
              const line = typeof item.params['line'] === 'number' ? item.params['line'] : undefined;
              const limit = typeof item.params['limit'] === 'number' ? item.params['limit'] : undefined;
              const content = typeof item.params['content'] === 'string' ? item.params['content'] : '';
              const name = read ? 'read_file' : 'write_file';
              out.push({ type: 'tool_call', toolCallId, name, input: { path: target } });
              const approvalId = `acp-approval-${++this.#approvals}`;
              turn.waiting = {
                approvalId,
                decide: (decision) => {
                  if (decision === 'deny') {
                    item.fail(new JsonRpcError(DENIED, DENY_MESSAGE));
                    return;
                  }
                  const op = read
                    ? fsApi.readTextFile(target, { ...(line !== undefined && { line }), ...(limit !== undefined && { limit }) }).then((c) => ({ content: c }))
                    : fsApi.writeTextFile(target, content).then(() => ({}));
                  op.then(
                    (result) => {
                      request.onToolResult?.(toolCallId, 'done');
                      item.answer(result);
                    },
                    () => {
                      request.onToolResult?.(toolCallId, 'error');
                      item.fail(new JsonRpcError(DENIED, read ? 'File could not be read' : 'File could not be written'));
                    },
                  );
                },
                cancel: () => item.fail(new JsonRpcError(REQUEST_CANCELLED, 'Cancelled')),
              };
              out.push({ type: 'approval_request', approvalId, toolCallId, tool: name, summary: `${read ? 'Read' : 'Write'} ${target}`.slice(0, 4_000), risk: read ? 'low' : 'high' });
              break;
            }
          }
          for (const body of out) {
            const event = stamp(body);
            yield event;
            if (event.type === 'error') return;
          }
        }
      } finally {
        signal.removeEventListener('abort', onAbort);
        clearTimeout(cancelTimer);
      }
    } finally {
      // Left early (consumer stopped, bad event): end the agent's turn so the session stays usable.
      turn.waiting?.cancel();
      turn.waiting = null;
      if (session) {
        if (promptOpen && !session.proc.gone) session.proc.peer.notify('session/cancel', { sessionId: session.sessionId });
        if (session.turn === turn) session.turn = null;
      }
      this.#runs.delete(runId);
      this.#busy.delete(threadId);
    }
  }

  #setupError(error: unknown, proc: AgentProcess): Extract<EngineEventBody, { type: 'error' }> {
    if (error instanceof SetupError) return error.body;
    if (error instanceof JsonRpcError) {
      return error.code === AUTH_REQUIRED
        ? { type: 'error', code: 'AUTH_REQUIRED', message: 'The ACP agent needs its own sign-in', retryable: false }
        : { type: 'error', code: 'UNKNOWN', message: `ACP agent could not open a session (JSON-RPC ${error.code})`, retryable: false };
    }
    return proc.closing
      ? { type: 'error', code: 'ENGINE_CRASHED', message: 'ACP agent was stopped', retryable: true }
      : { type: 'error', code: 'ENGINE_CRASHED', message: 'ACP agent exited before the session opened', retryable: true };
  }
}

