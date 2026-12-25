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
  | 'package_code'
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
  // Code of the project or its packages that is run and not read: the job folder can be put back.
  package_code: [6, 'folder', 'folder', 'folder', 'folder'],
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

export type Lang = 'posix' | 'cmd' | 'powershell' | 'python' | 'js' | 'ruby' | 'perl' | 'php' | 'sql' | 'redis' | 'mongo' | 'cron';

/** A folder of the computer seen inside a container. */
export interface Mount {
  readonly host: string;
  readonly inside: string;
}

export type Act =
  /** `key`: the registry key that is changed. */
  | { readonly act: 'is'; readonly kind: Kind; readonly note?: string; readonly keeps?: string; readonly key?: string }
  | { readonly act: 'floor'; readonly floor: FloorName }
  /** `deep` reads everything under a folder; `shown` leaves hidden files out. */
  /** `piped`: with no path named, what comes down the pipe. */
  | { readonly act: 'read'; readonly paths: readonly Arg[]; readonly deep?: boolean | 'shown'; readonly piped?: boolean }
  /** A web server shows everything under these folders to whoever can reach it. */
  | { readonly act: 'share'; readonly folders: readonly Arg[] }
  /** Paths the code names, whatever it does with them: only looked at for keys and Majarra's own data. */
  | { readonly act: 'names'; readonly paths: readonly Arg[] }
  /** `how` is absent when something is put at the path; else its rights change, or it moves away. */
  | { readonly act: 'write'; readonly paths: readonly Arg[]; readonly how?: 'rights' | 'away'; readonly piped?: boolean }
  /** Files under `at` (the folder) become others than the ones that can be read now. */
  | { readonly act: 'swap'; readonly at?: Arg }
  /** `bin` can be put back; `piped` paths come down the pipe; `narrow` deletes only files with a certain name. */
  | { readonly act: 'delete'; readonly paths: readonly Arg[]; readonly bin?: boolean; readonly piped?: boolean; readonly narrow?: boolean }
  /** Puts a patch, or the one on its input, on the files under `at`. */
  | { readonly act: 'patch'; readonly file: Arg | null; readonly at?: Arg }
  /** Throws away changes in the git folder at `at`. */
  | { readonly act: 'undo'; readonly at?: Arg }
  /** `text` goes to the network too, and with `piped` whatever comes down the pipe. */
  | { readonly act: 'send'; readonly files: readonly Arg[]; readonly text: readonly Arg[]; readonly piped: boolean }
  /** Another program start, in the folder `at`; in a `container`, with its `mounts` when it is a new one. */
  | { readonly act: 'argv'; readonly args: readonly Arg[]; readonly at?: Arg; readonly mounts?: readonly Mount[]; readonly container?: boolean }
  | { readonly act: 'text'; readonly text: Arg; readonly shell: Shell }
  | { readonly act: 'code'; readonly text: Arg; readonly lang: Lang }
  /**
   * A file that is run; `here` in the same shell, so it can change the folder and the variables.
   * `soft`: a runner of tests or tasks loads it, as it does the rest of the project: what is not
   * understood in it costs a copy first, and what is clearly harmful still counts.
   */
  | { readonly act: 'file'; readonly path: Arg; readonly lang: Lang; readonly here?: boolean; readonly soft?: boolean }
  /** Files a tool runs by itself when they are there: from each folder in `at`, and with `up` in those above. */
  | { readonly act: 'loads'; readonly names: readonly string[]; readonly lang: Lang; readonly up: boolean; readonly at: readonly Arg[] }
  /** The files that say where packages come from and what starts in place of a program. */
  | { readonly act: 'sources'; readonly names: readonly string[]; readonly installs: boolean }
  | { readonly act: 'requirements'; readonly files: readonly Arg[] }
  /** A tool takes its settings from here; nobody has looked at those outside the job. */
  | { readonly act: 'settings'; readonly paths: readonly Arg[] }
  /** Reads what to do from its input. */
  | { readonly act: 'input'; readonly lang: Lang }
  /** `whole`: it takes names that end in a zero, so no name can turn into two. */
  | { readonly act: 'xargs'; readonly args: readonly Arg[]; readonly mark: string | null; readonly whole: boolean }
  /** Scripts of the nearest package.json with `args` after them; `or` starts instead when there is no such script. */
  | { readonly act: 'script'; readonly names: readonly string[]; readonly at?: Arg; readonly args?: readonly Arg[]; readonly or?: readonly Arg[] }
  /** The program at this path is made out of files that were just read. */
  | { readonly act: 'builds'; readonly path: Arg }
  /** These become links; the same paths are in a `write` too. */
  | { readonly act: 'link'; readonly paths: readonly Arg[] }
  | { readonly act: 'make'; readonly targets: readonly string[]; readonly vars: ReadonlyMap<string, string>; readonly file?: Arg; readonly at?: Arg }
  | { readonly act: 'module'; readonly name: string; readonly soft?: boolean }
  /** Starts the containers of a compose file: `files`, or the one in the folder. */
  | { readonly act: 'compose'; readonly files: readonly Arg[]; readonly at?: Arg }
  /** Its output can hold keys that come from outside the job folder. */
  | { readonly act: 'tells' }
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
  /^(PATH|IFS|ENV|BASH_ENV|SHELLOPTS|BASHOPTS|PS[0-4]|SHELL|COMSPEC|PATHEXT|LD_\w+|DYLD_\w+|\w*(EDITOR|PAGER|BROWSER|ASKPASS|_COMMAND|_WRAPPER)|NODE_OPTIONS|NODE_PATH|PYTHON(PATH|STARTUP|HOME|INSPECT)|PERL5?(LIB|OPT|DB)|RUBY(OPT|LIB)|PHP_INI_SCAN_DIR|PHPRC|GIT_(SSH|DIR|WORK_TREE|EXEC_PATH|EXTERNAL_DIFF|CONFIG)\w*|NPM_CONFIG_\w+|MAKEFLAGS|MAKEFILES|\w*_TOOL_OPTIONS|(MAVEN|GRADLE|JAVA|SBT|RUBY|GO|CARGO)_?(OPTS|FLAGS|HOME)|RUSTFLAGS|RUSTC|CARGO_BUILD_\w+|(GCC|CLANG)_EXEC_PREFIX|COMPILER_PATH|XDG_CONFIG_\w+|BUNDLE_\w+|PIP_\w+|UV_\w+|_JAVA_OPTIONS|CDPATH|GLOBIGNORE|LESSOPEN|LESSCLOSE|DOCKER_HOST|KUBECONFIG|PSMODULEPATH|TAR_OPTIONS|RSYNC_RSH|HOME|USERPROFILE)$/i;
export const changesWhatRuns = (name: string): boolean => RUNS.test(name.replace(/^env:/i, ''));
export const ENV_NOTE = 'Do not change a variable that decides which program starts. Name the program with its folder instead.';

interface Given {
  readonly name: string;
  readonly value: Arg | null;
}

/** What an option takes: nothing, a value only after `=`, some text, a file it reads, or a path it writes. */
type Takes = '' | '=' | ':' | '<' | '>';

/**
 * The options a program is known by. `-ab:o>` are letters, `--name` a long name, `_name` a long
 * name after one dash; behind each stands what it takes. `-#` allows `-20`, and a lone `=` says
 * that `-v=x` is `-v x`. `--help` and `--version` need no mention.
 */
class Spec {
  readonly names = new Map<string, Takes>([
    ['help', ''],
    ['version', ''],
  ]);
  readonly equals: boolean;

  constructor(text: string) {
    const tokens = [...words(text)];
    this.equals = tokens.includes('=');
    for (const token of tokens) {
      const takes = (/[=:<>]$/.exec(token)?.[0] ?? '') as Takes;
      if (token.startsWith('--')) {
        const name = token.slice(2).replace(/[=:<>]$/, '');
        // `--watch=` takes the plain form too.
        if (takes !== '' || this.names.get(name) !== '=') this.names.set(name, takes);
      }
      else if (token.startsWith('_')) this.names.set(token.replace(/[=:<>]$/, ''), takes);
      else if (token.startsWith('-')) for (const m of token.slice(1).matchAll(/([^=:<>])([=:<>]?)/g)) this.names.set(m[1] ?? '', (m[2] ?? '') as Takes);
    }
  }
}
const SPECS = new Map<string, Spec>();
function specOf(text: string): Spec {
  let spec = SPECS.get(text);
  if (!spec) SPECS.set(text, (spec = new Spec(text)));
  return spec;
}

/** The options of a program start, read by the list of those the program is known by. */
export class Options {
  readonly rest: Arg[] = [];
  /** The first option that is not on the list. */
  readonly strange: string | null;
  /** Something here could be an option that is not seen. */
  readonly loose: boolean;
  /** The options and their values, before the first word that is none. */
  readonly head: readonly Arg[];
  readonly #given: Given[] = [];
  readonly #spec: Spec;
  #strange: string | null = null;

  /** `untilWord` stops at the first word that is no option. */
  constructor(args: readonly Arg[], spec: string, untilWord = false) {
    this.#spec = specOf(spec);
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
      if (/^-./.test(a.text)) {
        i = this.#option(a, args, i);
        continue;
      }
      if (couldBeOption(a)) loose = true;
      head = Math.min(head, i);
      if (untilWord) {
        this.rest.push(...args.slice(i));
        break;
      }
      this.rest.push(a);
    }
    this.head = args.slice(0, head);
    this.loose = loose;
    this.strange = this.#strange;
  }

  /** Gives the last place it read. */
  #option(a: Arg, args: readonly Arg[], i: number): number {
    const { names, equals } = this.#spec;
    const long = a.text.startsWith('--');
    const eq = a.text.indexOf('=');
    const word = a.text.slice(long ? 2 : 1, eq === -1 ? undefined : eq);
    const name = long ? word : `_${word}`;
    const takes = long && word.length < 2 ? undefined : names.get(name);
    if (takes !== undefined) {
      if (eq !== -1 && takes === '') this.#strange ??= a.text.slice(0, 60);
      const next = eq === -1 && takes !== '' && takes !== '=';
      this.#given.push({ name: word, value: eq !== -1 ? from(a, eq + 1) : next ? (args[i + 1] ?? null) : null });
      return next ? i + 1 : i;
    }
    if (long) {
      this.#strange ??= word.replaceAll(HOLE, '…').slice(0, 60);
      return i;
    }
    if (/^-\d+$/.test(a.text) && names.has('#')) return i;
    for (let k = 1; k < a.text.length; k++) {
      const letter = a.text[k] ?? '';
      const letterTakes = names.get(letter);
      if (letterTakes === undefined || letter === '#') {
        this.#strange ??= `-${letter === HOLE ? '…' : letter}`;
        return i;
      }
      if (letterTakes === '') {
        this.#given.push({ name: letter, value: null });
        continue;
      }
      const glued = k + 1 < a.text.length;
      const at = glued && equals && a.text[k + 1] === '=' ? k + 2 : k + 1;
      this.#given.push({ name: letter, value: glued ? from(a, at) : letterTakes === '=' ? null : (args[i + 1] ?? null) });
      return glued || letterTakes === '=' ? i : i + 1;
    }
    return i;
  }

  has(...names: string[]): boolean {
    return this.#given.some((g) => names.includes(g.name));
  }

  values(...names: string[]): Arg[] {
    return this.#given.flatMap((g) => (g.value !== null && names.includes(g.name) ? [g.value] : []));
  }

  /** The files its settings come from. */
  settings(): Arg[] {
    return this.#given.flatMap((g) => (g.value !== null && /^(c|config|config-file|project|tsconfig|rcfile|settings|settings-path)$/.test(g.name) && this.paths('<').includes(g.value) ? [g.value] : []));
  }

  /** What the options that name a file to read, or a path to write, were given. */
  paths(takes: '<' | '>'): Arg[] {
    const { names } = this.#spec;
    return this.#given.flatMap((g) => (g.value !== null && (names.get(g.name) ?? names.get(`_${g.name}`)) === takes ? [g.value] : []));
  }
}

const strangeOption = (name: string, option: string): Act =>
  unread(`Majarra does not know the option ${option.startsWith('-') ? option : `--${option}`} of ${name}, so it cannot tell what this does. Leave it out, or do it another way.`);

/** A handler that sees only options on the list; any other sends the step back. */
export const known =
  (spec: string, run: (o: Options, call: Call) => Act[], untilWord = false): Handler =>
  (call) => {
    const o = new Options(call.args, spec, untilWord);
    return o.strange === null ? run(o, call) : [strangeOption(call.name, o.strange)];
  };

/** What the listed options read and write by themselves. */
export const filesOf = (o: Options): Act[] => [
  { act: 'read', paths: o.paths('<') },
  { act: 'write', paths: o.paths('>').filter((p) => p.text !== '-') },
];

/** Every cmdlet takes these. */
const COMMON = 'verbose debug whatif confirm: erroraction: ea: warningaction: wa: informationaction: infa: progressaction: outvariable: ov: errorvariable: ev: warningvariable: outbuffer: pipelinevariable: pv: ';

/** PowerShell parameters by the list a cmdlet is known by: `name` is a switch, `name:` takes a value; a name may be cut short. */
export class Params {
  readonly rest: Arg[] = [];
  readonly strange: string | null;
  readonly #given: Given[] = [];

  constructor(args: readonly Arg[], spec: string) {
    const { names } = specOf([...words(`${COMMON}${spec}`)].map((w) => `--${w}`).join(' '));
    let strange: string | null = null;
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === undefined) break;
      // `@x` hands over a table of parameters that is not seen here.
      if (a.text.startsWith('@')) strange ??= a.text;
      if (!/^-[A-Za-z]/.test(a.text)) {
        this.rest.push(a);
        continue;
      }
      const [given = '', set] = a.text.slice(1).toLowerCase().split(':');
      const name = names.has(given) ? given : [...names.keys()].filter((n) => n.startsWith(given));
      const full = typeof name === 'string' ? name : new Set(name.map((n) => names.get(n))).size === 1 ? name[0] : undefined;
      if (full === undefined) {
        strange ??= given;
        continue;
      }
      if (names.get(full) === ':') this.#given.push({ name: full, value: args[++i] ?? null });
      else if (set !== 'false') this.#given.push({ name: full, value: null });
    }
    this.strange = strange;
  }

  has(name: string): boolean {
    return this.#given.some((g) => g.name === name);
  }

  values(...names: string[]): Arg[] {
    return this.#given.flatMap((g) => (g.value !== null && names.includes(g.name) ? [g.value] : []));
  }
}

/** The same for a cmdlet: only parameters on the list. */
export const knownParams =
  (spec: string, run: (p: Params, call: Call) => Act[]): Handler =>
  (call) => {
    const p = new Params(call.args, spec);
    return p.strange === null ? run(p, call) : [strangeOption(call.name, p.strange.replace(/^(?=\w)/, '-'))];
  };

// ---------------------------------------------------------------- the list of programs

const PROGRAMS = new Map<string, Handler>();
/** Says what the programs of these names do. */
export const define = (names: string, handler: Handler): void => {
  for (const name of words(names)) PROGRAMS.set(name, handler);
};
/** Programs that are known by a list of options, the files among them, and what the other words are. */
export const simple = (names: string, spec: string, rest: 'read' | 'write' | 'text' = 'text'): void =>
  define(
    names,
    known(spec, (o) => [...filesOf(o), ...(rest === 'text' ? [] : [{ act: rest, paths: o.rest } as const])]),
  );

/** Null when Majarra does not know the program. */
export const programActs = (call: Call): Act[] | null => PROGRAMS.get(call.name)?.(call) ?? null;
export const isProgram = (name: string): boolean => PROGRAMS.has(name);
