import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import {
  engineInputSchema,
  parseEngineEvent,
  type EngineDetectResult,
  type EngineEvent,
  type EngineEventBody,
  type EngineInput,
  engineEffort,
} from '@majarra/shared';
import { splitText } from '../acp/acp-mapper.js';
import { JsonRpcClosedError, JsonRpcError } from '../acp/json-rpc.js';
import { engineEnv } from '../engine-env.js';
import { killTree, waitForExit } from '../process-tree.js';
import { LiveThreads, threadsOf } from '../live-threads.js';
import { pictureUrl } from '../pictures.js';
import { buildRecoveryPrompt } from '../recovery-prompt.js';
import {
  CANCEL_DEADLINE_MS,
  EngineInputError,
  type EngineAdapter,
  type EngineRunRequest,
  type EngineWarmRequest,
} from '../types.js';
import {
  codexFingerprint,
  commandApprovalTool,
  isRecord,
  mergeRateLimits,
  parseAccount,
  parseTokens,
  permissionsTool,
  requestedPermissions,
  subtractTokens,
  toolCallIdFor,
  toolOfItem,
  toolResultOf,
  turnErrorBody,
  usageBody,
  versionFromUserAgent,
  withAccount,
  type CodexAccountStatus,
  type Tokens,
  planOf,
  type ToolInfo,
} from './codex-mapper.js';
import { MemoryCodexState, type CodexState, type CodexStoredThread } from './codex-state.js';
import { GOAL_OBJECTIVE_MAX, GOAL_STOPPED_STATUSES, METHOD, type AskForApproval, type SandboxMode, type ThreadGoalSetParams } from './protocol.js';
import { CodexRpc, RPC_METHOD_NOT_FOUND, type CodexLogEntry } from './rpc.js';
import type { EngineLauncher } from '../../machines/machine-engines.js';

/** In an AUTH_REQUIRED error's message when the CLI has no account: the UI offers `codex login`. */
export const CODEX_NOT_SIGNED_IN = 'CODEX_NOT_SIGNED_IN';
/** In an ENGINE_CRASHED error's message when the app-server died under a running turn. */
export const CODEX_CRASHED = 'CODEX_CRASHED';
/** Longest wait for the handshake (initialize + account/read). */
export const CODEX_INIT_TIMEOUT_MS = 60_000;

export interface CodexEngineOptions {
  /** Adapter id. Default `codex`. */
  readonly id?: string;
  /** Path to the `codex` executable. Never a .cmd/.bat shim: those need a shell. */
  readonly command: string;
  /** Arguments placed before ours (tests run `node fake-codex-app-server.mjs`). */
  readonly commandPrefixArgs?: readonly string[];
  /** The app-server subcommand. Default `['app-server']` (stdio is its default transport). */
  readonly args?: readonly string[];
  /** Extra environment for the app-server, on top of engineEnv. Never credentials (AC5). */
  readonly env?: Readonly<Record<string, string>>;
  /** Working folder of a Codex thread (`thread/start` cwd) whose turn names none. Default process.cwd(). */
  readonly cwd?: string;
  /** Model for turns that name none. Default: the thread's own model (Codex config). */
  readonly model?: string;
  /** Thread ids and the plan snapshot. Default: in memory, for this engine's lifetime. */
  readonly state?: CodexState;
  readonly log?: (entry: CodexLogEntry) => void;
  /** A goal run (EngineRunRequest.goal) ends when Codex starts no next turn within this. Default 30 s. */
  readonly goalIdleMs?: number;
  /** A goal run ends, and the goal is paused, after this many turns. Default 50. */
  readonly goalMaxTurns?: number;
  /**
   * Machines (2026-12-19): start `codex` on another machine instead of `command`; `cwd` is then
   * this PC's folder and Codex is told the folder as that machine names it.
   */
  readonly launcher?: EngineLauncher;
}

/** Part of CANCEL_DEADLINE_MS spent waiting for the turn to end after turn/interrupt. */
const INTERRUPT_WAIT_MS = 400;
/** Part of CANCEL_DEADLINE_MS spent waiting for a killed tree to exit. */
const KILL_WAIT_MS = CANCEL_DEADLINE_MS - INTERRUPT_WAIT_MS - 150;
const INVALID_PARAMS = -32602;
const CLIENT_VERSION = '0.0.0';
const DEFAULT_APPROVAL: AskForApproval = 'on-request';
const ASK_ALWAYS_APPROVAL: AskForApproval = 'untrusted';
const SANDBOX: SandboxMode = 'workspace-write';
/** A plan turn or a side question: Codex's own sandbox lets commands read and nothing more. */
const READING_SANDBOX: SandboxMode = 'read-only';
/** A goal run ends when Codex starts no next turn within this (EngineRunRequest.goal). */
const GOAL_IDLE_MS = 30_000;
/** A goal run ends, and the goal is paused, after this many of Codex's turns. */
const GOAL_MAX_TURNS = 50;

const isShellShim = (command: string): boolean => /\.(cmd|bat)$/i.test(command);

type ReadyResult = { readonly ok: true } | { readonly ok: false; readonly reason: 'spawn' | 'init' };

type ApprovalKind = 'command' | 'file' | 'permissions';

interface ApprovalRequest {
  readonly kind: ApprovalKind;
  readonly params: Record<string, unknown>;
  readonly answer: (result: unknown) => void;
}

type Item =
  | { readonly kind: 'note'; readonly method: string; readonly params: Record<string, unknown> }
  | { readonly kind: 'approval'; readonly request: ApprovalRequest }
  | { readonly kind: 'decided' }
  | { readonly kind: 'turn_failed'; readonly code: number }
  | { readonly kind: 'gone' }
  | { readonly kind: 'abort' }
  | { readonly kind: 'cancel_timeout' }
  | { readonly kind: 'goal_idle' };

/** A run that works a Codex thread goal: Codex starts its own turns until the goal stops. */
interface GoalRun {
  /** The goal's latest status, from the set answer or `thread/goal/updated`. */
  status: string | null;
  cleared: boolean;
  /** This goal was seen active (set answer, update or a turn): a stop before that is not its own. */
  live: boolean;
  /** Every turn Codex started for this run. */
  readonly turns: Set<string>;
  /** Turns started and not yet seen completed (Codex may start the next before we read the last's end). */
  readonly open: Set<string>;
  turnOpen: boolean;
  turnsDone: number;
  idleTimer: NodeJS.Timeout | undefined;
}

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
  /** Everything still queued (the run is over). */
  drain(): Item[] {
    return this.#items.splice(0);
  }
}

interface Waiting {
  readonly approvalId: string;
  readonly request: ApprovalRequest;
}

/** One Majarra run: one Codex turn. */
interface Run {
  readonly runId: string;
  readonly inbox: Inbox;
  proc: AppServer | null;
  thread: CodexThread | null;
  /** Known from the turn/start answer or turn/started, whichever comes first. */
  turnId: string | null;
  readonly turnIdWaiters: ((id: string | null) => void)[];
  waiting: Waiting | null;
  readonly queued: ApprovalRequest[];
  cancelling: boolean;
  /** Cancel came before the turn id: interrupt as soon as it is known. */
  interruptWanted: boolean;
  /** Thread token total before this turn's first model call, and the latest total in the turn. */
  startTokens: Tokens | null;
  endTokens: Tokens | null;
  readonly onContext: EngineRunRequest['onContext'];
  /** Codex has summed the thread up, and no call since has said how long it is now. */
  compacted: boolean;
  /** The last `error` notification that will not be retried. */
  lastError: unknown;
  ended: boolean;
  /** Set while the run works a Codex goal (several turns), null for one plain turn. */
  goal: GoalRun | null;
}

/** One Codex thread on one app-server process, serving one Majarra thread. */
interface CodexThread {
  readonly codexThreadId: string;
  readonly threadId: string;
  readonly fingerprint: string;
  readonly proc: AppServer;
  /** The model Codex reported for the thread (start/resume answer). */
  readonly model: string | null;
  /** Codex has seen nothing of the Majarra thread yet: the first turn carries our history. */
  fresh: boolean;
  run: Run | null;
  /**
   * What our last `turn/start` on this thread set. Codex keeps those overrides for the turns it
   * starts itself, so a goal runs only when they match this run's (else one plain turn).
   */
  lastTurn: { readonly approval: AskForApproval; readonly model: string | null } | null;
}

/** The one shared `codex app-server` process. */
interface AppServer {
  readonly child: ChildProcess;
  readonly rpc: CodexRpc;
  readonly ready: Promise<ReadyResult>;
  version: string | undefined;
  account: CodexAccountStatus | null;
  rateLimitsRead: boolean;
  gone: boolean;
  /** Why we killed it: `close` (kill switch: runs end cancelled), `restart` (a stuck turn). */
  closeReason: 'close' | 'restart' | null;
  /** codexThreadId → thread. */
  readonly threads: Map<string, CodexThread>;
  /** This app-server refused thread goals once: later goal runs take one plain turn at once. */
  goalsRefused: boolean;
}

/** A new Codex thread's first message: the caller's context block (P2-B4), else quoted history. */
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

const textInput = (text: string): { type: 'text'; text: string; text_elements: unknown[] }[] => [
  { type: 'text', text, text_elements: [] },
];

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

/** A thread could not be set up; becomes the run's error event. */
class SetupError extends Error {
  constructor(readonly body: Extract<EngineEventBody, { type: 'error' }>) {
    super(body.message);
  }
}

/** The answer to an approval request for a decision, or for a cancelled turn. */
function approvalAnswer(request: ApprovalRequest, decision: 'approve' | 'deny' | 'cancel'): unknown {
  if (request.kind === 'permissions') {
    // Granted for this turn only, never the session: Majarra's level judges the next ask again.
    return { permissions: decision === 'approve' ? requestedPermissions(request.params) : {}, scope: 'turn' };
  }
  return { decision: decision === 'approve' ? 'accept' : decision === 'deny' ? 'decline' : 'cancel' };
}

const notSignedIn = (): Extract<EngineEventBody, { type: 'error' }> => ({
  type: 'error',
  code: 'AUTH_REQUIRED',
  message: `${CODEX_NOT_SIGNED_IN}: Codex is not signed in. Run \`codex login\` in a terminal, then try again.`,
  retryable: false,
});

/**
 * Codex engine over the native `codex app-server` (P3-B1, ADR 0004): JSON-RPC on stdio, one
 * object per line, no `"jsonrpc"` field.
 *
 * - One warm app-server process shared by every thread (first turn, prewarm or detect).
 *   Handshake: `initialize` (experimentalApi off), `initialized`, `account/read`.
 * - One Codex thread per Majarra thread (`thread/start`, workspace-write sandbox, on-request
 *   approvals, the role text as developerInstructions); its id goes into CodexState, and after a
 *   restart or crash the next turn calls `thread/resume` (Codex keeps the history: no recovery
 *   block). A failed resume or new role text starts a fresh thread rebuilt from our history.
 * - One `turn/start` per run, with the model and approval policy (`untrusted` for ask-every-tool)
 *   sent on every turn because Codex keeps turn overrides for later turns.
 * - Agent message deltas → text_delta; command, file-change, MCP and web-search items →
 *   tool_call (+ onToolResult); reasoning is dropped.
 * - Approvals (command, file change, permissions) → tool_call + approval_request judged by the
 *   PolicyEngine; approve = `accept` (never `acceptForSession`), permissions granted for the turn.
 * - A user_text sent mid-turn → `turn/steer` (refused while an approval waits). Cancel → `turn/interrupt`, then a tree kill and a
 *   fresh process if the turn does not end within 400 ms.
 * - Usage = the turn's change in the thread's token totals; Codex reports no money, so no costUsd.
 * - Sign-in (AC5) stays in the CLI: Majarra reads only the account type and plan from
 *   `account/read`, never e-mail, user id, tokens or Codex's own files.
 */
export class CodexEngine implements EngineAdapter {
  readonly id: string;
  readonly #options: CodexEngineOptions;
  readonly #state: CodexState;
  readonly #cwd: string;
  #proc: AppServer | null = null;
  /** threadId → its Codex thread on the current process. */
  readonly #threads = new Map<string, CodexThread>();
  readonly #runs = new Map<string, Run>();
  readonly #busy = new LiveThreads();
  #approvals = 0;

  constructor(options: CodexEngineOptions) {
    this.#options = options;
    this.id = options.id ?? 'codex';
    this.#state = options.state ?? new MemoryCodexState();
    const cwd = options.cwd ?? process.cwd();
    this.#cwd = options.launcher
      ? options.launcher.cwd(options.cwd)
      : path.posix.isAbsolute(cwd) || path.win32.isAbsolute(cwd)
        ? cwd
        : path.resolve(cwd);
  }

  async detect(): Promise<EngineDetectResult> {
    if (isShellShim(this.#options.command)) return { state: 'not_installed' };
    const proc = this.#ensureProcess().proc;
    const ready = await proc.ready;
    if (!ready.ok) return { state: 'not_installed' };
    let account = proc.account;
    if (!account?.signedIn) {
      // The user may have run `codex login` since the handshake.
      account = await this.#readAccount(proc).catch(() => account);
    }
    const version = proc.version;
    return { state: account?.signedIn ? 'ready' : 'signed_out', ...(version !== undefined && { version }) };
  }

  start(request: EngineRunRequest, signal: AbortSignal): AsyncIterable<EngineEvent> {
    return this.#run(request, signal);
  }

  async send(runId: string, input: EngineInput): Promise<void> {
    const parsed = engineInputSchema.safeParse(input);
    if (!parsed.success) throw new EngineInputError('INVALID_INPUT', 'Invalid engine input');
    const run = this.#runs.get(runId);
    if (!run) throw new EngineInputError('UNKNOWN_RUN', 'No live run with that id');
    const msg = parsed.data;
    if (msg.type === 'approval_decision') {
      const waiting = run.waiting;
      if (!waiting || waiting.approvalId !== msg.approvalId) {
        throw new EngineInputError('NOT_WAITING', 'The run is not waiting for that approval');
      }
      run.waiting = null;
      waiting.request.answer(approvalAnswer(waiting.request, msg.decision));
      run.inbox.push({ kind: 'decided' });
      return;
    }
    // A follow-up message while the turn runs: steer it. Never while an approval waits (P7-B1):
    // only the person's decision answers it.
    if (run.cancelling || run.ended) throw new EngineInputError('NOT_WAITING', 'The turn is no longer running');
    if (run.waiting) throw new EngineInputError('AWAITING_APPROVAL', 'The turn waits on an approval');
    const turnId = await this.#turnIdOf(run);
    const { proc, thread } = run;
    if (turnId === null || !proc || !thread || run.cancelling || run.ended) {
      throw new EngineInputError('NOT_WAITING', 'The turn is no longer running');
    }
    try {
      await proc.rpc.request(METHOD.turnSteer, { threadId: thread.codexThreadId, input: textInput(msg.text), expectedTurnId: turnId });
    } catch {
      throw new EngineInputError('NOT_WAITING', 'The turn is no longer running');
    }
  }

  /** Kill switch / app quit: kill the app-server's process tree. Running turns end as cancelled. */
  async closeAll(): Promise<void> {
    const proc = this.#proc;
    if (!proc) return;
    this.#kill(proc, 'close');
    await waitForExit(proc.child, KILL_WAIT_MS);
  }

  /**
   * Start the shared app-server and read the account and rate limits ahead of the first turn.
   * Starts no thread (that costs nothing either, but a thread needs the turn's history to be
   * rebuilt from). True once a signed-in app-server is up.
   */
  async prewarm(request: EngineWarmRequest): Promise<boolean> {
    void request;
    if (isShellShim(this.#options.command)) return false;
    try {
      const proc = this.#ensureProcess().proc;
      if (!(await proc.ready).ok || !proc.account?.signedIn) return false;
      if (!proc.rateLimitsRead) {
        proc.rateLimitsRead = true;
        try {
          const result = await proc.rpc.request(METHOD.rateLimitsRead, {});
          this.#mergeRateLimits(isRecord(result) ? result['rateLimits'] : undefined);
        } catch {
          // Rate limits are display only.
        }
      }
      return !proc.gone;
    } catch {
      return false;
    }
  }

  #log(entry: CodexLogEntry): void {
    this.#options.log?.(entry);
  }

  #ensureProcess(): { proc: AppServer; spawned: boolean } {
    if (this.#proc && !this.#proc.gone) return { proc: this.#proc, spawned: false };
    const proc = this.#spawn();
    this.#proc = proc;
    return { proc, spawned: true };
  }

  #spawn(): AppServer {
    const { command, commandPrefixArgs = [], args = ['app-server'], env, launcher } = this.#options;
    const spec = launcher ? launcher.launch('codex', args, this.#options.cwd) : { command, args: [...commandPrefixArgs, ...args] };
    const child = spawn(spec.command, [...spec.args], {
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: false,
      windowsHide: true,
      // Own process group on POSIX so a cancel can kill the whole tree; Windows uses taskkill /T.
      detached: process.platform !== 'win32',
      env: { ...engineEnv('codex'), ...env },
    });
    let resolveReady: (r: ReadyResult) => void = () => undefined;
    const ready = new Promise<ReadyResult>((resolve) => (resolveReady = resolve));
    const rpc = new CodexRpc({
      input: child.stdout,
      output: child.stdin,
      onRequest: (method, params) => this.#onServerRequest(proc, method, params),
      onNotification: (method, params) => this.#onNotification(proc, method, params),
      log: (e) => this.#log(e),
    });
    const proc: AppServer = {
      child,
      rpc,
      ready,
      version: undefined,
      account: null,
      rateLimitsRead: false,
      gone: false,
      closeReason: null,
      threads: new Map(),
      goalsRefused: false,
    };
    let started = false;
    child.once('spawn', () => (started = true));
    child.on('error', () => {
      if (!started) {
        this.#log({ kind: 'spawn_failed' });
        resolveReady({ ok: false, reason: 'spawn' });
        this.#gone(proc);
      }
    });
    child.on('exit', (code) => {
      this.#log({ kind: 'codex_exit', code });
      resolveReady({ ok: false, reason: 'init' });
      // Whatever it started (shell commands, MCP servers) dies with it.
      killTree(child);
      this.#gone(proc);
    });
    child.stdin.on('error', () => undefined);
    // stderr may carry account details or file contents: drain it and never surface it.
    child.stderr.resume();

    const initTimer = setTimeout(() => {
      resolveReady({ ok: false, reason: 'init' });
      if (!proc.gone && proc.account === null) this.#kill(proc, 'restart');
    }, CODEX_INIT_TIMEOUT_MS);
    initTimer.unref();
    rpc
      .request(METHOD.initialize, {
        clientInfo: { name: 'majarra', title: 'Majarra', version: CLIENT_VERSION },
        capabilities: { experimentalApi: false, requestAttestation: false },
      })
      .then(async (result) => {
        proc.version = versionFromUserAgent(result);
        rpc.notify(METHOD.initialized);
        await this.#readAccount(proc);
        resolveReady({ ok: true });
      })
      .catch(() => {
        this.#log({ kind: 'handshake_failed' });
        resolveReady({ ok: false, reason: 'init' });
      })
      .finally(() => clearTimeout(initTimer));
    return proc;
  }

  /** `account/read`: keeps only signed-in, account type and plan type. */
  async #readAccount(proc: AppServer): Promise<CodexAccountStatus> {
    const account = parseAccount(await proc.rpc.request(METHOD.accountRead, {}));
    proc.account = account;
    this.#state.setPlan(withAccount(this.#state.plan(), account, Date.now()));
    return account;
  }

  #mergeRateLimits(snapshot: unknown): void {
    const merged = mergeRateLimits(this.#state.plan(), snapshot, Date.now());
    if (merged) this.#state.setPlan(merged);
  }

  /** Kill the tree on purpose; its exit then ends every run on it. */
  #kill(proc: AppServer, reason: 'close' | 'restart'): void {
    proc.closeReason ??= reason;
    this.#forget(proc);
    killTree(proc.child);
  }

  /** The process is gone: its threads die with it; their running turns are told. */
  #gone(proc: AppServer): void {
    if (proc.gone) return;
    proc.gone = true;
    proc.rpc.close();
    this.#forget(proc);
    for (const thread of proc.threads.values()) thread.run?.inbox.push({ kind: 'gone' });
  }

  /** Stop routing new turns to this process. */
  #forget(proc: AppServer): void {
    if (this.#proc === proc) this.#proc = null;
    for (const [threadId, thread] of this.#threads) if (thread.proc === proc) this.#threads.delete(threadId);
  }

  #setTurnId(run: Run, turnId: string): void {
    if (run.turnId !== null) return;
    run.turnId = turnId;
    for (const resolve of run.turnIdWaiters.splice(0)) resolve(turnId);
    if (run.interruptWanted) this.#interrupt(run);
  }

  #turnIdOf(run: Run): Promise<string | null> {
    if (run.turnId !== null) return Promise.resolve(run.turnId);
    if (run.ended) return Promise.resolve(null);
    return new Promise((resolve) => run.turnIdWaiters.push(resolve));
  }

  #interrupt(run: Run): void {
    const { proc, thread, turnId } = run;
    if (!proc || !thread || proc.gone) return;
    if (turnId === null) {
      run.interruptWanted = true;
      return;
    }
    run.interruptWanted = false;
    proc.rpc.request(METHOD.turnInterrupt, { threadId: thread.codexThreadId, turnId }).catch(() => undefined);
  }

  /** Codex started a turn for the goal: it is the run's current turn now. */
  #goalTurnStarted(run: Run, goal: GoalRun, turnId: string): void {
    goal.turns.add(turnId);
    goal.open.add(turnId);
    goal.turnOpen = true;
    goal.live = true;
    clearTimeout(goal.idleTimer);
    goal.idleTimer = undefined;
    run.turnId = turnId;
    for (const resolve of run.turnIdWaiters.splice(0)) resolve(turnId);
    if (run.interruptWanted || run.cancelling) this.#interrupt(run);
  }

  /** Stop Codex from starting more turns on the goal. Best effort: the run ends either way. */
  #pauseGoal(run: Run): void {
    const { proc, thread, goal } = run;
    if (!proc || !thread || !goal || proc.gone || goal.cleared) return;
    if (goal.status !== null && goal.status !== 'active') return;
    goal.status = 'paused';
    const params: ThreadGoalSetParams = { threadId: thread.codexThreadId, status: 'paused', origin: 'user' };
    proc.rpc.request(METHOD.threadGoalSet, params).catch(() => undefined);
  }

  /** Replace the thread's goal with ours and start it. False: this app-server does not do goals. */
  async #startGoal(proc: AppServer, thread: CodexThread, run: Run, objective: string): Promise<boolean> {
    try {
      await proc.rpc.request(METHOD.threadGoalClear, { threadId: thread.codexThreadId, origin: 'user' });
      const params: ThreadGoalSetParams = { threadId: thread.codexThreadId, objective, status: 'active', origin: 'user' };
      const result = await proc.rpc.request(METHOD.threadGoalSet, params);
      const goal = isRecord(result) && isRecord(result['goal']) ? result['goal'] : null;
      if (run.goal && goal && typeof goal['status'] === 'string') {
        run.goal.status = goal['status'];
        if (goal['status'] === 'active') run.goal.live = true;
      }
      return true;
    } catch (error) {
      if (!(error instanceof JsonRpcError)) throw error;
      // Not offered here (an older CLI, or behind experimentalApi): plain turns from now on.
      proc.goalsRefused = true;
      this.#log({ kind: 'goal_refused', code: error.code });
      return false;
    }
  }

  #onNotification(proc: AppServer, method: string, params: unknown): void {
    if (method === METHOD.rateLimitsUpdated) {
      if (isRecord(params)) this.#mergeRateLimits(params['rateLimits']);
      return;
    }
    if (method === METHOD.accountUpdated) {
      if (!isRecord(params)) return;
      const signedIn = params['authMode'] !== null && params['authMode'] !== undefined;
      const planType = typeof params['planType'] === 'string' ? params['planType'] : null;
      const account: CodexAccountStatus = signedIn
        ? { signedIn, accountType: proc.account?.accountType ?? null, planType: planType ?? proc.account?.planType ?? null }
        : { signedIn, accountType: null, planType: null };
      proc.account = account;
      this.#state.setPlan(withAccount(this.#state.plan(), account, Date.now()));
      return;
    }
    if (!isRecord(params) || typeof params['threadId'] !== 'string') return;
    const run = proc.threads.get(params['threadId'])?.run;
    if (!run) return;
    if (method === METHOD.turnStarted) {
      const turn = params['turn'];
      if (!isRecord(turn) || typeof turn['id'] !== 'string') return;
      if (run.goal) this.#goalTurnStarted(run, run.goal, turn['id']);
      else this.#setTurnId(run, turn['id']);
      return;
    }
    if (method === METHOD.tokenUsageUpdated) {
      // Only this turn's model calls: a resumed thread replays its old total under an old turn id.
      const turnId = params['turnId'];
      if (run.goal ? typeof turnId !== 'string' || !run.goal.turns.has(turnId) : run.turnId === null || turnId !== run.turnId) return;
      const usage = isRecord(params['tokenUsage']) ? params['tokenUsage'] : {};
      const total = parseTokens(usage['total']);
      const last = parseTokens(usage['last']);
      if (!total) return;
      // The total before this turn's first model call is that call's total minus its own usage.
      run.startTokens ??= last ? subtractTokens(total, last) : total;
      run.endTokens = total;
      if (last && last.totalTokens > 0) {
        const window = usage['modelContextWindow'];
        run.onContext?.({
          usedTokens: last.totalTokens,
          windowTokens: typeof window === 'number' && window > 0 ? window : null,
          ...(run.compacted && { compacted: true as const }),
        });
        run.compacted = false;
      }
      return;
    }
    if (method === METHOD.itemCompleted && isRecord(params['item']) && params['item']['type'] === 'contextCompaction') {
      run.compacted = true;
      return;
    }
    run.inbox.push({ kind: 'note', method, params });
  }

  #onServerRequest(proc: AppServer, method: string, params: unknown): unknown {
    const kind: ApprovalKind | null =
      method === METHOD.commandApproval ? 'command' : method === METHOD.fileChangeApproval ? 'file' : method === METHOD.permissionsApproval ? 'permissions' : null;
    if (kind === null) {
      // Elicitations, dynamic tools, auth-token refresh…: not offered.
      this.#log({ kind: 'unhandled_method', method: method.slice(0, 64) });
      throw new JsonRpcError(RPC_METHOD_NOT_FOUND, 'Method not found');
    }
    if (!isRecord(params)) throw new JsonRpcError(INVALID_PARAMS, 'Invalid params');
    const threadId = params['threadId'];
    const run = typeof threadId === 'string' ? proc.threads.get(threadId)?.run : undefined;
    return new Promise((resolve) => {
      const request: ApprovalRequest = { kind, params, answer: resolve };
      // No run to show it in, or the run is being cancelled: the safe answer is "cancel".
      if (!run || run.cancelling || run.ended) resolve(approvalAnswer(request, 'cancel'));
      else run.inbox.push({ kind: 'approval', request });
    });
  }

  async forgetThread(threadId: string): Promise<void> {
    await this.#busy.ended(threadId);
    for (const id of threadsOf(threadId, this.#threads.keys())) {
      const thread = this.#threads.get(id);
      this.#threads.delete(id);
      thread?.proc.threads.delete(thread.codexThreadId);
      this.#state.deleteThread(id);
    }
  }

  /** The Majarra thread's Codex thread on `proc`: reused, resumed (thread/resume) or new. */
  async #threadFor(proc: AppServer, request: EngineRunRequest): Promise<CodexThread> {
    const { threadId, instructions, access } = request;
    // The folder on another machine is that machine's to name.
    const cwd = this.#options.launcher ? this.#cwd : (request.cwd ?? this.#cwd);
    const fingerprint = codexFingerprint(instructions, access, cwd === this.#cwd ? undefined : cwd);
    const existing = this.#threads.get(threadId);
    // P3-Q1: a fresh turn (another engine answered since) keeps only a thread that saw nothing yet.
    const stale = request.fresh === true && !(existing?.fresh ?? false);
    if (existing && existing.proc === proc && existing.fingerprint === fingerprint && !stale) return existing;
    if (existing) {
      this.#threads.delete(threadId);
      existing.proc.threads.delete(existing.codexThreadId);
    }
    const common = {
      cwd,
      approvalPolicy: DEFAULT_APPROVAL,
      sandbox: access === undefined ? SANDBOX : READING_SANDBOX,
      developerInstructions: instructions ?? null,
    };
    const make = (codexThreadId: string, result: unknown, fresh: boolean): CodexThread => {
      const model = isRecord(result) && typeof result['model'] === 'string' ? result['model'] : null;
      const thread: CodexThread = { codexThreadId, threadId, fingerprint, proc, model, fresh, run: null, lastTurn: null };
      proc.threads.set(codexThreadId, thread);
      this.#threads.set(threadId, thread);
      return thread;
    };

    if (stale) this.#state.deleteThread(threadId);
    const stored = stale ? undefined : this.#stored(threadId);
    if (stored && (stored.fingerprint === undefined || stored.fingerprint === fingerprint)) {
      try {
        const result = await proc.rpc.request(METHOD.threadResume, { threadId: stored.codexThreadId, ...common, excludeTurns: true });
        return make(stored.codexThreadId, result, false);
      } catch (error) {
        if (!(error instanceof JsonRpcError)) throw error;
        // Gone from Codex's store (deleted, other machine): rebuild from our own history.
        this.#log({ kind: 'thread_resume_failed', code: error.code });
        this.#state.deleteThread(threadId);
      }
    }
    const result = await proc.rpc.request(METHOD.threadStart, { ...common, ephemeral: access === 'none' });
    const thread = isRecord(result) && isRecord(result['thread']) ? result['thread'] : null;
    const id = thread && typeof thread['id'] === 'string' && thread['id'].length > 0 ? thread['id'] : null;
    if (id === null) {
      throw new SetupError({ type: 'error', code: 'INVALID_OUTPUT', message: 'Codex returned no thread id', retryable: false });
    }
    // A side question is asked once: nothing of it is kept, by Codex or by us.
    if (access !== 'none') this.#state.setThread(threadId, id, fingerprint);
    return make(id, result, true);
  }

  #stored(threadId: string): CodexStoredThread | undefined {
    if (this.#state.getStoredThread) return this.#state.getStoredThread(threadId);
    const codexThreadId = this.#state.getThread(threadId);
    return codexThreadId === undefined ? undefined : { codexThreadId };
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
        : { type: 'error', code: 'INVALID_OUTPUT', message: 'Codex event failed the schema', retryable: false, runId, seq };
      seq += 1;
      return event;
    };
    if (signal.aborted) {
      yield stamp({ type: 'result', status: 'cancelled' });
      return;
    }
    if (isShellShim(this.#options.command)) {
      yield stamp({
        type: 'error',
        code: 'ENGINE_CRASHED',
        message: 'A .cmd/.bat shim needs a shell; point Majarra at the codex executable itself',
        retryable: false,
      });
      return;
    }
    const run: Run = {
      runId,
      inbox: new Inbox(),
      proc: null,
      thread: null,
      turnId: null,
      turnIdWaiters: [],
      waiting: null,
      queued: [],
      cancelling: false,
      interruptWanted: false,
      startTokens: null,
      endTokens: null,
      onContext: request.onContext,
      compacted: false,
      lastError: null,
      ended: false,
      goal: null,
    };
    this.#runs.set(runId, run);
    this.#busy.add(threadId);
    let turnOpen = false;
    try {
      // 1. The app-server.
      let ensured: { proc: AppServer; spawned: boolean };
      try {
        ensured = this.#ensureProcess();
      } catch {
        yield stamp({ type: 'error', code: 'ENGINE_CRASHED', message: 'Codex CLI could not be started', retryable: false });
        return;
      }
      const { proc, spawned } = ensured;
      run.proc = proc;
      if (spawned) request.onTiming?.('spawn');
      const ready = await raceAbort(proc.ready, signal);
      if (ready.aborted) {
        yield stamp({ type: 'result', status: 'cancelled' });
        return;
      }
      if (!ready.value.ok) {
        yield stamp(
          ready.value.reason === 'spawn'
            ? { type: 'error', code: 'ENGINE_CRASHED', message: 'Codex CLI could not be started', retryable: false }
            : { type: 'error', code: 'ENGINE_CRASHED', message: `${CODEX_CRASHED}: Codex app-server exited or did not finish its handshake`, retryable: true },
        );
        return;
      }
      if (spawned) request.onTiming?.('init');

      // 2. Sign-in, read from the CLI's own account status.
      if (!proc.account?.signedIn) {
        try {
          const read = await raceAbort(this.#readAccount(proc), signal);
          if (read.aborted) {
            yield stamp({ type: 'result', status: 'cancelled' });
            return;
          }
        } catch {
          // Treated as signed out below (or a crash, which the thread step reports).
        }
        if (!proc.account?.signedIn && !proc.gone) {
          yield stamp(notSignedIn());
          return;
        }
      }

      // 3. The thread.
      let thread: CodexThread;
      try {
        const got = await raceAbort(this.#threadFor(proc, request), signal);
        if (got.aborted) {
          yield stamp({ type: 'result', status: 'cancelled' });
          return;
        }
        thread = got.value;
      } catch (error) {
        yield stamp(this.#setupError(error, proc));
        return;
      }

      // 4. The turn.
      const content = thread.fresh ? firstMessage(request) : request.prompt;
      thread.fresh = false;
      thread.run = run;
      run.thread = thread;
      const model = request.model ?? this.#options.model ?? thread.model;
      const approval = request.askEveryTool === true ? ASK_ALWAYS_APPROVAL : DEFAULT_APPROVAL;
      const effort = engineEffort('codex', request.effort);
      // A goal (P11-B1): Codex takes its own turns with the overrides of our last turn/start, so
      // only on a thread that already ran a turn with this run's approval policy and model. A goal
      // carries words only, so one with a picture runs as a plain turn.
      const pictures = request.pictures ?? [];
      const objective = request.goal?.objective.trim() ?? '';
      const goalFits =
        objective.length > 0 &&
        objective.length <= GOAL_OBJECTIVE_MAX &&
        content === request.prompt &&
        pictures.length === 0 &&
        !proc.goalsRefused &&
        thread.lastTurn !== null &&
        thread.lastTurn.approval === approval &&
        thread.lastTurn.model === model;
      let goalStarted = false;
      if (goalFits) {
        run.goal = { status: null, cleared: false, live: false, turns: new Set(), open: new Set(), turnOpen: false, turnsDone: 0, idleTimer: undefined };
        let started;
        try {
          started = await raceAbort(this.#startGoal(proc, thread, run, objective), signal);
        } catch {
          // The app-server went away mid-request.
          run.goal = null;
          started = { aborted: false as const, value: false };
          run.inbox.push({ kind: 'gone' });
        }
        if (started.aborted) {
          yield stamp({ type: 'result', status: 'cancelled' });
          return;
        }
        goalStarted = started.value;
        if (!goalStarted) run.goal = null;
      }
      if (!goalStarted && !proc.gone) {
        thread.lastTurn = { approval, model };
        proc.rpc
          .request(METHOD.turnStart, {
            threadId: thread.codexThreadId,
            input: [...textInput(content), ...pictures.map((p) => ({ type: 'image', url: pictureUrl(p) }))],
            approvalPolicy: approval,
            ...(model !== null && { model }),
            // Model teams: Codex's reasoning effort for this turn (shared ENGINE_EFFORT.codex).
            ...(effort !== null && { effort }),
          })
          .then(
            (result) => {
              const turn = isRecord(result) ? result['turn'] : undefined;
              if (isRecord(turn) && typeof turn['id'] === 'string') this.#setTurnId(run, turn['id']);
            },
            (error: unknown) => run.inbox.push(error instanceof JsonRpcError ? { kind: 'turn_failed', code: error.code } : { kind: 'gone' }),
          );
        turnOpen = true;
      }
      if (proc.gone) run.inbox.push({ kind: 'gone' });
      const goal = run.goal;
      const goalIdleMs = this.#options.goalIdleMs ?? GOAL_IDLE_MS;
      const goalMaxTurns = this.#options.goalMaxTurns ?? GOAL_MAX_TURNS;
      /** The goal stopped and no turn of it is running: the run is over. */
      const goalOver = (g: GoalRun): boolean => !g.turnOpen && g.live && (g.cleared || (g.status !== null && GOAL_STOPPED_STATUSES.has(g.status)));
      const usageSoFar = (): EngineEventBody[] =>
        run.startTokens && run.endTokens ? [usageBody(subtractTokens(run.endTokens, run.startTokens), model)] : [];
      /** How a goal run that stopped cleanly ends: Codex's own usage limit reads as one. */
      const goalEnd = (g: GoalRun): EngineEventBody =>
        g.status === 'usageLimited'
          ? { type: 'error', code: 'RATE_LIMITED', message: 'Codex stopped the goal: the usage limit was reached', retryable: true }
          : { type: 'result', status: 'completed' };

      const onAbort = (): void => run.inbox.push({ kind: 'abort' });
      signal.addEventListener('abort', onAbort, { once: true });
      let cancelTimer: NodeJS.Timeout | undefined;
      const tools = new Map<string, ToolInfo>();
      const announced = new Set<string>();
      const reported = new Set<string>();
      const withDeltas = new Set<string>();
      let lastTextItem: string | null = null;
      let wroteText = false;
      let plans = 0;

      const announce = (tool: ToolInfo, out: EngineEventBody[]): void => {
        if (!tools.has(tool.toolCallId)) tools.set(tool.toolCallId, tool);
        if (announced.has(tool.toolCallId)) return;
        announced.add(tool.toolCallId);
        out.push({ type: 'tool_call', toolCallId: tool.toolCallId, name: tool.name, input: tool.input });
      };
      const text = (itemId: string, delta: string, out: EngineEventBody[]): void => {
        if (delta.length === 0) return;
        // Two agent messages in one turn read as two paragraphs.
        const sep = wroteText && lastTextItem !== itemId ? '\n\n' : '';
        lastTextItem = itemId;
        wroteText = true;
        for (const part of splitText(sep + delta)) out.push({ type: 'text_delta', text: part });
      };
      /** Show one approval: its tool (if not announced yet), then the ask. */
      const present = (req: ApprovalRequest, out: EngineEventBody[]): void => {
        const p = req.params;
        const itemId = toolCallIdFor(typeof p['itemId'] === 'string' ? p['itemId'] : 'unknown');
        let tool: ToolInfo;
        if (req.kind === 'permissions') {
          tool = permissionsTool(p);
        } else if (req.kind === 'command') {
          const fromAsk = commandApprovalTool(p);
          const known = tools.get(itemId);
          tool = known ? { ...known, summary: typeof p['command'] === 'string' ? fromAsk.summary : known.summary } : fromAsk;
        } else {
          const reason = typeof p['reason'] === 'string' ? p['reason'] : null;
          const known = tools.get(itemId) ?? { toolCallId: itemId, name: 'edit_file', input: { changes: [] }, summary: 'Edit files', risk: 'high' as const };
          tool = reason ? { ...known, summary: `${known.summary} (${reason})`.slice(0, 4_000) } : known;
        }
        announce(tool, out);
        const approvalId = `codex-approval-${++this.#approvals}`;
        run.waiting = { approvalId, request: req };
        out.push({ type: 'approval_request', approvalId, toolCallId: tool.toolCallId, tool: tool.name, summary: tool.summary, risk: tool.risk });
      };
      const cancelApprovals = (): void => {
        run.waiting?.request.answer(approvalAnswer(run.waiting.request, 'cancel'));
        run.waiting = null;
        for (const req of run.queued.splice(0)) req.answer(approvalAnswer(req, 'cancel'));
      };

      try {
        for (;;) {
          const item = await run.inbox.next();
          const out: EngineEventBody[] = [];
          switch (item.kind) {
            case 'abort': {
              if (run.cancelling) break;
              run.cancelling = true;
              cancelApprovals();
              if (goal) {
                this.#pauseGoal(run);
                if (!goal.turnOpen) {
                  // Between two of Codex's turns: nothing is running to interrupt.
                  for (const body of usageSoFar()) yield stamp(body);
                  yield stamp({ type: 'result', status: 'cancelled' });
                  return;
                }
              }
              this.#interrupt(run);
              cancelTimer = setTimeout(() => run.inbox.push({ kind: 'cancel_timeout' }), INTERRUPT_WAIT_MS);
              break;
            }
            case 'cancel_timeout': {
              // The turn ignored the interrupt: kill the tree (every turn on it ends).
              turnOpen = false;
              this.#log({ kind: 'cancel_kill' });
              this.#kill(proc, 'restart');
              await waitForExit(proc.child, KILL_WAIT_MS);
              yield stamp({ type: 'result', status: 'cancelled' });
              return;
            }
            case 'gone': {
              turnOpen = false;
              if (run.cancelling || proc.closeReason === 'close') {
                yield stamp({ type: 'result', status: 'cancelled' });
              } else if (proc.closeReason === 'restart') {
                yield stamp({ type: 'error', code: 'ENGINE_CRASHED', message: 'Codex app-server was restarted to stop a stuck turn', retryable: true });
              } else {
                const code = proc.child.exitCode;
                yield stamp({
                  type: 'error',
                  code: 'ENGINE_CRASHED',
                  message: `${CODEX_CRASHED}: Codex app-server exited${code !== null ? ` with code ${code}` : ''} before the turn finished`,
                  retryable: true,
                });
              }
              return;
            }
            case 'turn_failed': {
              turnOpen = false;
              yield run.cancelling
                ? stamp({ type: 'result', status: 'cancelled' })
                : stamp({ type: 'error', code: 'UNKNOWN', message: `Codex could not start the turn (JSON-RPC ${item.code})`, retryable: false });
              return;
            }
            case 'goal_idle': {
              if (!goal || goal.turnOpen) break;
              // The goal is still active but Codex started no next turn: end here, paused.
              this.#pauseGoal(run);
              for (const body of usageSoFar()) yield stamp(body);
              yield stamp(goalEnd(goal));
              return;
            }
            case 'decided': {
              if (run.waiting === null && !run.cancelling) {
                const next = run.queued.shift();
                if (next) present(next, out);
              }
              break;
            }
            case 'approval': {
              if (run.cancelling) item.request.answer(approvalAnswer(item.request, 'cancel'));
              else if (run.waiting) run.queued.push(item.request);
              else present(item.request, out);
              break;
            }
            case 'note': {
              const { method, params } = item;
              if (goal && method === METHOD.turnCompleted) {
                const turn = isRecord(params['turn']) ? params['turn'] : {};
                if (typeof turn['id'] !== 'string' || !goal.turns.has(turn['id'])) break;
                goal.open.delete(turn['id']);
                goal.turnOpen = goal.open.size > 0;
                goal.turnsDone += 1;
                const status = turn['status'];
                const stop = run.cancelling || status === 'interrupted' || status === 'failed' || goalOver(goal) || goal.turnsDone >= goalMaxTurns;
                if (!stop) {
                  // Codex starts the next turn itself while the goal is active.
                  goal.idleTimer = setTimeout(() => run.inbox.push({ kind: 'goal_idle' }), goalIdleMs);
                  break;
                }
                for (const body of usageSoFar()) yield stamp(body);
                if (run.cancelling || status === 'interrupted') {
                  this.#pauseGoal(run);
                  yield stamp({ type: 'result', status: 'cancelled' });
                } else if (status === 'failed') {
                  this.#pauseGoal(run);
                  yield stamp(turnErrorBody(turn['error'] ?? run.lastError));
                } else if (goalOver(goal)) {
                  yield stamp(goalEnd(goal));
                } else {
                  // Turn cap: stop Codex here; the job checks what is done so far.
                  this.#pauseGoal(run);
                  yield stamp({ type: 'result', status: 'completed' });
                }
                return;
              }
              if (goal && (method === METHOD.threadGoalUpdated || method === METHOD.threadGoalCleared)) {
                if (method === METHOD.threadGoalCleared) {
                  // Our own clear before the set also notifies: only a clear after a turn counts.
                  if (goal.turnsDone > 0) goal.cleared = true;
                } else {
                  const g = isRecord(params['goal']) ? params['goal'] : {};
                  if (typeof g['status'] === 'string') {
                    goal.status = g['status'];
                    if (g['status'] === 'active') {
                      goal.live = true;
                      goal.cleared = false;
                    }
                  }
                }
                if (goalOver(goal)) {
                  clearTimeout(goal.idleTimer);
                  for (const body of usageSoFar()) yield stamp(body);
                  yield stamp(goalEnd(goal));
                  return;
                }
                break;
              }
              if (method === METHOD.turnCompleted) {
                const turn = isRecord(params['turn']) ? params['turn'] : {};
                if (run.turnId !== null && turn['id'] !== run.turnId) break;
                turnOpen = false;
                if (run.startTokens && run.endTokens) yield stamp(usageBody(subtractTokens(run.endTokens, run.startTokens), model));
                const status = turn['status'];
                if (run.cancelling || status === 'interrupted') {
                  yield stamp({ type: 'result', status: 'cancelled' });
                } else if (status === 'failed') {
                  yield stamp(turnErrorBody(turn['error'] ?? run.lastError));
                } else {
                  yield stamp({ type: 'result', status: 'completed' });
                }
                return;
              }
              if (method === METHOD.error) {
                if (params['willRetry'] !== true) run.lastError = params['error'];
                break;
              }
              if (run.cancelling) break;
              if (method === METHOD.turnPlanUpdated) {
                // P8-F2: each plan update is one finished `update_plan` call; the chat shows the latest as its todo card.
                const plan = planOf(params);
                if (plan) {
                  plans += 1;
                  const toolCallId = `plan_${run.runId}_${String(plans)}`;
                  announce({ toolCallId, name: 'update_plan', input: plan, summary: 'Plan', risk: 'low' }, out);
                  reported.add(toolCallId);
                  request.onToolResult?.(toolCallId, 'done');
                }
              } else if (method === METHOD.commandOutputDelta) {
                const { itemId, delta } = params;
                if (typeof itemId === 'string' && typeof delta === 'string' && delta !== '') request.onToolOutput?.(toolCallIdFor(itemId), delta);
              } else if (method === METHOD.agentMessageDelta) {
                const itemId = typeof params['itemId'] === 'string' ? params['itemId'] : '';
                if (typeof params['delta'] === 'string') {
                  withDeltas.add(itemId);
                  text(itemId, params['delta'], out);
                }
              } else if (method === METHOD.itemStarted || method === METHOD.itemCompleted) {
                const it = params['item'];
                if (!isRecord(it)) break;
                if (it['type'] === 'agentMessage') {
                  // A message that arrived whole, without deltas.
                  const id = typeof it['id'] === 'string' ? it['id'] : '';
                  if (method === METHOD.itemCompleted && !withDeltas.has(id) && typeof it['text'] === 'string') text(id, it['text'], out);
                  break;
                }
                const tool = toolOfItem(it);
                if (!tool) break;
                announce(tool, out);
                if (method === METHOD.itemCompleted && !reported.has(tool.toolCallId)) {
                  const result = toolResultOf(it);
                  if (result) {
                    reported.add(tool.toolCallId);
                    request.onToolResult?.(tool.toolCallId, result);
                  }
                }
              }
              // Reasoning, plans and the rest carry no reply text.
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
        if (goal) {
          clearTimeout(goal.idleTimer);
          if (goal.turnOpen) turnOpen = true;
          // However the run ended, Codex must not go on working the goal with nobody listening.
          this.#pauseGoal(run);
        }
      }
    } finally {
      run.ended = true;
      // Left early (consumer stopped, bad event): end Codex's turn so the thread stays usable.
      run.waiting?.request.answer(approvalAnswer(run.waiting.request, 'cancel'));
      run.waiting = null;
      for (const req of run.queued.splice(0)) req.answer(approvalAnswer(req, 'cancel'));
      for (const left of run.inbox.drain()) if (left.kind === 'approval') left.request.answer(approvalAnswer(left.request, 'cancel'));
      if (turnOpen) this.#interrupt(run);
      if (run.thread?.run === run) run.thread.run = null;
      for (const resolve of run.turnIdWaiters.splice(0)) resolve(null);
      this.#runs.delete(runId);
      this.#busy.delete(threadId);
    }
  }

  #setupError(error: unknown, proc: AppServer): Extract<EngineEventBody, { type: 'error' }> {
    if (error instanceof SetupError) return error.body;
    if (error instanceof JsonRpcError) {
      return { type: 'error', code: 'UNKNOWN', message: `Codex could not open the thread (JSON-RPC ${error.code})`, retryable: false };
    }
    if (error instanceof JsonRpcClosedError && proc.closeReason === 'close') {
      return { type: 'error', code: 'ENGINE_CRASHED', message: 'Codex app-server was stopped', retryable: true };
    }
    return { type: 'error', code: 'ENGINE_CRASHED', message: `${CODEX_CRASHED}: Codex app-server exited before the thread opened`, retryable: true };
  }
}
