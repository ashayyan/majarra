import { randomUUID } from 'node:crypto';
import { chmod, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isSecretLabel, type Machine } from '@majarra/shared';
import { z } from 'zod';
import type { ServedTools } from '../browser/browser-tools.js';
import { GitUnavailableError, runGit } from '../coding/git.js';
import type { ParkForPerson } from '../jobs/god-job.js';
import { machineCwd } from '../machines/machine-command.js';
import type { MachineExec } from '../machines/machine-exec.js';
import type { McpToolHints } from '../mcp/client/mcp-client.js';
import type { BridgeCallContext } from '../mcp/mcp-bridge.js';
import { moveInto } from '../workspace-tools/move-into.js';
import { createWorkspaceGuard } from '../workspace-tools/path-guard.js';

/**
 * `secrets__write_env` on the MCP bridge (2026-12-24). A bot names the secrets the person saved and
 * the variables they go in; Majarra writes them into a `.env` file of the chat's folder. The bot is
 * told the names only: no value is in an answer, an event, a log or a prompt. A file that git would
 * commit is not written. On another computer the text goes there on stdin, never in an argument.
 */

export const SECRET_TOOL_PREFIX = 'secrets__';
const WRITE_ENV = `${SECRET_TOOL_PREFIX}write_env`;
/** It puts a secret of the person in a file, so the policy judges it as a write. */
const HINTS: McpToolHints = { readOnly: false, destructive: false, idempotent: true, openWorld: false };

const ENV_FILE = /^\.env(?:\.[A-Za-z0-9_-]{1,40})*$/;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const ENV_NAMES_MAX = 50;
const ENV_VALUE_MAX = 8_000;
const ENV_BYTES_MAX = 256 * 1024;

const MAJARRAS_OWN = /^(?:god-mode-seal|gmail\.client-secret|own-server\.device-key|telegram\.bot-token|slack\.(?:app|bot)-token|devin\.key|research\..+\.key|api\..+\.key|mcp\..+)$/;
/** Whether this names one of Majarra's own keys and sign-ins in the store. They are never a project's, and each has its own place in Settings. */
export const isMajarrasOwnSecret = (label: string): boolean => MAJARRAS_OWN.test(label);

const argsSchema = z.strictObject({
  path: z.string().min(4).max(500),
  values: z
    .record(z.string().regex(ENV_NAME), z.union([z.strictObject({ value: z.string().max(ENV_VALUE_MAX) }), z.strictObject({ saved: z.string().min(1).max(64) })]))
    .refine((v) => Object.keys(v).length >= 1 && Object.keys(v).length <= ENV_NAMES_MAX),
});

const TOOL = {
  name: WRITE_ENV,
  description:
    'Put settings and the secrets the person saved in Majarra into a .env file of this chat\'s folder. ' +
    'Name a saved secret with {"saved": "its name"}; you never see its value, and never write a key into a file yourself. ' +
    'Give a plain setting with {"value": "..."}. Other lines of the file stay. Git has to ignore the file, so list it in .gitignore first.',
  inputSchema: {
    type: 'object',
    properties: {
      path: { type: 'string', minLength: 4, maxLength: 500, description: 'The file, such as .env, .env.local or api/.env.' },
      values: {
        type: 'object',
        description: 'The variables by name.',
        minProperties: 1,
        maxProperties: ENV_NAMES_MAX,
        propertyNames: { pattern: ENV_NAME.source },
        additionalProperties: {
          oneOf: [
            { type: 'object', properties: { saved: { type: 'string', minLength: 1, maxLength: 64, description: 'The name of a saved secret, such as stripe.key.' } }, required: ['saved'], additionalProperties: false },
            { type: 'object', properties: { value: { type: 'string', maxLength: ENV_VALUE_MAX, description: 'A setting that is not a secret.' } }, required: ['value'], additionalProperties: false },
          ],
        },
      },
    },
    required: ['path', 'values'],
    additionalProperties: false,
  },
} as const;

export interface SecretEnvToolsOptions {
  /** The person's saved secrets (SecretStore); null while they cannot be read. */
  readonly vault: () => { has(label: string): boolean; get(label: string): string | null } | null;
  /** The folder the chat works in, on this PC. */
  readonly folderOf: (threadId: string) => string;
  /** The other computer the chat works on; null for this PC. */
  readonly machineOf: (threadId: string) => Machine | null;
  readonly exec: Pick<MachineExec, 'run'>;
  /** God mode: a secret that is not saved waits in the report. */
  readonly park?: ParkForPerson;
  readonly git?: string;
}

type Result = { readonly text: string; readonly isError: boolean };
type Written = { readonly ok: true; readonly added: readonly string[]; readonly changed: readonly string[] } | { readonly ok: false; readonly why: string };
const failed = (why: string): Result => ({ text: `The file was not written: ${why}.`, isError: true });
const not = (why: string): Written => ({ ok: false, why });

const OUTSIDE = "the path must be inside this chat's folder";
const NO_FILE = 'something that is not a file has that name';
const A_LINK = 'that name is a link to another place';
const TOO_BIG = 'the file there is too big for a .env file';
const committed = (name: string): string => `git would commit it. Add a line "${name}" to .gitignore first (and take the file out of git if it is in it), then call this again`;

export class SecretEnvTools {
  readonly #o: SecretEnvToolsOptions;
  /** A secret a chat asked for that was not saved, until the job asks the person for it. */
  readonly #missing = new Map<string, string>();

  constructor(options: SecretEnvToolsOptions) {
    this.#o = options;
  }

  list(): Promise<{ name: string; description: string; inputSchema: Readonly<Record<string, unknown>> }[]> {
    return Promise.resolve([TOOL]);
  }

  owns(name: string): boolean {
    return name === WRITE_ENV;
  }

  /** For PolicyEngine.connectorHints. */
  hints(fullName: string): { readonly hints: McpToolHints; readonly trusted: boolean } | undefined {
    return fullName === `mcp__majarra__${WRITE_ENV}` ? { hints: HINTS, trusted: true } : undefined;
  }

  /** The secret the chat's bot asked for last that is still not saved, once (JobRunner's `missingSecret`). */
  readonly takeMissing = (threadId: string): string | null => {
    const label = this.#missing.get(threadId);
    this.#missing.delete(threadId);
    return label === undefined || this.#saved(label) ? null : label;
  };

  async call(name: string, args: Readonly<Record<string, unknown>>, signal?: AbortSignal, context: BridgeCallContext = {}): Promise<Result> {
    if (!this.owns(name)) return { text: 'Majarra has no such secrets tool.', isError: true };
    const { threadId } = context;
    if (threadId === undefined) return failed('it can only be called from a chat');
    const parsed = argsSchema.safeParse(args);
    if (!parsed.success) return failed('give a path and values, each {"saved": "the name of a saved secret"} or {"value": "a plain setting"}');
    const { path: file, values } = parsed.data;
    if (!ENV_FILE.test(path.posix.basename(file.replaceAll('\\', '/')))) return failed('only a .env file can be written, such as .env or .env.local');

    const lines = new Map<string, string>();
    const missing: string[] = [];
    for (const [variable, given] of Object.entries(values)) {
      let value: string;
      if ('value' in given) value = given.value;
      else {
        const { saved: label } = given;
        if (isMajarrasOwnSecret(label)) return failed(`"${label}" belongs to Majarra itself and is never given to a project`);
        if (!isSecretLabel(label)) return failed(`"${label}" cannot be the name of a saved secret: use small letters, digits, dots and dashes`);
        const secret = this.#read(label);
        if (secret === undefined) return failed('the saved secrets cannot be read on this computer now');
        if (secret === null) {
          if (!missing.includes(label)) missing.push(label);
          continue;
        }
        value = secret;
      }
      const line = envLine(variable, value);
      if (line === null) return failed(`the value of ${variable} has characters a .env file cannot hold`);
      lines.set(variable, line);
    }
    if (missing.length > 0) return this.#notSaved(threadId, missing);
    this.#missing.delete(threadId);
    if (signal?.aborted) return failed('the call was cancelled');

    let done: Written;
    try {
      const machine = this.#o.machineOf(threadId);
      const folder = this.#o.folderOf(threadId);
      done = machine === null ? await this.#writeHere(folder, file, lines) : await this.#writeThere(machine, machineCwd(machine, folder) ?? '/', file, lines, signal);
    } catch {
      // What went wrong is not passed on: it could hold a part of the text.
      return failed('the file or its folder could not be used');
    }
    if (!done.ok) return failed(done.why);
    const said = [done.added.length > 0 ? `added ${done.added.join(', ')}` : '', done.changed.length > 0 ? `replaced ${done.changed.join(', ')}` : ''].filter((t) => t !== '');
    return { text: `Wrote ${file}: ${said.join('; ')}. The values are not shown to you.`, isError: false };
  }

  #notSaved(threadId: string, missing: readonly string[]): Result {
    const names = missing.map((m) => `"${m}"`).join(', ');
    const none = `no secret is saved as ${names}`;
    let parked = false;
    for (const label of missing) parked = this.#o.park?.(threadId, { kind: 'secret', text: `Save a secret with the name "${label}"`, about: label }) === true || parked;
    if (parked) return failed(`${none}. The person was told, and this step waits for them. Do everything else you can without it, then end this step`);
    this.#missing.set(threadId, missing[0] ?? '');
    return failed(`${none}. Ask the person to save ${missing.length === 1 ? 'it' : 'them'} in Majarra's settings under exactly ${missing.length === 1 ? 'that name' : 'those names'}, not in the chat`);
  }

  #saved(label: string): boolean {
    try {
      return this.#o.vault()?.has(label) ?? false;
    } catch {
      return false;
    }
  }

  /** Null when nothing is saved under the name, undefined when the store cannot be read. */
  #read(label: string): string | null | undefined {
    try {
      return this.#o.vault()?.get(label);
    } catch {
      return undefined;
    }
  }

  async #writeHere(folder: string, file: string, lines: ReadonlyMap<string, string>): Promise<Written> {
    const guard = createWorkspaceGuard(folder);
    const placed = await guard.place(file);
    if (!placed.ok || !placed.path.inside) return not(OUTSIDE);
    const full = placed.path.real;
    const name = path.basename(full);
    if (!ENV_FILE.test(name)) return not(A_LINK);
    const dir = path.dirname(full);
    const there = placed.path.exists ? await stat(full) : null;
    if (there !== null && !there.isFile()) return not(NO_FILE);
    if (there !== null && there.size > ENV_BYTES_MAX) return not(TOO_BIG);
    if (!(await this.#ignoredHere(folder, dir, name))) return not(committed(name));

    const { text, added, changed } = mergeEnv(there === null ? '' : await readFile(full, 'utf8'), lines);
    const temp = path.join(dir, `.env.${randomUUID()}`);
    try {
      await writeFile(temp, text, { flag: 'wx', mode: 0o600 });
      if (there !== null) await chmod(temp, there.mode & 0o777);
      const still = (): Promise<boolean> => guard.still(placed.path);
      if (!(await still()) || !(await moveInto(temp, full, { still }))) return not('the file moved while it was being written');
    } finally {
      await unlink(temp).catch(() => undefined);
    }
    return { ok: true, added, changed };
  }

  async #ignoredHere(folder: string, dir: string, name: string): Promise<boolean> {
    try {
      const { code } = await runGit(this.#o.git ?? 'git', ['check-ignore', '-q', '--', name], { cwd: dir, timeoutMs: 10_000 });
      if (code === 0 || code === 1) return code === 0;
    } catch (error) {
      if (!(error instanceof GitUnavailableError)) throw error;
    }
    // Not under git yet, or no git here: the file has to be listed before a first commit can take it.
    for (const at of new Set([dir, folder])) {
      if (listsEnv(await readFile(path.join(at, '.gitignore'), 'utf8').catch(() => ''), name, at === dir)) return true;
    }
    return false;
  }

  async #writeThere(machine: Machine, folder: string, file: string, lines: ReadonlyMap<string, string>, signal: AbortSignal | undefined): Promise<Written> {
    const options = { cwd: folder, maxBytes: ENV_BYTES_MAX * 2, ...(signal && { signal }) };
    const seen = await this.#o.exec.run(machine.id, ['sh', '-c', LOOK, 'majarra', file, String(ENV_BYTES_MAX)], options);
    if (seen.ended !== 'exit') return not('the connected computer did not answer');
    const why = LOOK_SAID[seen.code ?? -1];
    if (why !== undefined) return not(why);
    const name = path.posix.basename(file);
    // 10: git ignores it. 11: no git there, and what follows is .gitignore up to a NUL, then the file.
    if (seen.code !== 10 && seen.code !== 11) return not(seen.code === 9 ? committed(name) : 'the folder on the connected computer could not be used');
    const cut = seen.stdout.indexOf('\0');
    if (seen.code === 11 && !listsEnv(seen.stdout.slice(0, cut), name, true)) return not(committed(name));

    const { text, added, changed } = mergeEnv(seen.stdout.slice(cut + 1), lines);
    const put = await this.#o.exec.run(machine.id, ['sh', '-c', PUT, 'majarra', file], { ...options, stdin: text });
    return put.ended === 'exit' && put.code === 0 ? { ok: true, added, changed } : not('the connected computer did not take it');
  }
}

const LOOK_SAID: Readonly<Record<number, string>> = { 3: OUTSIDE, 4: A_LINK, 5: NO_FILE, 6: TOO_BIG };
/** Goes to the file's folder, by its real path, and only when that is in the chat's folder. */
const ENTER = 'top=$(pwd -P); d=$(dirname -- "$1"); f=$(basename -- "$1"); cd -P -- "$d" 2>/dev/null || exit 3; case "$(pwd -P)/" in "${top%/}/"*) ;; *) exit 3 ;; esac; [ -L "$f" ] && exit 4; [ -e "$f" ] && { [ -f "$f" ] || exit 5; }';
const LOOK = `${ENTER}
[ -f "$f" ] && [ "$(wc -c <"$f")" -gt "$2" ] && exit 6
git check-ignore -q -- "$f" 2>/dev/null; c=$?
[ $c -eq 1 ] && exit 9
[ $c -eq 0 ] || { [ -f .gitignore ] && head -c 65536 .gitignore; }
printf '\\000'; [ -f "$f" ] && cat -- "$f"
[ $c -eq 0 ] && exit 10; exit 11`;
/** The text comes on stdin. A file that is there keeps its owner and rights; a new one is the user's alone. */
const PUT = `${ENTER}
umask 077; t=$(mktemp) || exit 7; trap 'rm -f "$t"' EXIT
cat >"$t" && [ -s "$t" ] && cat "$t" >"$f"`;

/** A .gitignore that names the file, or every .env file, and does not take it back. */
function listsEnv(gitignore: string, name: string, beside: boolean): boolean {
  const names = new Set([name, '.env*', ...(name === '.env' ? [] : ['.env.*'])]);
  let listed = false;
  for (const raw of gitignore.split(/\r?\n/)) {
    const back = raw.startsWith('!');
    const line = raw.slice(back ? 1 : 0).trim();
    if (names.has(line) || (beside && names.has(line.replace(/^\//, '')))) listed = !back;
  }
  return listed;
}

/** One variable as every common reader of .env files takes it; null when none would read it right. */
function envLine(name: string, value: string): string | null {
  const text = value.replace(/\r\n?/g, '\n');
  if (text.includes('\0')) return null;
  if (/^[A-Za-z0-9_.:/@%+,=-]*$/.test(text)) return `${name}=${text}`;
  if (!/['\n]/.test(text)) return `${name}='${text}'`;
  return /["\\$`]/.test(text) ? null : `${name}="${text.replaceAll('\n', '\\n')}"`;
}

/** The file with the lines put in: a variable that is there keeps its place, the rest go at the end. */
function mergeEnv(before: string, lines: ReadonlyMap<string, string>): { readonly text: string; readonly added: string[]; readonly changed: string[] } {
  const out: string[] = [];
  const changed: string[] = [];
  const old = before === '' ? [] : before.replace(/\r?\n$/, '').split(/\r?\n/);
  for (let i = 0; i < old.length; i++) {
    const first = old[i] ?? '';
    const found = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(["'`]?)(.*)$/.exec(first);
    const [, name = '', quote = '', rest = ''] = found ?? [];
    // A quoted value can go on over more lines; they belong to it.
    let last = i;
    if (quote !== '' && !rest.includes(quote)) {
      const end = old.findIndex((line, n) => n > i && line.includes(quote));
      if (end !== -1) last = end;
    }
    const line = lines.get(name);
    if (line === undefined) out.push(...old.slice(i, last + 1));
    else if (!changed.includes(name)) {
      out.push(line);
      changed.push(name);
    }
    i = last;
  }
  const added = [...lines.keys()].filter((name) => !changed.includes(name));
  out.push(...added.map((name) => lines.get(name) ?? ''));
  return { text: `${out.join('\n')}\n`, added, changed };
}

/** The secrets tool beside the ones already served. A failing list below still offers it. */
export function withSecretTools(rest: ServedTools, secrets: SecretEnvTools): ServedTools {
  return {
    async list(context) {
      const own = await secrets.list();
      const theirs = await rest.list(context).catch((): Awaited<ReturnType<ServedTools['list']>> => []);
      return [...own, ...theirs.filter((t) => !secrets.owns(t.name))];
    },
    call(name, args, signal, context) {
      return secrets.owns(name) ? secrets.call(name, args, signal, context) : rest.call(name, args, signal, context);
    },
  };
}
