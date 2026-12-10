import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import {
  engineInputSchema,
  parseEngineEvent,
  type EngineDetectResult,
  type EngineEvent,
  type EngineEventBody,
  type EngineInput,
} from '@majarra/shared';
import { CANCEL_DEADLINE_MS, EngineInputError, type EngineAdapter, type EngineRunRequest } from '../types.js';
import { buildClaudeArgs } from './claude-args.js';
import { ClaudeStreamMapper, type PendingApproval } from './stream-mapper.js';

export interface ClaudeAdapterOptions {
  /** Path to the `claude` executable. Never a .cmd/.bat shim: those need a shell. */
  readonly command: string;
  /** Arguments placed before ours (tests run `node replay-claude.mjs`). */
  readonly commandPrefixArgs?: readonly string[];
  /** Our MCP config JSON; with --strict-mcp-config the user's servers are never loaded. */
  readonly mcpConfig: string;
  readonly tools: readonly string[];
  readonly model?: string;
  readonly maxBudgetUsd?: number;
  readonly cwd?: string;
  /** Extra environment for the child, on top of process.env. */
  readonly env?: Readonly<Record<string, string>>;
}

/** How long to wait for the CLI to exit on its own after its result, before killing it. */
const EXIT_GRACE_MS = 2_000;
/** Part of CANCEL_DEADLINE_MS spent waiting for the killed tree to exit. */
const KILL_WAIT_MS = CANCEL_DEADLINE_MS - 150;
const DETECT_TIMEOUT_MS = 10_000;
const DENY_MESSAGE = 'Denied by the user in Majarra.';

type Item =
  | { readonly kind: 'line'; readonly line: string }
  | { readonly kind: 'exit'; readonly code: number | null }
  | { readonly kind: 'spawn_error' }
  | { readonly kind: 'abort' };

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

interface RunState {
  readonly child: ChildProcessWithoutNullStreams;
  waiting: PendingApproval | null;
}

const isShellShim = (command: string): boolean => /\.(cmd|bat)$/i.test(command);

function writeLine(child: ChildProcessWithoutNullStreams, value: unknown): void {
  if (child.stdin.writable) child.stdin.write(`${JSON.stringify(value)}\n`);
}

/** Kill the CLI and everything it started (shell commands, MCP servers). */
function killTree(child: ChildProcessWithoutNullStreams): void {
  const pid = child.pid;
  if (pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === 'win32') {
    const killer = spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    killer.on('error', () => child.kill());
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    child.kill('SIGKILL');
  }
}

function waitForExit(child: ChildProcessWithoutNullStreams, ms: number): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(done, ms);
    child.once('exit', done);
    function done(): void {
      clearTimeout(timer);
      child.off('exit', done);
      resolve();
    }
  });
}

/**
 * Claude Code adapter (P1-B2). Runs the user's own signed-in `claude` CLI headless over
 * stream-json on stdio and maps its stream to engine events. It never reads the CLI's
 * config or credential files; sign-in stays entirely inside the CLI.
 *
 * Approvals: with `--permission-prompt-tool stdio` the CLI sends a `can_use_tool` control
 * request and waits; send() answers it with a `control_response` (allow or deny).
 */
export class ClaudeAdapter implements EngineAdapter {
  readonly id = 'claude';
  readonly #options: ClaudeAdapterOptions;
  readonly #args: readonly string[];
  readonly #runs = new Map<string, RunState>();

  constructor(options: ClaudeAdapterOptions) {
    this.#options = options;
    const { mcpConfig, tools, model, maxBudgetUsd } = options;
    this.#args = buildClaudeArgs({
      mcpConfig,
      tools,
      ...(model !== undefined && { model }),
      ...(maxBudgetUsd !== undefined && { maxBudgetUsd }),
    });
  }

  detect(): Promise<EngineDetectResult> {
    const { command, commandPrefixArgs = [] } = this.#options;
    if (isShellShim(command)) return Promise.resolve({ state: 'not_installed' });
    return new Promise((resolve) => {
      execFile(
        command,
        [...commandPrefixArgs, '--version'],
        { timeout: DETECT_TIMEOUT_MS, windowsHide: true, env: this.#env() },
        (err, stdout) => {
          const version = /\d+\.\d+\.\d+/.exec(String(stdout))?.[0];
          if (err || !version) resolve({ state: 'not_installed' });
          // Signed-in state needs a probe run; that is P1-B3.
          else resolve({ state: 'ready', version });
        },
      );
    });
  }

  start(request: EngineRunRequest, signal: AbortSignal): AsyncIterable<EngineEvent> {
    return this.#run(request, signal);
  }

  send(runId: string, input: EngineInput): Promise<void> {
    const parsed = engineInputSchema.safeParse(input);
    if (!parsed.success) return Promise.reject(new EngineInputError('INVALID_INPUT', 'Invalid engine input'));
    const state = this.#runs.get(runId);
    if (!state) return Promise.reject(new EngineInputError('UNKNOWN_RUN', 'No live run with that id'));
    const msg = parsed.data;
    if (msg.type !== 'approval_decision') {
      return Promise.reject(new EngineInputError('UNSUPPORTED', 'Claude runs accept approval decisions only'));
    }
    const waiting = state.waiting;
    if (!waiting || waiting.approvalId !== msg.approvalId) {
      return Promise.reject(new EngineInputError('NOT_WAITING', 'The run is not waiting for that approval'));
    }
    state.waiting = null;
    const response =
      msg.decision === 'approve'
        ? { behavior: 'allow', updatedInput: waiting.input }
        : { behavior: 'deny', message: DENY_MESSAGE };
    writeLine(state.child, {
      type: 'control_response',
      response: { subtype: 'success', request_id: waiting.approvalId, response },
    });
    return Promise.resolve();
  }

  #env(): NodeJS.ProcessEnv {
    return { ...process.env, ...this.#options.env };
  }

  async *#run(request: EngineRunRequest, signal: AbortSignal): AsyncGenerator<EngineEvent> {
    const { runId } = request;
    if (this.#runs.has(runId)) throw new EngineInputError('DUPLICATE_RUN', 'A run with that id is live');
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
    const { command, commandPrefixArgs = [], cwd } = this.#options;
    if (isShellShim(command)) {
      yield stamp({
        type: 'error',
        code: 'ENGINE_CRASHED',
        message: 'Claude Code must be started from its executable, not a .cmd or .bat shim',
        retryable: false,
      });
      return;
    }

    const child = spawn(command, [...commandPrefixArgs, ...this.#args], {
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: false,
      windowsHide: true,
      // Own process group on POSIX so cancel can kill the whole tree; Windows uses taskkill /T.
      detached: process.platform !== 'win32',
      env: this.#env(),
      ...(cwd !== undefined && { cwd }),
    });
    const state: RunState = { child, waiting: null };
    this.#runs.set(runId, state);

    const inbox = new Inbox();
    const onAbort = (): void => inbox.push({ kind: 'abort' });
    signal.addEventListener('abort', onAbort, { once: true });
    child.on('error', () => inbox.push({ kind: 'spawn_error' }));
    child.on('close', (code) => inbox.push({ kind: 'exit', code }));
    child.stdin.on('error', () => undefined);
    // stderr may carry account details; drain it and never surface it.
    child.stderr.resume();
    createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', (line) => {
      if (line.trim().length > 0) inbox.push({ kind: 'line', line });
    });

    writeLine(child, { type: 'user', message: { role: 'user', content: request.prompt } });

    const mapper = new ClaudeStreamMapper();
    let finished = false;
    try {
      for (;;) {
        const item = await inbox.next();
        if (item.kind === 'abort') {
          state.waiting = null;
          killTree(child);
          await waitForExit(child, KILL_WAIT_MS);
          yield stamp({ type: 'result', status: 'cancelled' });
          return;
        }
        if (item.kind === 'spawn_error') {
          yield stamp({ type: 'error', code: 'ENGINE_CRASHED', message: 'Claude Code could not be started', retryable: false });
          return;
        }
        if (item.kind === 'exit') {
          yield stamp({
            type: 'error',
            code: 'ENGINE_CRASHED',
            message: `Claude Code exited with code ${String(item.code)} before finishing`,
            retryable: true,
          });
          return;
        }
        const mapped = mapper.map(item.line);
        if (mapped.unsupportedControl !== undefined) {
          writeLine(child, {
            type: 'control_response',
            response: { subtype: 'error', request_id: mapped.unsupportedControl, error: 'Unsupported by Majarra' },
          });
        }
        // Register the wait before yielding, so a consumer can answer as soon as it sees the request.
        if (mapped.approval) state.waiting = mapped.approval;
        for (const body of mapped.events) {
          const event = stamp(body);
          yield event;
          if (event.type === 'error' || event.type === 'result') {
            finished = true;
            return;
          }
        }
        if (mapped.terminal) {
          finished = true;
          return;
        }
      }
    } finally {
      signal.removeEventListener('abort', onAbort);
      this.#runs.delete(runId);
      if (finished) {
        // The CLI exits once stdin closes; kill it if it lingers.
        child.stdin.end();
        const timer = setTimeout(() => killTree(child), EXIT_GRACE_MS);
        timer.unref();
        child.once('exit', () => clearTimeout(timer));
      } else {
        killTree(child);
      }
    }
  }
}
