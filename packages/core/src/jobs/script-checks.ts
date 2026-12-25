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

/** Another computer the scripts are read and run on (evidence-place.ts). It has a POSIX shell. */
export interface ScriptComputer {
  /** Null when there is no package.json. */
  readPackage(): Promise<string | null>;
  run(command: string, timeoutMs: number, signal?: AbortSignal): Promise<{ readonly code: number | null; readonly output: string; readonly stopped: 'time' | 'cancel' | null }>;
}

export interface ScriptChecksOptions {
  /** The workspace whose package.json is read and where the script runs. */
  readonly cwd: string;
  /** Read and run there instead of on this PC; `cwd` then only names the place. */
  readonly computer?: ScriptComputer;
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

/** One command that exits 0 whatever happens: a placeholder, not a check. */
const ALWAYS_PASSES = /^@?(true|:|exit(\s+(\/b\s+)?0)?|echo(\s[\s\S]*)?|echo\.|rem(\s[\s\S]*)?)$/i;

interface Command {
  /** The command's text, with POSIX comments taken out. */
  readonly text: string;
  /** It redirects to or from a file, which can fail (a missing folder, no permission). */
  readonly redirects: boolean;
}

interface Scanned {
  /** The first joiner that can hide a failure, or null. */
  readonly hides: string | null;
  /** The commands joined by `&&`. */
  readonly commands: readonly Command[];
}

/** A word ends at a blank or at a character the shell reads as an operator. */
const WORD_END = /[\s;&|<>()]/;

/**
 * Whether the redirection starting at `i` (a `<` or `>`) can fail. Duplicating or closing a
 * descriptor (`>&2`, `2>&1`, `>&-`) and the null device cannot; a file can.
 */
function redirectCanFail(script: string, i: number, cmd: boolean): boolean {
  let j = i + 1;
  while (j < script.length && '<>|'.includes(script[j] as string)) j++;
  if (script[j] === '&') {
    let k = j + 1;
    while (k < script.length && /[0-9-]/.test(script[k] as string)) k++;
    if (k > j + 1 && (k === script.length || WORD_END.test(script[k] as string))) return false;
  }
  while (script[j] === ' ' || script[j] === '\t') j++;
  let k = j;
  while (k < script.length && !WORD_END.test(script[k] as string)) k++;
  const target = script.slice(j, k);
  return !(cmd ? /^nul$/i : /^\/dev\/null$/).test(target);
}

/**
 * Reads a script the way the launcher's shell will. On POSIX `sh`: single and double quotes,
 * backslash escapes, and a comment from an unquoted `#` that starts a word to the end of its line.
 * A word starts after a space or a tab only (a no-break space is part of the word, as in `sh`), and
 * a `#` inside a parameter expansion (`${TAGS:-unit #fast}`) is part of it, not a comment.
 * On Windows `cmd.exe`: double quotes and caret escapes, and no comments inside a line.
 * Line breaks with nothing before them or nothing after them join no commands.
 */
function scan(script: string, platform: NodeJS.Platform): Scanned {
  const cmd = platform === 'win32';
  const commands: Command[] = [];
  let current = '';
  let redirects = false;
  let quote: '"' | "'" | null = null;
  let wordStart = true;
  let braces = 0;
  const done = (hides: string | null): Scanned => ({ hides, commands: [...commands, { text: current.trim(), redirects }] });
  for (let i = 0; i < script.length; i++) {
    const c = script[i] as string;
    if (quote) {
      current += c;
      if (!cmd && c === '\\' && quote === '"') current += script[++i] ?? '';
      else if (c === quote) quote = null;
      continue;
    }
    if (!cmd && c === '#' && wordStart && braces === 0) {
      // The comment runs to the end of its line; the line break itself still joins.
      while (i + 1 < script.length && script[i + 1] !== '\n' && script[i + 1] !== '\r') i++;
      continue;
    }
    if (c === '"' || (!cmd && c === "'")) {
      quote = c;
      current += c;
      wordStart = false;
    } else if (c === (cmd ? '^' : '\\')) {
      current += c + (script[++i] ?? '');
      wordStart = false;
    } else if (c === ';' && !cmd) return done('";"');
    else if (c === '\n' || c === '\r') {
      // Only a line break with a command on each side joins them.
      const before = commands.length > 0 || current.trim().length > 0;
      if (before && script.slice(i + 1).trim().length > 0) return done('a new line');
      current += ' ';
      wordStart = true;
    }
    else if (c === '&') {
      if (script[i + 1] === '&') {
        i++;
        commands.push({ text: current.trim(), redirects });
        current = '';
        redirects = false;
        wordStart = true;
      } else if (script[i - 1] !== '>' && script[i + 1] !== '>') return done('"&"');
      else {
        current += c;
        wordStart = true;
      }
    } else if (c === '|') return done(script[i + 1] === '|' ? '"||"' : '"|"');
    else if (!cmd && c === '$' && script[i + 1] === '{') {
      braces++;
      current += '${';
      i++;
      wordStart = false;
    } else {
      if (c === '}' && braces > 0) braces--;
      if ((c === '<' || c === '>') && redirectCanFail(script, i, cmd)) redirects = true;
      current += c;
      wordStart = c === ' ' || c === '\t' || c === '<' || c === '>' || c === '(';
    }
  }
  return done(null);
}

/**
 * Where a script joins commands so that the last one's exit status can stand for the whole even
 * when an earlier one failed. Read in the dialect of the shell the launcher uses: on POSIX `sh`,
 * `;`, a new line, a lone `&` (background), a pipe and `||`, with single and double quotes and
 * backslash escapes; on Windows `cmd.exe`, a new line, a lone `&` (sequence), a pipe and `||`,
 * with double quotes and caret escapes (`^|` is a literal pipe, and `;` joins nothing). Null when
 * the only joiner is `&&`.
 */
export function scriptHidesFailure(script: string, platform: NodeJS.Platform = process.platform): string | null {
  return scan(script, platform).hides;
}

/**
 * True when the script cannot fail, so passing it proves nothing: every command it joins with
 * `&&` is a placeholder (`echo`, `true`, `exit 0`…), read in the same shell dialect as
 * scriptHidesFailure. A command that writes or reads a file (`echo x > dist/out`) can fail, so it
 * is not a placeholder; one that only writes to the null device or another descriptor still is.
 * A script that hides a failure is refused for that reason instead.
 */
export function scriptCannotFail(script: string, platform: NodeJS.Platform = process.platform): boolean {
  const scanned = scan(script, platform);
  if (scanned.hides !== null) return false;
  return scanned.commands.every(({ text, redirects }) => text.length === 0 || (!redirects && ALWAYS_PASSES.test(text)));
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

async function readScripts({ cwd, computer }: ScriptChecksOptions, script: string): Promise<Scripts | { readonly missing: string }> {
  const raw = await (computer ? computer.readPackage() : readFile(path.join(cwd, 'package.json'), 'utf8').catch(() => null));
  if (raw === null) return { missing: 'the workspace has no package.json' };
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
  // Like npm, an empty pre or post script is no script: there is nothing to run or to allow. Any
  // other is kept exactly as written, so the shell gets the same text the person allowed.
  const hook = (name: string): string | undefined => {
    const value = text(name);
    return value?.trim() ? value : undefined;
  };
  const pre = hook(`pre${script}`);
  const post = hook(`post${script}`);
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

/** A character that could break a line, or hide where one part ends, when the text is shown. */
const breaksShown = (code: number): boolean => code < 0x20 || code === 0x7f || code === 0x85 || code === 0x2028 || code === 0x2029;

/**
 * One part as shown: as written, or quoted and escaped when it holds a line break or other control
 * character, or starts with a quote. So each line of the prompt is exactly one part, and two
 * different sets of scripts never read the same (a yes after a restart is matched on this text).
 */
export function partShown(text: string): string {
  let plain = !text.startsWith('"');
  for (let i = 0; plain && i < text.length; i++) plain = !breaksShown(text.charCodeAt(i));
  if (plain) return text;
  return JSON.stringify(text).replace(/[\u007f\u0085\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

/** What the person is asked to allow: every part that will run, in order, one line each. */
function scriptsShown(script: string, scripts: Scripts): string {
  return parts(script, scripts)
    .map(([name, text]) => `${name}: ${partShown(text)}`)
    .join('\n');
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
  const found = await readScripts(options, script);
  if ('missing' in found) return { ok: false, detail: found.missing };
  const label = `the "${script}" script (${shown(found.main)})`;
  const platform = options.computer ? 'linux' : (options.platform ?? process.platform);
  if (scriptCannotFail(found.main, platform)) return { ok: false, detail: `${label} cannot fail, so it proves nothing` };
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
    return { ok: false, detail: `${label} has not been allowed to run`, approval: { key, check: script, runs: scriptsShown(script, found), command: parts(script, found).map(([, text]) => text).join(' && ') } };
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

function ended(label: string, code: number | null, why: string, output: string): EvidenceResult {
  if (code === 0) return { ok: true, detail: `${label} passed` };
  const tail = lastLine(output);
  const how = code === null ? `was killed (${why})` : `failed (exit ${code})`;
  return { ok: false, detail: tail ? `${label} ${how}: ${tail}` : `${label} ${how}` };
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
  if (options.computer) {
    const said = await options.computer.run(text, left, signal);
    if (said.stopped === 'time') return { ok: false, detail: `${label} did not finish in ${minutes} min and was stopped` };
    if (said.stopped === 'cancel') return { ok: false, detail: `${label} was stopped` };
    return ended(label, said.code, 'the connected computer did not answer', said.output);
  }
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
      finish(ended(label, code, sig ?? 'signal', output));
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
