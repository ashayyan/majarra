import {
  ClaudeAdapter,
  EngineInputError,
  detectInstalledClaude,
  type ClaudeCommand,
  type EngineAdapter,
  type EngineRunRequest,
  type EngineWarmRequest,
} from '@majarra/core';
import type { EngineDetectResult, EngineEvent, EngineInput } from '@majarra/shared';

/** Claude Code's built-in tools a run may ask for. Each call still waits for an approval. */
export const CLAUDE_TOOLS: readonly string[] = ['Read', 'Glob', 'Grep', 'Bash', 'Edit', 'Write'];

export interface ClaudeEngineOptions {
  /** Finds the user's CLI; called per run so an install after launch is picked up. */
  readonly resolve: () => ClaudeCommand | null;
  /** `--mcp-config` JSON (the localhost bridge). */
  readonly mcpConfig: string;
  readonly cwd?: string;
  readonly detect?: () => Promise<EngineDetectResult>;
}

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
        }),
      };
      made.add(cached.adapter);
    }
    return cached.adapter;
  };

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
      const cmd = options.resolve();
      return cmd === null ? false : adapterFor(cmd).prewarm(request);
    },
    // Kill switch / app quit: every warm Claude process ends, with its process tree (ADR 0001).
    async closeAll(): Promise<void> {
      await Promise.all([...made].map((a) => a.closeAll()));
    },
  };
}
