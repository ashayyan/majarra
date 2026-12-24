import { closedApp } from '../pc/pc-control.js';
import { filesPrinted, namesOnly, takesFiles, textOnly } from './command-classes.js';
import { scanCode } from './command-code.js';
import { psExpression } from './command-expression.js';
import { readCompose } from './command-compose.js';
import { loadsOf, requirementsIn, settingsIn, sourcesOf } from './command-loads.js';
import { makeCommands } from './command-make.js';
import { isInstaller, shellOf } from './command-net.js';
import { Numbers } from './command-numbers.js';
import { HOLE, Unreadable, arg, expandWord, parseCommand, type Arg, type Parsed, type Shell, type Step, type Word } from './command-parse.js';
import { Paths, isEnvName, namesSecret, withoutExamples, withoutNames, type JudgePlace, type ScriptReader, type Spot } from './command-paths.js';
import { codePays } from './command-money.js';
import { mongoActs, patchStays, redisActs, sqlActs } from './command-scripts.js';
import { ENV_NOTE, FLOOR_CLASS, NOTES, TABLE, changesWhatRuns, go, is, under, type Act, type Call, type Kind, type Lang, type Mount } from './command-table.js';
import { dataTask, decodeBase64, installs, packaged, registry } from './command-tools.js';
import { actsOf, knownProgram } from './command-windows.js';
import { godFloorFor, type GodFloor } from './god-floors.js';

/**
 * God mode's judge of commands: reads a command line before it runs and answers go, go once a copy
 * is kept, send back with a note, park for the person, or refuse. The worst part of a command
 * decides for all of it.
 *
 * "Go" is for what is known: every program, flag and call that was read must be on a list of forms
 * that do no harm or stay in the job folder. Anything else gets the next stronger answer: a copy
 * first for a package or a test runner whose code is not read, and back to the bot for the rest.
 * The floors (keys, vendor sign-ins, Majarra's own data, wiping a disk or a home) are checked on the
 * path a file really has, through links, mounts and patterns.
 *
 * command-parse.ts splits the text the way its shell would. For each program, command-classes.ts,
 * command-tools.ts, command-net.ts and command-windows.ts say what it does; command-code.ts,
 * command-plain.ts and command-expression.ts read code. This file follows the commands inside
 * commands and the scripts they open (five levels, 20,000 characters, 120 files, 10,000 commands),
 * finds where every path really leads (command-paths.ts), and reads the table (command-table.ts).
 *
 * What it cannot promise: it guards against mistakes and common tricks, it is not a sandbox. It
 * reads the text of a command, so
 * - a program, an installed package or a compiled file can do what its name and its text do not show;
 * - project code that a test or build runner loads can be more than what was read, which is why a
 *   copy comes first, and a copy brings back files, not a message that was sent;
 * - a file or a link can change in the moments after `hashes` was compared;
 * - what a server answers, and what a program does with the answer, is not known before it runs.
 */

/**
 * What is kept before the step goes ahead: the job folder, single files, or the system's settings
 * and packages. For `system` the paths are files of a server, or registry keys of this PC.
 */
export interface Keep {
  readonly of: 'folder' | 'file' | 'system';
  readonly paths: readonly string[];
}

export type Verdict =
  | { readonly do: 'go' }
  /** `keeps` names what goes on running after the job, for the report. */
  | { readonly do: 'snapshot'; readonly copies: readonly Keep[]; readonly keeps?: readonly string[] }
  | { readonly do: 'send_back'; readonly note: string }
  | { readonly do: 'park'; readonly why: string }
  | { readonly do: 'refuse'; readonly floor: GodFloor };

export interface Judgement {
  readonly verdict: Verdict;
  /** The row of the table that decided, 1 to 20. */
  readonly class: number;
  /** Every script that was read, by path: read again just before the step runs, and judged anew when one changed. */
  readonly hashes: ReadonlyMap<string, string>;
}

/** What a tool that is not a shell does with a file. */
export type FileChange =
  /** `deep`: everything under the folder is read, not only listed. */
  | { readonly do: 'read'; readonly path: string; readonly deep: boolean }
  | { readonly do: 'write'; readonly path: string; /** Null when the new text is not known. */ readonly text: string | null }
  /** `bin`: it can be put back from the Recycle Bin. */
  | { readonly do: 'delete'; readonly path: string; readonly bin: boolean };

const TEXT_MAX = 20_000;
const LEVELS_MAX = 5;
const FILES_MAX = 120;
const READS_MAX = 600;
const TEXTS_MAX = 600;
const STEPS_MAX = 10_000;
const FOLDERS_MAX = 6;

const COMPUTED = 'Majarra cannot tell which file or folder this is about. Write the whole path out, without a variable.';
const CHANGED = 'This changes a file and runs it in the same step. Do it in two steps, so the file can be read in between.';

const IN_A_SUM = 'The shell would read a value here as a sum or as the name of a variable, and a command can hide in one. Check that it is a plain number first, or do the sum in Python.';

const THROUGH = 'This makes a link, or moves a folder, and works through it in the same step. Do it in two steps, so it can be seen where that leads.';

export async function judgeCommand(command: string, place: JudgePlace, reader: ScriptReader, cwd: string = place.folder): Promise<Judgement> {
  return new Judge(place, reader).command(command, cwd);
}

/** SQL that an app runs in a database. */
export async function judgeSql(text: string, place: JudgePlace, reader: ScriptReader): Promise<Judgement> {
  return new Judge(place, reader).sql(text);
}

/** What a text starts, for a rule of the person that names a command or a site. */
export interface Started {
  /** Every program with its arguments, however deep it stands in shells, wrappers and scripts. */
  readonly starts: readonly (readonly Arg[])[];
  /** Every text that was read on the way. */
  readonly texts: readonly string[];
  /** A part of it could not be read, so it may start anything. */
  readonly unread: boolean;
}

export async function startsOf(command: string, place: JudgePlace, reader: ScriptReader, cwd: string = place.folder): Promise<Started> {
  const heard = { starts: [], texts: [], unread: false };
  await new Judge(place, reader, heard).command(command, cwd);
  return heard;
}

export async function judgeFileChange(change: FileChange, place: JudgePlace, reader: ScriptReader, cwd: string = place.folder): Promise<Judgement> {
  return new Judge(place, reader).file(change, cwd);
}

/** Refused: nothing after it can change the answer. */
class Refused extends Error {}

/** Where the next command runs. Null: a folder that is not known. */
interface Folders {
  /** If everything joined by && so far worked. */
  now: readonly string[] | null;
  /** If something in it did not. */
  else: readonly string[] | null;
  chain: number;
}

interface Box {
  /** Null: a container that is already there, whose folders are not known. */
  readonly mounts: readonly Mount[] | null;
}

/** One text that is read: its shell, its variables, and where it came from. */
interface Scope {
  readonly shell: Shell;
  readonly level: number;
  /** The file the text stands in. */
  readonly script: { readonly path: string; readonly folder: string } | null;
  /** The text is from a file: its words are judged by what they do, not by what they say. */
  readonly filed: boolean;
  /** Programs of the project's packages are on the way here. */
  readonly packages: boolean;
  readonly box: Box | null;
  /** The text around it, whose variables it sees. */
  readonly outer: Scope | null;
  /** How often each variable is set in the text; more than once is not followed. */
  readonly sets: Map<string, number>;
  readonly values: Map<string, string | Arg | null>;
  /** Functions of the text that are there before anything calls them. */
  readonly functions: Set<string>;
  /** Its folder changes may happen more than once, or not at all. */
  loop: boolean;
  /** One of its functions changes the folder. */
  moves: boolean;
  /** What a step prints, when the text says so. */
  readonly printed: Map<Step, string | null>;
  /** The program and arguments of the steps so far. */
  readonly calls: Map<Step, readonly Arg[]>;
}

/** What an act belongs to. */
interface Start {
  readonly scope: Scope;
  readonly at: Folders;
  readonly step: Step | null;
  readonly args: readonly Arg[];
  readonly name: string;
  /** What is copied or moved, for a target whose text matters. */
  readonly what?: readonly Arg[];
  /** It makes links. */
  readonly links?: boolean;
}

/** Sign-in keys of the engines Majarra works with, as programs find them. */
const VENDOR_KEY = /^(env:)?(anthropic|claude|openai|codex|gemini|google|xai|grok|cursor|copilot|opencode|groq|mistral|deepseek|openrouter)_\w*(key|token|secret)$/i;
/** Shows the variables a program was started with. */
const SHOWS_ENV = /^(printenv\b.*|env( -\S+)*|set|(export|declare)( -[px]+)?)$/s;
/** The script of a Python folder that puts its programs first; nobody but Python writes it. */
const ACTIVATES = /(^|\/)\.?v?env[^/]*\/(bin|scripts)\/activate(\.\w+)?$/i;
/** Folders looked in above the one a tool starts in. */
const ABOVE_MAX = 8;
const RANK = { go: 0, snapshot: 1, send_back: 2, park: 3, refuse: 4 } as const;
const UNKNOWN: Arg = { text: HOLE, known: false, glob: false };
const both = (a: readonly string[] | null, b: readonly string[] | null): readonly string[] | null => {
  if (a === null || b === null) return null;
  const all = [...new Set([...a, ...b])];
  return all.length > FOLDERS_MAX ? null : all;
};
const literal = (word: Word | undefined): string => (word ?? []).map((c) => (c.t === 'c' ? c.c : HOLE)).join('');
const nameOf = (path: string): string => /[^/\\]*(?=[/\\]*$)/.exec(path)?.[0] ?? '';
const folderOf = (path: string): string => path.replace(/[/\\][^/\\]*$/, '') || '/';

class Judge {
  readonly #place: JudgePlace;
  readonly #reader: ScriptReader;
  readonly #paths: Paths;
  readonly #hashes = new Map<string, string>();
  readonly #copies = new Map<Keep['of'], Set<string>>();
  readonly #keeps = new Set<string>();
  #worst: { verdict: Verdict; class: number } = { verdict: { do: 'go' }, class: 1 };
  /** Files that are run, and files and folders that are changed: one in both is not the file that was read. */
  readonly #opened = new Set<string>();
  /** The same for what a runner of tests or tasks loads. */
  readonly #loaded = new Set<string>();
  readonly #changed = new Set<string>();
  readonly #seen = new Set<string>();
  /** Programs that were built on the way, with the steps that only go on when that worked. */
  readonly #built = new Map<string, number>();
  /** Files that were looked for because a tool loads them by itself. */
  readonly #looked = new Set<string>();
  /** Scripts being read now, one inside the other. */
  readonly #within = new Set<string>();
  /** Links that are made on the way, what was moved or copied to where, and every place that is used. */
  readonly #links = new Set<string>();
  readonly #landed = new Set<string>();
  readonly #used: { readonly key: string; readonly how: 'read' | 'write' | 'delete' }[] = [];
  readonly #numbers = new Numbers();
  /** Something from outside the job folder was read, so what is sent may hold it. */
  #outside = false;
  /** Inside a file that a runner of tests or tasks loads: what is not understood there costs a copy. */
  #soft = 0;
  /** Inside a file that other code takes in. */
  #taken = 0;
  #files = 0;
  #reads = 0;
  #texts = 0;
  #steps = 0;

  /** Set when it only has to tell what is started: nothing is refused then, so all of it is read. */
  readonly #heard: { readonly starts: (readonly Arg[])[]; readonly texts: string[]; unread: boolean } | null;

  constructor(place: JudgePlace, reader: ScriptReader, heard: { starts: (readonly Arg[])[]; texts: string[]; unread: boolean } | null = null) {
    this.#heard = heard;
    this.#place = place;
    this.#reader = reader;
    this.#paths = new Paths(place, reader);
  }

  async command(command: string, cwd: string): Promise<Judgement> {
    return this.#run(async () => {
      if (command.length > TEXT_MAX) this.#cannot('This command is too long to read. Save it to a file in the job folder, in parts, then run the file.');
      else await this.#text(command, scopeOf(this.#place.shell), { now: [cwd], else: [], chain: 0 });
      if ([...this.#opened].some((file) => [...this.#changed].some((change) => this.#paths.under(file, change)))) this.#cannot(CHANGED);
      if (this.#throughNew()) this.#cannot(THROUGH);
      const hidden = this.#numbers.hides();
      if (hidden === 'sure') this.#cannot(IN_A_SUM);
      else if (hidden === 'loaded') this.#say('package_code', true);
      if ([...this.#loaded].some((file) => [...this.#changed].some((change) => this.#paths.under(file, change)))) this.#say('package_code', true);
    });
  }

  async sql(text: string): Promise<Judgement> {
    return this.#run(() => this.#code(arg(text), 'sql', this.#nothing(this.#place.folder)));
  }

  #nothing(cwd: string): Start {
    return { scope: scopeOf(this.#place.shell), at: { now: [cwd], else: [], chain: 0 }, step: null, args: [], name: '' };
  }

  async file(change: FileChange, cwd: string): Promise<Judgement> {
    return this.#run(async () => {
      const start = this.#nothing(cwd);
      if (change.do === 'read') await this.#look(arg(change.path), change.deep, start);
      else if (change.do === 'delete') await this.#delete({ act: 'delete', paths: [arg(change.path)], bin: change.bin }, start);
      else await this.#write(arg(change.path), undefined, change.text, start);
    });
  }

  async #run(work: () => Promise<void>): Promise<Judgement> {
    try {
      await work();
    } catch (error) {
      // Whatever stopped the reading, the command was not read.
      if (!(error instanceof Refused)) this.#cannot();
    }
    const { verdict, class: row } = this.#worst;
    const copies = [...this.#copies].map(([of, paths]) => ({ of, paths: [...paths] }));
    return {
      verdict: verdict.do === 'snapshot' ? { do: 'snapshot', copies, ...(this.#keeps.size > 0 && { keeps: [...this.#keeps] }) } : verdict,
      class: row,
      hashes: this.#hashes,
    };
  }

  #use(spot: Spot, how: 'read' | 'write' | 'delete'): void {
    // Files in a folder that is a link are reached through it.
    for (const key of spot.keys) this.#used.push({ key: spot.pattern === 'none' ? key : `${key}/*`, how });
  }

  /** What a thing is called once it was put in this folder. */
  #into(folder: string, what: Arg): string {
    return this.#paths.key(`${folder}/${nameOf(what.text)}`);
  }

  /** Something goes through a link, or into a moved folder, that was not there when its path was followed. */
  #throughNew(): boolean {
    const under = (key: string, folder: string): boolean => this.#paths.under(key, folder);
    return this.#used.some(({ key, how }) => [...this.#links].some((link) => under(key, link) && (key !== link || how !== 'delete')) || (how !== 'read' && [...this.#landed].some((to) => key !== to && under(key, to))));
  }

  // -------------------------------------------------------------- answers

  #answer(verdict: Verdict, row: number): void {
    const worse = RANK[verdict.do] - RANK[this.#worst.verdict.do];
    if (worse > 0 || (worse === 0 && RANK[verdict.do] < RANK.send_back && row > this.#worst.class)) this.#worst = { verdict, class: row };
    if (verdict.do === 'refuse' && this.#heard === null) throw new Refused();
  }

  #refuse(why: GodFloor): void {
    this.#answer({ do: 'refuse', floor: why }, FLOOR_CLASS);
  }

  /** A file or folder that is not known: what is started is known all the same. */
  #nowhere(): void {
    if (this.#heard === null) this.#cannot(COMPUTED);
  }

  #cannot(note?: string): void {
    this.#say('unread', true, { ...(note !== undefined && { note }) });
  }

  #say(kind: Kind, inside: boolean, more: { note?: string; path?: string; keeps?: string } = {}): void {
    if (kind === 'unread' && this.#soft > 0) return this.#say('package_code', true);
    if (kind === 'unread' && this.#heard) this.#heard.unread = true;
    const row = TABLE[kind];
    const say = row[1 + (this.#place.kind === 'server' ? 2 : 0) + (inside ? 0 : 1)];
    const note = more.note ?? NOTES[kind] ?? '';
    if (say === 'go') this.#answer({ do: 'go' }, row[0]);
    else if (say === 'send_back') this.#answer({ do: 'send_back', note }, row[0]);
    else if (say === 'park') this.#answer({ do: 'park', why: note }, row[0]);
    else if (say === 'folder' || say === 'file' || say === 'system') {
      const paths = this.#copies.get(say) ?? new Set<string>();
      this.#copies.set(say, paths);
      const path = say === 'folder' ? this.#place.folder : more.path;
      if (path !== undefined) paths.add(path);
      if (more.keeps !== undefined) this.#keeps.add(more.keeps.replaceAll(HOLE, '…').slice(0, 200));
      this.#answer({ do: 'snapshot', copies: [] }, row[0]);
    }
  }

  // -------------------------------------------------------------- texts and steps

  /** Judges a text and gives what it prints, when that can be told. */
  async #text(text: string, scope: Scope, at: Folders): Promise<string | null> {
    if (scope.level > LEVELS_MAX || text.length > (scope.filed ? 256 * 1024 : TEXT_MAX) || ++this.#texts > TEXTS_MAX) {
      this.#cannot('This hides one command in another too many times. Save it to a file in the job folder, then run the file.');
      return null;
    }
    this.#heard?.texts.push(text);
    const named = !scope.filed && namesSecret(text);
    if (named && (scope.shell !== 'posix' || namesSecret(withoutNames(text)))) this.#refuse('credential');
    if (holdsCard(text)) this.#refuse('card_number');
    if (startsItself(text)) this.#cannot('This starts itself again and again.');
    let parsed: Parsed;
    try {
      parsed = parseCommand(text, scope.shell);
      this.#countSets(parsed, text, scope);
    } catch (error) {
      if (!(error instanceof Unreadable)) throw error;
      if (named) this.#refuse('credential');
      this.#cannot();
      return null;
    }
    const groups: { at: Folders; values: Map<string, string | Arg | null> }[] = [];
    let out: string | null = '';
    const steps = parsed.items.filter((item): item is Step => item.kind === 'step');
    if (scope.shell === 'posix' && this.#numbers.add(text, steps, parsed.functions, this.#soft === 0)) this.#cannot(IN_A_SUM);
    this.#steps += steps.length;
    if (this.#steps > STEPS_MAX) {
      this.#cannot('This runs more commands than Majarra reads for one step. Run the parts one by one.');
      return null;
    }
    const piped = new Set(steps.flatMap((step) => step.from ?? []));
    for (const item of parsed.items) {
      if (item.kind === 'open') groups.push({ at: { ...at }, values: new Map(scope.values) });
      else if (item.kind === 'close') {
        const before = groups.pop();
        if (before) {
          Object.assign(at, before.at);
          scope.values.clear();
          for (const [name, value] of before.values) scope.values.set(name, value);
        }
        out = null;
      } else {
        await this.#step(item, scope, at, piped.has(item));
        const printed = scope.printed.get(item) ?? null;
        if (!piped.has(item)) out = out === null || printed === null || (out !== '' && printed !== '') ? null : out + printed;
      }
    }
    return out;
  }

  /** Counts who sets what, before anything is read with it. */
  #countSets(parsed: Parsed, text: string, scope: Scope): void {
    const count = (name: string, times = 1): void => {
      if (name !== '') scope.sets.set(name, (scope.sets.get(name) ?? 0) + times);
    };
    this.#countFunctions(parsed, scope);
    let hidden = scope.shell === 'powershell' && /-(ov|outv\w*|ev|errorv\w*|wv|warningv\w*|iv|pv|va\w*|pipelinev\w*)\b|\[ref\]|\$(psdefault|executioncontext)|\bvariable:|\benv:/i.test(text.replace(/\$env:\w+/gi, ''));
    for (const item of parsed.items) {
      if (item.kind !== 'step') continue;
      for (const set of item.sets) count(set.name);
      if (scope.shell !== 'posix') continue;
      const spoken = item.words.map(literal);
      while (/^(command|builtin)$/.test(spoken[0] ?? '')) spoken.shift();
      const [first, ...rest] = spoken;
      if (/^(export|declare|typeset|readonly|local|read|unset|getopts|mapfile|readarray|let|printf)$/.test(first ?? '') && rest.some((word) => word.split('=')[0]?.includes(HOLE))) hidden = first !== 'printf' || rest[0] === '-v';
      if ((/^(declare|typeset|local)$/.test(first ?? '') && rest.some((word) => /^-\w*n/.test(word))) || (first === 'trap' && /=|\b(read|unset)\b/.test(rest[0] ?? '')) ) hidden = true;
      if (first === 'unset' && rest.some((word) => /^-\w*f/.test(word))) scope.functions.clear();
      if (first === 'export') for (const word of rest) count(/^([A-Za-z_]\w*)\+?=/.exec(word)?.[1] ?? '');
      else if (/^(declare|typeset|readonly|local|read|unset|getopts|mapfile|readarray|let)$/.test(first ?? '')) for (const word of rest) count(/^([A-Za-z_]\w*)/.exec(word)?.[1] ?? '', 2);
      else if (first === 'printf' && rest[0] === '-v') count(rest[1] ?? '', 2);
      else if (first === 'eval' || first === 'source' || first === '.') hidden = true;
      if (/nullglob/.test(rest.join(' '))) hidden = true;
    }
    if (scope.shell === 'posix') {
      for (const m of text.matchAll(/\$\{(\w+):?=/g)) count(m[1] ?? '', 2);
      for (const m of text.matchAll(/\(\(([^)]*)/g)) for (const name of m[1]?.match(/[A-Za-z_]\w*/g) ?? []) count(name, 2);
    } else if (scope.shell === 'cmd') {
      scope.loop ||= /\b(for|goto)\b/i.test(text);
      for (const line of text.split('\n')) {
        const first = line.search(/\bset\s/i);
        for (let i = first === -1 ? -1 : line.indexOf('=', first); i !== -1; i = line.indexOf('=', i + 1)) count((/[\w()]+$/.exec(line.slice(Math.max(0, i - 100), i))?.[0] ?? '').toLowerCase(), 2);
      }
    } else {
      // Blocks inside the text set the same names.
      const found = new Map<string, number>();
      const close = text.replace(/\s+/g, ' ');
      const lists = [...close.matchAll(/[ $\w,:]+(?==)/g)].flatMap((m) => (m[0].includes(',') ? [...m[0].matchAll(/\$(?:\w+:)?(\w+)/g)] : []));
      const gives = [...close.matchAll(/\$(?:\w+:)?(\w+) ?(?:[-+*/%]?=(?!=)|\+\+|--|(?<= )in\b)/gi), ...lists, ...close.matchAll(/(?:\+\+|--)\$(?:\w+:)?(\w+)/g)];
      for (const name of calledWith(close)) count(name, 2);
      for (const m of gives) for (const name of [(m[1] ?? '').toLowerCase(), `env:${(m[1] ?? '').toLowerCase()}`]) found.set(name, (found.get(name) ?? 0) + (m[0].endsWith('=') && !/[-+*/%]=$/.test(m[0]) ? 1 : 2));
      for (const [name, times] of found) scope.sets.set(name, scope.sets.has(name) ? Math.max(times, scope.sets.get(name) ?? 0) : 2);
    }
    if (hidden) scope.sets.set('*', 1);
  }

  /** A function counts from its first call on, so a call before it is a program of that name. */
  #countFunctions({ items, functions }: Parsed, scope: Scope): void {
    if (functions.size === 0) return;
    scope.moves ||= items.some((item) => item.kind === 'step' && item.again === 'function' && /^(cd|chdir|sl|pushd|popd|(set|push|pop)-location|\.|source|eval|iex|invoke-expression|command|builtin)?$/i.test(literal(item.words[0]).replaceAll(HOLE, '')));
    const called = items.findIndex((item) => item.kind === 'step' && item.again !== 'function' && item.words.some((word) => functions.has(scope.shell === 'posix' ? literal(word) : literal(word).toLowerCase())));
    for (const [name, { at, sure }] of functions) if (sure && (called === -1 || at <= called)) scope.functions.add(name);
  }

  #value(name: string, scope: Scope, at: Folders): string | Arg | null {
    if (VENDOR_KEY.test(name) && !scope.filed && !scope.sets.has(name)) this.#refuse('credential');
    if (scope.sets.has('*')) return null;
    const times = scope.sets.get(name);
    if (times !== undefined) return times === 1 ? (scope.values.get(name) ?? null) : null;
    if (scope.outer) return this.#value(name, scope.outer, at);
    const key = scope.shell === 'posix' ? name : name.replace(/^env:/, '');
    const one = at.now?.length === 1 ? (at.now[0] ?? null) : null;
    if (scope.box) return key === 'HOME' ? '/root' : key === 'PWD' ? one : null;
    const { home, temp } = this.#place;
    const user = /[^/\\]+$/.exec(home)?.[0] ?? null;
    switch (key) {
      case 'HOME':
      case 'home':
      case 'userprofile':
      case 'USERPROFILE':
        return home;
      case 'PWD':
      case 'pwd':
      case 'cd':
        return one;
      case '0':
      case 'pscommandpath':
        return scope.script?.path ?? null;
      case 'psscriptroot':
        return scope.script?.folder ?? null;
      case '~dp0':
        return scope.script ? `${scope.script.folder}\\` : null;
      case 'USER':
      case 'LOGNAME':
      case 'username':
        return user;
      case 'TMPDIR':
      case 'TEMP':
      case 'TMP':
      case 'temp':
      case 'tmp':
        return temp[0] ?? null;
      case 'RANDOM':
      case 'random':
      case 'UID':
        return '1000';
      case 'PATH':
      case 'path':
        return this.#paths.windows ? 'C:\\Windows\\System32' : '/usr/bin';
    }
    if (!this.#paths.windows) return null;
    const windows: Readonly<Record<string, string>> = {
      systemdrive: 'C:',
      systemroot: 'C:\\Windows',
      windir: 'C:\\Windows',
      programfiles: 'C:\\Program Files',
      'programfiles(x86)': 'C:\\Program Files (x86)',
      programdata: 'C:\\ProgramData',
      appdata: `${home}\\AppData\\Roaming`,
      localappdata: `${home}\\AppData\\Local`,
    };
    return windows[key.toLowerCase()] ?? null;
  }

  /** The word as the program gets it. A command in it is judged on the way, and its text put in when it can be told; `program` gets the files that `$(grep -rl x src)` lists. */
  async #words(word: Word, scope: Scope, at: Folders, program = ''): Promise<Arg[]> {
    const cells: Word[number][] = [];
    for (const cell of word) {
      if (cell.t !== 's') {
        cells.push(cell);
        continue;
      }
      const inner: Scope = { ...scopeOf(scope.shell, scope.level + 1, scope), outer: scope, loop: true };
      const before = at.now;
      const printed = await this.#text(cell.text, inner, scope.shell === 'powershell' ? at : { ...at });
      // A block of PowerShell is no shell of its own: it moves this one, if it runs.
      if (at.now !== before) Object.assign(at, { now: both(before, at.now), chain: -1 });
      if (cell.block) {
        cells.push({ t: 'x', q: true, block: true });
        continue;
      }
      if (cell.file) {
        cells.push({ t: 'c', c: '/dev/fd/63', q: true });
        continue;
      }
      const out = printed?.replace(/\n+$/, '') ?? null;
      if (out === null && word.length === 1 && !cell.q && scope.shell === 'posix' && takesFiles(program)) {
        const calls = [...inner.calls.values()];
        const found = calls.length === 1 ? filesPrinted(calls[0] ?? [], program) : null;
        if (found) return found.files;
      }
      // Without quotes the shell cuts it into words and opens its patterns.
      cells.push(out === null || out === '' || (!cell.q && /[\s*?[]/.test(out)) ? { t: 'x', q: cell.q } : { t: 'c', c: out, q: true });
    }
    return expandWord(cells, scope.shell, (name) => this.#value(name, scope, at));
  }

  async #word(word: Word, scope: Scope, at: Folders): Promise<Arg> {
    const all = await this.#words(word, scope, at);
    return all.length === 1 && all[0] ? all[0] : UNKNOWN;
  }

  async #step(step: Step, scope: Scope, at: Folders, piped: boolean): Promise<void> {
    if (step.chain !== at.chain) Object.assign(at, { now: both(at.now, at.else), else: [], chain: step.chain });
    if (scope.shell === 'powershell' && step.from) this.#item(step, scope);
    const args: Arg[] = [];
    if (step.expr === undefined) for (const word of step.words) args.push(...(await this.#words(word, scope, at, args[0]?.text)));
    else for (const word of step.words) await this.#words(word, scope, at);
    // `for x in …`: with one word in the list, that word.
    const loop = args[0]?.text === ':' && args.length === 2 ? args[1] : undefined;
    for (const set of step.sets) {
      const value = await this.#word(set.value, scope, at);
      await this.#set(set.name, value, scope, at);
      if (loop) scope.values.set(set.name, loop);
      else if (step.words.length === 0 && step.sure && !piped && value.known) scope.values.set(set.name, value.text);
    }
    const input = step.input ? await this.#word(step.input, scope, at) : null;
    scope.printed.set(step, null);
    scope.calls.set(step, args);
    const start: Start = { scope, at, step, args, name: args[0]?.text ?? '' };
    for (const redirect of step.redirects) if (redirect.op === '<') await this.#act({ act: 'read', paths: [await this.#word(redirect.target, scope, at)] }, start);
    if (step.expr !== undefined) {
      for (const act of psExpression(step.expr)) await this.#act(act, start);
      const text = /^\s*(?:'((?:[^']|'')*)'|"([^"$`]*)")\s*$/.exec(step.expr);
      scope.printed.set(step, text ? (text[1]?.replace(/''/g, "'") ?? text[2] ?? '') : null);
    } else if (args.length === 0) scope.printed.set(step, '');
    else {
      if (args[0]?.text === 'export' && step.sure && !piped) await this.#exported(args.slice(1), scope, at);
      const stdin = input ? (input.known ? input.text : null) : this.#carried(step, scope);
      scope.printed.set(step, this.#prints(args, stdin, scope, at));
      // The variables a program was started with come from outside the job folder too.
      const shown = SHOWS_ENV.test(args.map((a) => a.text).join(' ')) || args.some((a) => /^env:/i.test(a.text));
      const from = step.from?.length === 1 && step.from[0] ? (scope.calls.get(step.from[0]) ?? []) : [];
      if ((shown || SHOWS_ENV.test(from.map((a) => a.text).join(' '))) && args.some((a) => VENDOR_KEY.test(a.text.replace(/\W+$|^\W+/g, '')))) this.#refuse('credential');
      if (shown) this.#outside = true;
      await this.#start(args, start);
    }
    for (const redirect of step.redirects) {
      if (redirect.op === '>') await this.#write(await this.#word(redirect.target, scope, at), undefined, scope.printed.get(step) ?? null, start);
    }
    // What went to a file is not printed.
    if (step.redirects.some((r) => r.op === '>')) scope.printed.set(step, null);
  }

  /** `$_` in the blocks of a step: each file that comes down the pipe. */
  #item(step: Step, scope: Scope): void {
    const listed = this.#listed({ step, scope });
    for (const name of ['_', 'psitem']) {
      scope.sets.set(name, listed?.length === 1 ? 1 : 2);
      scope.values.set(name, listed?.[0] ?? null);
    }
  }

  /** The text that comes down the pipe, or null. */
  #carried(step: Step, scope: Scope): string | null {
    const parts = step.from?.map((s) => scope.printed.get(s) ?? null);
    return parts === undefined || parts.includes(null) ? null : parts.join('');
  }

  async #exported(args: readonly Arg[], scope: Scope, at: Folders): Promise<void> {
    for (const a of args) {
      const [, name, value] = /^([A-Za-z_]\w*)=([\s\S]*)$/.exec(a.text) ?? [];
      if (name === undefined || value === undefined) continue;
      const text = { ...a, text: value, known: !value.includes(HOLE) };
      await this.#set(name, text, scope, at);
      if (text.known) scope.values.set(name, value);
    }
  }

  /** A variable that decides which program starts. More folders to look in are fine when a bot does not fill them. */
  async #set(name: string, value: Arg, scope: Scope, at: Folders): Promise<void> {
    if (!changesWhatRuns(name)) return;
    if (!/^(env:)?path$/i.test(name) || !value.known) return this.#cannot(ENV_NOTE);
    for (const folder of value.text.split(this.#paths.windows && scope.shell !== 'posix' ? ';' : ':')) {
      const spot = /^([/~]|[A-Za-z]:)/.test(folder) ? await this.#paths.spot(arg(folder), at.now?.[0] ?? this.#place.folder, scope.shell) : null;
      if (!spot || this.#paths.temp(spot) || ((await this.#paths.inside(spot)) && !/(^|[/\\])\.?v?env[^/\\]*[/\\](bin|scripts)$/i.test(folder))) return this.#cannot(ENV_NOTE);
    }
  }

  /** What a step writes to its output, for the few programs whose output is their text. */
  #prints(args: readonly Arg[], stdin: string | null, scope: Scope, at: Folders): string | null {
    const [program, ...rest] = args;
    const name = program?.text.toLowerCase() ?? '';
    const plain = rest.filter((a) => !/^-./.test(a.text));
    if (!args.every((a) => a.known && !a.glob)) return /^(cd|set|:|true|export)$/.test(name) ? '' : null;
    const line = rest.map((a) => a.text).join(scope.shell === 'powershell' ? '\n' : ' ');
    switch (name) {
      case ':':
      case 'true':
      case 'set':
      case 'export':
      case 'cd':
        return '';
      case 'echo':
        // `echo` reads backslashes in some shells and not in others.
        if (line.includes('\\') && scope.shell === 'posix') return null;
        return rest[0]?.text === '-n' ? line.slice(3) : /^-[neE]+$/.test(rest[0]?.text ?? '') ? null : `${line}\n`;
      case 'write-output':
        return plain.length === rest.length ? `${line}\n` : null;
      case 'printf': {
        const [format = '', ...values] = rest.map((a) => a.text);
        if (/^(%s(\\n)?|%b)$/.test(format) && values.length === 1 && !(format === '%b' && values[0]?.includes('\\'))) return `${values[0] ?? ''}${format.endsWith('\\n') ? '\n' : ''}`;
        const text = format.replace(/\\n/g, '\n');
        return /[%\\]/.test(text) || values.length > 0 ? null : text;
      }
      case 'cat':
      case 'tee':
        return rest.length === 0 || (rest.length === 1 && rest[0]?.text === '-') || name === 'tee' ? stdin : null;
      case 'base64':
        return stdin !== null && rest.length === 1 && /^(-d|-D|--decode)$/.test(rest[0]?.text ?? '') ? decodeBase64(stdin, 'utf8') : null;
      case 'pwd':
      case 'get-location':
        return at.now?.length === 1 ? `${at.now[0] ?? ''}\n` : null;
      case 'dirname':
        return plain.length === 1 ? `${/[/\\]/.test(plain[0]?.text ?? '') ? folderOf(plain[0]?.text ?? '') : '.'}\n` : null;
      case 'basename':
        return plain.length > 0 ? `${/[^/\\]+(?=[/\\]*$)/.exec(plain[0]?.text ?? '')?.[0] ?? 'x'}\n` : null;
      case 'join-path': {
        const [base, ...more] = plain;
        return base && plain.length === rest.length && more.length > 0 ? `${[base, ...more].map((a) => a.text.replace(/[/\\]+$/, '')).join('\\')}\n` : null;
      }
      case 'mktemp':
        return rest.every((a) => /^-[dqu]+$/.test(a.text)) ? `${this.#place.temp[0] ?? ''}/tmp.x\n` : null;
      case 'date':
        // Some text without a slash: which one does not change where it leads.
        return /[/Dx]/.test(line) || rest.some((a) => /^(-[dfr]|--(date|file|ref))/.test(a.text)) || line.includes('..') ? null : '2026-01-01\n';
      case 'nproc':
      case 'whoami':
      case 'hostname':
        return rest.length === 0 ? 'x\n' : null;
      case 'uname':
        return 'x\n';
    }
    return null;
  }

  // -------------------------------------------------------------- one program start

  async #start(args: readonly Arg[], from: Omit<Start, 'args' | 'name'>): Promise<void> {
    const { scope, at } = from;
    const first = args[0];
    if (first === undefined) return;
    this.#heard?.starts.push(args);
    if (SHOWS_ENV.test(args.map((a) => a.text).join(' '))) this.#outside = true;
    if (!first.known || (first.glob && !/^\[\[?$/.test(first.text)) || first.text.trim() === '') return this.#cannot('The program is a variable or a pattern. Write its name out.');
    const word = first.text;
    if (scope.functions.has(scope.shell === 'posix' ? word : word.toLowerCase())) {
      if (knownProgram(word.toLowerCase())) return this.#cannot('This function takes the name of a program. Give it a name of its own.');
      if (scope.moves) Object.assign(at, { now: null, else: null });
      return;
    }
    const slashed = /[/\\]/.test(word) && !(scope.shell === 'posix' && !word.includes('/'));
    let name = word.toLowerCase();
    if (slashed) {
      const known = await this.#programAt(first, args, from);
      if (known === null) return;
      name = known;
    } else if (scope.shell !== 'posix' && /\.(bat|cmd|ps1)$/.test(name) && !knownProgram(name.replace(/\.\w+$/, ''))) {
      return this.#file(first, null, false, { ...from, args, name });
    }
    name = name
      .replace(/\.(exe|com|cmd|bat)$/, '')
      .replace(/^(python|pip|node|ruby|php|perl|pypy|clang|gcc|lua)[\d.-]+$/, '$1')
      .replace(/^(mkfs|fsck)\..+$/, '$1');
    if (scope.shell === 'cmd' && !(await this.#notShadowed(name, at))) return;
    if (closedApp({ exe: name, title: '' }) !== null) this.#refuse('locked_app');
    const start: Start = { ...from, args, name };
    this.#floors(start);
    const call: Call = { name, args: args.slice(1), shell: scope.shell };
    const acts = actsOf(call);
    if (acts) {
      const gets = acts.some((a) => a.act === 'is' && /packages$/.test(a.kind));
      return this.#all([...acts, ...(gets ? installs(call) : []), ...(scope.box ? [] : [...loadsOf(call), ...sourcesOf(call, gets)])], start);
    }
    if (scope.packages) return this.#all(packaged(args), start);
    // A new container without a folder of this computer can only harm itself.
    if (scope.box?.mounts?.length === 0) return this.#all([go], start);
    this.#cannot(/^[\w.+-]{1,40}$/.test(name) ? `Majarra does not know the program ${name}, so it cannot tell what this does. Use a common one, or write what it does as a script in the job folder.` : undefined);
  }

  async #all(acts: readonly Act[], start: Start): Promise<void> {
    const what = acts.flatMap((a) => (a.act === 'read' || (a.act === 'write' && a.how === 'away') ? a.paths : []));
    const links = acts.some((a) => a.act === 'link');
    for (const act of acts) await this.#act(act, { ...start, what, links });
  }

  /** A program named with its folder: one of the system's, one of the project's packages, or a file that is read. Null once it was answered. */
  async #programAt(first: Arg, args: readonly Arg[], from: Omit<Start, 'args' | 'name'>): Promise<string | null> {
    const base = (/[^/\\]+$/.exec(first.text)?.[0] ?? '').toLowerCase().replace(/\.exe$/, '');
    if (from.scope.box) {
      if (/^(\/usr(\/local)?)?\/s?bin\//.test(first.text)) return base;
      this.#cannot();
      return null;
    }
    const spots = await this.#spots(first, from);
    if (spots === null) {
      this.#cannot(COMPUTED);
      return null;
    }
    const system = spots.map((spot) => this.#paths.systemProgram(spot));
    if (system.every((name) => name !== null)) return base;
    const path = first.text.replace(/\\/g, '/').toLowerCase();
    if (/(^|\/)\.?v?env[^/]*\/(bin|scripts)\/[^/]+$/.test(path) && knownProgram(base.replace(/[\d.]+$/, ''))) return base;
    if (ACTIVATES.test(path)) {
      this.#say('plain', true);
      return null;
    }
    const start: Start = { ...from, args, name: base };
    if (/(^|\/)node_modules\/\.bin\/[^/]+$/.test(path)) await this.#all(packaged([arg(base), ...args.slice(1)]), start);
    else await this.#file(first, null, false, start);
    return null;
  }

  /** cmd looks in the folder it is in before anywhere else. */
  async #notShadowed(name: string, at: Folders): Promise<boolean> {
    if (/^(cd|echo|del|erase|rd|rmdir|copy|move|ren|md|mkdir|type|call|set|start|if|for|exit|dir|cls|ver|vol|title|:)$/.test(name)) return true;
    for (const folder of at.now ?? []) {
      for (const ending of ['com', 'exe', 'bat', 'cmd']) {
        if ((await this.#read(`${folder}\\${name}.${ending}`)) !== 'missing') {
          this.#cannot(`There is a ${name}.${ending} in this folder, and cmd would start that one.`);
          return false;
        }
      }
    }
    return at.now !== null || (this.#cannot(COMPUTED), false);
  }

  /** The floors that read words: files with keys, trading sites, closed apps, card numbers. */
  #floors(start: Start): void {
    if (textOnly(start.name)) return;
    const words = start.args.map((a) => a.text);
    const harmless = namesOnly(start.name, start.args.slice(1));
    if (start.args.some((a) => a.known === false && namesSecret(a.text))) this.#refuse('credential');
    if (words.some((word, i) => namesSecret(word) && !harmless.some((a) => a.text === word) && !/^--env-file(=|$)/.test(word) && words[i - 1] !== '--env-file')) this.#refuse('credential');
    const hit = godFloorFor({ tool: 'Bash', engineRisk: 'high', input: { args: words.filter((w) => !namesSecret(w)).map(withoutExamples) } });
    if (hit === 'trade' || hit === 'locked_app' || hit === 'card_number') this.#refuse(hit);
  }

  /** The program was given an option that is not seen, or a pattern that a file name could turn into one. */
  async #act(act: Act, start: Start): Promise<void> {
    const { scope, at } = start;
    switch (act.act) {
      case 'is':
        return this.#say(act.kind, await this.#here(at, scope), { ...(act.note !== undefined && { note: act.note }), ...(act.keeps !== undefined && { keeps: act.keeps }), ...(act.key !== undefined && { path: act.key }) });
      case 'floor':
        return this.#refuse(act.floor);
      case 'names':
        for (const path of act.paths) for (const spot of (await this.#spots(path, start)) ?? []) await this.#guarded(spot, false);
        return;
      case 'read':
        for (const path of this.#given(act, start) ?? []) await this.#look(path, act.deep ?? false, start);
        return;
      case 'share':
        return this.#share(act.folders, start);
      case 'patch':
        return this.#patch(act, start);
      case 'write': {
        const paths = this.#given(act, start);
        if (paths === null) return this.#nowhere();
        for (const path of paths) await this.#write(path, act.how, start.name === 'tee' && start.step ? this.#carried(start.step, scope) : null, start);
        return;
      }
      case 'link':
        for (const path of act.paths) for (const spot of (await this.#spots(path, start)) ?? []) {
          for (const key of spot.keys) this.#links.add(key);
          for (const what of start.what ?? []) this.#links.add(this.#into(spot.keys[0] ?? '', what));
        }
        return;
      case 'tells':
        this.#outside = true;
        return;
      case 'builds':
        for (const spot of (await this.#spots(act.path, start)) ?? []) if (start.step && start.what?.length && (await this.#allInside(start.what, start))) for (const key of spot.keys) this.#built.set(key, start.step.chain);
        return;
      case 'swap':
        for (const spot of (await this.#spots(act.at ?? arg('.'), start)) ?? []) for (const key of spot.keys) this.#changed.add(key);
        return;
      case 'delete':
        return this.#delete(act, start);
      case 'undo': {
        const spots = await this.#spots(act.at ?? arg('.'), start);
        if (spots === null) return this.#nowhere();
        for (const spot of spots) this.#say('undo', await this.#paths.inside(spot));
        return;
      }
      case 'send':
        return this.#send(act, start);
      case 'argv':
        return this.#argv(act, start);
      case 'text':
        return this.#inner(act.text, act.shell, start);
      case 'code':
        return this.#code(act.text, act.lang, start);
      case 'file':
        return act.soft ? this.#softly(() => this.#file(act.path, act.lang, false, start)) : this.#file(act.path, act.lang, act.here === true, start);
      case 'loads':
        return this.#loads(act, start);
      case 'sources':
        return this.#sources(act, start);
      case 'requirements':
        for (const file of act.files) for (const spot of (await this.#spots(file, start)) ?? []) await this.#requirements(spot.path, start, new Set());
        return;
      case 'settings':
        for (const path of act.paths) for (const spot of (await this.#spots(path, start)) ?? []) if (!(await this.#paths.inside(spot))) this.#say('package_code', true);
        return;
      case 'input':
        return this.#input(act.lang, start);
      case 'xargs':
        return this.#xargs(act, start);
      case 'script':
        return this.#script(act, start);
      case 'make':
        return this.#make(act, start);
      case 'compose':
        return this.#compose(act, start);
      case 'module':
        return act.soft ? this.#softly(() => this.#module(act.name, start)) : this.#module(act.name, start);
      case 'cd':
        return this.#cd(act.to, start);
      case 'kill':
        return this.#kill(act.names, act.pattern);
    }
  }

  async #allInside(paths: readonly Arg[], start: Start): Promise<boolean> {
    for (const path of paths) {
      const spots = await this.#spots(path, start);
      if (spots === null) return false;
      for (const spot of spots) if (!(await this.#paths.inside(spot))) return false;
    }
    return true;
  }

  /** What a runner loads by itself, as it does with the rest of the project. */
  async #softly(work: () => Promise<void>): Promise<void> {
    this.#soft++;
    try {
      await work();
    } catch (error) {
      if (!(error instanceof Unreadable)) throw error;
      this.#say('package_code', true);
    } finally {
      this.#soft--;
    }
  }

  // -------------------------------------------------------------- paths

  /** The paths of an act, or the files that come down the pipe when it names none; null when those are not known. */
  #given(act: { readonly paths: readonly Arg[]; readonly piped?: boolean }, start: Start): readonly Arg[] | null {
    return act.paths.length > 0 || act.piped !== true ? act.paths : this.#listed(start);
  }

  /** Where the argument leads, from every folder the command may be in; null when it cannot be told. */
  async #spots(a: Arg, { scope, at }: Pick<Start, 'scope' | 'at'>): Promise<Spot[] | null> {
    if (!a.known) return null;
    const whole = /^([/\\]|[A-Za-z]:|file:|filesystem::|microsoft\.)/i.test(a.text);
    if (at.now === null && !whole) return null;
    const out: Spot[] = [];
    for (const folder of whole ? [at.now?.[0] ?? this.#place.folder] : (at.now ?? [])) {
      const host = scope.box ? this.#onHost(a, folder, scope.box) : a;
      if (host === null) return null;
      if (host === 'in the container') continue;
      const spot = await this.#paths.spot(host, scope.box ? this.#place.folder : folder, scope.box ? this.#place.shell : scope.shell);
      if (spot === null) return null;
      out.push(spot);
    }
    return out;
  }

  /** The path of this computer behind a path in a container. */
  #onHost(a: Arg, cwd: string, box: Box): Arg | 'in the container' | null {
    // One that was there already: its folders are not known, so its paths count as this computer's.
    if (box.mounts === null) return a.text.startsWith('/') ? a : null;
    const inside = `${a.text.startsWith('/') ? '' : `${cwd}/`}${a.text}`.split('/').reduce<string[]>((out, part) => (part === '..' ? out.slice(0, -1) : part === '' || part === '.' ? out : [...out, part]), []);
    const path = `/${inside.join('/')}`;
    for (const mount of box.mounts) {
      const to = mount.inside.replace(/(?<=.)\/+$/, '');
      if (path === to || path.startsWith(`${to}/`) || to === '/') return { ...a, text: `${mount.host}${path.slice(to === '/' ? 0 : to.length)}` };
      // The folder that holds the mount.
      if (to.startsWith(path === '/' ? '/' : `${path}/`)) return { ...a, text: mount.host };
    }
    return 'in the container';
  }

  async #here(at: Folders, scope: Scope): Promise<boolean> {
    for (const folder of scope.box || at.now === null ? [] : at.now) {
      const spot = await this.#paths.spot(arg(folder), folder, scope.shell);
      if (spot === null || !(await this.#paths.inside(spot))) return false;
    }
    return true;
  }

  /** What nobody touches, whatever for. `whole`: everything under it too. */
  async #guarded(spot: Spot, whole: boolean): Promise<void> {
    if (await this.#paths.own(spot, whole)) this.#refuse('own_app');
    if (this.#paths.secret(spot) || (whole && this.#paths.holdsSecret(spot, true))) this.#refuse('credential');
  }

  async #look(path: Arg, deep: boolean | 'shown', start: Start): Promise<void> {
    if (path.text === '-' || path.text === '') return;
    const spots = await this.#spots(path, start);
    if (spots === null) return this.#nowhere();
    for (const spot of spots) {
      await this.#guarded(spot, false);
      this.#use(spot, 'read');
      if ((deep === true && this.#paths.aboveHome(spot)) || (deep !== false && this.#paths.holdsSecret(spot, deep === true))) this.#refuse('credential');
      if (deep === true && (await this.#paths.own(spot, true))) this.#refuse('own_app');
      if (this.#paths.far(spot) || spot.keys.some((key) => /^\/dev\/(tcp|udp)\//.test(key))) return this.#say('other_computer', false);
      if (!spot.keys.some((key) => key.startsWith('/dev/')) && !(await this.#paths.inside(spot))) this.#outside = true;
    }
    this.#say('plain', true);
  }

  async #write(path: Arg, how: 'rights' | 'away' | undefined, text: string | null, start: Start): Promise<void> {
    const spots = await this.#spots(path, start);
    if (spots === null) return this.#nowhere();
    for (const spot of spots) {
      const special = this.#paths.special(spot);
      if (special?.is === 'plain') continue;
      if (special?.is === 'other_computer' || this.#paths.far(spot)) {
        this.#say('other_computer', false);
        continue;
      }
      if (spot.keys.some((key) => key.startsWith('/dev/')) || (how !== undefined && this.#paths.wipes(spot))) this.#refuse('wipe');
      // A project's own file of keys gets a text that is written out here, or the example of it.
      if (how === undefined && isEnvName(path.text) && (text !== null || (start.name === 'cp' && start.what?.length === 1)) && (await this.#paths.inside(spot))) {
        this.#say('package_code', true);
        for (const key of spot.keys) this.#changed.add(key);
        continue;
      }
      await this.#guarded(spot, how !== undefined);
      if (how !== 'rights' && !keepsText(start)) for (const key of spot.keys) {
        this.#changed.add(key);
        this.#built.delete(key);
      }
      if (start.links !== true) this.#use(spot, 'write');
      if (how === undefined) for (const what of start.what ?? []) for (const key of spot.keys) {
        this.#landed.add(this.#into(key, what));
        if (!/(^|[/\\])\.{0,2}$/.test(path.text)) this.#landed.add(key);
      }
      const inside = await this.#paths.inside(spot);
      // A whole folder of the system or of the person: what lands there is not named.
      if (how === undefined && !inside && spot.pattern === 'none' && start.name !== 'mkdir' && this.#paths.wipes(spot)) {
        this.#cannot('Name the file this writes, not only the folder.');
        continue;
      }
      // What a pattern takes away is not named, so it cannot be put back one by one.
      if (how === 'away' && !inside && spot.pattern !== 'none' && !this.#paths.temp(spot)) {
        this.#cannot('Name each file this moves, outside the job folder.');
        continue;
      }
      const env = spot.keys.some((key) => /(^|\/)\.?v?env[^/]*\/(bin|scripts)(\/|$)/i.test(key));
      if (special?.programs !== undefined) {
        const name = (/[^/]+$/.exec(spot.keys[0] ?? '')?.[0] ?? '').toLowerCase().replace(/\.\w+$/, '');
        if ((!inside || env) && how !== 'rights' && (special.programs === 'folder' || knownProgram(name) || name === 'activate')) {
          this.#cannot(special.note ?? 'This would take the place of a program. Give it a name of its own.');
          continue;
        }
      } else if (special) {
        if (special.runs !== undefined && how === undefined) await this.#later(special.runs, spot, text, start);
        this.#say(special.is, inside, { path: how === 'away' ? spot.path : spot.real, ...(special.note !== undefined && { note: special.note }), ...(special.is === 'keeps_running' && { keeps: spot.path }) });
        continue;
      }
      // Temp files are nobody's work: nothing to copy.
      if (this.#paths.temp(spot)) this.#say('write', true);
      // A copy of the file does not hold who may use it.
      else if (how === 'rights' && !inside) this.#say('users', false);
      // What is moved away is the link; what is written lands in the file behind it.
      else this.#say('write', inside, { path: how === 'away' ? spot.path : spot.real });
    }
  }

  /** Whoever reaches a web server can read everything in its folder. */
  async #share(folders: readonly Arg[], start: Start): Promise<void> {
    for (const folder of folders) {
      const spots = await this.#spots(folder, start);
      if (spots === null) return this.#nowhere();
      for (const spot of spots) {
        await this.#guarded(spot, true);
        this.#use(spot, 'read');
        this.#say((await this.#paths.inside(spot)) ? 'plain' : 'upload', true);
      }
    }
  }

  async #patch({ file, at }: Extract<Act, { act: 'patch' }>, start: Start): Promise<void> {
    const text = file === null || file.text === '-' ? await this.#stdin(start) : await this.#textOf(file, start);
    if (text === null) return this.#cannot('Majarra cannot read this patch. Save it to a file in the job folder first.');
    if (!patchStays(text)) return this.#cannot('This patch names files outside its folder.');
    await this.#write(at ?? arg('.'), undefined, null, start);
  }

  /** The text of a file, or null when it is not there or not known. */
  async #textOf(file: Arg, start: Start): Promise<string | null> {
    const spot = (await this.#spots(file, start))?.[0];
    if (!spot || spot.pattern !== 'none') return null;
    await this.#guarded(spot, false);
    const read = await this.#read(spot.path);
    if (typeof read === 'string') return null;
    this.#hashes.set(spot.path, read.hash);
    // Written on the way: this is not the text it will have.
    if (spot.keys.some((key) => [...this.#changed].some((change) => this.#paths.under(key, change)))) return null;
    return read.text;
  }

  /** What the step gets on its input. */
  async #stdin({ step, scope, at, ...start }: Start): Promise<string | null> {
    if (!step) return null;
    if (step.input) {
      const text = await this.#word(step.input, { ...scope, level: LEVELS_MAX }, { ...at });
      return text.known ? text.text : null;
    }
    const file = step.redirects.find((r) => r.op === '<');
    return file ? this.#textOf(await this.#word(file.target, scope, { ...at }), { ...start, step, scope, at }) : this.#carried(step, scope);
  }

  /** A file whose text a shell or a service runs later. */
  async #later(runs: 'shell' | 'unit', spot: Spot, text: string | null, start: Start): Promise<void> {
    let known = text;
    const [one, ...others] = start.what ?? [];
    if (known === null && one !== undefined && others.length === 0 && spot.pattern === 'none') {
      const from = (await this.#spots(one, start))?.[0];
      const read = from && from.pattern === 'none' ? await this.#read(from.path) : 'missing';
      if (typeof read === 'object') known = read.text;
    }
    if (known === null) return this.#cannot('What this file would run later cannot be read here. Write its text out with a heredoc.');
    const scope = scopeOf(/\.ps1$/i.test(spot.path) ? 'powershell' : 'posix', start.scope.level + 1);
    const lines = runs === 'shell' ? [known] : known.split('\n').flatMap((line) => /^\s*Exec\w+\s*=\s*[-@:+!]*(.+)$/.exec(line)?.[1] ?? (/\/cron|^\s*[\d*@]/.test(`${spot.path}${line}`) ? (cronCommand(line, /cron\.d|crontab$/.test(spot.path)) ?? []) : []));
    for (const line of lines) await this.#text(line, scope, { now: null, else: [], chain: 0 });
  }

  async #delete(act: Extract<Act, { act: 'delete' }>, start: Start): Promise<void> {
    let paths = act.narrow === undefined ? act.paths : act.paths.map((p) => under(p, act.narrow === true));
    if (paths.length === 0 && act.piped) {
      const listed = this.#listed(start);
      if (listed === null) return this.#nowhere();
      paths = listed;
    }
    for (const path of paths) {
      const spots = await this.#spots(path, start);
      if (spots === null) return this.#nowhere();
      for (const spot of spots) {
        if (this.#paths.wipes(spot)) this.#refuse('wipe');
        // With a slash at its end, some systems empty the folder a link leads to.
        this.#use(/[/\\]$/.test(path.text) && spot.pattern === 'none' ? { ...spot, pattern: 'some' } : spot, 'delete');
        await this.#guarded(spot, true);
        if (this.#paths.far(spot)) this.#say('other_computer', false);
        else if (await this.#paths.inside(spot)) this.#say('delete', true);
        else if (this.#paths.temp(spot) || (act.bin && this.#place.kind === 'pc')) this.#answer({ do: 'go' }, TABLE.delete[0]);
        else this.#say('delete', false);
      }
    }
  }

  /** `Get-ChildItem x | Where-Object … | Remove-Item`: files under x. */
  #listed({ step, scope }: Pick<Start, 'step' | 'scope'>): Arg[] | null {
    let from = step?.from;
    for (;;) {
      const [one, ...others] = from ?? [];
      const call = one && scope.calls.get(one);
      if (!one || !call || others.length > 0) return null;
      const name = call[0]?.text.toLowerCase() ?? '';
      if (/^(where-object|where|\?|sort-object|sort|select-object|select)$/.test(name)) {
        from = one.from;
        continue;
      }
      if (!/^(get-childitem|gci|ls|dir|get-item|gi)$/.test(name) || !call.every((a) => a.known)) return null;
      const paths = call.slice(1).filter((a, i) => !a.text.startsWith('-') && !/^-(filter|include|exclude|depth|attributes)$/i.test(call[i]?.text ?? ''));
      const deep = call.some((a) => /^-r(e(c(u(r(s(e)?)?)?)?)?)?$/i.test(a.text));
      const names = call.flatMap((a, i) => (/^-(filter|include)$/i.test(call[i - 1]?.text ?? '') ? [{ glob: a.text, whole: false }] : []));
      return (paths.length > 0 ? paths : [arg('.')]).map((p) => ({ ...(/^g?i$|^get-item$/.test(name) || p.glob ? p : under(p, false)), ...(deep && { found: names }) }));
    }
  }

  async #send(act: Extract<Act, { act: 'send' }>, start: Start): Promise<void> {
    for (const file of act.files) {
      const spots = await this.#spots(file, start);
      if (spots === null) return this.#nowhere();
      for (const spot of spots) {
        await this.#guarded(spot, false);
        this.#use(spot, 'read');
        this.#say(this.#outside || !(await this.#paths.inside(spot)) ? 'upload' : 'plain', true);
      }
    }
    const stream = act.piped && start.step !== null && (start.step.from !== null || start.step.redirects.some((r) => r.op === '<')) && this.#carried(start.step, start.scope) === null;
    if ((stream || act.text.some((t) => !t.known)) && this.#outside) this.#say('upload', true);
    this.#say('plain', true);
  }

  async #cd(to: Arg | 'home' | null, start: Start): Promise<void> {
    const { at, scope } = start;
    let now: readonly string[] | null = null;
    const again = (start.step?.again ?? null) !== null || scope.loop;
    if (to === 'home') now = [scope.box ? '/root' : this.#place.home];
    else if (to?.known && !to.glob && to.text !== '-' && !(again && !/^([/\\]|[A-Za-z]:)/.test(to.text))) {
      if (scope.box) now = to.text.startsWith('/') ? [to.text] : (at.now?.map((folder) => `${folder}/${to.text}`) ?? null);
      else if (at.now !== null || /^([/\\]|[A-Za-z]:)/.test(to.text)) {
        const found = (at.now ?? [this.#place.folder]).map((folder) => this.#paths.whole(to.text, folder, scope.shell));
        // A shell's `cd` leaves by the name, not by the link's target.
        const here = [...(at.now ?? []), ...(at.else ?? [])];
        now = found.some((f) => f === null)
          ? null
          : found.map((f) => {
              const key = this.#paths.key(f ?? '');
              return here.find((folder) => this.#paths.key(folder) === key) ?? key;
            });
      }
    }
    for (const folder of now ?? []) this.#used.push({ key: this.#paths.key(folder), how: 'read' });
    at.else = both(at.else, at.now);
    // Without /d, cmd stays on its drive.
    at.now = scope.shell === 'cmd' && start.name !== 'pushd' && !start.args.some((a) => a.text.toLowerCase() === '/d') ? both(at.now, now) : now;
  }

  #kill(names: readonly Arg[], pattern: boolean): void {
    const own = ['majarra', 'electron', ...this.#place.ownApp.filter((o) => !/[/\\]/.test(o)).map((o) => o.toLowerCase())];
    for (const a of names) {
      if (!a.known) {
        // `$!` and `%1` are its own; another number is not known.
        this.#cannot('Name the program to stop, or write its number out.');
        continue;
      }
      const name = a.text.toLowerCase().replace(/\.exe$/, '');
      if (/^\d+$/.test(name) ? own.includes(name) : own.some((o) => !/^\d+$/.test(o) && (o === name || (pattern && matches(name, o))))) this.#refuse('own_app');
      if (closedApp({ exe: name, title: '' }) !== null) this.#refuse('locked_app');
      if (/^(msmpeng|securityhealth\w*|mpcmdrun|smartscreen|falcon-sensor|clamd|fail2ban\S*|ufw)$/.test(name)) this.#refuse('security_off');
      if (/^(-?[01]|explorer|csrss|wininit|winlogon|services|lsass|svchost|smss|sshd?|systemd\S*|init|launchd|dbus-daemon|networkmanager|dockerd|containerd)$/.test(name) || /^-\d+$/.test(name)) this.#say('cut_off', true);
      else this.#say('plain', true);
    }
  }

  // -------------------------------------------------------------- commands in commands

  async #argv(act: Extract<Act, { act: 'argv' }>, start: Start): Promise<void> {
    const level = start.scope.level + 1;
    if (level > LEVELS_MAX) return this.#cannot();
    let at = start.at;
    let scope: Scope = { ...start.scope, level };
    if (act.container) {
      const mounts: Mount[] = [];
      for (const m of act.mounts ?? []) {
        const spot = (await this.#spots({ text: m.host, known: !m.host.includes(HOLE), glob: false }, start))?.[0];
        if (!spot) return this.#cannot(COMPUTED);
        mounts.push({ host: spot.path, inside: m.inside });
      }
      scope = { ...scopeOf('posix', level), box: { mounts: act.mounts ? mounts : null } };
      at = { now: act.at?.known ? [act.at.text] : act.at || !act.mounts ? null : [...mounts.map((m) => m.inside), '/'], else: [], chain: 0 };
    } else if (act.at) {
      at = { ...at };
      await this.#cd(act.at, { ...start, at });
      at.else = [];
    }
    await this.#start(act.args, { scope, at, step: start.step });
  }

  async #inner(text: Arg, shell: Shell, start: Start): Promise<void> {
    if (!text.known) return this.#cannot('A variable is part of the command that would run. Write the command out.');
    const { scope, name } = start;
    // `eval` and `trap` see the variables of the text around them; a new shell does not.
    const shares = name === 'eval' || name === 'trap' || name === 'invoke-expression' || name === 'iex';
    const inner = (sh: Shell): Scope => ({ ...scopeOf(sh, scope.level + 1, scope), outer: shares ? scope : null, ...(!shares && { functions: new Set<string>() }) });
    const at = name === 'eval' ? start.at : name === 'trap' ? { now: null, else: [], chain: 0 } : { ...start.at, chain: -1 };
    await this.#text(text.text, inner(shell), at);
    // Tools written in JavaScript start their commands with cmd on Windows.
    if (this.#paths.windows && shell === 'posix' && /^(concurrently|nodemon|npx|pnpx|bunx|npm|pnpm|yarn|bun|npm-run-all|cross-env)$/.test(name)) await this.#text(text.text, inner('cmd'), { ...start.at, chain: -1 });
  }

  async #code(text: Arg, lang: Lang, start: Start): Promise<void> {
    if (!text.known) return this.#cannot('A variable is part of the code that would run. Write the code out.');
    const shell = shellOf(lang);
    if (shell) return this.#inner(text, shell, { ...start, name: '' });
    const data = dataActs(text.text, lang);
    if (data) return this.#all(data, start);
    if (lang === 'cron') {
      const scope = scopeOf('posix', start.scope.level + 1, start.scope);
      for (const line of text.text.split('\n')) {
        const command = cronCommand(line, false);
        if (command !== null) await this.#text(command, { ...scope, sets: new Map(), values: new Map() }, { now: [this.#place.home], else: [], chain: 0 });
      }
      return;
    }
    await this.#scan(text.text, lang, start);
  }

  /** Code of a language, and the files of the project it loads. */
  async #scan(text: string, lang: Lang, start: Start): Promise<void> {
    const { scope, at } = start;
    this.#heard?.texts.push(text);
    const code = scanCode(text, lang, { home: scope.box ? '/root' : this.#place.home, script: scope.script, temp: this.#place.temp[0] ?? '', shell: this.#place.shell });
    const linked = code.acts.some((a) => a.act === 'link');
    // Two calls that stand together in a text have nothing to do with each other, but for a move.
    for (const [i, act] of code.acts.entries()) {
      const before = code.acts[i - 1];
      await this.#act(act, { ...start, what: before?.act === 'write' && before.how === 'away' ? before.paths : [], links: act.act !== 'link' && linked });
    }
    if (this.#soft === 0 && this.#taken === 0 && (lang === 'js' || lang === 'python')) await this.#all(codePays(text), start);
    if (scope.box) return;
    const found = new Set<string>();
    // Python looks in the folder of the script, and in the current one with -c, -m and pytest.
    const folders = [...new Set([...(scope.script ? [scope.script.folder] : []), ...(at.now ?? [])])];
    for (const name of new Set(code.loads)) {
      for (const folder of folders) {
        for (const candidate of lang === 'python' ? pythonFiles(name) : jsFiles(name)) {
          const path = /^([/\\]|[A-Za-z]:)/.test(candidate) ? candidate : `${folder}/${candidate}`;
          if ((await this.#read(path)) === 'missing') {
            // It may be written by an earlier part of the same step.
            for (const key of this.#changed.size > 0 ? ((await this.#paths.spot(arg(path), folder, this.#place.shell))?.keys ?? []) : []) (this.#soft > 0 ? this.#loaded : this.#opened).add(key);
            continue;
          }
          found.add(name);
          this.#taken++;
          await this.#file(arg(path), lang, false, start);
          this.#taken--;
        }
      }
    }
    // A package nobody has listed: its code is as unknown as that of `npx x`.
    if (code.strangers.some((name) => !found.has(name) && !found.has(name.split('.')[0] ?? ''))) this.#say('package_code', true);
  }

  async #read(path: string): Promise<{ text: string; hash: string } | 'missing' | 'too_big' | 'binary'> {
    if (++this.#reads > READS_MAX) throw new Unreadable('too many files');
    const read = await this.#reader.read(path);
    return 'problem' in read ? read.problem : read;
  }

  async #file(path: Arg, given: Lang | null, here: boolean, start: Start): Promise<void> {
    const { scope } = start;
    if (scope.box) return this.#cannot('Majarra cannot read a script inside a container. Run the script from the job folder, or write its commands out.');
    if (/^[a-z][\w+.-]+:\/\//i.test(path.text)) return this.#cannot('Download it to the job folder first, then run the file.');
    if (given === null && isInstaller(path.text)) return this.#say('installer', true);
    const spots = await this.#spots(path, start);
    if (spots === null || spots.some((s) => s.pattern !== 'none')) return this.#cannot(COMPUTED);
    for (const spot of spots) {
      await this.#guarded(spot, false);
      if (here && spot.keys.some((key) => ACTIVATES.test(key))) continue;
      const seen = `${spot.path}\n${(start.at.now ?? ['?']).join('\n')}`;
      // Built by this very command: its source is the job's, and nobody reads a program.
      if (given === null && start.step && spot.keys.every((key) => this.#built.get(key) === start.step?.chain)) {
        this.#say('package_code', true);
        continue;
      }
      for (const key of spot.keys) (this.#soft > 0 ? this.#loaded : this.#opened).add(key);
      if (this.#within.has(spot.path)) this.#cannot('This script starts itself.');
      if (this.#seen.has(seen)) continue;
      this.#seen.add(seen);
      if (++this.#files > FILES_MAX) return this.#cannot('This runs more files than Majarra reads for one step. Run the parts one by one.');
      const read = await this.#read(spot.path);
      if (read === 'missing' && this.#soft > 0) continue;
      if (read === 'missing') return this.#cannot('The file to run is not there yet. Write it first, then run it in a step of its own.');
      if (typeof read === 'string') return this.#cannot(read === 'binary' ? 'Majarra cannot read this program. Build it here from its source, or use a common tool.' : 'This file is too big to read. Split it.');
      this.#hashes.set(spot.path, read.hash);
      const lang = given ?? languageOf(spot.path, read.text);
      if (lang === null) return this.#cannot();
      const shell = shellOf(lang);
      const data = dataActs(read.text, lang);
      const filed: Scope = { ...scopeOf(shell ?? scope.shell, scope.level + (shell ? 1 : 0)), script: { path: spot.path, folder: folderOf(spot.path) }, filed: true, packages: scope.packages };
      if (shell) {
        this.#within.add(spot.path);
        await this.#text(read.text, filed, here ? start.at : { ...start.at, chain: -1 });
        this.#within.delete(spot.path);
      }
      else if (data) await this.#all(data, start);
      else if (lang === 'cron') await this.#code(arg(read.text), lang, { ...start, scope: filed });
      else await this.#scan(read.text, lang, { ...start, scope: filed });
    }
  }

  /** `curl … | sh`, `python < x`, `sh <<EOF`. */
  async #input(lang: Lang, start: Start): Promise<void> {
    const { step, scope, at } = start;
    if (!step) return this.#cannot();
    if (step.input) return this.#code(await this.#word(step.input, { ...scope, level: LEVELS_MAX }, { ...at }), lang, start);
    const file = step.redirects.find((r) => r.op === '<');
    if (file) return this.#file(await this.#word(file.target, scope, { ...at }), lang, false, start);
    const text = this.#carried(step, scope);
    if (text === null) return this.#cannot(step.from ? 'Majarra cannot see what would run. Save it to a file in the job folder, then run the file.' : 'This waits for somebody to type. Give it a file or a command.');
    return this.#code(arg(text), lang, start);
  }

  async #xargs(act: Extract<Act, { act: 'xargs' }>, start: Start): Promise<void> {
    const text = start.step ? this.#carried(start.step, start.scope) : null;
    const from = start.step?.from;
    const program = act.args[0]?.text ?? '';
    const found = text === null && from?.length === 1 && from[0] ? filesPrinted(start.scope.calls.get(from[0]) ?? [], program) : null;
    // A name with a blank or a new line in it is more than one word, and the second can be any path.
    if (found && ((act.whole && found.whole) || takesFiles(program))) {
      const { mark } = act;
      for (const file of found.files) await this.#argv({ act: 'argv', args: mark === null ? [...act.args, file] : act.args.flatMap((a) => (a.text === mark ? [file] : a.text.includes(mark) ? [UNKNOWN] : [a])) }, start);
      return;
    }
    // Its own quoting is not the shell's.
    const given = text === null || /['"\\]/.test(text) || text.includes(HOLE) ? null : text;
    const { mark } = act;
    if (mark !== null) {
      for (const line of given?.split('\n').filter((l) => l !== '') ?? [HOLE]) {
        await this.#argv({ act: 'argv', args: act.args.map((a) => (a.text.includes(mark) ? { ...a, text: a.text.replaceAll(mark, line.trim()), known: a.known && line !== HOLE } : a)) }, start);
      }
      return;
    }
    await this.#argv({ act: 'argv', args: [...act.args, ...(given?.split(/\s+/).filter((w) => w !== '').map(arg) ?? [UNKNOWN])] }, start);
  }

  /** The nearest file of one of these names, from the folder up. `own`: this computer runs it, not a container. */
  async #nearest(folder: string, names: readonly string[], up: boolean, own = true): Promise<{ folder: string; path: string; text: string } | null> {
    let at = folder.replace(/(?<=.)[/\\]+$/, '');
    for (let i = 0; i < 20; i++) {
      for (const name of names) {
        const path = `${at === '/' ? '' : at}/${name}`;
        const read = await this.#read(path);
        if (read === 'missing') continue;
        if (typeof read === 'string') throw new Unreadable('a project file');
        this.#hashes.set(path, read.hash);
        if (own) for (const key of (await this.#paths.spot(arg(path), at, this.#place.shell))?.keys ?? []) this.#opened.add(key);
        return { folder: at, path, text: read.text };
      }
      const next = folderOf(at);
      if (!up || next === at) return null;
      at = next;
    }
    return null;
  }

  /** The folder, and those above it as long as they are the job's. */
  async #above(folder: string): Promise<string[]> {
    const out = [folder];
    for (let at = folder; out.length < ABOVE_MAX; out.push(at)) {
      const next = folderOf(at);
      const spot = next === at ? null : await this.#paths.spot(arg(next), next, this.#place.shell);
      if (spot === null || !(await this.#paths.inside(spot))) break;
      at = next;
    }
    return out;
  }

  /** What a tool runs by itself. */
  async #loads(act: Extract<Act, { act: 'loads' }>, start: Start): Promise<void> {
    for (const from of act.at) {
      for (const spot of (await this.#spots(from, start)) ?? []) {
        if (spot.pattern !== 'none') continue;
        for (const folder of act.up ? await this.#above(spot.path) : [spot.path]) {
          for (const name of act.names) {
            const path = `${folder.replace(/[/\\]+$/, '')}/${name}`;
            if (this.#looked.has(path)) continue;
            this.#looked.add(path);
            // It may be written by an earlier part of the same step.
            if ((await this.#read(path)) === 'missing') for (const key of this.#changed.size > 0 ? ((await this.#paths.spot(arg(path), folder, this.#place.shell))?.keys ?? []) : []) this.#loaded.add(key);
            else await this.#softly(() => this.#file(arg(path), act.lang, false, start));
          }
        }
      }
    }
  }

  /** Where packages come from, and what a package manager starts in place of a shell or of itself. */
  async #sources(act: Extract<Act, { act: 'sources' }>, start: Start): Promise<void> {
    for (const cwd of start.at.now ?? []) {
      for (const folder of await this.#above(cwd)) {
        for (const name of act.names) {
          const path = `${folder.replace(/[/\\]+$/, '')}/${name}`;
          const seen = `${path}\n${String(act.installs)}`;
          if (this.#looked.has(seen)) continue;
          this.#looked.add(seen);
          const read = await this.#read(path);
          if (typeof read === 'string') {
            if (read !== 'missing') this.#say('package_code', true);
            continue;
          }
          this.#hashes.set(path, read.hash);
          const { from, starts, options } = settingsIn(name, read.text);
          if (act.installs && from.some((address) => !registry(address))) this.#say('package_code', true);
          if (!options.every((o) => /^(--(max-old-space-size=\d+|enable-source-maps|no-warnings|experimental-[\w-]+)\s*)*$/.test(o))) this.#cannot(`${name} gives Node an option that can load code. Take it out first.`);
          for (const file of starts) await this.#instead(file, folder, start);
        }
      }
    }
  }

  /** A file that starts in place of a shell or of the package manager. */
  async #instead(file: string, folder: string, start: Start): Promise<void> {
    if (/^((\/usr)?\/bin\/)?(ba|z|da)?sh$|^(powershell|pwsh|cmd)(\.exe)?$|^[a-z]:\\.*\\(bash|cmd|powershell|pwsh)\.exe$/i.test(file)) return;
    const at: Start = { ...start, at: { now: [folder], else: [], chain: 0 } };
    const spot = (await this.#spots(arg(file), at))?.[0];
    const run = (): Promise<void> => this.#file(arg(file), /\.[cm]?js$/.test(file) ? 'js' : null, false, at);
    // The project's own copy of the package manager is too big to read.
    if (spot && (await this.#paths.inside(spot))) await this.#softly(run);
    else await run();
  }

  /** A requirements file says the same as words behind `pip install`. */
  async #requirements(path: string, start: Start, seen: Set<string>): Promise<void> {
    if (seen.has(path)) return;
    seen.add(path);
    const read = await this.#read(path);
    if (read === 'missing') return;
    if (typeof read === 'string') return this.#say('package_code', true);
    this.#hashes.set(path, read.hash);
    const { words, files } = requirementsIn(read.text);
    if (installs({ name: 'pip', args: words.map(arg), shell: start.scope.shell }).some((act) => act.act === 'is')) this.#say('package_code', true);
    for (const file of files) {
      if (/^[a-z][\w+.-]+:\/\//i.test(file)) this.#say('package_code', true);
      else for (const spot of (await this.#spots(arg(file), { ...start, at: { now: [folderOf(path)], else: [], chain: 0 } })) ?? []) {
        await this.#guarded(spot, false);
        await this.#requirements(spot.path, start, seen);
      }
    }
  }

  async #script(act: Extract<Act, { act: 'script' }>, start: Start): Promise<void> {
    const at = { ...start.at };
    if (act.at) await this.#cd(act.at, { ...start, at });
    const { box } = start.scope;
    // In a container it is the project of the folder it was given, or else a copy of the job's.
    const folders = box ? (box.mounts === null ? [this.#place.folder] : (at.now ?? []).map((folder) => this.#onHost(arg(folder), folder, box)).flatMap((host) => (host !== null && host !== 'in the container' ? [host.text] : []))) : at.now;
    if (folders === null) return this.#cannot('Majarra cannot see the scripts of this project from here. Go to its folder first, or write the command out.');
    if (box && folders.length === 0) return this.#say('package_code', true);
    const more = act.args ?? [];
    if (more.some((a) => !a.known)) return this.#cannot(COMPUTED);
    const tail = more.map((a) => ` ${/^[\w@%+=:,./-]+$/.test(a.text) ? a.text : `'${a.text.replaceAll("'", `'\\''`)}'`}`).join('');
    for (const cwd of folders) {
      const found = await this.#nearest(cwd, ['package.json'], true, box === null);
      const scripts = found && scriptsOf(found.text);
      const lines = act.names.flatMap((name) => [scripts?.get(`pre${name}`), scripts?.has(name) ? `${scripts.get(name) ?? ''}${tail}` : undefined, scripts?.get(`post${name}`)]).filter((line) => line !== undefined);
      if (!found || lines.length === 0) {
        if (act.or) await this.#all(packaged(act.or), start);
        else if (box) this.#say('package_code', true);
        else this.#cannot('There is no such script in package.json.');
        continue;
      }
      for (const line of lines) {
        const seen = `script\n${found.path}\n${line}`;
        if (this.#seen.has(seen)) continue;
        this.#seen.add(seen);
        for (const shell of this.#paths.windows && !box ? (['posix', 'cmd'] as const) : (['posix'] as const)) {
          await this.#text(line, { ...scopeOf(shell, start.scope.level + 1), filed: true, packages: true, box }, { now: box ? at.now : [found.folder], else: [], chain: 0 });
        }
      }
    }
  }

  async #make(act: Extract<Act, { act: 'make' }>, start: Start): Promise<void> {
    const at = { ...start.at };
    if (act.at) await this.#cd(act.at, { ...start, at });
    if (start.scope.box || at.now === null) return this.#cannot(COMPUTED);
    if (act.file && !act.file.known) return this.#cannot(COMPUTED);
    const taken = new Set<string>();
    for (let s: Scope | null = start.scope; s; s = s.outer) for (const name of s.sets.keys()) taken.add(name);
    for (const cwd of at.now) {
      const file = await this.#nearest(cwd, act.file ? [act.file.text] : ['GNUmakefile', 'makefile', 'Makefile'], false);
      if (!file) return this.#cannot('There is no makefile here.');
      const seen = `make\n${file.path}\n${act.targets.join(' ')}`;
      if (this.#seen.has(seen)) continue;
      this.#seen.add(seen);
      for (const line of makeCommands(file.text, act.targets, act.vars, taken)) {
        await this.#text(line, { ...scopeOf('posix', start.scope.level + 1), filed: true }, { now: [cwd], else: [], chain: 0 });
      }
    }
  }

  /** A compose file can hand a container the whole computer, or any folder of it. */
  async #compose(act: Extract<Act, { act: 'compose' }>, start: Start): Promise<void> {
    const at = { ...start.at };
    if (act.at) await this.#cd(act.at, { ...start, at });
    if (start.scope.box || at.now === null || act.files.some((f) => !f.known)) return this.#cannot(COMPUTED);
    for (const cwd of at.now) {
      const files: string[] = [];
      for (const file of act.files) {
        const read = await this.#read(this.#paths.whole(file.text, cwd, start.scope.shell) ?? '');
        if (typeof read === 'string') return this.#cannot('Majarra cannot read this compose file.');
        files.push(read.text);
      }
      // With no file in the folder or above it, docker stops by itself.
      const found = act.files.length === 0 ? await this.#nearest(cwd, ['compose.yaml', 'compose.yml', 'docker-compose.yml', 'docker-compose.yaml'], true) : null;
      if (found) {
        files.push(found.text);
        // It takes in an override file beside it, whichever of its names either has.
        for (const name of ['compose.override.yml', 'compose.override.yaml', 'docker-compose.override.yml', 'docker-compose.override.yaml']) {
          const beside = await this.#nearest(found.folder, [name], false);
          if (beside) files.push(beside.text);
        }
      }
      if (files.length > 0) {
        const { shares, starts, rights } = readCompose(files);
        if (rights) this.#say('users', true, { note: 'This gives a container rights over the whole computer.' });
        const host = (path: string): Arg => ({ text: path.replace(/^~/, this.#place.home), known: !path.includes('$'), glob: false });
        const here: Start = { ...start, at: { ...at, now: [cwd] } };
        await this.#act({ act: 'read', paths: shares.map((s) => host(s.host)), deep: true }, here);
        await this.#act({ act: 'write', paths: shares.filter((s) => !s.readOnly).map((s) => host(s.host)) }, here);
        // A container can only harm the folders it was given.
        for (const { command, shares: own } of starts.filter((s) => s.shares.length > 0)) {
          const mounts = own.map((s) => ({ host: host(s.host).text, inside: s.inside }));
          await this.#softly(() => this.#argv({ act: 'argv', args: typeof command === 'string' ? [arg('sh'), arg('-c'), arg(command)] : command.map(arg), container: true, mounts }, here));
        }
      }
    }
  }

  /** `python -m x`: a file of the project, else an installed package. */
  async #module(name: string, start: Start): Promise<void> {
    if (start.scope.box || start.at.now === null) return this.#cannot(COMPUTED);
    const path = name.replaceAll('.', '/');
    let found = false;
    for (const cwd of start.at.now) {
      // `python -m unittest a.b.Test.test_x`: a file, and what is in it.
      const parts = path.split('/');
      for (const file of [`${path}/__main__.py`, ...parts.flatMap((_, i) => [`${parts.slice(0, i + 1).join('/')}/__init__.py`, `${parts.slice(0, i + 1).join('/')}.py`])]) {
        if ((await this.#read(`${cwd}/${file}`)) === 'missing') continue;
        found = true;
        await this.#file(arg(`${cwd}/${file}`), 'python', false, start);
      }
    }
    if (!found) await this.#all([dataTask(start.args) ?? is(this.#soft > 0 ? 'plain' : 'package_code')], start);
  }
}

// ---------------------------------------------------------------- small readers

const scopeOf = (shell: Shell, level = 0, like?: Scope): Scope => ({
  shell,
  level,
  script: like?.script ?? null,
  filed: like?.filed ?? false,
  packages: like?.packages ?? false,
  box: like?.box ?? null,
  outer: null,
  sets: new Map(),
  values: new Map(),
  functions: new Set(like?.functions ?? []),
  loop: false,
  moves: like?.moves ?? false,
  printed: new Map(),
  calls: new Map(),
});

/** The names a block or a function of PowerShell is called with. */
function calledWith(text: string): string[] {
  const names: string[] = [];
  const open: boolean[] = [];
  let within = 0;
  for (const m of text.matchAll(/\b(?:param|(?:function|filter) [\w:-]{1,200}) ?\(|\(|\)|\$(\w+)/gi)) {
    if (m[1] !== undefined) {
      if (within > 0) names.push(m[1].toLowerCase());
    } else if (m[0] === ')') within -= open.pop() ? 1 : 0;
    else {
      open.push(m[0] !== '(');
      within += m[0] === '(' ? 0 : 1;
    }
  }
  return names;
}

/** A function that starts itself beside itself. */
function startsItself(text: string): boolean {
  for (let i = text.indexOf('()'); i !== -1; i = text.indexOf('()', i + 2)) {
    const name = /([\w:.-]{1,60})\s{0,20}$/.exec(text.slice(Math.max(0, i - 80), i))?.[1];
    const body = /^\(\)\s*\{([^}]*)\}/.exec(text.slice(i, i + 1_000))?.[1];
    if (name === undefined || body === undefined) continue;
    for (let at = body.indexOf(name); at !== -1; at = body.indexOf(name, at + 1)) if (!/[\w-]/.test(body[at - 1] ?? ' ') && /^\s*[|&]/.test(body.slice(at + name.length))) return true;
  }
  return false;
}

/** What a text for a data shell does; null for any other language. */
const dataActs = (text: string, lang: Lang): Act[] | null => (lang === 'sql' ? sqlActs(text) : lang === 'redis' ? redisActs(text) : lang === 'mongo' ? mongoActs(text) : null);

/** A new empty folder and a formatter leave a script doing what it did when it was read. */
const keepsText = ({ name, args }: Start): boolean =>
  /^(mkdir|md|touch)$/.test(name) || (/^(prettier|eslint|biome|stylelint|black|ruff|isort|autopep8|yapf|gofmt|goimports|rustfmt|shfmt|clang-format)$/.test(name) && !args.some((a) => /^(-o|--out)/.test(a.text)));

/** A card number anywhere in the text, whatever stands round it. */
const holdsCard = (text: string): boolean => /\d(?:[ -]?\d){12}/.test(text) && godFloorFor({ tool: 'note', engineRisk: 'low', input: { note: text.replace(/[^\d -]+/g, '\n') } }) === 'card_number';

/** `pkill` and `killall` take a pattern; one that is no pattern is held against the name as it is. */
function matches(pattern: string, name: string): boolean {
  try {
    return new RegExp(pattern).test(name);
  } catch {
    return true;
  }
}

/** The command of a line in a crontab; the files in /etc name a user before it. */
function cronCommand(line: string, user: boolean): string | null {
  const at = /^\s*(?:@\w+|(?:\S+\s+){4}\S+)\s+(.*)$/.exec(line)?.[1];
  if (/^\s*(#|$)/.test(line) || at === undefined) {
    // `PATH=…` at the head of a crontab.
    return /^\s*\w+\s*=/.test(line) ? line.trim() : null;
  }
  return user ? at.replace(/^\S+\s+/, '') : at;
}

function languageOf(path: string, text: string): Lang | null {
  const bang = /^#!\s*(?:\S*\/)?(?:env\s+(?:-S\s+)?(?:\S*\/)?)?([\w.+-]+)/.exec(text)?.[1];
  const byName = (name: string): Lang | null =>
    /^(ba|z|da|a|k)?sh$/.test(name) ? 'posix' : /^(python|pypy)[\d.]*$/.test(name) ? 'python' : /^(node|nodejs|bun|deno|tsx|ts-node)$/.test(name) ? 'js' : /^ruby[\d.]*$/.test(name) ? 'ruby' : /^perl[\d.]*$/.test(name) ? 'perl' : /^php[\d.]*$/.test(name) ? 'php' : /^(pwsh|powershell)$/.test(name) ? 'powershell' : null;
  if (bang !== undefined) return byName(bang);
  const ending = /\.(\w+)$/.exec(path)?.[1]?.toLowerCase();
  const byEnding: Readonly<Record<string, Lang>> = { ps1: 'powershell', psm1: 'powershell', bat: 'cmd', cmd: 'cmd', py: 'python', js: 'js', mjs: 'js', cjs: 'js', ts: 'js', rb: 'ruby', pl: 'perl', php: 'php' };
  return byEnding[ending ?? ''] ?? (ending === undefined || /^(sh|bash|zsh)$/.test(ending) ? 'posix' : null);
}

function scriptsOf(text: string): Map<string, string> | null {
  try {
    const { scripts } = JSON.parse(text) as { scripts?: Record<string, unknown> };
    return new Map(Object.entries(scripts ?? {}).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
  } catch {
    return null;
  }
}

/** `pkg.mod`, `.mod`, `..pkg.mod` as files of the project. */
function pythonFiles(name: string): string[] {
  const dots = /^\.*/.exec(name)?.[0].length ?? 0;
  const parts = name.slice(dots).split('.').filter((p) => p !== '');
  const up = '../'.repeat(Math.max(0, dots - 1));
  return parts.flatMap((_, i) => {
    const path = `${up}${parts.slice(0, i + 1).join('/')}`;
    return [`${path}/__init__.py`, `${path}.py`];
  });
}

function jsFiles(name: string): string[] {
  const path = name.replace(/^\.\//, '');
  if (/\.json$/.test(path)) return [];
  const bare = path.replace(/\.[cm]?jsx?$/, '');
  const endings = ['.js', '.mjs', '.cjs', '.ts', '.mts', '.cts', '.tsx', '.jsx'];
  return [...new Set([...(/\.\w+$/.test(path) ? [path] : []), ...endings.map((e) => `${bare}${e}`), `${path.replace(/\/$/, '')}/index.js`, `${path.replace(/\/$/, '')}/index.ts`])];
}
