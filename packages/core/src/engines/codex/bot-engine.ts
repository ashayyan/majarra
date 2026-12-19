import { resolveCliCommand, type ResolveClaudeDeps } from '../claude/resolve-claude.js';
import { enginePolicy } from '../engine-policy.js';
import { CodexEngine, type CodexEngineOptions } from './codex-engine.js';

export interface CodexBotEngineOptions extends Omit<CodexEngineOptions, 'id' | 'command' | 'commandPrefixArgs'> {
  /** How to look for the installed CLI (systemResolveDeps in main). */
  readonly resolveDeps: ResolveClaudeDeps;
}

/**
 * The adapter for bots on the `codex` engine (P3-B1 wiring): the person's installed Codex CLI,
 * found on PATH (codex.exe, or the node script behind npm's codex.cmd), driven as `codex
 * app-server`. Majarra never downloads it and never signs in for it: the person runs `codex login`
 * themselves (AC5). Refuses while the policy row says the terms are not checked (D24).
 *
 * When the CLI is not on PATH it still builds, with the bare command name: the first turn then
 * fails to start it and reports it missing, and a later engine (the next app start) finds it.
 */
export function createCodexBotEngine(options: CodexBotEngineOptions): CodexEngine {
  const policy = enginePolicy('codex');
  if (!policy?.termsChecked || policy.acpAgentId !== null) throw new Error('Engine codex is not enabled');
  const { resolveDeps, ...rest } = options;
  // On another machine (2026-12-19) the CLI is found there, by its plain name.
  const found = options.launcher ? null : resolveCliCommand('codex', resolveDeps);
  const command = found?.command ?? (resolveDeps.platform === 'win32' && !options.launcher ? 'codex.exe' : 'codex');
  return new CodexEngine({
    ...rest,
    id: 'codex',
    command,
    ...(found !== null && found.prefixArgs.length > 0 && { commandPrefixArgs: found.prefixArgs }),
  });
}
