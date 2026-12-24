import { NONE, balancedEnd, lexCode, type Token } from './command-lexer.js';
import {
  JS_CALLS,
  JS_HIDES,
  JS_MODULES,
  JS_POWERS,
  JS_STRANGE,
  PY_CALLS,
  PY_DOORS,
  PY_DUNDER,
  PY_HIDES,
  PY_MODULES,
  PY_OTHERS,
  PY_PACKAGES,
  PY_POWERS,
  PY_STRANGE,
  isNodeModule,
  isPlainPackage,
  nodeModule,
  type Member,
  type Op,
} from './command-modules.js';
import { HOLE, Unreadable, arg, type Arg, type Shell, type Sought } from './command-parse.js';
import { plainScript } from './command-plain.js';
import { sqlActs } from './command-scripts.js';
import { changesWhatRuns, floor, is, unread, type Act, type Lang } from './command-table.js';

/**
 * Reads Python and JavaScript, on a command line or in a file, for what they delete, write, start
 * and send (God mode). The text is cut into words the way the language does it, and every name that
 * comes from a module is followed to the member it means (command-modules.ts). A module, a member or
 * a call that is not listed there is not let through, and neither is a path or a program that the
 * text does not say. Ruby, Perl and PHP: command-plain.ts.
 *
 * It finds what the text says. A package can still do what its name does not show.
 */

export interface Code {
  readonly acts: readonly Act[];
  /** Files of the same project it may load, as it names them: `./x` or `pkg.mod`. */
  readonly loads: readonly string[];
  /** Modules nobody has listed: harmless only when they turn out to be files of the project, which are read. */
  readonly strangers: readonly string[];
}

export interface CodeHome {
  readonly home: string;
  /** The folder and name of the script; null for code on the command line. */
  readonly script: { readonly folder: string; readonly path: string } | null;
  readonly temp: string;
  readonly shell: Shell;
}

export function scanCode(text: string, lang: Lang, at: CodeHome): Code {
  return lang === 'python' || lang === 'js' ? new Scan(text, lang === 'python', at).run() : { acts: plainScript(text, lang), loads: [], strangers: [] };
}

const UNKNOWN: Arg = { text: HOLE, known: false, glob: false };
const HIDDEN = 'This code hides what it does (code made from text, a decoded string or a hidden name). Write it plainly.';
const FUEL = 3_000_000;
const DEPTH_MAX = 30;

/** Where an expression leads: a member of a module, or nothing that is known. */
interface Found {
  /** `os.path.join`, `fs.rmSync`, `pkg:x`. */
  readonly path: string;
  /** The word after it. */
  readonly end: number;
}
type Kind = Member | 'module' | 'package' | 'unknown';

interface Given {
  readonly args: readonly (readonly [number, number])[];
  readonly named: ReadonlyMap<string, readonly [number, number]>;
}

/** Calls of a path in Python, whatever holds it. */
const PATH_CALLS = /^(unlink|rmdir|write_text|write_bytes|touch|mkdir|rename|replace|symlink_to|hardlink_to|chmod|lchmod|open|read_text|read_bytes)$/;
/** Calls that write to the path they are given first, whatever they belong to. */
const PY_WRITERS = /^(to_(csv|excel|json|parquet|pickle|feather|html|markdown|latex|hdf|stata|orc|xml|netcdf|zarr|file)|savefig|save|write_(image|html|csv|parquet|json|excel|ndjson|ipc)|extractall|extract|save_pretrained|savetxt|savez|savez_compressed|imsave|imwrite|tofile|save_model|dump_model|screenshot|pdf)$/;
/** Calls of a path in Python that go through its folder. */
const PY_WALKS = /^(rglob|glob|iterdir|walk)$/;
/** Packages that list files by a pattern. */
const JS_GLOBS = /^pkg:(glob|fast-glob|globby|tinyglobby)(\.|$)/;
/** Calls that give a password out of the store of the system or of a browser. */
const KEYRINGS = /^pkg:(keyring\b.*\.get_(password|credential)|(browser_cookie3|pycookiecheat|rookiepy|secretstorage)\.\w+|(keytar|@napi-rs\/keyring)\b.*\.(getPassword|findPassword|findCredentials))$/;
/** Members that Python itself calls on a thing it is given. */
const ASKED = /^(write|flush|read|close|send)$|^__/;
const PY_UNPACKS = /^(extractall|extract)$/;
/** The same in JavaScript. */
const JS_DELETES = /^(rm|rmdir|unlink|rimraf|deleteAsync|remove(?=Sync))$/;
const JS_PUTS = /^(writeFile|appendFile|createWriteStream|toFile|writeToFile|outputFile|mkdirSync)$/;
const SENDS_PY = /^(requests|httpx|aiohttp|urllib|urllib3|http|boto3|botocore|socket|websockets?|google|azure|slack_sdk|telegram|discord|twilio|sendgrid|paramiko)(\.|$)/;
const SENDS_JS = /^(axios|node-fetch|undici|got|ky|superagent|ws|form-data|http|https|http2|net|tls|dgram|@aws-sdk\/.*|@azure\/.*|@google-cloud\/.*|@supabase\/.*|resend)$/;
const PUTS = /^(post|put|patch|request|urlopen|upload\w*|put_object|send\w*|write|append)$/;
/** Options a started program may be given. */
const PY_RUN = /^(stdout|stderr|stdin|capture_output|text|universal_newlines|encoding|errors|check|timeout|input|bufsize|close_fds|start_new_session|creationflags|startupinfo|restore_signals|pipesize)$/;
const JS_RUN = /^(stdio|encoding|maxBuffer|timeout|windowsHide|killSignal|input|signal|windowsVerbatimArguments|uid|gid|silent|serialization|reject|stripFinalNewline|all|stdin|stdout|stderr|preferLocal|cleanup|lines)$/;
const JS_KEYWORDS =
  /^(var|let|const|function|class|return|if|else|for|while|do|switch|case|default|break|continue|new|delete|typeof|instanceof|in|of|void|this|null|undefined|true|false|NaN|Infinity|try|catch|finally|throw|async|await|yield|export|from|as|extends|static|get|set|debugger|with|enum|interface|type|implements|declare|namespace|abstract|private|public|protected|readonly|keyof|satisfies|infer|is|asserts|unique|using|accessor|override|out|string|number|boolean|any|unknown|never|object|symbol|bigint)$/;
const PY_KEYWORDS = /^(and|as|assert|async|await|break|class|continue|def|del|elif|else|except|finally|for|from|global|if|import|in|is|lambda|nonlocal|not|or|pass|raise|return|try|while|with|yield|match|case|type|True|False|None|self|cls|_)$/;

class Scan {
  readonly #py: boolean;
  readonly #at: CodeHome;
  readonly #tokens: readonly Token[];
  readonly #acts: Act[] = [];
  /** What was said already about code that cannot be read. */
  readonly #notes = new Set<string>();
  readonly #loads = new Set<string>();
  readonly #strangers = new Set<string>();
  readonly #sent: Arg[] = [];
  /** Folders whose files the code goes through, and whether it reads a file whose name only the run says. */
  readonly #walked: Arg[] = [];
  #blind = false;
  /** Names that stand for a module or a member of one. */
  readonly #aliases = new Map<string, Set<string>>();
  /** The one expression a name is given, or null when there is more than one or none that is followed. */
  readonly #gives = new Map<string, readonly [number, number] | null>();
  readonly #values = new Map<string, Arg | null>();
  readonly #mentions = new Map<string, number>();
  /** Names whose members are used, and may be changed. */
  readonly #poked = new Set<string>();
  /** Words that name a thing and do not use it. */
  readonly #skip = new Set<number>();
  readonly #params = new Set<string>();
  /** Every name that is asked of some other thing: `.x`. */
  readonly #members = new Set<string>();
  #star = false;
  #moves = false;
  #sends = false;
  #puts = false;
  /** It takes every variable it was started with, and not only the ones it names. */
  #takesAll = false;
  /** Words in the `env` of a program that is started: the variables go on to that program. */
  readonly #handedOn = new Set<number>();
  #fuel = FUEL;

  constructor(text: string, py: boolean, at: CodeHome) {
    this.#py = py;
    this.#at = at;
    this.#tokens = lexCode(text, py);
  }

  run(): Code {
    if (this.#py) this.#pythonImports();
    else this.#jsImports();
    this.#names();
    this.#follow();
    for (let i = 0; i < this.#tokens.length; i++) {
      if (this.#skip.has(i)) continue;
      if (this.#tokens[i]?.k === 'n') this.#word(i);
      else if (!this.#py && this.#is(i, '[')) this.#indexed(i);
    }
    // An address can carry a file away as well as a body can.
    if (this.#takesAll) this.#acts.push(is('plain'), { act: 'tells' });
    // What a started program printed can be sent on too.
    const more = this.#takesAll || (this.#puts && this.#acts.some((a) => a.act === 'argv' || a.act === 'text'));
    if (this.#sends) this.#acts.push({ act: 'send', files: this.#puts ? this.#sent : this.#sent.filter((f) => f.known), text: more ? [UNKNOWN] : [], piped: false });
    if (this.#blind && this.#walked.length > 0) this.#acts.push({ act: 'read', paths: this.#walked });
    this.#literals();
    return { acts: this.#acts.length > 0 ? this.#acts : [is('plain')], loads: [...this.#loads], strangers: [...this.#strangers] };
  }

  // -------------------------------------------------------------- words

  #t(i: number): Token {
    if (--this.#fuel < 0) throw new Unreadable('too long to follow');
    return this.#tokens[i] ?? NONE;
  }
  #is(i: number, text: string): boolean {
    const t = this.#t(i);
    return t.k === 'o' && t.t === text;
  }
  #name(i: number, text?: string): boolean {
    const t = this.#t(i);
    return t.k === 'n' && (text === undefined || t.t === text);
  }
  /** After a dot: a member of what stands before it. */
  #member(i: number): boolean {
    return this.#is(i - 1, '.') || this.#is(i - 1, '?.');
  }
  /** Where the bracket at `i` closes. */
  #close(i: number): number {
    return balancedEnd(this.#t(i));
  }
  /** The word after a text and the code in it. */
  #after(i: number): number {
    const t = this.#t(i);
    return t.k === 's' ? t.end : i + 1;
  }

  #hidden(note: string = HIDDEN): void {
    if (!this.#notes.has(note)) this.#acts.push(unread(note));
    this.#notes.add(note);
  }
  #strange(what: string): void {
    this.#hidden(`Majarra does not know ${what.replace(/^pkg:/, '').replaceAll(HOLE, '…').slice(0, 80)}, so it cannot tell what this code does. Do that part with a plain command, or in a common way.`);
  }

  // -------------------------------------------------------------- what is loaded, under which name

  #alias(name: string, path: string): void {
    const all = this.#aliases.get(name) ?? new Set<string>();
    this.#aliases.set(name, all.add(path));
  }

  /** Takes in a module. Gives the path its members are followed by. */
  #load(name: string): string {
    if (this.#py) {
      const top = name.split('.')[0] ?? '';
      if (SENDS_PY.test(name)) this.#sends = true;
      this.#loads.add(name);
      if (PY_MODULES.has(name) || [...PY_MODULES.keys()].some((m) => m.startsWith(`${name}.`))) return name;
      if (PY_POWERS.test(top)) this.#hidden(`This code uses ${top}, which can start or reach anything. Do it with a plain command.`);
      else if (PY_DOORS.test(top) || PY_MODULES.has(top)) {
        // `from os import x`: the member is looked at where it is used.
        const parent = name.split('.').slice(0, -1).join('.');
        if (!PY_MODULES.has(parent)) this.#strange(name);
        return name;
      } else if (PY_OTHERS.has(top)) this.#strange(name);
      else if (!PY_PACKAGES.has(top)) this.#strangers.add(name);
      return `pkg:${name}`;
    }
    const module = nodeModule(name);
    if (SENDS_JS.test(module)) this.#sends = true;
    if (/^(data|https?|blob):/i.test(name)) this.#hidden('Majarra cannot read code that is loaded from an address. Download it to the job folder first.');
    if (/^\.{0,2}\/|^\.{1,2}$|^[A-Za-z]:[\\/]|^file:/.test(name)) {
      this.#loads.add(name.replace(/^file:\/\//, ''));
      return `pkg:${name}`;
    }
    if (JS_MODULES.has(module)) return module;
    if (JS_POWERS.test(module) || isNodeModule(name)) this.#hidden(`This code uses ${module.slice(0, 40)}, which can start or reach anything. Do it with a plain command.`);
    else if (!isPlainPackage(module)) this.#strangers.add(module);
    return `pkg:${module}`;
  }

  /** Everything a module has, under its own name. */
  #everything(module: string): void {
    const members = PY_MODULES.get(module)?.members;
    if (module.startsWith('pkg:') || !members || PY_MODULES.get(module)?.open) this.#star = true;
    for (const name of members?.keys() ?? []) this.#alias(name, `${module}.${name}`);
  }

  #pythonImports(): void {
    for (let i = 0; i < this.#tokens.length; i++) {
      const t = this.#t(i);
      if (t.k !== 'n' || this.#skip.has(i) || !(t.t === 'import' || t.t === 'from') || !(t.nl || this.#is(i - 1, ';') || this.#is(i - 1, ':'))) continue;
      const from = i;
      let at = i + 1;
      const dotted = (): string => {
        let name = '';
        while (this.#is(at, '.') || this.#is(at, '...') || (this.#name(at) && !(name !== '' && !name.endsWith('.')) && !this.#name(at, 'import'))) name += this.#t(at++).t;
        return name;
      };
      const as = (): string | null => {
        if (!this.#name(at, 'as')) return null;
        at += 2;
        return this.#t(at - 1).t;
      };
      if (t.t === 'import') {
        do {
          const name = dotted();
          if (name === '' || name.startsWith('.')) throw new Unreadable('an import');
          const path = this.#load(name);
          const alias = as();
          if (alias !== null) this.#alias(alias, path);
          else {
            const top = name.split('.')[0] ?? '';
            this.#alias(top, path.startsWith('pkg:') ? `pkg:${top}` : top);
          }
        } while (this.#is(at++, ','));
        at--;
      } else {
        const module = dotted();
        if (!this.#name(at, 'import')) continue;
        at++;
        const path = module.startsWith('.') ? `pkg:${module}` : this.#load(module);
        if (module.startsWith('.')) this.#loads.add(module);
        const end = this.#is(at, '(') ? this.#close(at++) : -1;
        if (this.#is(at, '*')) {
          at++;
          this.#everything(path);
        } else {
          do {
            if (end !== -1 && at >= end) break;
            const name = this.#t(at++).t;
            const alias = as();
            this.#alias(alias ?? name, `${path}.${name}`);
            // A name out of a package can be a module of it.
            if (path.startsWith('pkg:')) this.#loads.add(module.endsWith('.') ? `${module}${name}` : `${module}.${name}`);
          } while (this.#is(at++, ','));
          at--;
        }
        if (end !== -1) at = end + 1;
      }
      for (let k = from; k < at; k++) this.#skip.add(k);
      i = at - 1;
    }
  }

  #jsImports(): void {
    for (let i = 0; i < this.#tokens.length; i++) {
      const t = this.#t(i);
      if (t.k !== 'n' || !(t.t === 'import' || t.t === 'export') || this.#member(i) || this.#is(i + 1, '(') || this.#is(i + 1, '.')) continue;
      let at = i + 1;
      if (this.#name(at, 'type') && !this.#name(at + 1, 'from') && !this.#is(at + 1, ',')) at++;
      if (this.#t(at).k === 's' && t.t === 'import') {
        this.#load(this.#plainText(at));
        this.#skip.add(i);
        continue;
      }
      const names: (readonly [string, string])[] = [];
      let whole: string | null = null;
      if (this.#name(at) && t.t === 'import') {
        whole = this.#t(at++).t;
        if (this.#is(at, ',')) at++;
      }
      if (this.#is(at, '*')) {
        at++;
        if (this.#name(at, 'as')) {
          whole = this.#t(at + 1).t;
          at += 2;
        }
      } else if (this.#is(at, '{')) {
        const end = this.#close(at);
        for (let k = at + 1; k < end; k++) {
          if (this.#name(k, 'type') && this.#name(k + 1) && !this.#name(k + 1, 'as')) k++;
          const name = this.#t(k);
          const alias = this.#name(k + 1, 'as') ? this.#t((k += 2)).t : name.t;
          names.push([name.t, alias]);
          k++;
          if (k < end && !this.#is(k, ',')) throw new Unreadable('an import');
        }
        at = end + 1;
      }
      if (!this.#name(at, 'from') || this.#t(at + 1).k !== 's') {
        if (t.t === 'import') throw new Unreadable('an import');
        continue;
      }
      const path = this.#load(this.#plainText(at + 1));
      if (whole !== null) this.#alias(whole, path);
      if (t.t === 'import') for (const [name, alias] of names) this.#alias(alias, name === 'default' ? path : `${path}.${name}`);
      else if (!path.startsWith('pkg:') && !this.#open(path) && !this.#harmless(path)) this.#hidden();
      for (let k = i; k < at + 2; k++) this.#skip.add(k);
      i = at + 1;
    }
  }

  /** A text that is written out, for the name of a module. */
  #plainText(i: number): string {
    const t = this.#t(i);
    if (t.k !== 's' || t.parts.length > 1 || typeof t.parts[0] !== 'string') throw new Unreadable('a computed import');
    return t.parts[0];
  }

  // -------------------------------------------------------------- who is given what

  /** One walk that notes for every name the expression it is given, or that it has more than one. */
  #names(): void {
    const taint = (name: string): void => void this.#gives.set(name, null);
    const give = (name: string, from: number, to: number): void => void this.#gives.set(name, this.#gives.has(name) ? null : [from, to]);
    /** The brackets that hold the names a function is called with, or a pattern that is filled. */
    const holds: number[] = [];
    for (let i = 0; i < this.#tokens.length; i++) {
      while (holds.length > 0 && i > (holds.at(-1) ?? 0)) holds.pop();
      const t = this.#t(i);
      if (t.k === 'o' && /^[([{]$/.test(t.t)) {
        const end = this.#close(i);
        const before = this.#t(i - 1);
        const params = this.#py
          ? (t.t === '(' && before.k === 'n' && this.#name(i - 2, 'def')) || (t.t !== '{' && (t.nl || this.#is(i - 1, '=') || this.#is(i - 1, ';') || this.#is(i - 1, ':') || this.#is(i - 1, ',')) && t.depth === 0 && this.#is(end + 1, '='))
          : t.t === '('
            ? this.#is(end + 1, '=>') || ((this.#is(end + 1, '{') || this.#is(end + 1, ':')) && !(before.k === 'n' && /^(if|for|while|switch|catch|with|return|of|in)$/.test(before.t)) && (before.k === 'n' || this.#is(i - 1, ']') || this.#is(i - 1, '>') || this.#is(i - 1, '*')))
            : (this.#is(end + 1, '=') && !(t.t === '[' && this.#operand(i - 1))) || (/^(of|in)$/.test(this.#t(end + 1).t) && before.k === 'n' && /^(const|let|var)$/.test(before.t));
        if (params || (!this.#py && t.t === '(' && this.#name(i - 1, 'catch'))) holds.push(end);
        continue;
      }
      if (t.k !== 'n') continue;
      if (this.#member(i)) {
        this.#members.add(t.t);
        continue;
      }
      const name = t.t;
      this.#mentions.set(name, (this.#mentions.get(name) ?? 0) + 1);
      if (this.#skip.has(i)) continue;
      const next = this.#t(i + 1);
      const before = this.#t(i - 1);
      if (/^(\.|\[)$/.test(next.t) || (this.#is(i - 1, '(') && this.#name(i - 2, 'assign'))) this.#poked.add(name);
      if (holds.length > 0) {
        taint(name);
        this.#params.add(name);
        if (this.#py) this.#skip.add(i);
        // `f(x=1)`: what follows is a value and is looked at like any other.
        continue;
      }
      if (this.#is(i - 1, '*') && this.#name(i - 2, 'function')) {
        taint(name);
        this.#skip.add(i);
      } else if (before.k === 'n' && /^(function|class|def|global|nonlocal|del|enum|interface|type|namespace)$/.test(before.t)) {
        if (!this.#py && before.t === 'type' && !this.#is(i + 1, '=') && !this.#is(i + 1, '<')) continue;
        taint(name);
        this.#skip.add(i);
      } else if (before.k === 'n' && before.t === 'as' && this.#py) {
        // `with open(x) as f`.
        taint(name);
        this.#skip.add(i);
        for (let k = i - 2, steps = 0; k >= 0 && steps < 200; k--, steps++) {
          if (this.#name(k, 'with') || (this.#is(k, ',') && this.#t(k).depth === t.depth)) {
            this.#gives.set(name, [k + 1, i - 1]);
            break;
          }
        }
      } else if (this.#py && t.nl && name === 'case' && !/^[=.]$/.test(next.t)) {
        for (let k = i + 1; k < this.#tokens.length && !(this.#is(k, ':') && this.#t(k).depth === t.depth); k++) if (this.#name(k) && !this.#member(k)) taint(this.#t(k).t);
      } else if (this.#py && (name === 'for' || name === 'lambda')) {
        for (let k = i + 1; k < this.#tokens.length && !this.#name(k, 'in') && !(name === 'lambda' && this.#is(k, ':')); k++) {
          if (!this.#name(k) || this.#member(k)) continue;
          taint(this.#t(k).t);
          this.#params.add(this.#t(k).t);
          this.#skip.add(k);
          if (this.#is(k + 1, '=')) break;
        }
      } else if (!this.#py && (this.#is(i + 1, '=>') || (before.k === 'n' && /^(let|const|var)$/.test(before.t) && next.k === 'n' && /^(of|in)$/.test(next.t)))) {
        taint(name);
        this.#params.add(name);
        this.#skip.add(i);
      } else if (next.k === 'o' && (/^(\*\*|\/\/|>>>?|<<|&&|\|\||\?\?|[-+*/%&|^@])=$|^:=$/.test(next.t) || (!this.#py && /^(\+\+|--)$/.test(next.t))) || (!this.#py && before.k === 'o' && /^(\+\+|--)$/.test(before.t))) taint(name);
      else if (this.#is(i + 1, '=') && (!this.#py || t.depth === 0)) {
        this.#skip.add(i);
        give(name, i + 2, this.#ends(i + 2));
      } else if (this.#is(i + 1, ':') && (this.#py ? t.nl && t.depth === 0 : before.k === 'n' && /^(let|const|var)$/.test(before.t))) {
        // `x: int = 5`.
        this.#skip.add(i);
        let k = i + 2;
        for (; k < i + 60 && !this.#is(k, '=') && !(k > i + 2 && this.#t(k).nl) && !this.#is(k, ';') && this.#t(k) !== NONE; k++) if (this.#t(k).k === 'o' && /^[([{]$/.test(this.#t(k).t)) k = this.#close(k);
        if (this.#is(k, '=')) give(name, k + 1, this.#ends(k + 1));
        else taint(name);
      } else if (this.#py && t.nl && t.depth === 0 && this.#is(i + 1, ',')) {
        for (let k = i; this.#name(k); k += 2) {
          taint(this.#t(k).t);
          if (!this.#is(k + 1, ',')) break;
        }
      }
    }
  }

  /** The end of the expression that starts at `from`: where its statement or its place in a list ends. */
  #ends(from: number): number {
    const depth = this.#t(from).depth;
    let i = from;
    for (; i < this.#tokens.length; i++) {
      const t = this.#t(i);
      if (t.k === 's') {
        i = t.end - 1;
        continue;
      }
      if (t.depth < depth || (t.k === 'o' && /^[)\]}]$/.test(t.t))) break;
      if (i > from && t.nl && (this.#py || this.#begins(i))) break;
      if (t.k === 'o' && (t.t === ';' || (t.t === ',' && !this.#py))) break;
      if (t.k === 'o' && /^[([{]$/.test(t.t)) i = this.#close(i);
    }
    return i;
  }
  /** A new line of JavaScript that is no part of the one before it. */
  #begins(i: number): boolean {
    const t = this.#t(i);
    const before = this.#t(i - 1);
    if (t.k === 'o' && !/^([[{(}@;]|\+\+|--|!|~|\$\{)$/.test(t.t)) return false;
    if (t.k === 'o' && /^[[(]$/.test(t.t)) return false;
    if (t.k === 'n' && /^(in|of|instanceof|as|satisfies)$/.test(t.t)) return false;
    return !(before.k === 'o' && !/^([)\]}]|\+\+|--)$/.test(before.t)) && !(before.k === 'n' && /^(await|new|typeof|return|in|of|instanceof)$/.test(before.t));
  }
  /** Something stands there that can be called or looked into. */
  #operand(i: number): boolean {
    const t = this.#t(i);
    return t.k === 's' || t.k === 'd' || (t.k === 'n' && !/^(return|in|of|else|typeof|case|await|yield|const|let|var|and|or|not|if|elif|for|is|lambda|print)$/.test(t.t)) || (t.k === 'o' && /^[)\]}]$/.test(t.t));
  }

  /** `const x = fs.rmSync`, `{ rm: z } = require('fs')`: names for members. Goes round until nothing new is found. */
  #follow(): void {
    for (let round = 0; round < 6; round++) {
      let more = false;
      for (const [name, range] of this.#gives) {
        if (range === null || this.#aliases.has(name)) continue;
        const found = this.#entity(range[0]);
        if (found === null || found.end < range[1]) continue;
        const kind = this.#kindOf(found.path);
        if (kind === 'ok' && !this.#leads(found.path)) continue;
        // Somebody else can reach it: as a member, or from another file.
        const out = this.#members.has(name) || (this.#py && ASKED.test(name)) || (this.#py ? this.#at.script !== null : this.#name(range[0] - 4, 'export'));
        if (out && kind !== 'ok' && kind !== 'package' && !this.#open(found.path) && !this.#harmless(found.path)) this.#hidden();
        this.#alias(name, found.path);
        for (let k = range[0]; k < range[1]; k++) if (this.#name(k)) this.#skip.add(k);
        more = true;
      }
      if (!this.#py) more = this.#patterns() || more;
      if (!more) return;
    }
  }
  /** A harmless module or call that a path can come from. */
  #leads(path: string): boolean {
    return JS_MODULES.has(path) || PY_MODULES.has(path) || path.startsWith('pkg:') || /^(path|os|util|process|pathlib)\./.test(path);
  }

  /** `const { a, b: c } = <module>`. */
  #patterns(): boolean {
    let more = false;
    for (let i = 0; i < this.#tokens.length; i++) {
      if (!this.#is(i, '{') || this.#skip.has(i)) continue;
      const end = this.#close(i);
      if (!this.#is(end + 1, '=')) continue;
      const found = this.#entity(end + 2);
      if (found === null || found.end < this.#ends(end + 2) || this.#kindOf(found.path) === 'ok') continue;
      this.#skip.add(i);
      more = true;
      for (let k = i + 1; k < end; k++) {
        const t = this.#t(k);
        if (t.k !== 'n') {
          // `...rest`, `[x]: y` and what is nested keep the members out of sight.
          this.#hidden();
          break;
        }
        const nested = this.#is(k + 1, ':') && this.#is(k + 2, '{');
        const alias = this.#is(k + 1, ':') && !nested ? this.#t((k += 2)) : t;
        if (alias.k !== 'n' || nested) {
          this.#hidden();
          break;
        }
        this.#alias(alias.t, `${found.path}.${t.t}`);
        if (this.#is(k + 1, '=')) k = this.#ends(k + 2) - 1;
        k++;
      }
      for (let k = i; k < found.end; k++) this.#skip.add(k);
    }
    return more;
  }

  // -------------------------------------------------------------- from a name to a member

  /** What the expression that starts at `i` is a member of; null when it is none of a module. */
  #entity(i: number, depth = 0): Found | null {
    if (depth > DEPTH_MAX) return null;
    const t = this.#t(i);
    if (t.k === 'o' && t.t === '(') {
      // `(a, b)` is b.
      const end = this.#close(i);
      let at = i + 1;
      for (let k = at; k < end; k++) {
        if (this.#t(k).k === 'o' && /^[([{]$/.test(this.#t(k).t)) k = this.#close(k);
        else if (this.#is(k, ',')) at = k + 1;
      }
      const inner = this.#entity(at, depth + 1);
      return inner && inner.end === end ? this.#chain(inner.path, end + 1, depth) : null;
    }
    if (t.k !== 'n' || this.#member(i)) return null;
    if (!this.#py && t.t === 'await') return this.#entity(i + 1, depth + 1);
    const loader = this.#py ? -1 : this.#loader(i);
    if (loader !== -1) {
      const end = this.#close(loader);
      const name = this.#t(loader + 1);
      if (name.k !== 's' || (name.end !== end && !this.#is(name.end, ','))) return null;
      return this.#chain(this.#load(this.#plainText(loader + 1)), end + 1, depth);
    }
    const aliases = this.#aliases.get(t.t);
    const first = aliases ? [...aliases].sort((a, b) => this.#weight(b) - this.#weight(a))[0] : undefined;
    const path = first ?? (!this.#py && !this.#gives.has(t.t) && /^(process|globalThis|global|Reflect|Deno|Bun)$/.test(t.t) ? t.t.replace(/^global$/, 'globalThis') : undefined);
    return path === undefined ? null : this.#chain(path, i + 1, depth);
  }
  /** The bracket of `require(`, `import(`, `module.require(` and `process.mainModule.require(`; -1 for anything else. */
  #loader(i: number): number {
    const t = this.#t(i).t;
    const at = t === 'require' || t === 'import' ? i : t === 'module' ? i + 2 : t === 'process' && this.#name(i + 2, 'mainModule') ? i + 4 : -1;
    return at !== -1 && (at === i || this.#name(at, 'require')) && this.#is(at + 1, '(') ? at + 1 : -1;
  }
  #weight(path: string): number {
    const kind = this.#kindOf(path);
    return kind === 'ok' || kind === 'package' ? 0 : 1;
  }

  /** Goes on along `.a`, `?.a` and `['a']`. */
  #chain(start: string, from: number, depth: number): Found {
    let path = start;
    let i = from;
    for (;;) {
      if (!this.#py && this.#is(i, '!') && (this.#is(i + 1, '.') || this.#is(i + 1, '('))) i++;
      let segment: string | null = null;
      let next = i;
      if ((this.#is(i, '.') || this.#is(i, '?.')) && this.#name(i + 1)) {
        segment = this.#t(i + 1).t;
        next = i + 2;
      } else if (this.#is(i, '[') || (this.#is(i, '?.') && this.#is(i + 1, '['))) {
        const open = this.#is(i, '[') ? i : i + 1;
        const key = this.#py ? null : this.#value(open + 1, this.#close(open), depth + 1);
        if (key?.known !== true) return { path: this.#open(path) || this.#kindOf(path) === 'ok' ? path : `${path}.${HOLE}`, end: i };
        segment = key.text;
        next = this.#close(open) + 1;
      }
      if (segment === null) break;
      const longer = this.#step(path, segment);
      if (longer === null) break;
      path = longer;
      i = next;
      // What a harmless call or value has is not followed.
      if (this.#kindOf(path) === 'ok' && !this.#leads(path)) break;
    }
    // `process.getBuiltinModule('x')` and `promisify(f)` stand for what they give back.
    const kind = this.#kindOf(path);
    if ((kind === 'load' || kind === 'wrap') && this.#is(i, '(')) {
      const end = this.#close(i);
      if (kind === 'load') {
        if (this.#t(i + 1).k === 's' && this.#t(i + 1).end === end) return this.#chain(this.#load(this.#plainText(i + 1)), end + 1, depth + 1);
      } else {
        const inner = this.#entity(i + 1, depth + 1);
        if (inner && inner.end === end) return { path: inner.path, end: end + 1 };
      }
    }
    return { path, end: i };
  }

  #step(path: string, segment: string): string | null {
    if (path.startsWith('pkg:')) return `${path}.${segment}`;
    if (!this.#py) {
      if (path === 'globalThis') return JS_HIDES.test(segment) || segment === 'require' ? `globalThis.${segment}` : /^(process|Reflect|Deno|Bun)$/.test(segment) ? segment : JS_STRANGE.test(segment) ? `globalThis.${segment}` : null;
      if (JS_MODULES.has(path)) return segment === 'default' || (segment === 'promises' && /^(fs|dns|stream|readline|timers)$/.test(path)) ? path : `${path}.${segment}`;
      return null;
    }
    const longer = `${path}.${segment}`;
    // `logging.os` is `os`.
    if (PY_DOORS.test(segment) && PY_MODULES.has(segment) && !PY_MODULES.has(longer) && PY_MODULES.has(path) && !PY_MODULES.get(path)?.members.has(segment)) return segment;
    if (PY_MODULES.has(longer) || PY_MODULES.has(path) || [...PY_MODULES.keys()].some((m) => m.startsWith(`${longer}.`))) return longer;
    // `Path.home`, `datetime.now`: a member of a member, which says nothing new.
    return this.#kindOf(path) === 'ok' ? null : longer;
  }

  /** What a member does. */
  #kindOf(path: string): Kind {
    if (path.startsWith('pkg:')) return 'package';
    const table = this.#py ? PY_MODULES : JS_MODULES;
    if (table.has(path)) return 'module';
    const dot = path.lastIndexOf('.');
    const module = path.slice(0, dot);
    const member = path.slice(dot + 1);
    const known = table.get(module);
    // `numpy.random.PCG64`: a part of a module that can do nothing by itself.
    if (!known && this.#py && this.#open(path.split('.')[0] ?? '') && path.split('.').every((part) => !part.startsWith('_') && !PY_DOORS.test(part) && part !== HOLE)) return 'ok';
    if (!known) return this.#py && [...PY_MODULES.keys()].some((m) => m.startsWith(`${path}.`)) ? 'module' : 'unknown';
    const kind = known.members.get(member);
    if (kind !== undefined) return kind;
    if (!known.open || member === HOLE || member.startsWith('_') || (this.#py && PY_DOORS.test(member)) || (!this.#py && (JS_STRANGE.test(member) || JS_HIDES.test(member) || member === 'require'))) return this.#py && /^__(name|doc|file|version|all|path)__$/.test(member) ? 'ok' : 'unknown';
    return 'ok';
  }
  /** A module that can do nothing by itself, so nothing is lost when it is handed on. */
  #open(path: string): boolean {
    if (path.startsWith('pkg:')) return true;
    const known = (this.#py ? PY_MODULES : JS_MODULES).get(path);
    return known !== undefined && known.open && known.members.size === 0 && path !== 'globalThis';
  }

  // -------------------------------------------------------------- one word of the code

  #word(i: number): void {
    const t = this.#t(i);
    if (this.#member(i)) return this.#segment(i);
    // A name that is a key, or the name of an argument.
    if (this.#is(i + 1, ':') && !this.#py && (this.#is(i - 1, '{') || this.#is(i - 1, ','))) {
      if (t.t === 'constructor') this.#hidden();
      if (/^(body|data)$/.test(t.t)) this.#puts = true;
      return;
    }
    if (this.#py && this.#is(i + 1, '=') && t.depth > 0) {
      if (/^(data|files|json|content|body)$/i.test(t.t)) this.#puts = true;
      if (/^(preexec_fn|executable|shell_mode)$/.test(t.t)) this.#hidden();
      if (t.t === 'allow_pickle' && !this.#name(i + 2, 'False')) this.#acts.push(is('package_code'));
      return;
    }
    if (!this.#py && t.t === 'import' && this.#is(i + 1, '.')) {
      if (!/^(meta|defer|source)$/.test(this.#t(i + 2).t)) this.#hidden();
      return;
    }
    if (this.#py && t.t === 'import') throw new Unreadable('an import');
    const aliases = this.#aliases.get(t.t);
    if (aliases && aliases.size > 1) {
      for (const path of aliases) this.#use(this.#chain(path, i + 1, 0), i);
      return;
    }
    const found = this.#entity(i);
    if (found !== null) return this.#use(found, i);
    if (this.#py) {
      if (PY_HIDES.test(t.t)) return this.#hidden();
      if (/^__\w+__$/.test(t.t) && !PY_DUNDER.has(t.t)) return this.#hidden();
      if (/^(getattr|setattr|delattr|hasattr)$/.test(t.t) && this.#is(i + 1, '(')) return this.#lookup(i + 1);
      if (t.t === 'print' && this.#is(i + 1, '(') && !this.#gives.has('print')) this.#printed(i + 1);
      if (t.t === 'open' && !this.#gives.has('open')) return this.#is(i + 1, '(') ? this.#call('open', 'open', i + 1) : this.#hidden();
    } else {
      if (t.t === 'constructor') return this.#is(i + 1, '(') ? undefined : this.#hidden();
      if (t.t === 'Function') return this.#name(i - 1, 'instanceof') || this.#is(i + 1, '.') ? undefined : this.#hidden();
      if (JS_HIDES.test(t.t) && !this.#gives.has(t.t)) return this.#hidden();
      if (t.t === 'require') return this.#required(i);
      if (t.t === 'import' && this.#is(i + 1, '(')) throw new Unreadable('a computed import');
      if (t.t === 'module' && !this.#gives.has('module')) return this.#is(i + 1, '.') && /^(exports|id|filename|path|children|parent|paths|hot|loaded|isPreloading)$/.test(this.#t(i + 2).t) ? undefined : this.#name(i - 1) || this.#name(i + 1) ? undefined : this.#hidden();
      if (t.t === 'fetch' && !this.#gives.has('fetch')) this.#sends = true;
      if (/^(WebSocket|XMLHttpRequest|FormData)$/.test(t.t)) this.#sends = true;
      if (/^body$/.test(t.t)) this.#puts = true;
      if (/^set(Timeout|Interval)$/.test(t.t) && this.#is(i + 1, '(') && this.#t(i + 2).k === 's') this.#hidden();
    }
    // A call of something that is neither here nor one of the language's own.
    if (this.#is(i + 1, '(') && !this.#star && !this.#gives.has(t.t) && !(this.#py ? PY_KEYWORDS : JS_KEYWORDS).test(t.t) && !(this.#py ? PY_CALLS : JS_CALLS).has(t.t) && !this.#declared(i)) this.#strange(t.t);
  }

  /** `print(x, file=y)`: whatever y is gets the text, and can run it. */
  #printed(open: number): void {
    const to = this.#given(open).named.get('file');
    if (!to || this.#held(to) || (to[1] === to[0] + 1 && (this.#name(to[0], 'None') || this.#params.has(this.#t(to[0]).t)))) return;
    this.#hidden('Majarra cannot tell what this prints to. Open the file by its name, or print to sys.stderr.');
  }

  /** `foo(a) { … }` in a class or an object makes a method; it calls nothing. */
  #declared(i: number): boolean {
    const end = this.#close(i + 1);
    return !this.#py && (this.#is(end + 1, '{') || this.#is(end + 1, ':') || this.#is(end + 1, ';'));
  }

  #required(i: number): void {
    if (this.#is(i + 1, '.')) {
      const member = this.#t(i + 2).t;
      if (member === 'resolve' || (member === 'main' && (this.#is(i + 3, '===') || this.#is(i + 3, '==') || this.#is(i + 3, '!==') || (this.#is(i + 3, '.') && /^(filename|path)$/.test(this.#t(i + 4).t))))) return;
      return this.#hidden();
    }
    if (this.#is(i + 2, '.') || (this.#is(i - 1, '=') && this.#is(i + 1, '.'))) return;
    // Its argument is not written out, or it is handed on.
    if (this.#name(i - 1, 'typeof') || (this.#is(i + 1, '=') && !this.#is(i + 1, '(')) || (this.#is(i - 1, '===') || this.#is(i + 1, '==='))) return;
    this.#hidden();
  }

  /** `getattr(x, 'name')`. */
  #lookup(open: number): void {
    const { args } = this.#given(open);
    const name = args[1] ? this.#value(args[1][0], args[1][1]) : null;
    if (name?.known === true) {
      if (PATH_CALLS.test(name.text) || PY_STRANGE.test(name.text) || PY_DOORS.test(name.text) || (/^_/.test(name.text) && !PY_DUNDER.has(name.text))) this.#hidden();
    } else if (args[1] && this.#builds(args[1][0], args[1][1])) this.#hidden();
  }
  /** The expression puts a text together or decodes one. */
  #builds(from: number, to: number): boolean {
    for (let i = from; i < to; i++) {
      const t = this.#t(i);
      if ((t.k === 'o' && /^(\+|%)$/.test(t.t)) || (t.k === 's' && t.parts.length > 1) || (t.k === 'n' && /^(join|chr|decode|\w*decode|fromCharCode|fromCodePoint|atob|reverse|reversed|replace|from|concat|fromhex)$/.test(t.t))) return true;
    }
    return false;
  }

  /** `.x` on something that is no module. */
  #segment(i: number): void {
    const name = this.#t(i).t;
    const called = this.#is(i + 1, '(') || (this.#is(i + 1, '?.') && this.#is(i + 2, '('));
    const open = this.#is(i + 1, '(') ? i + 1 : i + 2;
    if (PUTS.test(name) && called) this.#puts = true;
    if (this.#py) {
      if (called && /^(system|popen)$/.test(name)) this.#call('line', name, open);
      if (PY_STRANGE.test(name) || PY_HIDES.test(name) || (PY_DOORS.test(name) && /^(os|sys|subprocess|shutil|builtins|importlib|pathlib|posix|modules)$/.test(name))) return this.#strange(name);
      if (/^__\w+__$/.test(name) && !PY_DUNDER.has(name)) return this.#hidden();
      if (PATH_CALLS.test(name)) return called ? this.#pathCall(name, i, open) : this.#hidden();
      if (called && PY_WRITERS.test(name)) return this.#writer(name, open);
      if (called && PY_WALKS.test(name)) return this.#pathWalk(name, i, open);
      // An open archive takes a folder in with everything under it.
      if (called && name === 'add' && this.#loads.has('tarfile')) this.#packs(open);
    } else {
      if (name === 'constructor') return this.#is(i + 1, '.') && this.#name(i + 2, 'name') ? undefined : this.#hidden();
      if (JS_STRANGE.test(name)) {
        // Whatever it belongs to, what it is given can be worse than not being known.
        const op = JS_MODULES.get('fs')?.members.get(name) ?? JS_MODULES.get('child_process')?.members.get(name);
        if (called && op !== undefined && op !== 'ok') this.#call(op as Op, name, open);
        return this.#strange(name);
      }
      if (called && JS_DELETES.test(name)) return this.#call('del', name, open);
      if (called && JS_PUTS.test(name)) return this.#call('write', name, open);
    }
    if (called && /^(execute|executescript|executemany|raw|query|exec|unsafe|\$executeRawUnsafe|\$queryRawUnsafe|text)$/.test(name)) this.#data(open);
  }

  /** The statement a database is given, with a letter in the place of what is filled in. */
  #data(open: number): void {
    const [first] = this.#given(open).args;
    if (!first) return;
    let text = '';
    for (let i = first[0]; i < first[1]; i = this.#after(i)) {
      const t = this.#t(i);
      if (t.k === 's') text += t.parts.map((p) => (typeof p === 'string' ? p : 'x')).join('');
      else if (t.k === 'n' && i === first[0] && first[1] === i + 1) text += this.#value(i, i + 1)?.text ?? '';
    }
    if (text !== '' && sqlActs(text.replaceAll(HOLE, 'x')).some((a) => a.act === 'is' && a.kind === 'data')) this.#acts.push(is('data'));
  }

  /** A member of a module: what it is used for. */
  #use({ path, end }: Found, i: number): void {
    // The words of the chain are read here, not one by one.
    for (let k = i + 1; k < end; k++) this.#skip.add(k);
    const kind = this.#kindOf(path);
    const optional = this.#is(end, '?.') && this.#is(end + 1, '(');
    const open = optional ? end + 1 : end;
    const called = this.#is(end, '(') || optional;
    const tagged = !this.#py && this.#t(end).k === 's';
    if (kind === 'package') {
      const name = path.slice(4).split('.')[0] ?? '';
      if (this.#py && /\.(unsafe_load(_all)?|UnsafeLoader|CUnsafeLoader|Loader|CLoader)$/.test(path) && name === 'yaml') this.#hidden('This reads a file in a way that can run code from it. Use yaml.safe_load.');
      if (this.#py && /\.read_pickle$/.test(path)) this.#acts.push(is('package_code'));
      if (called && PUTS.test(path.split('.').at(-1) ?? '')) this.#puts = true;
      if (called && /\.delete$/.test(path) && /^pkg:(requests|httpx|axios|got|ky|superagent)\./.test(path)) this.#acts.push(is('data', 'This deletes something on a web service.'));
      if (called && KEYRINGS.test(path)) this.#acts.push(floor('credential'));
      if (called && JS_GLOBS.test(path)) this.#globbed(this.#paths(this.#given(open).args[0]));
      if (called && this.#py && PY_WRITERS.test(path.split('.').at(-1) ?? '')) this.#writer(path.split('.').at(-1) ?? '', open);
      if (called && (/^[./]/.test(path.slice(4)) || [...this.#strangers].some((s) => s === path.slice(4) || path.startsWith(`pkg:${s}.`) || s.split('.')[0] === name))) this.#handed(path, open);
      const last = path.split('.').slice(1);
      if (last.some((s) => (this.#py ? PY_STRANGE.test(s) || /^(os|sys|subprocess|shutil|builtins|importlib)$/.test(s) || (/^__/.test(s) && !PY_DUNDER.has(s)) : JS_STRANGE.test(s) && !/^(spawn|writeFileSync)$/.test(s)))) this.#strange(path);
      return;
    }
    if (kind === 'unknown') return this.#strange(path);
    if (kind === 'module') {
      if (called && JS_MODULES.get(path)?.members.has('self')) return this.#call(JS_MODULES.get(path)?.members.get('self') as Op, path, open);
      if (tagged && JS_MODULES.get(path)?.members.has('self')) return this.#strange(path);
      return this.#open(path) || this.#name(i - 1, 'typeof') || (this.#name(i - 1, 'default') && this.#open(path)) || this.#harmless(path) || this.#asked(i, path) ? undefined : this.#hidden();
    }
    if (kind === 'ok') {
      if (path === 'http.request' || path === 'https.request') this.#puts = true;
      if (/^(os\.environ|process\.env)$/.test(path)) this.#environment(end, i);
      if (/^(os\.environb?|(process|Deno|Bun)\.env)$/.test(path) && !this.#handedOn.has(i) && this.#everyVariable(end, i)) this.#takesAll = true;
      if (path === 'sys.path' || path === 'sys.excepthook') return this.#searched(end);
      return;
    }
    if (kind === 'load' || kind === 'wrap') return this.#hidden();
    if (called) return this.#call(kind, path, open);
    // Handed on, and not called here: only what reads may go on out of sight.
    if (kind === 'send') this.#puts = true;
    if (kind === 'read') this.#blind = true;
    if (!/^(read|send|serve|list|glob)$/.test(kind) && !this.#typed(i)) this.#hidden();
    else if (kind === 'serve') this.#acts.push({ act: 'share', folders: [arg('.')] });
  }
  /** `hasattr(os, 'x')`, and `getattr(os, 'x')` for a harmless x. */
  #asked(i: number, path: string): boolean {
    if (!this.#py || !this.#is(i - 1, '(') || !this.#name(i - 2)) return false;
    const by = this.#t(i - 2).t;
    if (by === 'hasattr') return true;
    const name = by === 'getattr' ? this.#given(i - 1).args[1] : undefined;
    const member = name && this.#value(name[0], name[1]);
    return member?.known === true && this.#kindOf(`${path}.${member.text}`) === 'ok';
  }
  /** `x['con' + 'structor']`: a member whose name is put together. */
  #indexed(i: number): void {
    const end = this.#close(i);
    const pattern = this.#is(end + 1, ':');
    if (!pattern && !this.#operand(i - 1) && !this.#is(i - 1, '?.')) return;
    if (end === i + 2 && this.#t(i + 1).k === 'd') return;
    const value = this.#value(i + 1, end);
    if (value?.known === true) {
      if (JS_STRANGE.test(value.text)) this.#strange(value.text);
      return;
    }
    if (!this.#is(end + 1, '(') && !this.#is(end + 1, '[') && !this.#is(end + 1, '?.') && !pattern) return;
    const range = this.#name(i + 1) && end === i + 2 ? (this.#gives.get(this.#t(i + 1).t) ?? null) : ([i + 1, end] as const);
    if (range !== null && this.#spells(range[0], range[1])) this.#hidden();
  }
  /** The expression decodes a text, or puts one together from written pieces. */
  #spells(from: number, to: number): boolean {
    let text = false;
    let joins = false;
    for (let i = from; i < to; i++) {
      const t = this.#t(i);
      if (t.k === 's') text = true;
      if (t.k === 's' ? t.parts.length > 1 : t.k === 'o' && t.t === '+') joins = true;
      if (t.k === 'n' && /^(join|reverse|\w*decode\w*|fromCharCode|fromCodePoint|atob|concat)$/.test(t.t)) return true;
    }
    return text && joins;
  }

  /** `x: fs.WriteStream`, `typeof x`: it says of what kind something is. */
  #typed(i: number): boolean {
    return this.#name(i - 1, 'typeof') || this.#name(i - 1, 'instanceof') || (this.#is(i - 1, ':') && !this.#py && this.#t(i - 2).k === 'n' && !this.#is(i - 3, '{') && !this.#is(i - 3, ',') && !this.#is(i - 3, '?')) || (this.#py && (this.#is(i - 1, '->') || this.#name(i - 1, 'except')));
  }
  /** A module whose every listed member is harmless. */
  #harmless(path: string): boolean {
    const known = (this.#py ? PY_MODULES : JS_MODULES).get(path);
    return known !== undefined && [...known.members.values()].every((m) => m === 'ok' || m === 'read') && !/^(process|globalThis|Reflect|sys)$/.test(path);
  }

  /** What an unknown package is handed: a path elsewhere or a command line needs somebody to know what it does. */
  #handed(path: string, open: number): void {
    for (const [from, to] of this.#given(open).args) {
      const value = this.#value(from, to);
      if (value?.known === true && /^([/\\~]|[A-Za-z]:[\\/]|\.\.([/\\]|$))|\s-\w/.test(value.text)) return this.#strange(path);
    }
  }

  /** `os.environ['X'] = …`: a variable that decides what starts, or one that is not named. */
  #environment(at: number, i: number): void {
    const names: (Arg | null)[] = [];
    if (this.#is(at, '=') || this.#is(at, '|=')) names.push(null);
    // `Object.assign(process.env, { … })`.
    if (this.#is(i - 1, '(') && this.#name(i - 2, 'assign') && this.#is(at, ',')) {
      const [, second] = this.#given(i - 1).args;
      if (!second || !this.#keepsVariables(second)) names.push(null);
    }
    if (this.#is(at, '[')) {
      const end = this.#close(at);
      if (this.#is(end + 1, '=')) names.push(this.#value(at + 1, end));
    } else if (this.#is(at, '.')) {
      const member = this.#t(at + 1).t;
      if (this.#py && /^(update|setdefault|pop|clear)$/.test(member)) {
        const { args, named } = this.#is(at + 2, '(') ? this.#given(at + 2) : { args: [], named: new Map<string, readonly [number, number]>() };
        if (member === 'update') names.push(...(args.length > 0 ? [null] : [...named.keys()].map(arg)));
        else names.push(args[0] ? this.#value(args[0][0], args[0][1]) : null);
      } else if (!this.#py && this.#is(at + 2, '=')) names.push(arg(member));
    }
    if (names.some((n) => n?.known !== true || changesWhatRuns(n.text))) this.#hidden('This code changes a variable that decides which program starts. Name the program with its folder instead.');
  }
  /** `JSON.stringify(process.env)`, `dict(os.environ)`, `for k in os.environ`: all of them, not one that is named. */
  #everyVariable(at: number, i: number): boolean {
    if (this.#is(at, '[') || this.#is(at, '=') || this.#is(at, '|=')) return false;
    if (this.#is(at, '.') || this.#is(at, '?.')) return (this.#py ? /^(copy|items|values)$/ : /^toObject$/).test(this.#t(at + 1).t);
    // `Object.assign(process.env, x)` puts variables in.
    if (this.#is(i - 1, '(') && this.#name(i - 2, 'assign')) return false;
    // `const { PORT, HOST } = process.env`.
    if (!this.#py && this.#is(i - 1, '=') && this.#is(i - 2, '}')) {
      for (let k = i - 3; k >= 0 && !this.#is(k, '{'); k--) if (this.#is(k, '...')) return true;
      return false;
    }
    if (!this.#name(i - 1, 'in')) return true;
    // `'CI' in os.environ` asks for one; a loop goes through them all.
    let k = i - 2;
    while (this.#is(k, ',') || (this.#name(k) && !/^(for|in|if|and|or|not)$/.test(this.#t(k).t))) k--;
    return this.#name(k, 'for') || (this.#is(k, '(') && this.#name(k - 1, 'for'));
  }
  /** `sys.path.insert(0, x)`: more places to load from; fine when they are named and in reach. */
  #searched(at: number): void {
    if (this.#is(at, '=') || !this.#is(at, '.')) return this.#is(at, '=') ? this.#hidden() : undefined;
    if (!/^(insert|append|extend)$/.test(this.#t(at + 1).t) || !this.#is(at + 2, '(')) return;
    const last = this.#given(at + 2).args.at(-1);
    const value = last ? this.#value(last[0], last[1]) : null;
    if (value?.known !== true) return this.#hidden('This code loads modules from a folder that is not written out. Write the folder out.');
    this.#acts.push({ act: 'names', paths: [value] });
    for (const name of [...this.#loads]) if (/^\w/.test(name)) this.#loads.add(`${value.text}/${name.replaceAll('.', '/')}.py`);
  }

  // -------------------------------------------------------------- calls

  /** The arguments of the call whose bracket is at `open`. */
  #given(open: number): Given {
    const args: (readonly [number, number])[] = [];
    const named = new Map<string, readonly [number, number]>();
    const end = this.#close(open);
    let from = open + 1;
    for (let i = from; i <= end; i++) {
      const t = this.#t(i);
      if (t.k === 's') i = t.end - 1;
      else if (i < end && t.k === 'o' && /^[([{]$/.test(t.t)) i = this.#close(i);
      else if (i === end || this.#is(i, ',')) {
        if (i > from) {
          if (this.#py && this.#name(from) && this.#is(from + 1, '=')) named.set(this.#t(from).t, [from + 2, i]);
          else args.push([from, i]);
        }
        from = i + 1;
      }
    }
    return { args, named };
  }

  #path(range: readonly [number, number] | undefined): Arg {
    const value = range === undefined ? null : this.#value(range[0], range[1]);
    return value === null || (this.#moves && !/^([/\\~]|[A-Za-z]:)/.test(value.text)) ? UNKNOWN : value;
  }
  /** The paths of one argument: a list, or one. */
  #paths(range: readonly [number, number] | undefined): Arg[] {
    return (range && this.#list(range[0], range[1])) ?? [this.#path(range)];
  }

  #call(op: Op, name: string, open: number): void {
    const { args, named } = this.#given(open);
    const [first = named.get('path') ?? named.get('src') ?? named.get('file') ?? named.get('filename') ?? named.get('name'), second = named.get('dst') ?? named.get('target') ?? named.get('dest')] = args;
    if (args.length === 0 && named.size === 0) return;
    // `f(*x)`: which argument is which is not to be seen.
    if (args.some(([from]) => this.#is(from, this.#py ? '*' : '...') || this.#is(from, '**')) && op !== 'read') return this.#hidden();
    switch (op) {
      case 'del':
        this.#acts.push({ act: 'delete', paths: this.#paths(first) });
        return;
      case 'bin':
        this.#acts.push({ act: 'delete', paths: this.#paths(first), bin: true });
        return;
      case 'write':
      case 'write2':
        this.#acts.push({ act: 'write', paths: [this.#path(op === 'write' ? first : second)] });
        return;
      case 'db': {
        const file = this.#path(first);
        if (!/^(:memory:|file::memory:.*)?$/.test(file.text)) this.#acts.push({ act: 'write', paths: [file] });
        return;
      }
      case 'read':
        return this.#reads(this.#path(first));
      case 'move':
        this.#acts.push({ act: 'write', paths: [this.#path(first)], how: 'away' }, { act: 'write', paths: [this.#path(second)] });
        return;
      case 'copy':
      case 'copyall':
      case 'link':
        if (op === 'link') this.#acts.push({ act: 'link', paths: [this.#path(second)] });
        this.#acts.push({ act: 'read', paths: [this.#path(first)], ...(op === 'copyall' && { deep: true }) }, { act: 'write', paths: [this.#path(second)] });
        return;
      case 'archive': {
        const folder = args[2] ?? named.get('root_dir');
        const inside = args[3] ?? named.get('base_dir');
        const root = folder ? this.#path(folder) : this.#moves ? UNKNOWN : arg('.');
        this.#acts.push({ act: 'read', paths: [inside ? (joined(root, this.#path(inside)) ?? UNKNOWN) : root], deep: true }, { act: 'write', paths: [this.#path(args[0] ?? named.get('base_name'))] });
        return;
      }
      case 'list':
        this.#walks(first ? this.#path(first) : arg('.'), []);
        return;
      case 'glob':
        this.#globbed(this.#paths(first ?? named.get('pathname')));
        return;
      case 'log': {
        const file = named.get('filename');
        if (file && !this.#name(file[0], 'None')) this.#acts.push({ act: 'write', paths: [this.#path(file)] });
        return;
      }
      case 'unpack':
        this.#acts.push({ act: 'write', paths: [args[1] || named.has('extract_dir') ? this.#path(args[1] ?? named.get('extract_dir')) : arg('.')] });
        return;
      case 'open': {
        const mode = named.get('mode') ?? named.get('flag') ?? args[1];
        const how = mode === undefined || (!this.#py && this.#is(mode[1] - 1, '}')) ? arg('r') : this.#value(mode[0], mode[1]);
        // `openSync(p, cb)` and an unknown mode count as writing.
        if (how !== null && /^(r[btU]*|[btU]r|rs|[bt])$/.test(how.text)) this.#reads(this.#path(first));
        else this.#acts.push({ act: 'write', paths: [this.#path(first)] });
        return;
      }
      case 'pickle':
        this.#acts.push(is('package_code'));
        return;
      case 'chdir':
        this.#moves = true;
        return;
      case 'send':
        this.#sends = true;
        this.#puts = true;
        return;
      case 'serve':
        this.#acts.push({ act: 'share', folders: [named.has('directory') ? this.#path(named.get('directory')) : arg('.')] });
        return;
      default:
        this.#acts.push(...(this.#moves ? [unread('This changes the folder and then starts something. Start it with a plain command, in its folder.')] : this.#starts(op, name, args, named)));
    }
  }

  /** `names`: only the files with these names; none for all of them. */
  #walks(folder: Arg, names: readonly Sought[]): void {
    if (folder.known) this.#walked.push({ ...folder, found: names });
  }
  #globbed(patterns: readonly Arg[]): void {
    for (const { text, known } of patterns) {
      const parts = text.split(/[/\\]/);
      const at = parts.findIndex((part) => /[*?[{]/.test(part));
      if (!known || at === -1) continue;
      const folder = parts.slice(0, at).join('/');
      const last = parts.at(-1) ?? '';
      this.#walks(arg(folder === '' ? (at === 0 ? '.' : '/') : folder), /[A-Za-z0-9]/.test(last) && !/[{}]/.test(last) ? [{ glob: last, whole: false }] : []);
    }
  }
  /** `Path(x).rglob('*.py')`. */
  #pathWalk(method: string, i: number, open: number): void {
    const before = this.#receiver(i - 1);
    const folder = before === null ? null : this.#value(before, i - 1);
    if (folder === null || this.#moves) return;
    const pattern = /glob$/.test(method) ? this.#path(this.#given(open).args[0]) : arg('*');
    this.#globbed([pattern.known ? arg(join(folder.text, pattern.text)) : arg(join(folder.text, '*'))]);
  }
  /** `tar.add('x')`. */
  #packs(open: number): void {
    const { args, named } = this.#given(open);
    const what = this.#path(args[0] ?? named.get('name'));
    if (what.known) this.#acts.push({ act: 'read', paths: [what], deep: true });
  }

  #reads(file: Arg): void {
    this.#sent.push(file);
    if (!file.known) this.#blind = true;
    if (file.known) this.#acts.push({ act: 'read', paths: [file] });
  }

  #starts(op: Op, name: string, args: Given['args'], named: Given['named']): Act[] {
    const COMPUTED = unread('Majarra cannot tell which program this code starts. Write the program and its words out.');
    const [first, second] = args;
    if (first === undefined && !named.has('args')) return [COMPUTED];
    const options = this.#py ? named : this.#options(args.slice(1));
    if (options === null) return [unread('Start this with a plain command, in its folder.')];
    let at: Arg | undefined;
    let line = op === 'line';
    for (const [key, range] of options) {
      if ((this.#py ? PY_RUN : JS_RUN).test(key) || (this.#py && key === 'args')) continue;
      const value = this.#value(range[0], range[1]);
      if (key === 'cwd' && value?.known === true) at = value;
      else if (key === 'shell' && !/^(False|false|None|undefined)$/.test(value?.text ?? '')) {
        // JavaScript can name the shell, which is a program like any other.
        // `process.platform === 'win32'` is one of both.
        const either = this.#compares(range);
        if (!either && (value?.known !== true || !/^(True|true|1|sh|bash|\/bin\/(ba|z)?sh|cmd|cmd\.exe)$/.test(value.text))) return [COMPUTED];
        line = true;
      }
      else if (key === 'env' && this.#keepsVariables(range)) for (let k = range[0]; k < range[1]; k++) this.#handedOn.add(k);
      else if (key !== 'shell' && !(key === 'cwd' && value?.text === '')) return [unread('Start this with a plain command, in its folder.')];
    }
    const shell = this.#at.shell === 'posix' ? 'posix' : 'cmd';
    const start = (words: readonly Arg[]): Act => ({ act: 'argv', args: words, ...(at && { at }) });
    const whole = (text: Arg): Act[] => [at ? start([arg(shell === 'posix' ? 'sh' : 'cmd'), arg(shell === 'posix' ? '-c' : '/c'), text]) : { act: 'text', text, shell }];
    const program = first ?? named.get('args');
    if (program === undefined) return [COMPUTED];
    const list = this.#list(program[0], program[1]);
    if (this.#py && op !== 'words') {
      if (list) return line ? whole(list[0] ?? UNKNOWN) : [list[0]?.known === true ? start(list) : COMPUTED];
      const text = this.#value(program[0], program[1]);
      return text === null ? [COMPUTED] : whole(text);
    }
    const text = this.#value(program[0], program[1]);
    if (text === null) return [COMPUTED];
    if (this.#py) return [start([text, ...args.slice(/^os\./.test(name) ? 3 : 1).map((a) => this.#path(a))])];
    if (op === 'fork') return [{ act: 'file', path: text, lang: 'js' }];
    if (op === 'line') return whole(text);
    const rest = second === undefined || this.#opens(second) ? [] : this.#list(second[0], second[1]);
    if (rest === null) return args.length === 2 && second && this.#opens(second) ? [start([text])] : [COMPUTED];
    return line ? whole({ text: [text, ...rest].map((a) => a.text).join(' '), known: rest.every((a) => a.known), glob: false }) : [start([text, ...rest])];
  }

  #compares([from, to]: readonly [number, number]): boolean {
    return to - from < 12 && /^[=!]==?$/.test(this.#t(to - 2).t);
  }
  /** The argument is options: `{ … }`, or a name for them. */
  #opens([from, to]: readonly [number, number]): boolean {
    const named = this.#name(from) && to === from + 1 ? this.#gives.get(this.#t(from).t) : undefined;
    return this.#is(named ? named[0] : from, '{');
  }

  /** The keys of the options a call is given last; null when they cannot be told. */
  #options(args: Given['args']): Map<string, readonly [number, number]> | null {
    const out = new Map<string, readonly [number, number]>();
    for (let [from, to] of args) {
      const named = this.#name(from) && to === from + 1 ? this.#gives.get(this.#t(from).t) : undefined;
      if (named) {
        // `options.shell = true` after it was made.
        if (this.#poked.has(this.#t(from).t)) return null;
        [from, to] = named;
      }
      // A callback or a list of words says nothing about how it starts.
      if (!this.#is(from, '{')) {
        if (this.#is(from, '[') || this.#is(to - 1, '}') || (this.#name(from) && to === from + 1 && /^(cb|callback|done|resolve|next|noop|undefined)$/.test(this.#t(from).t))) continue;
        if (this.#list(from, to) !== null) continue;
        return null;
      }
      const end = this.#close(from);
      for (let i = from + 1; i < end; i++) {
        const key = this.#t(i);
        const stop = this.#ends(i);
        if ((key.k !== 'n' && key.k !== 's') || (!this.#is(this.#after(i), ':') && stop !== i + 1)) return null;
        const colon = this.#is(this.#after(i), ':');
        out.set(key.k === 'n' ? key.t : this.#plainText(i), colon ? [this.#after(i) + 1, stop] : [i, stop]);
        i = stop;
      }
    }
    return out;
  }

  /** `{ ...process.env, NODE_ENV: 'x' }`, `{**os.environ, "X": "1"}`, `os.environ.copy()`. */
  #keepsVariables([from, to]: readonly [number, number]): boolean {
    if (!this.#is(from, '{')) {
      const found = this.#entity(from);
      return found !== null && /^(process\.env|os\.environ)$/.test(found.path) && (found.end >= to || this.#name(found.end + 1, 'copy'));
    }
    const end = this.#close(from);
    for (let i = from + 1; i < end; i++) {
      const stop = this.#ends(i);
      if (this.#is(i, '...') || this.#is(i, '**')) {
        if (!/^(process\.env|os\.environ)$/.test(this.#entity(i + 1)?.path ?? '')) return false;
      } else {
        const key = this.#t(i);
        if ((key.k !== 'n' && key.k !== 's') || changesWhatRuns(key.k === 'n' ? key.t : this.#plainText(i))) return false;
      }
      i = this.#is(stop, ',') || stop >= end ? stop : this.#commaAfter(stop, end);
    }
    return true;
  }
  #commaAfter(from: number, end: number): number {
    let i = from;
    while (i < end && !this.#is(i, ',')) i = this.#t(i).k === 'o' && /^[([{]$/.test(this.#t(i).t) ? this.#close(i) + 1 : this.#after(i);
    return i;
  }

  /** `Path(x).unlink()`, `p.write_text(…)`. */
  #pathCall(method: string, i: number, open: number): void {
    const { args, named } = this.#given(open);
    if (method === 'replace' && (args.length !== 1 || named.size > 0)) return;
    const before = this.#receiver(i - 1);
    const value = before === null ? null : this.#value(before, i - 1);
    const target = value === null || (this.#moves && !/^([/\\~]|[A-Za-z]:)/.test(value.text)) ? UNKNOWN : value;
    if (method === 'unlink' || method === 'rmdir') this.#acts.push({ act: 'delete', paths: [target] });
    else if (method.startsWith('read_')) this.#reads(target);
    else if (method === 'open') {
      const mode = args[0] ?? named.get('mode');
      const how = mode === undefined ? arg('r') : this.#value(mode[0], mode[1]);
      // `Image.open(x)`, `zip.open(name)`: it opens its argument.
      if (before !== null && value === null && args[0] && !/^[rwaxbt+]{1,4}$/.test(how?.text ?? '')) this.#reads(this.#path(args[0]));
      else if (how !== null && /^[rbt]+$/.test(how.text)) this.#reads(target);
      else this.#acts.push({ act: 'write', paths: [target] });
    } else if (method === 'rename' || method === 'replace') {
      // `df.rename(columns=…)`.
      if (args.length === 0) return;
      this.#acts.push({ act: 'write', paths: [target], how: 'away' }, { act: 'write', paths: [this.#path(args[0])] });
    } else this.#acts.push({ act: 'write', paths: [target] }, ...(method === 'symlink_to' ? [{ act: 'link' as const, paths: [target] }] : []));
  }

  /** `df.to_csv(x)`, `plt.savefig(x)`, `zip.extractall(x)`. */
  #writer(method: string, open: number): void {
    const { args, named } = this.#given(open);
    const into = PY_UNPACKS.test(method) ? (method === 'extract' ? args[1] : args[0]) ?? named.get('path') : (args[0] ?? named.get('path') ?? named.get('fname') ?? named.get('path_or_buf') ?? named.get('filename') ?? named.get('fp'));
    if (into === undefined) {
      if (PY_UNPACKS.test(method)) this.#acts.push({ act: 'write', paths: [this.#moves ? UNKNOWN : arg('.')] });
      return;
    }
    const path = this.#path(into);
    // `form.save(user)` is no path: which it is, only the run says.
    if (!path.known && method === 'save') this.#acts.push(is('package_code'));
    else if (path.known || !this.#held(into)) this.#acts.push({ act: 'write', paths: [path] });
  }
  /** A name for something that is no path: an open file or a buffer. */
  #held([from, to]: readonly [number, number]): boolean {
    const range = this.#name(from) && to === from + 1 ? this.#gives.get(this.#t(from).t) : undefined;
    const found = range ? this.#entity(range[0]) : this.#entity(from);
    return (range !== undefined && range !== null && this.#name(range[0], 'open')) || /^(io\.(StringIO|BytesIO)|sys\.std(out|err)|tempfile\.\w+)$/.test(found?.path ?? '');
  }

  /** The first word of the expression that ends before `at`. */
  #receiver(at: number): number | null {
    let i = at - 1;
    for (;;) {
      const t = this.#t(i);
      if (t.k === 'o' && /^[)\]}]$/.test(t.t)) {
        i = balancedEnd(t);
        // `f(x)`, `x[1]`: what stands before the bracket belongs to it.
        if (this.#operand(i - 1) && !this.#t(i).nl) {
          i--;
          continue;
        }
      } else if (t.k === 's' && t.end !== i + 1) return null;
      else if (t.k !== 'n' && t.k !== 's' && t.k !== 'd') return null;
      if (this.#is(i - 1, '.')) i -= 2;
      else return i;
    }
  }

  /** Every text that is the path of a key or password file, however it is used. */
  #literals(): void {
    const paths: Arg[] = [];
    for (const [i, t] of this.#tokens.entries()) {
      if (t.k !== 's' || this.#skip.has(i)) continue;
      const text = t.parts.map((p) => (typeof p === 'string' ? p : 'x')).join('').replace(/^~(?=[/\\]|$)/, this.#at.home);
      if (/^(constructor|__proto__|__subclasses__|__globals__|__builtins__|__import__)$/.test(text)) this.#hidden();
      if (text.length > 1_000 || !/^\S*[./~]\S*$/.test(text) || /^(?!file:)[a-z][\w+.-]*:\/\//i.test(text) || this.#loadsVariables(i)) continue;
      paths.push(arg(text));
    }
    if (paths.length > 0) this.#acts.push({ act: 'names', paths });
    if (this.#sends) this.#deletesThere();
  }
  /** The project's own `.env`, loaded into the program the way every framework does it. */
  #loadsVariables(i: number): boolean {
    for (let k = i - 1; k > i - 14 && k >= 0; k--) if (this.#name(k) && /^(load_dotenv|dotenv|loadEnvFile|loadEnv|config|dotenv_values|env_file|find_dotenv)$/.test(this.#t(k).t)) return true;
    return false;
  }
  /** `fetch(url, { method: 'DELETE' })`. */
  #deletesThere(): void {
    for (const [i, t] of this.#tokens.entries()) {
      if (t.k === 's' && t.parts.length === 1 && typeof t.parts[0] === 'string' && /^delete$/i.test(t.parts[0]) && (this.#name(i - 2, 'method') || (this.#is(i - 1, '(') && this.#name(i - 2, 'request')))) return void this.#acts.push(is('data', 'This deletes something on a web service.'));
    }
  }

  // -------------------------------------------------------------- values

  /** The values of `[a, b]`, or null when it is no such list. */
  #list(from: number, to: number): Arg[] | null {
    let open = from;
    // A list can grow after it was made: only one that is used here and nowhere else.
    if (this.#name(from) && to === from + 1 && this.#mentions.get(this.#t(from).t) === 2) {
      const given = this.#gives.get(this.#t(from).t);
      if (!given) return null;
      open = given[0];
      if ((!this.#is(open, '[') && !this.#is(open, '(')) || this.#close(open) + 1 !== given[1]) return null;
    } else if (!this.#is(from, '[') && !this.#is(from, '(')) return null;
    if (open === from && this.#close(open) + 1 !== to) return null;
    const { args } = this.#given(open);
    // `(x)` is x.
    if (this.#is(open, '(') && args.length < 2 && !this.#is(this.#close(open) - 1, ',')) return null;
    return args.map(([a, b]) => (this.#is(a, '*') || this.#is(a, '...') ? UNKNOWN : (this.#value(a, b) ?? UNKNOWN)));
  }

  /** What an expression is worth when the text says so; null when only the running program knows. */
  #value(from: number, to: number, depth = 0): Arg | null {
    if (depth > DEPTH_MAX || from >= to) return null;
    // `a + b`, and `a / b` for paths.
    let left: Arg | null = null;
    let i = from;
    for (let by: '' | '/' = ''; ; ) {
      const part = this.#part(i, to, depth);
      if (part === null) return null;
      const { value, end } = part;
      if (left === null) left = value;
      else left = arg(by === '/' ? join(left.text, value.text) : left.text + value.text);
      if (end >= to) return left;
      if (left.text.length > VALUE_MAX) throw new Unreadable('a text that is too long');
      if (this.#is(end, '+')) by = '';
      else if (this.#py && this.#is(end, '/')) by = '/';
      else return null;
      i = end + 1;
    }
  }

  /** One part of a sum, with everything that hangs on it. */
  #part(i: number, to: number, depth: number): { value: Arg; end: number } | null {
    const t = this.#t(i);
    let value: Arg | null = null;
    let end = i + 1;
    if (t.k === 'n' && (t.t === 'await' || (!this.#py && t.t === 'new'))) return this.#part(i + 1, to, depth + 1);
    if (t.k === 's') {
      value = this.#text(i, depth);
      end = t.end;
      // Python puts texts that stand together into one.
      while (this.#py && value !== null && end < to && this.#t(end).k === 's') {
        const next = this.#text(end, depth);
        value = next === null ? null : arg(value.text + next.text);
        end = this.#t(end).end;
      }
    } else if (t.k === 'd') value = arg(t.t);
    else if (t.k === 'o' && t.t === '(') {
      end = this.#close(i) + 1;
      value = this.#value(i + 1, end - 1, depth + 1);
    } else if (t.k === 'n') {
      const found = this.#entity(i, depth + 1);
      if (found) {
        end = found.end;
        const called = this.#is(end, '(');
        value = this.#known(found.path, called ? this.#given(end) : null, end, depth + 1);
        if (called) end = this.#close(end) + 1;
        if (/^(os\.environ|process\.env)$/.test(found.path)) end = this.#is(end, '[') ? this.#close(end) + 1 : this.#is(end + 2, '(') ? this.#close(end + 2) + 1 : end + 2;
        if (/^(pathlib\.Path)$/.test(found.path) && !called && this.#is(end, '.') && /^(home|cwd)$/.test(this.#t(end + 1).t)) {
          value = arg(this.#t(end + 1).t === 'home' ? this.#at.home : '.');
          end = this.#close(end + 2) + 1;
        }
        if (found.path === 'sys.argv' && this.#is(end, '[')) {
          value = this.#t(end + 1).t === '0' && this.#at.script ? arg(this.#at.script.path) : null;
          end = this.#close(end) + 1;
        }
      } else if (this.#py && t.t === 'str' && this.#is(i + 1, '(')) {
        end = this.#close(i + 1) + 1;
        value = this.#value(i + 2, end - 1, depth + 1);
      } else if (!this.#py && t.t === 'String' && this.#is(i + 1, '(')) {
        end = this.#close(i + 1) + 1;
        value = this.#value(i + 2, end - 1, depth + 1);
      } else if (!this.#py && t.t === 'import' && this.#is(i + 1, '.') && this.#name(i + 2, 'meta')) {
        const { script } = this.#at;
        const what = this.#t(i + 4).t;
        end = i + 5;
        value = script === null ? null : /^(url|filename|path)$/.test(what) ? arg(script.path) : /^(dirname|dir)$/.test(what) ? arg(script.folder) : null;
      } else if (!this.#py && t.t === 'URL' && this.#is(i + 1, '(')) {
        // `new URL('./x', import.meta.url)`.
        const { args } = this.#given(i + 1);
        end = this.#close(i + 1) + 1;
        const base = args[1] && this.#value(args[1][0], args[1][1], depth + 1);
        const path = args[0] && this.#value(args[0][0], args[0][1], depth + 1);
        value = base && path && this.#at.script && base.text === this.#at.script.path && !/^[a-z]+:/i.test(path.text) ? arg(join(this.#at.script.folder, path.text)) : null;
      } else if (!this.#is(i + 1, '(')) value = this.#worth(t.t, depth);
    }
    // `.parent`, `.resolve()`, `.pathname`.
    while (value !== null && end < to && this.#is(end, '.')) {
      const member = this.#t(end + 1).t;
      const called = this.#is(end + 2, '(');
      const { args } = called ? this.#given(end + 2) : { args: [] };
      const only = args[0] ? this.#value(args[0][0], args[0][1], depth + 1) : null;
      end = called ? this.#close(end + 2) + 1 : end + 2;
      if (!called && member === 'parent') value = dirOf(value);
      else if (!called && this.#py && member === 'parents' && this.#is(end, '[')) {
        const n = Number(this.#t(end + 1).t);
        end = this.#close(end) + 1;
        for (let k = 0; k <= n && k < 20 && value !== null; k++) value = dirOf(value);
        if (!(n < 20)) value = null;
      } else if (!called && /^(pathname|href)$/.test(member) && !this.#py) continue;
      else if (called && /^(resolve|absolute|as_posix|toString|strip|trim|rstrip)$/.test(member) && args.length === 0) continue;
      else if (called && member === 'expanduser') value = arg(value.text.replace(/^~(?=\/|$)/, this.#at.home));
      else if (called && member === 'joinpath') for (const [a, b] of args) value = value && joined(value, this.#value(a, b, depth + 1));
      else if (called && member === 'with_name' && only) value = joined(dirOf(value), only);
      else if (called && member === 'with_suffix' && only) value = arg(value.text.replace(/\.[^./\\]*$/, '') + only.text);
      else return null;
    }
    return value === null ? null : { value, end };
  }

  /** What a call or a value of a module is, for the few that make paths. */
  #known(path: string, call: Given | null, end: number, depth: number): Arg | null {
    const args = call?.args ?? [];
    const one = (k: number): Arg | null => (args[k] ? this.#value(args[k][0], args[k][1], depth) : null);
    const { home, temp } = this.#at;
    if (/^(os\.environ|process\.env)$/.test(path)) {
      const name = this.#is(end, '[') ? this.#value(end + 1, this.#close(end), depth) : this.#is(end + 2, '(') ? this.#value(end + 3, this.#ends(end + 3), depth) : arg(this.#t(end + 1).t);
      return /^(HOME|USERPROFILE)$/.test(name?.text ?? '') ? arg(home) : null;
    }
    if (!call) return /^(os\.(curdir)|os\.path\.curdir)$/.test(path) ? arg('.') : /^(path\.sep|os\.sep|os\.path\.sep)$/.test(path) ? arg('/') : null;
    switch (path.replace(/^(path)\/(posix|win32)\./, '$1.').replace(/^(posixpath|ntpath)\./, 'os.path.')) {
      case 'os.getenv':
        return /^(HOME|USERPROFILE)$/.test(one(0)?.text ?? '') ? arg(home) : null;
      case 'os.homedir':
        return arg(home);
      case 'os.tmpdir':
      case 'tempfile.gettempdir':
        return arg(temp);
      case 'fs.mkdtemp':
      case 'fs.mkdtempSync': {
        const value = one(0);
        return value && arg(`${value.text}x`);
      }
      case 'tempfile.mkdtemp':
      case 'tempfile.mktemp':
      case 'tempfile.TemporaryDirectory':
        return call.named.size === 0 && args.length === 0 ? arg(`${temp}/x`) : null;
      case 'os.getcwd':
      case 'process.cwd':
      case 'Deno.cwd':
        return this.#moves ? null : arg('.');
      case 'pathlib.Path':
      case 'pathlib.PurePath':
      case 'pathlib.PosixPath':
      case 'pathlib.WindowsPath':
        if (args.length === 0) return arg('.');
        return this.#joins(args, depth);
      case 'os.path.join':
      case 'path.join':
      case 'path.resolve':
        return this.#joins(args, depth);
      case 'os.fspath':
      case 'os.path.abspath':
      case 'os.path.realpath':
      case 'os.path.normpath':
      case 'path.normalize':
      case 'url.fileURLToPath':
        return args.length === 1 ? one(0) : null;
      case 'os.path.dirname':
      case 'path.dirname':
        return dirOf(one(0));
      case 'os.path.expanduser': {
        const value = one(0);
        return value && arg(value.text.replace(/^~(?=\/|$)/, home));
      }
      case 'shlex.quote':
        return one(0);
    }
    return null;
  }

  #joins(args: Given['args'], depth: number): Arg | null {
    let out: Arg | null = null;
    for (const [n, [from, to]] of args.entries()) {
      const value = this.#value(from, to, depth);
      if (value === null) return null;
      out = n === 0 ? value : joined(out, value);
    }
    return out;
  }

  /** The value of a name. */
  #worth(name: string, depth: number): Arg | null {
    const { script, temp } = this.#at;
    const given = this.#gives.get(name);
    if (given === undefined) {
      if (name === '__file__' || name === '__filename') return script && arg(script.path);
      if (name === '__dirname') return script && arg(script.folder);
      return /^(True|False|None|true|false|undefined|null)$/.test(name) ? arg(name) : null;
    }
    // pytest gives each test a folder of its own.
    if (given === null) return this.#py && this.#params.has(name) && /^(tmp_path|tmpdir)$/.test(name) ? arg(`${temp}/x`) : null;
    const before = this.#values.get(name);
    if (before !== undefined) return before;
    this.#values.set(name, null);
    const value = this.#value(given[0], given[1], depth + 1);
    this.#values.set(name, value);
    return value;
  }

  /** A text with what is filled in, when all of it is known. */
  #text(i: number, depth: number): Arg | null {
    const t = this.#t(i);
    if (t.k !== 's' || t.broken) return null;
    let out = '';
    for (const part of t.parts) {
      const text = typeof part === 'string' ? part : (this.#value(part[0], part[1], depth + 1)?.text ?? null);
      if (text === null) return null;
      out += text;
    }
    // Neither language opens a `~`, but whoever wrote it means the home.
    return arg(out.replace(/^~(?=[/\\]|$)/, this.#at.home));
  }
}

/** Longer than any path or command is worth following. */
const VALUE_MAX = 20_000;
/** `join('a', '/b')` is `/b`: a later whole path starts again. */
const join = (a: string, b: string): string => (/^([/\\]|[A-Za-z]:)/.test(b) ? b : `${a.endsWith('/') && a !== '/' ? a.replace(/\/+$/, '') : a}/${b}`);
const joined = (a: Arg | null, b: Arg | null): Arg | null => (a === null || b === null ? null : arg(join(a.text, b.text)));
const dirOf = (path: Arg | null): Arg | null => (path === null ? null : /[/\\]/.test(path.text) ? arg(path.text.replace(/[/\\]+[^/\\]*$/, '') || '/') : arg(path.text === '.' ? '..' : '.'));
