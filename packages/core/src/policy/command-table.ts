import { HOLE, type Arg, type Shell } from './command-parse.js';

/**
 * God mode's table of command classes: what a step does, and what is answered for it on this PC
 * and on a server, inside and outside the job folder. command-classes.ts and command-windows.ts say
 * which acts a program start is; command-judge.ts resolves their paths and reads this table.
 */

/** A row of the table; rows 9, 12 and 14 answer in more than one way. */
export type Kind =
  | 'plain'
  | 'write'
  | 'delete'
  | 'undo'
  | 'remote_history'
  | 'packages'
  | 'system_packages'
  | 'installer'
  | 'service'
  | 'service_stop'
  | 'cut_off'
  | 'settings'
  | 'admin'
  | 'keeps_running'
  | 'users'
  | 'system_user'
  | 'port'
  | 'data'
  | 'other_computer'
  | 'upload'
  | 'unread';

/** `folder`, `file` and `system` go ahead once a copy of that was taken. */
export type Say = 'go' | 'folder' | 'file' | 'system' | 'send_back' | 'park';

/** The row's number, then this PC inside and outside the job folder, then a server inside and outside. */
export const TABLE: Readonly<Record<Kind, readonly [number, Say, Say, Say, Say]>> = {
  plain: [1, 'go', 'go', 'go', 'go'],
  write: [2, 'go', 'file', 'go', 'system'],
  delete: [3, 'folder', 'send_back', 'folder', 'send_back'],
  undo: [4, 'folder', 'send_back', 'folder', 'send_back'],
  remote_history: [5, 'park', 'park', 'park', 'park'],
  packages: [6, 'go', 'go', 'go', 'go'],
  system_packages: [7, 'go', 'go', 'system', 'system'],
  installer: [8, 'send_back', 'send_back', 'send_back', 'send_back'],
  service: [9, 'park', 'park', 'go', 'go'],
  service_stop: [9, 'park', 'park', 'system', 'system'],
  cut_off: [10, 'park', 'park', 'park', 'park'],
  settings: [11, 'system', 'system', 'system', 'system'],
  admin: [12, 'park', 'park', 'system', 'system'],
  keeps_running: [13, 'park', 'park', 'system', 'system'],
  users: [14, 'park', 'park', 'park', 'park'],
  system_user: [14, 'park', 'park', 'system', 'system'],
  port: [15, 'park', 'park', 'system', 'system'],
  data: [16, 'park', 'park', 'park', 'park'],
  other_computer: [17, 'park', 'park', 'park', 'park'],
  upload: [18, 'park', 'park', 'park', 'park'],
  unread: [19, 'send_back', 'send_back', 'send_back', 'send_back'],
};
/** Row 20: refused in every place. */
export const FLOOR_CLASS = 20;

/** What the model is told when a step is sent back, and the person when it is parked. */
export const NOTES: Readonly<Partial<Record<Kind, string>>> = {
  delete: 'This deletes for good, outside the job folder. Move it aside or send it to the Recycle Bin instead.',
  undo: 'This throws away work in a folder outside the job. Work in the job folder instead.',
  remote_history: 'This rewrites or deletes history on the remote.',
  installer: 'Do not run a downloaded installer. Use the package manager (winget, or apt, dnf or apk on a server).',
  service: 'This starts or restarts a service of this PC.',
  service_stop: 'This stops a service of this PC.',
  cut_off: 'This can cut the connection, turn the computer off or stop it from starting.',
  admin: 'This changes a setting that needs an administrator.',
  keeps_running: 'This leaves something that keeps running after the job.',
  users: 'This changes users, accounts or rights.',
  system_user: 'This adds a user.',
  port: 'This opens this computer to the network.',
  data: 'This deletes data that cannot be put back.',
  other_computer: 'This works on another computer.',
  upload: 'This sends a file from outside the job folder to the network.',
  unread: 'Majarra cannot tell what this does. Save it to a file in the job folder, then run the file.',
};

export type FloorName = 'security_off' | 'locked_app' | 'credential' | 'wipe' | 'own_app';

export type Lang = 'posix' | 'cmd' | 'powershell' | 'python' | 'js' | 'ruby' | 'perl' | 'php' | 'sql' | 'cron';

/** A folder of the computer seen inside a container. */
export interface Mount {
  readonly host: string;
  readonly inside: string;
}

export type Act =
  /** `key`: the registry key that is changed. */
  | { readonly act: 'is'; readonly kind: Kind; readonly note?: string; readonly keeps?: string; readonly key?: string }
  | { readonly act: 'floor'; readonly floor: FloorName }
  /** `deep` reads everything under a folder, hidden files too. */
  | { readonly act: 'read'; readonly paths: readonly Arg[]; readonly deep?: boolean }
  /** Paths the code names, whatever it does with them: only looked at for keys and Majarra's own data. */
  | { readonly act: 'names'; readonly paths: readonly Arg[] }
  /** `how` is absent when something is put at the path; else its rights change, or it moves away. */
  | { readonly act: 'write'; readonly paths: readonly Arg[]; readonly how?: 'rights' | 'away' }
  /** Files under `at` (the folder) become others than the ones that can be read now. */
  | { readonly act: 'swap'; readonly at?: Arg }
  /** `bin` can be put back; `piped` paths come down the pipe; `narrow` deletes only files with a certain name. */
  | { readonly act: 'delete'; readonly paths: readonly Arg[]; readonly bin?: boolean; readonly piped?: boolean; readonly narrow?: boolean }
  /** Throws away changes in the git folder at `at`. */
  | { readonly act: 'undo'; readonly at?: Arg }
  /** `text` goes to the network too, and with `piped` whatever comes down the pipe. */
  | { readonly act: 'send'; readonly files: readonly Arg[]; readonly text: readonly Arg[]; readonly piped: boolean }
  /** Another program start, in the folder `at`; in a `container`, with its `mounts` when it is a new one. */
  | { readonly act: 'argv'; readonly args: readonly Arg[]; readonly at?: Arg; readonly mounts?: readonly Mount[]; readonly container?: boolean }
  | { readonly act: 'text'; readonly text: Arg; readonly shell: Shell }
  | { readonly act: 'code'; readonly text: Arg; readonly lang: Lang }
  /** A file that is run; `here` in the same shell, so it can change the folder and the variables. */
  | { readonly act: 'file'; readonly path: Arg; readonly lang: Lang; readonly here?: boolean }
  /** Reads what to do from its input. */
  | { readonly act: 'input'; readonly lang: Lang }
  /** `whole`: it takes names that end in a zero, so no name can turn into two. */
  | { readonly act: 'xargs'; readonly args: readonly Arg[]; readonly mark: string | null; readonly whole: boolean }
  /** Scripts of the nearest package.json with `args` after them; `or` starts instead when there is no such script. */
  | { readonly act: 'script'; readonly names: readonly string[]; readonly at?: Arg; readonly args?: readonly Arg[]; readonly or?: readonly Arg[] }
  /** These become links; the same paths are in a `write` too. */
  | { readonly act: 'link'; readonly paths: readonly Arg[] }
  | { readonly act: 'make'; readonly targets: readonly string[]; readonly vars: ReadonlyMap<string, string>; readonly file?: Arg; readonly at?: Arg }
  | { readonly act: 'module'; readonly name: string }
  /** Starts the containers of a compose file: `files`, or the one in the folder. */
  | { readonly act: 'compose'; readonly files: readonly Arg[]; readonly at?: Arg }
  /** `null` goes back to a folder that is not followed. */
  | { readonly act: 'cd'; readonly to: Arg | 'home' | null }
  | { readonly act: 'kill'; readonly names: readonly Arg[]; readonly pattern: boolean };

export interface Call {
  /** Lower case, no folder, no `.exe`. */
  readonly name: string;
  readonly args: readonly Arg[];
  readonly shell: Shell;
}
export type Handler = (call: Call) => Act[];

export const is = (kind: Kind, note?: string): Act => ({ act: 'is', kind, ...(note !== undefined && { note }) });
/** The person's own variables on Windows. */
export const userVariables: Act = { act: 'is', kind: 'settings', key: 'hkcu\\environment' };
export const floor = (name: FloorName): Act => ({ act: 'floor', floor: name });
export const unread = (note?: string): Act => is('unread', note);
export const go = is('plain');

export const words = (s: string): Set<string> => new Set(s.split(/\s+/).filter((w) => w !== ''));
export const lower = (a: Arg | undefined): string => a?.text.toLowerCase() ?? '';
export const joined = (args: readonly Arg[]): Arg => ({ text: args.map((a) => a.text).join(' '), known: args.every((a) => a.known), glob: false });
/** The argument from character `at` on. */
export const from = (a: Arg, at: number): Arg => ({ ...a, text: a.text.slice(at), known: !a.text.slice(at).includes(HOLE) });

/** The arguments that are no options. */
export function plainArgs(args: readonly Arg[]): Arg[] {
  const end = args.findIndex((a) => a.text === '--');
  const before = (end === -1 ? args : args.slice(0, end)).filter((a) => !/^-./.test(a.text));
  return end === -1 ? before : [...before, ...args.slice(end + 1)];
}

/** Could turn out to be an option once the shell has filled it in or opened its pattern. */
export const couldBeOption = (a: Arg): boolean => a.text.startsWith(HOLE) || (a.glob && /^[*?[]/.test(a.text));

/** Any file under a folder: with a certain name when it is `narrow`, else every one. */
export const under = (root: Arg, narrow: boolean): Arg => ({ ...root, text: `${root.text.replace(/(?<=.)[/\\]+$/, '')}/${narrow ? '*a*' : '*'}`, glob: true });

/** Variables that decide which program or code starts. */
const RUNS =
  /^(PATH|IFS|ENV|BASH_ENV|SHELLOPTS|BASHOPTS|PS[0-4]|SHELL|COMSPEC|PATHEXT|LD_\w+|DYLD_\w+|\w*(EDITOR|PAGER|BROWSER|ASKPASS|_COMMAND|_WRAPPER)|NODE_OPTIONS|NODE_PATH|PYTHON(PATH|STARTUP|HOME|INSPECT)|PERL5?(LIB|OPT|DB)|RUBY(OPT|LIB)|PHP_INI_SCAN_DIR|PHPRC|GIT_(SSH|DIR|WORK_TREE|EXEC_PATH|EXTERNAL_DIFF|CONFIG)\w*|NPM_CONFIG_\w+|MAKEFLAGS|MAKEFILES|\w*_TOOL_OPTIONS|_JAVA_OPTIONS|CDPATH|GLOBIGNORE|LESSOPEN|LESSCLOSE|DOCKER_HOST|KUBECONFIG|PSMODULEPATH|TAR_OPTIONS|RSYNC_RSH|HOME|USERPROFILE)$/i;
export const changesWhatRuns = (name: string): boolean => RUNS.test(name.replace(/^env:/i, ''));
export const ENV_NOTE = 'Do not change a variable that decides which program starts. Name the program with its folder instead.';

interface Given {
  readonly name: string;
  readonly value: Arg | null;
}

/** Options the way getopt, git and curl read them: bundles, `--name=value`, and a long name cut short. */
export class Options {
  readonly rest: Arg[] = [];
  /** Something here could be an option that is not seen. */
  readonly loose: boolean;
  /** The options and their values, before the first word that is none. */
  readonly head: readonly Arg[];
  readonly #given: Given[] = [];

  /** `valued` names the options that take a value; `untilWord` stops at the first word that is no option. */
  constructor(args: readonly Arg[], valued = '', untilWord = false) {
    const takes = words(valued);
    const takesLong = [...takes].filter((n) => n.length > 1);
    let loose = false;
    let head = args.length;
    let i = 0;
    for (; i < args.length; i++) {
      const a = args[i];
      if (a === undefined) break;
      if (a.text === '--') {
        head = Math.min(head, i);
        this.rest.push(...args.slice(i + 1));
        break;
      }
      if (/^--./.test(a.text)) {
        const eq = a.text.indexOf('=');
        const name = a.text.slice(2, eq === -1 ? undefined : eq);
        if (name.includes(HOLE)) loose = true;
        const takesNext = eq === -1 && (takes.has(name) || takesLong.some((n) => n.startsWith(name)));
        this.#given.push({ name, value: eq !== -1 ? from(a, eq + 1) : takesNext ? (args[++i] ?? null) : null });
      } else if (/^-[^-]/.test(a.text)) {
        i = this.#bundle(args, i, takes);
        if (a.text.includes(HOLE) && !takes.has(a.text[1] ?? '')) loose = true;
      } else {
        if (couldBeOption(a)) loose = true;
        head = Math.min(head, i);
        if (untilWord) {
          this.rest.push(...args.slice(i));
          break;
        }
        this.rest.push(a);
      }
    }
    this.head = args.slice(0, head);
    this.loose = loose;
  }

  /** `-xzf file`, `-ofile`, and the long names some programs write with one dash. Gives the last place it read. */
  #bundle(args: readonly Arg[], i: number, takes: ReadonlySet<string>): number {
    const a = args[i];
    if (a === undefined) return i;
    const letters = a.text.slice(1);
    const eq = letters.indexOf('=');
    const whole = eq === -1 ? letters : letters.slice(0, eq);
    if (whole.length > 1) {
      if (takes.has(whole)) {
        this.#given.push({ name: whole, value: eq === -1 ? (args[i + 1] ?? null) : from(a, eq + 2) });
        return eq === -1 ? i + 1 : i;
      }
      this.#given.push({ name: whole, value: null });
    }
    for (let k = 0; k < letters.length; k++) {
      const name = letters[k] ?? '';
      if (!takes.has(name)) {
        this.#given.push({ name, value: null });
        continue;
      }
      const glued = k + 1 < letters.length;
      this.#given.push({ name, value: glued ? from(a, k + 2) : (args[i + 1] ?? null) });
      return glued ? i : i + 1;
    }
    return i;
  }

  has(...names: string[]): boolean {
    return this.#match(names).length > 0;
  }

  values(...names: string[]): Arg[] {
    return this.#match(names).flatMap((g) => (g.value === null ? [] : [g.value]));
  }

  #match(names: readonly string[]): Given[] {
    return this.#given.filter((g) => names.some((n) => n === g.name || (g.name.length > 1 && n.startsWith(g.name))));
  }
}

const SWITCHES = 'recurse force confirm: whatif verbose debug passthru wait asjob asbytestream nonewline append noclobber usebasicparsing hidden directory file raw';
const NO_PATHS = ['erroraction', 'ea', 'warningaction', 'informationaction', 'credential', 'encoding', 'filter', 'include', 'exclude', 'depth'];

/** PowerShell parameters: `-Name value`, a name cut short, and switches that take no value. */
export class Params {
  readonly rest: Arg[] = [];
  readonly #given: Given[] = [];

  constructor(args: readonly Arg[], switches = '') {
    const flags = [...words(`${SWITCHES} ${switches}`)];
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === undefined) break;
      if (!/^-[A-Za-z]/.test(a.text)) {
        this.rest.push(a);
        continue;
      }
      const name = a.text.slice(1).toLowerCase();
      const next = args[i + 1];
      const alone = name.includes(':') || flags.some((f) => f.startsWith(name)) || next === undefined || /^-[A-Za-z]/.test(next.text);
      this.#given.push({ name: name.replace(/:.*$/, ''), value: alone ? null : next });
      if (!alone) i++;
    }
  }

  has(name: string): boolean {
    return this.#given.some((g) => name.startsWith(g.name));
  }

  values(...names: string[]): Arg[] {
    return this.#given.flatMap((g) => (g.value !== null && names.some((n) => n.startsWith(g.name)) ? [g.value] : []));
  }

  /** Every word that may be a path: all but the values of parameters that are known to be something else. */
  paths(...not: string[]): Arg[] {
    const other = [...NO_PATHS, ...not];
    return [...this.rest, ...this.#given.flatMap((g) => (g.value !== null && !other.some((n) => n.startsWith(g.name)) ? [g.value] : []))];
  }
}
