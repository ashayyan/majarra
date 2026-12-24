import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import {
  engineInputSchema,
  parseEngineEvent,
  type EngineDetectResult,
  type EngineEvent,
  type EngineEventBody,
  type EngineInput,
  engineEffort,
} from '@majarra/shared';
import {
  CANCEL_DEADLINE_MS,
  EngineInputError,
  type EngineAdapter,
  type EngineRunRequest,
  type EngineWarmRequest,
} from '../types.js';
import { LiveThreads, threadsOf } from '../live-threads.js';
import { pictureBlock } from '../pictures.js';
import { buildRecoveryPrompt } from '../recovery-prompt.js';
import { hasExited, killTree, waitForExit } from '../process-tree.js';
import type { TelemetryLease, TelemetrySink } from '../../telemetry/otlp-receiver.js';
import { buildClaudeArgs } from './claude-args.js';
import { claudeTelemetryEnv } from './claude-telemetry.js';
import { detectClaudeCli } from './detect-claude.js';
import { engineEnv } from '../engine-env.js';
import { ClaudeStreamMapper, NEVER_ASK_TOOLS, type ClaudePlanReading, type PendingApproval } from './stream-mapper.js';
import type { EngineLauncher } from '../../machines/machine-engines.js';

/** Timer source for idle close and LRU order; tests inject a manual clock. */
export interface SessionClock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

/** The config checked at construction when the real one is per thread. */
const NO_MCP = '{"mcpServers":{}}';

export interface ClaudeAdapterOptions {
  /** Path to the `claude` executable. Never a .cmd/.bat shim: those need a shell. */
  readonly command: string;
  /** Arguments placed before ours (tests run `node replay-claude.mjs`). */
  readonly commandPrefixArgs?: readonly string[];
  /**
   * Our MCP config JSON; with --strict-mcp-config the user's servers are never loaded. A function
   * gives each thread its own (P11-B10: the bridge then knows which thread, and so which bot, calls
   * a tool); it must return the same config for the same thread, as the warm session keeps it.
   */
  readonly mcpConfig: string | ((threadId: string) => string);
  readonly tools: readonly string[];
  readonly model?: string;
  /**
   * `--max-budget-usd`. The CLI checks it against its running total for the process, so on a warm
   * process it caps the whole session, not one turn. Per-turn and per-thread caps are enforced by
   * our own ledger (P2-B5, P2-B7), not by this flag.
   */
  readonly maxBudgetUsd?: number;
  /**
   * The CLI's working folder. A function gives each thread its own (P7-B4: a chat's git worktree);
   * undefined from it means the process's own. A thread whose folder changed gets a new process.
   */
  readonly cwd?: string | ((threadId: string) => string | undefined);
  /** Extra environment for the child, on top of engineEnv. */
  readonly env?: Readonly<Record<string, string>>;
  /** Default: the system clock. */
  readonly clock?: SessionClock;
  /**
   * Loopback OTLP receiver (P0-B6). Each process gets a lease of its own: its endpoint and token
   * go into that process's environment only, and its metrics go to the run it is serving.
   */
  readonly telemetry?: TelemetrySink;
  /**
   * P3-B12: what each rate_limit_event says of the person's plan (its window and whether it is
   * out of room). Only those fields; a failing hook never affects the run.
   */
  readonly onPlanReading?: (reading: ClaudePlanReading) => void;
  /**
   * P9-B3: each thread's Claude Code hooks (output trimming), or undefined for none. Asked when a
   * process starts; the hooks are part of the warm session's fingerprint, so a change applies from
   * the thread's next turn.
   */
  readonly hookSettings?: (threadId: string) => Readonly<Record<string, unknown>> | undefined;
  /**
   * Machines (2026-12-19): start `claude` on another machine (WSL, a server, a container) instead
   * of `command`; the CLI there must be installed and signed in by the person. Its environment
   * (telemetry, a profile's config folder) stays on this PC.
   */
  readonly launcher?: EngineLauncher;
}

/** A warm session with no turn for this long is closed (ADR 0001 §5). */
export const IDLE_CLOSE_MS = 10 * 60_000;
/** At most this many warm sessions; opening one more closes the least recently used idle one. */
export const MAX_WARM_SESSIONS = 4;

/**
 * Longest a prewarm waits for the CLI to show it has loaded (its first stdout line) before it
 * settles anyway. The process keeps starting in the background; the next turn simply uses it.
 */
export const PREWARM_READY_MS = 5_000;

/** How long a closed session's CLI gets to exit on its own after stdin closes, before it is killed. */
const EXIT_GRACE_MS = 2_000;
/** After the CLI exits, how long its stdout may take to drain (a grandchild can hold it open). */
const STDOUT_DRAIN_MS = 250;
/** Part of CANCEL_DEADLINE_MS spent waiting for the CLI to end the turn after an interrupt. */
const INTERRUPT_WAIT_MS = 400;
/** Part of CANCEL_DEADLINE_MS spent waiting for a killed tree to exit. */
const KILL_WAIT_MS = CANCEL_DEADLINE_MS - INTERRUPT_WAIT_MS - 150;
/** What Claude Code may touch on a plan turn: it reads, keeps its list, and may ask the person. */
const READING_TOOLS: readonly string[] = ['Read', 'Glob', 'Grep', 'TodoWrite', 'AskUserQuestion'];
const DENY_MESSAGE = 'Denied by the user in Majarra.';
const CANCEL_DENY_MESSAGE = 'Cancelled by the user in Majarra.';
/** P8-F2: AskUserQuestion is shown to the person in Majarra; their answer is their next message. */
const ASK_PERSON_MESSAGE =
  'The person sees these questions in Majarra and will answer in their next message. Do not guess their answers; end your turn now.';

const systemClock: SessionClock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => {
    const timer = setTimeout(fn, ms);
    timer.unref();
    return timer;
  },
  clearTimeout: (handle) => clearTimeout(handle as NodeJS.Timeout),
};

type Item =
  | { readonly kind: 'line'; readonly line: string }
  | { readonly kind: 'exit'; readonly code: number | null }
  | { readonly kind: 'spawn_error'; readonly started: boolean }
  | { readonly kind: 'abort' }
  | { readonly kind: 'interrupt_timeout' };

/** Unbounded single-consumer queue fed by child process callbacks. */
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

/** One user message and its stream, from the write to stdin until the CLI's `result` line. */
interface Turn {
  readonly runId: string;
  readonly inbox: Inbox;
  waiting: PendingApproval | null;
  /**
   * P7-B1: a note was written into this turn. Claude Code takes such a line in at its next step;
   * one that arrives as the turn ends may instead start a turn of its own after the result, so a
   * steered turn's process is not kept: the next turn starts a fresh one from history.
   */
  steered: boolean;
  /** Set once the turn is winding down (cancel): it takes no more notes. */
  cancelling: boolean;
}

/** One warm `claude` process serving one thread's turns, one at a time (ADR 0001). */
interface Session {
  readonly threadId: string;
  readonly child: ChildProcessWithoutNullStreams;
  /** argv, including injected role text: everything that shapes the prompt prefix. */
  readonly fingerprint: string;
  /** A side question's process: outside MAX_WARM_SESSIONS, so it never costs a chat its warm process. */
  readonly side: boolean;
  /**
   * Settles once the CLI printed its first line (it has loaded), or ended. Claude Code prints
   * `system/init` only after the first user message, so this is the earliest honest "ready".
   */
  readonly loaded: Promise<void>;
  turn: Turn | null;
  /** Turns started on this process. The first one carries the recovery block (ADR 0001 §6). */
  turns: number;
  lastUsed: number;
  idleTimer: unknown;
  /** Set once the process exited or we started closing it; it takes no more turns. */
  closed: boolean;
  /** Set when we close it on purpose (kill switch, idle, eviction, config change), not a crash. */
  closing: boolean;
  /**
   * The CLI's `total_cost_usd` after its last turn. The CLI reports a running total per process,
   * so the next turn's cost is its total minus this; a new process starts at 0.
   */
  costBaselineUsd: number;
  /** The model's context window, once a result line has named it. */
  contextWindow: number | null;
  /** This process's OTel token (P0-B6); revoked once the process is gone. */
  readonly lease: TelemetryLease | null;
}

/** A new process's first user message: the caller's context block (P2-B4), else quoted history. */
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

const isShellShim = (command: string): boolean => /\.(cmd|bat)$/i.test(command);

function writeLine(child: ChildProcessWithoutNullStreams, value: unknown): void {
  if (child.stdin.writable) child.stdin.write(`${JSON.stringify(value)}\n`);
}

/** The CLI's system/init line: the process is up and has read its config. */
function isInitLine(line: string): boolean {
  try {
    const msg: unknown = JSON.parse(line);
    if (typeof msg !== 'object' || msg === null) return false;
    const m = msg as Record<string, unknown>;
    return m['type'] === 'system' && m['subtype'] === 'init';
  } catch {
    return false;
  }
}

function lineType(line: string): unknown {
  try {
    const msg: unknown = JSON.parse(line);
    return typeof msg === 'object' && msg !== null ? (msg as Record<string, unknown>)['type'] : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Claude Code adapter (P1-B2, P1.5-B1). Runs the user's own signed-in `claude` CLI headless
 * over stream-json on stdio and maps its stream to engine events. It never reads the CLI's
 * config or credential files; sign-in stays entirely inside the CLI.
 *
 * Warm sessions (ADR 0001): one long-lived process per thread. Each run is one turn: a
 * stream-json user message in, events out until the `result` line; the process then waits for
 * the thread's next message. Cancel sends the stream-json `interrupt` control request and kills
 * the tree only if no `result` follows in time. A new process for a thread with history gets a
 * bounded "conversation so far" block before the new text (we keep --no-session-persistence).
 *
 * Approvals: with `--permission-prompt-tool stdio` the CLI sends a `can_use_tool` control
 * request and waits; send() answers it with a `control_response` (allow or deny).
 */
export class ClaudeAdapter implements EngineAdapter {
  readonly id = 'claude';
  readonly #options: ClaudeAdapterOptions;
  readonly #clock: SessionClock;
  readonly #runs = new Map<string, { readonly session: Session; readonly turn: Turn }>();
  readonly #sessions = new Map<string, Session>();
  readonly #busy = new LiveThreads();
  /** Sessions we closed (stdin EOF) whose process has not exited yet; closeAll kills these too. */
  readonly #closing = new Set<Session>();

  constructor(options: ClaudeAdapterOptions) {
    this.#options = options;
    this.#clock = options.clock ?? systemClock;
    // Validate the configuration now rather than on the first turn.
    this.#argv(undefined, {});
  }

  detect(): Promise<EngineDetectResult> {
    const { command, commandPrefixArgs = [] } = this.#options;
    return detectClaudeCli({ command, prefixArgs: commandPrefixArgs }, this.#env());
  }

  start(request: EngineRunRequest, signal: AbortSignal): AsyncIterable<EngineEvent> {
    return this.#run(request, signal);
  }

  send(runId: string, input: EngineInput): Promise<void> {
    const parsed = engineInputSchema.safeParse(input);
    if (!parsed.success) return Promise.reject(new EngineInputError('INVALID_INPUT', 'Invalid engine input'));
    const live = this.#runs.get(runId);
    if (!live) return Promise.reject(new EngineInputError('UNKNOWN_RUN', 'No live run with that id'));
    const msg = parsed.data;
    const { turn, session } = live;
    if (msg.type !== 'approval_decision') {
      // P7-B1 steering: stdin stays open for the whole turn, so the note goes in as a stream-json
      // user message. Never while a permission prompt waits: only the person's decision answers it.
      if (turn.waiting) return Promise.reject(new EngineInputError('AWAITING_APPROVAL', 'The run waits on an approval'));
      if (turn.cancelling || session.closed) return Promise.reject(new EngineInputError('NOT_WAITING', 'The turn is ending'));
      turn.steered = true;
      writeLine(session.child, { type: 'user', message: { role: 'user', content: msg.text } });
      return Promise.resolve();
    }
    const waiting = turn.waiting;
    if (!waiting || waiting.approvalId !== msg.approvalId) {
      return Promise.reject(new EngineInputError('NOT_WAITING', 'The run is not waiting for that approval'));
    }
    turn.waiting = null;
    const response =
      msg.decision === 'approve'
        ? { behavior: 'allow', updatedInput: waiting.input }
        : { behavior: 'deny', message: msg.note === undefined ? DENY_MESSAGE : `${DENY_MESSAGE} ${msg.note}` };
    writeLine(session.child, {
      type: 'control_response',
      response: { subtype: 'success', request_id: waiting.approvalId, response },
    });
    return Promise.resolve();
  }

  /** Kill switch / app quit: kill every session's process tree. Running turns end as cancelled. */
  async closeAll(): Promise<void> {
    const sessions = [...this.#sessions.values(), ...this.#closing];
    this.#sessions.clear();
    this.#closing.clear();
    for (const session of sessions) {
      session.closing = true;
      this.#markClosed(session);
      killTree(session.child);
    }
    await Promise.all(sessions.map((s) => waitForExit(s.child, KILL_WAIT_MS)));
  }

  /** Settles once the chat's processes have exited, so nothing holds its folder open. */
  async forgetThread(threadId: string): Promise<void> {
    await this.#busy.ended(threadId);
    const sessions = threadsOf(threadId, this.#sessions.keys()).flatMap((id) => this.#sessions.get(id) ?? []);
    for (const session of sessions) this.#close(session);
    await Promise.all(sessions.map((s) => waitForExit(s.child, EXIT_GRACE_MS + KILL_WAIT_MS)));
  }

  /**
   * Pre-warm (P1.5-B4, ADR 0001 §7): start the thread's process with the config its next turn
   * will use, without writing anything to its stdin. Claude Code (2.1.345, checked by hand)
   * prints `system/init` only after the first user message arrives, and the only other way to
   * get it early would be a prompt, which costs tokens and pollutes history. So this resolves
   * once the CLI has loaded (its first stdout line, at ~340 ms on Linux) rather than on init;
   * MCP connect and init still happen when the first turn arrives. The process counts toward
   * MAX_WARM_SESSIONS (evicting the least recently used idle one, never a busy one) and closes
   * after IDLE_CLOSE_MS if no turn comes.
   */
  async prewarm(request: EngineWarmRequest): Promise<boolean> {
    if (isShellShim(this.#options.command)) return false;
    const { threadId } = request;
    const argv = this.#argv(threadId, request);
    const cwd = this.#cwdOf(threadId);
    const fingerprint = JSON.stringify([argv, cwd ?? null]);
    let session = this.#sessions.get(threadId);
    if (session && !session.closed) {
      // A running turn is never disturbed; a different config waits for that turn's end.
      if (session.turn) return session.fingerprint === fingerprint;
      if (session.fingerprint !== fingerprint) {
        this.#close(session);
        session = undefined;
      }
    } else {
      session = undefined;
    }
    if (session) {
      // About to be used: keep it off the LRU end and give it a full idle window.
      session.lastUsed = this.#clock.now();
      this.#armIdle(session);
    } else {
      if (request.access !== 'none' && !this.#makeRoom()) return false;
      session = this.#spawn(threadId, argv, fingerprint, cwd, request.access === 'none');
      this.#armIdle(session);
    }
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      session.loaded,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, PREWARM_READY_MS);
        timer.unref();
      }),
    ]);
    clearTimeout(timer);
    return !session.closed;
  }

  #env(): NodeJS.ProcessEnv {
    return { ...engineEnv('claude'), ...this.#options.env };
  }

  /** A turn's own model (a bot's, P2-B1) wins over the adapter default. */
  #argv(
    threadId: string | undefined,
    turn: Pick<EngineRunRequest, 'instructions' | 'model' | 'askEveryTool' | 'effort' | 'access'>,
  ): string[] {
    const { maxBudgetUsd } = this.#options;
    const { instructions, access } = turn;
    const own = this.#options.tools;
    const tools = access === undefined ? own : access === 'read' ? READING_TOOLS.filter((t) => own.includes(t)) : [];
    const effort = engineEffort('claude', turn.effort);
    const model = turn.model ?? this.#options.model;
    const given = this.#options.mcpConfig;
    // With no thread (the check at construction) a per-thread config has nothing to name yet, and a
    // side question gets no tools at all.
    const mcpConfig =
      access === 'none' ? NO_MCP : typeof given === 'string' ? given : threadId === undefined ? NO_MCP : given(threadId);
    const hooks = threadId === undefined || access === 'none' ? undefined : this.#options.hookSettings?.(threadId);
    return buildClaudeArgs({
      mcpConfig,
      ...(hooks !== undefined && { hooks }),
      tools,
      // ask_always (P2-B8): "ask" rules for every tool, so reads in the working folder prompt too.
      // TodoWrite and AskUserQuestion stay out (P8-F2): neither is a step to approve.
      ...(turn.askEveryTool === true && { askTools: tools.filter((t) => !NEVER_ASK_TOOLS.has(t)) }),
      ...(model !== undefined && { model }),
      ...(effort !== null && { effort }),
      ...(maxBudgetUsd !== undefined && { maxBudgetUsd }),
      ...(instructions !== undefined && { appendSystemPrompt: instructions }),
    });
  }

  /** The thread's working folder: the option's own, or what its function names for the thread. */
  #cwdOf(threadId: string): string | undefined {
    const given = this.#options.cwd;
    return typeof given === 'function' ? given(threadId) : given;
  }

  #spawn(threadId: string, argv: readonly string[], fingerprint: string, cwd: string | undefined, side: boolean): Session {
    const { command, commandPrefixArgs = [], telemetry } = this.#options;
    const lease = telemetry?.lease() ?? null;
    let child: ChildProcessWithoutNullStreams;
    try {
      const { launcher } = this.#options;
      const spec = launcher ? launcher.launch('claude', argv, cwd) : { command, args: [...commandPrefixArgs, ...argv] };
      child = spawn(spec.command, [...spec.args], {
        stdio: ['pipe', 'pipe', 'pipe'],
        shell: false,
        windowsHide: true,
        // Own process group on POSIX so cancel can kill the whole tree; Windows uses taskkill /T.
        detached: process.platform !== 'win32',
        env: lease ? { ...this.#env(), ...claudeTelemetryEnv(lease) } : this.#env(),
        // On another machine the folder is named in the launch; this PC's may not exist there.
        ...(cwd !== undefined && launcher === undefined && { cwd }),
      });
    } catch (error) {
      lease?.revoke();
      throw error;
    }
    let markLoaded = (): void => undefined;
    const loaded = new Promise<void>((resolve) => (markLoaded = resolve));
    const session: Session = {
      threadId,
      child,
      fingerprint,
      side,
      loaded,
      turn: null,
      turns: 0,
      lastUsed: this.#clock.now(),
      idleTimer: null,
      closed: false,
      closing: false,
      costBaselineUsd: 0,
      contextWindow: null,
      lease,
    };
    // Process events go to whichever turn is running; between turns there is no one to tell.
    let started = false;
    child.once('spawn', () => (started = true));
    child.on('error', () => {
      markLoaded();
      // Never started: no exit will follow, so the token goes now.
      if (!started) lease?.revoke();
      // A running turn reports it and drops the session; a prewarmed one is dropped here.
      if (session.turn) session.turn.inbox.push({ kind: 'spawn_error', started });
      else this.#drop(session);
    });
    // Death is `exit`, not `close`: something the CLI started can keep stdout open long after
    // the CLI is gone, and `close` waits for that. `close` only says stdout has drained.
    let drained = false;
    let exited = false;
    let drainTimer: NodeJS.Timeout | undefined;
    /** Tell the running turn once the CLI has exited and its stdout drained (or stopped waiting). */
    const reportExit = (): void => {
      if (!exited) return;
      exited = false;
      clearTimeout(drainTimer);
      session.turn?.inbox.push({ kind: 'exit', code: child.exitCode });
    };
    child.on('exit', () => {
      markLoaded();
      // The CLI flushes its last export before it exits; nothing more may come with this token.
      lease?.revoke();
      this.#drop(session);
      this.#closing.delete(session);
      // Whatever it started dies with it, so nothing holds stdout open.
      killTree(child);
      exited = true;
      // Lines written just before the exit may still be in the pipe: let them reach the turn first.
      if (drained) reportExit();
      else drainTimer = setTimeout(reportExit, STDOUT_DRAIN_MS);
    });
    child.on('close', () => {
      drained = true;
      reportExit();
    });
    child.stdin.on('error', () => undefined);
    // stderr may carry account details; drain it and never surface it.
    child.stderr.resume();
    createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', (line) => {
      markLoaded();
      // Lines before the first turn (the CLI's own state lines, no init) have no one to go to.
      if (line.trim().length > 0) session.turn?.inbox.push({ kind: 'line', line });
    });
    this.#sessions.set(threadId, session);
    return session;
  }

  /** Forget a session: it takes no more turns and its idle timer stops. Does not touch the process. */
  #drop(session: Session): void {
    this.#markClosed(session);
    if (this.#sessions.get(session.threadId) === session) this.#sessions.delete(session.threadId);
  }

  #markClosed(session: Session): void {
    session.closed = true;
    if (session.idleTimer !== null) this.#clock.clearTimeout(session.idleTimer);
    session.idleTimer = null;
  }

  /** Close an idle session: stdin EOF ends the CLI; kill it if it lingers. */
  #close(session: Session): void {
    session.closing = true;
    this.#drop(session);
    const { child } = session;
    child.stdin.end();
    if (hasExited(child)) return;
    this.#closing.add(session);
    const timer = setTimeout(() => killTree(child), EXIT_GRACE_MS);
    timer.unref();
    child.once('exit', () => clearTimeout(timer));
  }

  /**
   * Before opening a session: at the cap, close the least recently used idle one (never a busy
   * one). False when every session is busy, so the new one would go over the cap.
   */
  #makeRoom(): boolean {
    const chats = [...this.#sessions.values()].filter((s) => !s.side);
    if (chats.length < MAX_WARM_SESSIONS) return true;
    let oldest: Session | null = null;
    for (const s of chats) {
      if (s.turn === null && (oldest === null || s.lastUsed < oldest.lastUsed)) oldest = s;
    }
    if (!oldest) return false;
    this.#close(oldest);
    return true;
  }

  /** (Re)start the idle timer of a session with no turn running. */
  #armIdle(session: Session): void {
    if (session.idleTimer !== null) this.#clock.clearTimeout(session.idleTimer);
    session.idleTimer = this.#clock.setTimeout(() => {
      session.idleTimer = null;
      if (session.turn === null && !session.closed) this.#close(session);
    }, IDLE_CLOSE_MS);
  }

  /** The turn is over; a kept session waits for the next one, with the idle timer running. */
  #release(session: Session, keep: boolean): void {
    session.turn = null;
    session.lastUsed = this.#clock.now();
    if (!keep || session.closed) {
      this.#drop(session);
      killTree(session.child);
      return;
    }
    this.#armIdle(session);
  }

  /**
   * `retried`: this is the one retry of a turn whose reused process died before printing anything
   * for it. No output means the CLI ran nothing for the turn (a tool call is printed before it
   * runs), so starting over on a fresh process cannot repeat work.
   */
  async *#run(request: EngineRunRequest, signal: AbortSignal, retried = false): AsyncGenerator<EngineEvent> {
    const { runId, threadId } = request;
    if (this.#runs.has(runId)) throw new EngineInputError('DUPLICATE_RUN', 'A run with that id is live');
    let existing = this.#sessions.get(threadId);
    if (existing?.turn) throw new EngineInputError('BUSY', 'A turn is already running on that thread');
    let seq = 0;
    const stamp = (body: EngineEventBody): EngineEvent => {
      const parsed = parseEngineEvent({ ...body, runId, seq });
      const event: EngineEvent = parsed.ok
        ? parsed.event
        : { type: 'error', code: 'INVALID_OUTPUT', message: 'Claude Code event failed the schema', retryable: false, runId, seq };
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
        message: 'Claude Code must be started from its executable, not a .cmd or .bat shim',
        retryable: false,
      });
      return;
    }

    const argv = this.#argv(threadId, request);
    const cwd = this.#cwdOf(threadId);
    const fingerprint = JSON.stringify([argv, cwd ?? null]);
    // P3-Q1: a fresh turn (another engine answered since) never reuses a process that saw turns.
    if (existing && (existing.closed || existing.fingerprint !== fingerprint || (request.fresh === true && existing.turns > 0))) {
      this.#close(existing);
      existing = undefined;
    }
    let session: Session;
    if (existing) {
      session = existing;
    } else {
      if (request.access !== 'none') this.#makeRoom();
      session = this.#spawn(threadId, argv, fingerprint, cwd, request.access === 'none');
      request.onTiming?.('spawn');
    }
    // A process that has seen nothing of this thread yet (new, or prewarmed) is rebuilt from our
    // own history. The block is this process's first user message, so it becomes fixed history:
    // it never touches argv or the system prompt, and later turns leave it byte-identical.
    const text = session.turns === 0 ? firstMessage(request) : request.prompt;
    const content = request.pictures?.length ? [...request.pictures.map(pictureBlock), { type: 'text', text }] : text;
    session.turns += 1;
    // OTel datapoints from this process now belong to this run, until its next turn starts.
    session.lease?.setRun(runId);
    if (session.idleTimer !== null) this.#clock.clearTimeout(session.idleTimer);
    session.idleTimer = null;
    const turn: Turn = { runId, inbox: new Inbox(), waiting: null, steered: false, cancelling: false };
    session.turn = turn;
    this.#busy.add(threadId);
    session.lastUsed = this.#clock.now();
    this.#runs.set(runId, { session, turn });
    const { child } = session;

    const onAbort = (): void => turn.inbox.push({ kind: 'abort' });
    signal.addEventListener('abort', onAbort, { once: true });
    let interruptTimer: NodeJS.Timeout | undefined;
    let released = false;
    /** End this turn before its terminal event goes out, so the thread is free once it is seen. */
    const release = (keep: boolean): void => {
      if (released) return;
      released = true;
      signal.removeEventListener('abort', onAbort);
      clearTimeout(interruptTimer);
      this.#runs.delete(runId);
      if (session.turn === turn) this.#release(session, keep && !turn.steered);
      this.#busy.delete(threadId);
    };

    writeLine(child, { type: 'user', message: { role: 'user', content } });

    const mapper = new ClaudeStreamMapper({ costBaselineUsd: session.costBaselineUsd, contextWindow: session.contextWindow });
    let cancelling = false;
    // Speed telemetry (P1.5-B5): only the turn that started the process reports its init. A turn
    // on a prewarmed process reports neither spawn nor init: both were paid off the critical path.
    let awaitingInit = existing === undefined;
    /** Whether the CLI printed anything for this turn: until it does, nothing has run. */
    let sawOutput = false;
    try {
      for (;;) {
        const item = await turn.inbox.next();
        if (item.kind === 'abort') {
          if (cancelling) continue;
          cancelling = true;
          turn.cancelling = true;
          // A pending permission prompt is denied first, so the tool never runs.
          if (turn.waiting) {
            writeLine(child, {
              type: 'control_response',
              response: {
                subtype: 'success',
                request_id: turn.waiting.approvalId,
                response: { behavior: 'deny', message: CANCEL_DENY_MESSAGE },
              },
            });
            turn.waiting = null;
          }
          writeLine(child, {
            type: 'control_request',
            request_id: `interrupt-${runId}`,
            request: { subtype: 'interrupt' },
          });
          interruptTimer = setTimeout(() => turn.inbox.push({ kind: 'interrupt_timeout' }), INTERRUPT_WAIT_MS);
          continue;
        }
        if (item.kind === 'interrupt_timeout') {
          // The CLI did not end the turn: kill the tree and drop the session.
          release(false);
          await waitForExit(child, KILL_WAIT_MS);
          yield stamp({ type: 'result', status: 'cancelled' });
          return;
        }
        if (item.kind === 'spawn_error') {
          release(false);
          yield stamp({
            type: 'error',
            code: 'ENGINE_CRASHED',
            message: item.started ? 'Claude Code failed while running' : 'Claude Code could not be started',
            retryable: item.started,
          });
          return;
        }
        if (item.kind === 'exit') {
          release(false);
          // A warm process that died between turns (a race with its exit) gets one fresh retry.
          if (existing !== undefined && !sawOutput && !cancelling && !session.closing && !retried && !signal.aborted) {
            yield* this.#run(request, signal, true);
            return;
          }
          // Our own close (kill switch) or a cancel ends as cancelled; anything else is a crash.
          yield cancelling || session.closing
            ? stamp({ type: 'result', status: 'cancelled' })
            : stamp({
                type: 'error',
                code: 'ENGINE_CRASHED',
                message: `Claude Code exited with code ${String(item.code)} before finishing`,
                retryable: true,
              });
          return;
        }
        sawOutput = true;
        if (awaitingInit && isInitLine(item.line)) {
          awaitingInit = false;
          request.onTiming?.('init');
        }
        const mapped = mapper.map(item.line);
        if (mapped.costTotalUsd !== undefined) session.costBaselineUsd = mapped.costTotalUsd;
        if (mapped.context !== undefined) {
          session.contextWindow = mapped.context.windowTokens;
          request.onContext?.(mapped.context);
        }
        if (mapped.unsupportedControl !== undefined) {
          writeLine(child, {
            type: 'control_response',
            response: { subtype: 'error', request_id: mapped.unsupportedControl, error: 'Unsupported by Majarra' },
          });
        }
        if (mapped.askPerson !== undefined) {
          writeLine(child, {
            type: 'control_response',
            response: {
              subtype: 'success',
              request_id: mapped.askPerson,
              response: { behavior: 'deny', message: cancelling ? CANCEL_DENY_MESSAGE : ASK_PERSON_MESSAGE },
            },
          });
        }
        for (const r of mapped.toolResults ?? []) request.onToolResult?.(r.toolCallId, r.status);
        if (mapped.planReading !== undefined) {
          try {
            this.#options.onPlanReading?.(mapped.planReading);
          } catch {
            // Plan readings are for routing and the usage screen only.
          }
        }
        if (cancelling) {
          // Wind-down after an interrupt: deny any new prompt, drop output, end at the result.
          if (mapped.approval) {
            writeLine(child, {
              type: 'control_response',
              response: {
                subtype: 'success',
                request_id: mapped.approval.approvalId,
                response: { behavior: 'deny', message: CANCEL_DENY_MESSAGE },
              },
            });
          }
          if (!mapped.terminal) continue;
          const keep = lineType(item.line) === 'result';
          // Tokens the interrupted turn already spent still belong in the ledger.
          const usage = keep ? mapped.events.filter((e) => e.type === 'usage') : [];
          const events = usage.map(stamp);
          release(keep);
          for (const event of events) yield event;
          yield stamp({ type: 'result', status: 'cancelled' });
          return;
        }
        // Register the wait before yielding, so a consumer can answer as soon as it sees the request.
        if (mapped.approval) turn.waiting = mapped.approval;
        for (const body of mapped.events) {
          const event = stamp(body);
          if (event.type === 'error' || event.type === 'result') {
            // A result line ends the turn and keeps the process; unreadable output ends both.
            release(lineType(item.line) === 'result');
            yield event;
            return;
          }
          yield event;
        }
        if (mapped.terminal) {
          release(lineType(item.line) === 'result');
          return;
        }
      }
    } finally {
      // Left early (consumer stopped, or an error): the turn's state is unknown, so end the process.
      release(false);
    }
  }
}
