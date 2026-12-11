import { statSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

/** How to start the user's Claude Code CLI without a shell. */
export interface ClaudeCommand {
  readonly command: string;
  /** Arguments placed before the CLI's own (a cli.js path when the CLI runs on node). */
  readonly prefixArgs: readonly string[];
}

export interface ResolveClaudeDeps {
  readonly platform: NodeJS.Platform;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly homedir: string;
  readonly isFile: (file: string) => boolean;
  readonly readText: (file: string) => string | null;
}

/** Quoted targets in npm, pnpm and yarn .cmd shims: "%dp0%\..." or "%~dp0\...". */
const SHIM_TARGET = /"%~?dp0%?\\([^"%]+?\.(?:exe|js|cjs|mjs))"/gi;

function envValue(env: ResolveClaudeDeps['env'], name: string, platform: NodeJS.Platform): string | undefined {
  if (platform !== 'win32') return env[name];
  // Windows env names are case-insensitive ("Path" is common).
  const key = Object.keys(env).find((k) => k.toLowerCase() === name.toLowerCase());
  return key === undefined ? undefined : env[key];
}

/** PATH entries (absolute only) plus the native installer's ~/.local/bin, in search order. */
export function searchDirs(deps: ResolveClaudeDeps): string[] {
  const { platform, env } = deps;
  const p = platform === 'win32' ? path.win32 : path.posix;
  const raw = envValue(env, 'PATH', platform) ?? '';
  const dirs = raw
    .split(platform === 'win32' ? ';' : ':')
    .map((d) => d.trim().replace(/^"(.*)"$/, '$1'))
    .filter((d) => d.length > 0 && p.isAbsolute(d));
  // The native installer's default location, for apps started before PATH was updated.
  const home = (platform === 'win32' ? envValue(env, 'USERPROFILE', platform) : undefined) ?? deps.homedir;
  if (home) dirs.push(p.join(home, '.local', 'bin'));
  return dirs;
}

function findNodeExe(deps: ResolveClaudeDeps, dirs: readonly string[]): string | null {
  for (const dir of dirs) {
    const node = path.win32.join(dir, 'node.exe');
    if (deps.isFile(node)) return node;
  }
  return null;
}

/** Follow a .cmd shim to what it launches; null if the target is missing or unknown. */
function fromShim(deps: ResolveClaudeDeps, shim: string, dirs: readonly string[]): ClaudeCommand | null {
  const text = deps.readText(shim);
  if (text === null) return null;
  const dir = path.win32.dirname(shim);
  const targets = [...text.matchAll(SHIM_TARGET)]
    .map((m) => m[1] ?? '')
    .filter((t) => !/(^|\\)node\.exe$/i.test(t));
  const rel = targets.at(-1);
  if (rel === undefined) return null;
  const target = path.win32.join(dir, rel);
  if (!deps.isFile(target)) return null;
  if (/\.exe$/i.test(target)) return { command: target, prefixArgs: [] };
  const local = path.win32.join(dir, 'node.exe');
  const node = deps.isFile(local) ? local : findNodeExe(deps, dirs);
  return node === null ? null : { command: node, prefixArgs: [target] };
}

/**
 * Find a CLI (`claude`, `codex`…) the way a shell would, but return something spawnable without a
 * shell: `<name>.exe` directly, or the target behind an npm/pnpm `<name>.cmd` shim. Reads only
 * PATH entries and shim files; never the CLI's config or credentials (AC5).
 */
export function resolveCliCommand(name: string, deps: ResolveClaudeDeps): ClaudeCommand | null {
  const dirs = searchDirs(deps);
  if (deps.platform !== 'win32') {
    for (const dir of dirs) {
      const file = path.posix.join(dir, name);
      if (deps.isFile(file)) return { command: file, prefixArgs: [] };
    }
    return null;
  }
  for (const dir of dirs) {
    const exe = path.win32.join(dir, `${name}.exe`);
    if (deps.isFile(exe)) return { command: exe, prefixArgs: [] };
    const shim = path.win32.join(dir, `${name}.cmd`);
    if (deps.isFile(shim)) {
      const resolved = fromShim(deps, shim, dirs);
      if (resolved) return resolved;
    }
  }
  return null;
}

/** The Claude Code CLI (P1-B3): claude.exe, or the target behind claude.cmd. */
export function resolveClaudeCommand(deps: ResolveClaudeDeps): ClaudeCommand | null {
  return resolveCliCommand('claude', deps);
}

/** Real file system and environment. */
export function systemResolveDeps(
  env: Readonly<Record<string, string | undefined>> = process.env,
  home: string = homedir(),
): ResolveClaudeDeps {
  return {
    platform: process.platform,
    env,
    homedir: home,
    isFile: (file) => {
      try {
        return statSync(file).isFile();
      } catch {
        return false;
      }
    },
    readText: (file) => {
      try {
        return readFileSync(file, 'utf8');
      } catch {
        return null;
      }
    },
  };
}
