import { execFile } from 'node:child_process';
import type { EngineDetectResult } from '@majarra/shared';
import { engineEnv } from '../engine-env.js';
import { resolveClaudeCommand, systemResolveDeps, type ClaudeCommand } from './resolve-claude.js';

const DETECT_TIMEOUT_MS = 10_000;

const isShellShim = (command: string): boolean => /\.(cmd|bat)$/i.test(command);

interface RunOutput {
  readonly ok: boolean;
  readonly stdout: string;
}

function run(cmd: ClaudeCommand, args: readonly string[], env: NodeJS.ProcessEnv): Promise<RunOutput> {
  return new Promise((resolve) => {
    execFile(
      cmd.command,
      [...cmd.prefixArgs, ...args],
      { timeout: DETECT_TIMEOUT_MS, windowsHide: true, env, maxBuffer: 256 * 1024 },
      (err, stdout) => resolve({ ok: !err, stdout: String(stdout) }),
    );
  });
}

/** `loggedIn` from `claude auth status --json`; undefined when the output is not that shape. */
function loggedIn(stdout: string): boolean | undefined {
  try {
    const parsed: unknown = JSON.parse(stdout);
    if (typeof parsed === 'object' && parsed !== null && 'loggedIn' in parsed) {
      const value = (parsed as { loggedIn: unknown }).loggedIn;
      return typeof value === 'boolean' ? value : undefined;
    }
  } catch {
    // Not JSON: an older CLI without `auth status`.
  }
  return undefined;
}

/**
 * Detect one Claude Code CLI (P1-B3): `--version`, then `auth status --json`, which exits 1
 * and says `loggedIn: false` when signed out. Sign-in is read only from the CLI's own status
 * output, never from token files, and nothing but state and version leaves this function.
 */
export async function detectClaudeCli(cmd: ClaudeCommand, env: NodeJS.ProcessEnv): Promise<EngineDetectResult> {
  if (isShellShim(cmd.command)) return { state: 'not_installed' };
  const ver = await run(cmd, ['--version'], env);
  const version = /\d+\.\d+\.\d+/.exec(ver.stdout)?.[0];
  if (!ver.ok || version === undefined) return { state: 'not_installed' };
  const status = await run(cmd, ['auth', 'status', '--json'], env);
  const signedIn = loggedIn(status.stdout);
  if (signedIn === undefined) return { state: 'unsupported_version', version };
  return { state: signedIn ? 'ready' : 'signed_out', version };
}

export interface DetectInstalledOptions {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly homedir?: string;
}

/** Find the user's Claude Code (PATH, npm shims, ~/.local/bin) and detect its state. */
export async function detectInstalledClaude(options: DetectInstalledOptions = {}): Promise<EngineDetectResult> {
  const env = options.env ?? process.env;
  const cmd = resolveClaudeCommand(systemResolveDeps(env, options.homedir));
  if (cmd === null) return { state: 'not_installed' };
  // Asked the way a turn runs, so a sign-in the engine would not have does not count.
  return detectClaudeCli(cmd, engineEnv('claude', env));
}
