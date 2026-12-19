import {
  ClaudeAdapter,
  EngineInputError,
  detectInstalledClaude,
  type ClaudeCommand,
  type ClaudePlanReading,
  type EngineAdapter,
  type EngineRunRequest,
  type EngineLauncher,
  type EngineWarmRequest,
  type TelemetrySink,
} from '@majarra/core';
import type { EngineDetectResult, EngineEvent, EngineInput } from '@majarra/shared';

/**
 * Claude Code's built-in tools a run may ask for. Each call that acts still waits for an approval.
 * P8-F2: TodoWrite only keeps the run's checklist (shown as the chat's todo card), and
 * AskUserQuestion is handed to the person as a clarify card, never answered by Majarra.
 */
export const CLAUDE_TOOLS: readonly string[] = ['Read', 'Glob', 'Grep', 'Bash', 'Edit', 'Write', 'TodoWrite', 'AskUserQuestion'];

export interface ClaudeEngineOptions {
  /** Finds the user's CLI; called per run so an install after launch is picked up. */
  readonly resolve: () => ClaudeCommand | null;
  /** `--mcp-config` JSON (the localhost bridge), or each thread's own (P11-B10). */
  readonly mcpConfig: string | ((threadId: string) => string);
  /** The CLI's working folder, or each thread's own (P7-B4: a chat's git worktree). */
  readonly cwd?: string | ((threadId: string) => string | undefined);
  readonly detect?: () => Promise<EngineDetectResult>;
  /** Loopback OTLP receiver (P0-B6): each CLI process reports its cost and tokens there. */
  readonly telemetry?: TelemetrySink;
  /** P3-B12: what Claude Code says of the person's plan after each turn (its window, and whether it is out of room). */
  readonly onPlanReading?: (reading: ClaudePlanReading) => void;
  /** P9-B3: each thread's Claude Code hooks (output trimming), or undefined for none. */
  readonly hookSettings?: (threadId: string) => Readonly<Record<string, unknown>> | undefined;
  /**
   * Accounts (owner, 2026-12-17): extra environment for the CLI, only a profile's own config
   * folder (CLAUDE_CONFIG_DIR) for a second plan. Never a token.
   */
  readonly env?: Readonly<Record<string, string>>;
  /**
   * Machines (2026-12-19): run `claude` on another machine (WSL, a server, a container), where the
   * person installed and signed in to it; it is then not looked for on this PC.
   */
  readonly launcher?: EngineLauncher;
}

/** On another machine the CLI is found there, by its plain name. */
const THERE: ClaudeCommand = { command: 'claude', prefixArgs: [] };

/**
 * The real engine for shipped builds (P1-B6b): the user's own signed-in Claude Code CLI,
 * found at run time. With no CLI the run ends with one ENGINE_CRASHED error instead of throwing.
 * Each thread keeps one warm CLI process between messages (P1.5-B1); closeAll ends them all.
 */
export function createClaudeEngine(options: ClaudeEngineOptions): EngineAdapter {
  let cached: { key: string; adapter: ClaudeAdapter } | null = null;
  const live = new Map<string, ClaudeAdapter>();
  /** Every adapter made so far: one whose CLI path changed may still hold warm sessions. */
  const made = new Set<ClaudeAdapter>();

  const adapterFor = (cmd: ClaudeCommand): ClaudeAdapter => {
    const key = JSON.stringify([cmd.command, cmd.prefixArgs]);
    if (cached?.key !== key) {
      cached = {
        key,
        adapter: new ClaudeAdapter({
          command: cmd.command,
          commandPrefixArgs: cmd.prefixArgs,
          mcpConfig: options.mcpConfig,
          tools: CLAUDE_TOOLS,
          ...(options.cwd !== undefined && { cwd: options.cwd }),
          ...(options.telemetry !== undefined && { telemetry: options.telemetry }),
          ...(options.onPlanReading !== undefined && { onPlanReading: options.onPlanReading }),
          ...(options.hookSettings !== undefined && { hookSettings: options.hookSettings }),
          ...(options.env !== undefined && { env: options.env }),
          ...(options.launcher !== undefined && { launcher: options.launcher }),
        }),
      };
      made.add(cached.adapter);
    }
    return cached.adapter;
  };

  const resolve = (): ClaudeCommand | null => (options.launcher ? THERE : options.resolve());

  async function* run(request: EngineRunRequest, signal: AbortSignal): AsyncGenerator<EngineEvent> {
    const cmd = resolve();
    if (cmd === null) {
      yield {
        type: 'error',
        runId: request.runId,
        seq: 0,
        code: 'ENGINE_CRASHED',
        message: 'Claude Code is not installed',
        retryable: false,
      };
      return;
    }
    const adapter = adapterFor(cmd);
    live.set(request.runId, adapter);
    try {
      yield* adapter.start(request, signal);
    } finally {
      if (live.get(request.runId) === adapter) live.delete(request.runId);
    }
  }

  return {
    id: 'claude',
    detect: options.detect ?? (() => detectInstalledClaude()),
    start: (request, signal) => run(request, signal),
    send(runId: string, input: EngineInput): Promise<void> {
      const adapter = live.get(runId);
      if (!adapter) return Promise.reject(new EngineInputError('UNKNOWN_RUN', 'No live run with that id'));
      return adapter.send(runId, input);
    },
    // Starts the thread's CLI ahead of its next message (P1.5-B4); no CLI installed: nothing to warm.
    async prewarm(request: EngineWarmRequest): Promise<boolean> {
      const cmd = resolve();
      return cmd === null ? false : adapterFor(cmd).prewarm(request);
    },
    // Kill switch / app quit: every warm Claude process ends, with its process tree (ADR 0001).
    async closeAll(): Promise<void> {
      await Promise.all([...made].map((a) => a.closeAll()));
    },
  };
}

/** Small model for background jobs (P1.5-B6): titles now, summaries and memory later. */
export const BACKGROUND_CLAUDE_MODEL = 'haiku';
/** `--max-budget-usd` for one background job; the daily cap is kept by our own ledger. */
export const BACKGROUND_CLAUDE_MAX_BUDGET_USD = 0.01;
/** No MCP servers at all for background jobs: with --strict-mcp-config, not even the user's. */
const NO_MCP = '{"mcpServers":{}}';

export interface BackgroundClaudeEngineOptions {
  /** Finds the user's CLI; called per job. */
  readonly resolve: () => ClaudeCommand | null;
  readonly cwd?: string;
}

/**
 * The engine for background jobs (P1.5-B6): every job is its own one-shot Claude Code process
 * on a small model, with no tools, no MCP servers and a short budget. It never touches a
 * thread's warm process, so the thread's context and prompt cache stay as they were. The
 * process ends with the job; closeAll (kill switch / quit) ends a running one.
 */
export function createBackgroundClaudeEngine(options: BackgroundClaudeEngineOptions): EngineAdapter {
  const live = new Set<ClaudeAdapter>();

  async function* run(request: EngineRunRequest, signal: AbortSignal): AsyncGenerator<EngineEvent> {
    const cmd = options.resolve();
    if (cmd === null) {
      yield {
        type: 'error',
        runId: request.runId,
        seq: 0,
        code: 'ENGINE_CRASHED',
        message: 'Claude Code is not installed',
        retryable: false,
      };
      return;
    }
    const adapter = new ClaudeAdapter({
      command: cmd.command,
      commandPrefixArgs: cmd.prefixArgs,
      mcpConfig: NO_MCP,
      tools: [],
      model: BACKGROUND_CLAUDE_MODEL,
      maxBudgetUsd: BACKGROUND_CLAUDE_MAX_BUDGET_USD,
      ...(options.cwd !== undefined && { cwd: options.cwd }),
    });
    live.add(adapter);
    try {
      yield* adapter.start(request, signal);
    } finally {
      live.delete(adapter);
      await adapter.closeAll();
    }
  }

  return {
    id: 'claude',
    detect: () => detectInstalledClaude(),
    start: (request, signal) => run(request, signal),
    // Background jobs have no tools, so there is never an approval to answer.
    send: () => Promise.reject(new EngineInputError('UNSUPPORTED', 'Background jobs take no input')),
    async closeAll(): Promise<void> {
      await Promise.all([...live].map((a) => a.closeAll()));
    },
  };
}
