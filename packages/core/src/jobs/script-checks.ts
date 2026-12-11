import { spawn as nodeSpawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { hasExited, killTree, waitForExit } from '../engines/process-tree.js';
import type { CheckContext, EvidenceResult, NamedCheck } from './evidence.js';

/**
 * Named checks for goal mode (P11-B1): a step can be proven by the workspace's own `test`,
 * `build`, `lint` or `typecheck` script passing. The runner runs the script itself, in the bots'
 * workspace, the way npm would (`node_modules/.bin` on the path, through the system shell), so a
 * bot cannot just say the tests pass.
 *
 * The script is the workspace's, which the bot may have written. So:
 * - it runs only once the person has said yes to that exact script text (its pre and post scripts
 *   included) for this job: running it is running a shell command, which always asks (P2-B8);
 * - the check refuses a script that cannot fail (`true`, `exit 0`, `echo …`) or that can hide a
 *   failure (`;`, a new line, `&`, `|`, `||` outside quotes: only `&&` joins commands);
 * - like npm, `pre<name>` runs first and `post<name>` after, and any of them failing fails the
 *   check, all within one time limit;
 * - it runs with a short list of environment variables (no tokens or keys from the app's own
 *   environment), stops it and everything it started after the time limit or when the job is
 *   cancelled, and reports the script it ran, so the person sees what "tests pass" meant.
 */

/** Check name a plan uses → the package.json script it runs. */
export const SCRIPT_CHECKS = {
  tests: 'test',
  build: 'build',
  lint: 'lint',
  typecheck: 'typecheck',
} as const;

export type ScriptCheckName = keyof typeof SCRIPT_CHECKS;

type SpawnFn = (command: string, options: SpawnOptions) => ChildProcess;

export interface ScriptChecksOptions {
  /** The workspace whose package.json is read and where the script runs. */
  readonly cwd: string;
  /** Default 10 minutes. */
  readonly timeoutMs?: number;
  /** The app's environment; only the allowlisted keys reach the script. Default process.env. */
  readonly env?: NodeJS.ProcessEnv;
  readonly platform?: NodeJS.Platform;
  /** Tests. */
  readonly spawn?: SpawnFn;
}

const OUTPUT_KEEP = 4_000;
const SCRIPT_SHOWN = 80;

/** What a script needs to find tools and temp space, and nothing that signs in anywhere. */
const ENV_ALLOW = new Set(
  [
    'PATH',
    'PATHEXT',
    'HOME',
    'USERPROFILE',
    'HOMEDRIVE',
    'HOMEPATH',
    'APPDATA',
    'LOCALAPPDATA',
    'PROGRAMDATA',
    'PROGRAMFILES',
    'PROGRAMFILES(X86)',
    'COMMONPROGRAMFILES',
    'SYSTEMROOT',
    'SYSTEMDRIVE',
    'WINDIR',
    'COMSPEC',
    'TEMP',
    'TMP',
    'TMPDIR',
    'LANG',
    'LC_ALL',
    'LC_CTYPE',
    'TERM',
    'SHELL',
    'USER',
    'USERNAME',
    'LOGNAME',
    'NUMBER_OF_PROCESSORS',
    'PROCESSOR_ARCHITECTURE',
    'OS',
  ].map((k) => k.toUpperCase()),
);

/** The allowlisted environment, with the workspace's `node_modules/.bin` first on the path. */
export function scriptEnv(source: NodeJS.ProcessEnv, cwd: string, platform: NodeJS.Platform = process.platform): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  let pathKey = 'PATH';
  for (const [key, value] of Object.entries(source)) {
    if (value === undefined || !ENV_ALLOW.has(key.toUpperCase())) continue;
    env[key] = value;
    if (key.toUpperCase() === 'PATH') pathKey = key;
  }
  const bin = path.join(cwd, 'node_modules', '.bin');
  const sep = platform === 'win32' ? ';' : ':';
  env[pathKey] = env[pathKey] ? `${bin}${sep}${env[pathKey]}` : bin;
  // A test runner should run once and stop, without colours in the detail.
  env.CI = '1';
  env.NO_COLOR = '1';
  env.FORCE_COLOR = '0';
  return env;
}

const ALWAYS_PASSES = /^(true|:|exit(\s+0)?|echo(\s[^&|;\r\n]*)?|rem(\s[^&|;\r\n]*)?)$/i;

/**
 * Where a script joins commands so that the last one's exit status can stand for the whole even
 * when an earlier one failed. Read in the dialect of the shell the launcher uses: on POSIX `sh`,
 * `;`, a new line, a lone `&` (background), a pipe and `||`, with single and double quotes and
 * backslash escapes; on Windows `cmd.exe`, a new line, a lone `&` (sequence), a pipe and `||`,
 * with double quotes and caret escapes (`^|` is a literal pipe, and `;` joins nothing). Null when
 * the only joiner is `&&`.
 */
export function scriptHidesFailure(script: string, platform: NodeJS.Platform = process.platform): string | null {
  const cmd = platform === 'win32';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < script.length; i++) {
    const c = script[i];
    if (quote) {
      if (!cmd && c === '\\' && quote === '"') i++;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || (!cmd && c === "'")) quote = c;
    else if (c === (cmd ? '^' : '\\')) i++;
    else if (c === ';' && !cmd) return '";"';
    else if (c === '\n' || c === '\r') return 'a new line';
    else if (c === '&') {
      if (script[i + 1] === '&') i++;
      else if (script[i - 1] !== '>' && script[i + 1] !== '>') return '"&"';
    } else if (c === '|') return script[i + 1] === '|' ? '"||"' : '"|"';
  }
  return null;
}

/** True when the script cannot fail, so passing it proves nothing. */
export function scriptCannotFail(script: string): boolean {
  const text = script.trim();
  return text.length === 0 || ALWAYS_PASSES.test(text);
}

const shown = (script: string): string => {
  const one = script.replace(/\s+/g, ' ').trim();
  return one.length <= SCRIPT_SHOWN ? one : `${one.slice(0, SCRIPT_SHOWN - 1)}…`;
};

const lastLine = (output: string): string =>
  output
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .at(-1) ?? '';

interface Scripts {
  readonly pre?: string;
  readonly main: string;
  readonly post?: string;
}

async function readScripts(cwd: string, script: string): Promise<Scripts | { readonly missing: string }> {
  let raw: string;
  try {
    raw = await readFile(path.join(cwd, 'package.json'), 'utf8');
  } catch {
    return { missing: 'the workspace has no package.json' };
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { missing: 'package.json is not valid JSON' };
  }
  const scripts = typeof json === 'object' && json !== null ? (json as { scripts?: unknown }).scripts : undefined;
  const all = typeof scripts === 'object' && scripts !== null ? (scripts as Record<string, unknown>) : {};
  const text = (name: string): string | undefined => (typeof all[name] === 'string' ? (all[name] as string) : undefined);
  const main = text(script);
  if (main === undefined) return { missing: `package.json has no "${script}" script` };
  // Like npm, an empty pre or post script is no script: there is nothing to run or to allow.
  const pre = text(`pre${script}`)?.trim() || undefined;
  const post = text(`post${script}`)?.trim() || undefined;
  return { main, ...(pre !== undefined && { pre }), ...(post !== undefined && { post }) };
}

/** The parts that run, in order: pre, main, post. */
function parts(script: string, scripts: Scripts): [string, string][] {
  const all: [string, string][] = [];
  if (scripts.pre !== undefined) all.push([`pre${script}`, scripts.pre]);
  all.push([script, scripts.main]);
  if (scripts.post !== undefined) all.push([`post${script}`, scripts.post]);
  return all;
}

/** What the person is asked to allow: every part that will run, in order. */
function scriptsShown(script: string, scripts: Scripts): string {
  const lines: string[] = [];
  if (scripts.pre !== undefined) lines.push(`pre${script}: ${scripts.pre}`);
  lines.push(`${script}: ${scripts.main}`);
  if (scripts.post !== undefined) lines.push(`post${script}: ${scripts.post}`);
  return lines.join('\n');
}

/** The key an approval is held under: this workspace, this check, these exact texts. */
function approvalKey(cwd: string, script: string, scripts: Scripts): string {
  return createHash('sha256')
    .update(JSON.stringify([path.resolve(cwd), script, scripts.pre ?? null, scripts.main, scripts.post ?? null]))
    .digest('hex');
}

/**
 * Runs one script with its pre and post scripts and says whether it passed. Never throws. Without
 * the person's yes to these exact texts (`context.approved`), nothing runs: the result carries
 * `approval` for the runner to ask with.
 */
export async function runScriptCheck(
  script: string,
  options: ScriptChecksOptions,
  signal?: AbortSignal,
  context?: CheckContext,
): Promise<EvidenceResult> {
  const found = await readScripts(options.cwd, script);
  if ('missing' in found) return { ok: false, detail: found.missing };
  const label = `the "${script}" script (${shown(found.main)})`;
  if (scriptCannotFail(found.main)) return { ok: false, detail: `${label} cannot fail, so it proves nothing` };
  const platform = options.platform ?? process.platform;
  // Every part that will run is read the same way: a hook that ends in a cleanup after ";" would
  // let the cleanup's success stand for a failed check.
  for (const [name, text] of parts(script, found)) {
    const hides = scriptHidesFailure(text, platform);
    if (!hides) continue;
    const which = name === script ? label : `the "${name}" script (${shown(text)}), which runs with ${label},`;
    return { ok: false, detail: `${which} uses ${hides}, which can hide a failure, so it proves nothing (join commands with "&&")` };
  }
  const key = approvalKey(options.cwd, script, found);
  if (!context?.approved(key)) {
    return { ok: false, detail: `${label} has not been allowed to run`, approval: { key, check: script, runs: scriptsShown(script, found) } };
  }
  if (signal?.aborted) return { ok: false, detail: `${label} was stopped` };

  const timeoutMs = options.timeoutMs ?? 10 * 60_000;
  const deadline = Date.now() + timeoutMs;
  for (const [name, text] of parts(script, found)) {
    const partLabel = name === script ? label : `the "${name}" script (${shown(text)})`;
    const result = await runOne(text, partLabel, options, deadline, timeoutMs, signal);
    if (!result.ok) return result;
  }
  return { ok: true, detail: `${label} passed` };
}

async function runOne(
  text: string,
  label: string,
  options: ScriptChecksOptions,
  deadline: number,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<EvidenceResult> {
  const minutes = Math.round(timeoutMs / 60_000) || 1;
  if (signal?.aborted) return { ok: false, detail: `${label} was stopped` };
  const left = deadline - Date.now();
  if (left <= 0) return { ok: false, detail: `${label} did not finish in ${minutes} min and was stopped` };
  const platform = options.platform ?? process.platform;
  const spawnFn: SpawnFn = options.spawn ?? ((command, opts) => nodeSpawn(command, opts));
  let child: ChildProcess;
  try {
    child = spawnFn(text, {
      cwd: options.cwd,
      shell: true,
      windowsHide: true,
      // Own process group on POSIX so a stop kills what the script started; Windows: taskkill /T.
      detached: platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: scriptEnv(options.env ?? process.env, options.cwd, platform),
    });
  } catch (error) {
    return { ok: false, detail: `${label} could not start: ${error instanceof Error ? error.message : String(error)}` };
  }

  let output = '';
  const keep = (chunk: Buffer | string): void => {
    output = (output + chunk.toString()).slice(-OUTPUT_KEEP);
  };
  child.stdout?.on('data', keep);
  child.stderr?.on('data', keep);

  return await new Promise<EvidenceResult>((resolve) => {
    let settled = false;
    let stoppedFor: 'time' | 'cancel' | null = null;
    const finish = (result: EvidenceResult): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve(result);
    };
    const stop = (why: 'time' | 'cancel'): void => {
      if (stoppedFor || settled) return;
      stoppedFor = why;
      killTree(child);
      // A tree that ignores the kill must not hold the job: settle after a short wait regardless.
      void waitForExit(child, 3_000).then(() => {
        if (!hasExited(child)) child.kill('SIGKILL');
        finish(stoppedResult());
      });
    };
    const stoppedResult = (): EvidenceResult =>
      stoppedFor === 'time'
        ? { ok: false, detail: `${label} did not finish in ${minutes} min and was stopped` }
        : { ok: false, detail: `${label} was stopped` };
    const onAbort = (): void => stop('cancel');
    const timer = setTimeout(() => stop('time'), left);
    signal?.addEventListener('abort', onAbort, { once: true });

    child.once('error', (error) => finish({ ok: false, detail: `${label} could not start: ${error.message}` }));
    child.once('close', (code, sig) => {
      if (stoppedFor) return finish(stoppedResult());
      if (code === 0) return finish({ ok: true, detail: `${label} passed` });
      const tail = lastLine(output);
      const how = code === null ? `was killed (${sig ?? 'signal'})` : `failed (exit ${code})`;
      finish({ ok: false, detail: tail ? `${label} ${how}: ${tail}` : `${label} ${how}` });
    });
  });
}

/** The named checks to register on the EvidenceChecker. */
export function createScriptChecks(options: ScriptChecksOptions): Record<ScriptCheckName, NamedCheck> {
  const checks = {} as Record<ScriptCheckName, NamedCheck>;
  for (const [name, script] of Object.entries(SCRIPT_CHECKS) as [ScriptCheckName, string][]) {
    checks[name] = (signal, context) => runScriptCheck(script, options, signal, context);
  }
  return checks;
}
