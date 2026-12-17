export interface ClaudeArgsOptions {
  /** JSON for `--mcp-config`; with `--strict-mcp-config` it is the only MCP config used. */
  readonly mcpConfig: string;
  /** Built-in tools the run may use. Empty means none. */
  readonly tools: readonly string[];
  readonly model?: string;
  /** Model teams: Claude Code's own `--effort` value (shared ENGINE_EFFORT.claude). */
  readonly effort?: string;
  readonly maxBudgetUsd?: number;
  /** Role/system text added to Claude Code's own system prompt; fixed per warm session (ADR 0001). */
  readonly appendSystemPrompt?: string;
  /**
   * Tools that must always prompt (approval level ask_always, P2-B8), passed as `--settings`
   * permission "ask" rules. Claude Code applies `--settings` even with `--setting-sources ''`;
   * an ask rule makes it route the call to our permission prompt instead of running a read in its
   * working folder unasked. Empty or absent: no `--settings` at all.
   */
  readonly askTools?: readonly string[];
  /**
   * Claude Code hooks (P9-B3: output trimming, a PostToolUse http hook to the bridge), sent in the
   * same `--settings` as the ask rules. Absent: no hooks; the user's own never load.
   */
  readonly hooks?: Readonly<Record<string, unknown>>;
}

const TOOL_NAME = /^[A-Za-z0-9_]+$/;
/** The values `claude --effort` takes. */
const CLAUDE_EFFORTS: ReadonlySet<string> = new Set(['low', 'medium', 'high', 'xhigh', 'max']);
const MODEL_NAME = /^[A-Za-z0-9][A-Za-z0-9._:\-[\]]*$/;

/**
 * argv for a headless Claude Code run (docs/trials/T1.md). The prompt never goes on the
 * command line: it is written to stdin as a stream-json user message. Settings, hooks,
 * plugins and the user's own MCP servers are left out, and every permission prompt is
 * sent to us over stdio. Sign-in stays with the CLI: no --bare, no API-key mode.
 */
export function buildClaudeArgs(options: ClaudeArgsOptions): string[] {
  for (const tool of [...options.tools, ...(options.askTools ?? [])]) {
    if (!TOOL_NAME.test(tool)) throw new Error(`Invalid Claude tool name: ${JSON.stringify(tool)}`);
  }
  const args = [
    '-p',
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    '--verbose',
    // stream_event lines with token deltas, so text shows while the model writes (P1.5-B2).
    '--include-partial-messages',
    '--strict-mcp-config',
    '--mcp-config',
    options.mcpConfig,
    '--setting-sources',
    '',
    '--no-session-persistence',
    '--tools',
    options.tools.join(','),
    '--permission-mode',
    'default',
    '--permission-prompt-tool',
    'stdio',
  ];
  if (options.model !== undefined) {
    if (!MODEL_NAME.test(options.model)) throw new Error(`Invalid Claude model name: ${JSON.stringify(options.model)}`);
    args.push('--model', options.model);
  }
  if (options.effort !== undefined) {
    if (!CLAUDE_EFFORTS.has(options.effort)) throw new Error(`Invalid Claude effort: ${JSON.stringify(options.effort)}`);
    args.push('--effort', options.effort);
  }
  if (options.maxBudgetUsd !== undefined) {
    if (!Number.isFinite(options.maxBudgetUsd) || options.maxBudgetUsd <= 0) {
      throw new Error('maxBudgetUsd must be a positive number');
    }
    args.push('--max-budget-usd', String(options.maxBudgetUsd));
  }
  const asks = options.askTools !== undefined && options.askTools.length > 0;
  if (asks || options.hooks !== undefined) {
    args.push(
      '--settings',
      JSON.stringify({
        ...(asks && { permissions: { ask: [...(options.askTools ?? [])] } }),
        ...(options.hooks !== undefined && { hooks: options.hooks }),
      }),
    );
  }
  if (options.appendSystemPrompt !== undefined) args.push('--append-system-prompt', options.appendSystemPrompt);
  return args;
}
