import { HOLE, Unreadable, arg, type Arg, type Shell } from './command-parse.js';
import { sqlActs } from './command-classes.js';
import { ENV_NOTE, changesWhatRuns, is, unread, userVariables, type Act, type Lang } from './command-table.js';

/**
 * Reads Python and JavaScript, on a command line or in a file, for what they delete, write, start
 * and send (God mode). It follows plain names and joined paths; a path or a program it cannot work
 * out is "cannot read". Ruby, Perl and PHP go only when nothing in them can touch a file, a program
 * or the network. This finds what the text says; it is not a sandbox.
 */

export interface Code {
  readonly acts: readonly Act[];
  /** Files of the same project it loads, as it names them: `./x` or `pkg.mod`. */
  readonly loads: readonly string[];
}

export interface CodeHome {
  readonly home: string;
  /** The folder and name of the script; null for code on the command line. */
  readonly script: { readonly folder: string; readonly path: string } | null;
  readonly temp: string;
  readonly shell: Shell;
}

export function scanCode(text: string, lang: Lang, at: CodeHome): Code {
  if (lang === 'python' || lang === 'js') return new Scan(text, lang, at).run();
  return { acts: [plainEnough(text) ? is('plain') : unread()], loads: [] };
}

/** Words by which Ruby, Perl and PHP reach files, programs or the network. */
const REACHES =
  /[`]|\b(system|exec|qx|fork|spawn|popen\d?|syscall|proc_open|shell_exec|passthru|pcntl\w*|open|sysopen|file_\w+|fopen|readfile|copy|unlink|remove\w*|delete\w*|rmdir|rm\w*|rename|mkdir|move\w*|symlink|link|chmod|chown|truncate|touch|eval|assert|instance_eval|class_eval|send|public_send|__send__|const_get|binding|method|create_function|call_user_func\w*|do|require\w*|include\w*|load|use|autoload|kill|pipe|socket|connect|\w*socket|curl_\w+|mail|net|http\w*|file|dir|io|pathname|fileutils|process|kernel|open3|pty|erb|backtick|base64\w*|unpack|pack|chr|str_rot13|gzinflate|hex2bin|glob|opendir|readline|env|unserialize|marshal)\b|\$\w+\s*\(|->\s*\$|%x|<[^>\w\s$]|\|\s*['"]|['"]\s*\|/i;
/** `s/a/b/e` in Perl runs the replacement. */
const RUNS_REPLACEMENT = /\bs\s*([^\w\s]).*?\1.*?\1[a-z]*e|\bs\s*[{([<].*[})\]>][a-z]*e/is;
const plainEnough = (text: string): boolean => !REACHES.test(text) && !RUNS_REPLACEMENT.test(text);

// ---------------------------------------------------------------- Python and JavaScript

interface Rule {
  readonly re: RegExp;
  readonly then: 'delete' | 'bin' | 'write' | 'move' | 'copy' | 'link' | 'run' | 'open' | 'data';
}

const PY_RULES: readonly Rule[] = [
  { re: /\b(?:shutil\.rmtree|os\.(?:remove|unlink|rmdir|removedirs))\s*\(/g, then: 'delete' },
  { re: /\bsend2trash\s*\(/g, then: 'bin' },
  { re: /\b(?:os\.(?:mkdir|makedirs|truncate|chmod|chown|mkfifo)|sqlite3\.connect|os\.open)\s*\(/g, then: 'write' },
  { re: /\b(?:os\.(?:rename|renames|replace)|shutil\.move)\s*\(/g, then: 'move' },
  { re: /\b(?:shutil\.(?:copy|copy2|copyfile|copytree|make_archive)|os\.link)\s*\(/g, then: 'copy' },
  { re: /\bos\.symlink\s*\(/g, then: 'link' },
  { re: /\b(?:os\.(?:system|popen|startfile)|subprocess\.(?:run|call|check_call|check_output|Popen|getoutput|getstatusoutput)|asyncio\.create_subprocess_shell)\s*\(/g, then: 'run' },
  { re: /(?<![\w.])(?:io\.)?open\s*\(/g, then: 'open' },
  { re: /\.(?:execute|executescript|executemany|raw)\s*\(/g, then: 'data' },
];
const JS_RULES: readonly Rule[] = [
  { re: /(?<!function\s)\b(?:rm|rmSync|rmdir|rmdirSync|unlink|unlinkSync|rimraf|rimrafSync|removeSync|emptyDir|emptyDirSync|deleteAsync|deleteSync)\s*\(/g, then: 'delete' },
  { re: /\bDeno\.remove(?:Sync)?\s*\(/g, then: 'delete' },
  {
    re: /(?<!function\s)\b(?:writeFile|writeFileSync|appendFile|appendFileSync|createWriteStream|mkdir|mkdirSync|mkdtemp|truncate|truncateSync|chmod|chmodSync|chown|chownSync|outputFile|outputFileSync|outputJson|outputJsonSync|writeJson|writeJsonSync|ensureDir|ensureDirSync|ensureFile|openSync|Bun\.write|Deno\.(?:writeTextFile|writeFile|mkdir|create|truncate)(?:Sync)?|new\s+(?:Database|DatabaseSync))\s*\(/g,
    then: 'write',
  },
  { re: /(?<!function\s)\b(?:rename|renameSync|moveSync)\s*\(/g, then: 'move' },
  { re: /(?<!function\s)\b(?:copyFile|copyFileSync|cp|cpSync|copySync|link|linkSync)\s*\(/g, then: 'copy' },
  { re: /(?<!function\s)\b(?:symlink|symlinkSync|ensureSymlink|ensureSymlinkSync)\s*\(/g, then: 'link' },
  { re: /\.(?:query|execute|exec|raw|unsafe|\$executeRawUnsafe|\$queryRawUnsafe)\s*\(/g, then: 'data' },
];

/** Ways to reach a program, a file or code that hide which one. */
const PY_HIDES =
  /(?<![\w.])(exec|eval|compile|__import__|globals|locals|breakpoint|execfile|chr|bytearray)\s*\(|__(builtins|dict|subclasses|globals|getattribute|class|loader|reduce)__|\bsys\.(modules|path|meta_path|breakpointhook)\b|\bos\.(exec\w*|spawn\w*|posix_spawn\w*|fork\w*|kill\w*|chroot|putenv)\b|\bos\.environ\s*(\[[^\]]*\]\s*=|\.(update|setdefault|pop)\s*\()|\bcreate_subprocess_exec\b|\bb(16|32|64|85)decode|\bunhexlify\b|\bfromhex\b|\[\s*::\s*-1\s*\]|\bdecompress\s*\(|\bimport\b/;
const PY_HIDING_MODULES =
  /^(importlib|runpy|ctypes|cffi|marshal|pickle|dill|cloudpickle|shelve|pty|code|codeop|codecs|builtins|posix|_posixsubprocess|winreg|_winapi|win32\w+|paramiko|fabric|ftplib|telnetlib|smtplib|pexpect|sh|plumbum|invoke)(\.|$)/;
const JS_HIDES =
  /(?<![\w.])(eval|Function|execScript|importScripts)\s*\(|\bnew\s+(Function|Worker|SharedWorker)\b|\.constructor\s*[.(]|\bprocess\.(binding|dlopen|kill|getBuiltinModule|mainModule|chdir|_\w+)\b|\b(process|globalThis|global|fs|fsp|child_process|require|module|Reflect|Bun|Deno)\s*\[|\bReflect\.|\brequire\.(cache|extensions|main\.)|\bmodule\.(_\w+|createRequire)\b|\bfromCharCode\b|\bfromCodePoint\b|\batob\s*\(|['"]base64['"]|\bBun\.(spawn\w*|\$|plugin)|\bDeno\.(run|Command|dlopen)\b|\bWebAssembly\b/;
/** Modules that start programs, by the names JavaScript loads them with. */
const JS_RUNNERS = /^(node:)?child_process$|^(cross-spawn|execa|spawn-command)$/;
const JS_HIDING_MODULES = /^(node:)?(vm|worker_threads|cluster|repl|inspector|module|v8|wasi)$|^(shelljs|zx|node-pty|ssh2|node-ssh|simple-ssh|ftp|basic-ftp|nodemailer|vm2|isolated-vm|ffi-napi|koffi|bun:ffi)(\/|$)/;
const PY_SENDS = /\b(requests|httpx|aiohttp|urllib3?|http\.client|boto3|socket|websockets?|ftplib|google\.cloud|azure)\b/;
const JS_SENDS = /\bfetch\s*\(|\b(axios|got|superagent|undici|FormData|WebSocket)\b|\bhttps?\.request\s*\(|\bnet\.(connect|createConnection)\b|\bdgram\b/;
/** Names that are never handed on or looked up by text: what they would do is then not to be seen. */
const JS_NAMES = /^(rm|rmSync|rmdir|rmdirSync|unlink|unlinkSync|rimraf|rimrafSync|removeSync|emptyDir|emptyDirSync|\w+FileSync|(write|append|copy|output)File|createWriteStream|renameSync|cpSync|copySync|moveSync|symlinkSync|linkSync|exec|execSync|spawn|spawnSync|execFile|execFileSync|fork|constructor|eval|Function|require|process|child_process|binding|mainModule)$/;
const JS_READS = /(?<!function\s)\b(?:readFile|readFileSync|createReadStream|openAsBlob|readJson|readJsonSync|Bun\.file|Deno\.(?:readTextFile|readFile|open)(?:Sync)?)\s*\(/g;
/** Loads the project's own `.env` into the program: the way every framework does it. */
const LOADS_ENV = /\b(load_dotenv|dotenv\.config|loadEnvFile|loadEnv|config)\s*\($/;

class Scan {
  readonly #py: boolean;
  readonly #at: CodeHome;
  readonly #strings: { readonly text: string; readonly known: boolean }[] = [];
  readonly #acts: Act[] = [];
  readonly #loads: string[] = [];
  /** The code with every string as `\uE001<number>\uE001` and no comments. */
  #code: string;
  readonly #names = new Map<string, Arg | null>();

  constructor(text: string, lang: 'python' | 'js', at: CodeHome) {
    this.#py = lang === 'python';
    this.#at = at;
    // The mark a string is replaced with is no letter of a program.
    if (text.includes('\uE001')) throw new Unreadable('a mark');
    this.#code = this.#py ? this.#maskPython(text) : this.#maskJs(text);
    // Python reads wide letters as plain ones, and blanks round a dot change nothing.
    this.#code = this.#code.normalize('NFKC').replace(this.#py ? /[ \t]*\.[ \t]*(?=[A-Za-z_])/g : /\s*\??\.\s*(?=[A-Za-z_$])/g, '.').replace(/\?\.\s*\(/g, '(');
  }

  run(): Code {
    if (this.#py) this.#pythonImports();
    else this.#jsImports();
    if ((this.#py ? PY_HIDES : JS_HIDES).test(this.#code)) this.#hidden();
    // The folder paths start from is not followed.
    const moves = this.#py && /\bos\.f?chdir\b/.test(this.#code);
    for (const rule of this.#py ? PY_RULES : JS_RULES) for (const m of this.#code.matchAll(rule.re)) this.#call(rule.then, m[0], m.index + m[0].length, moves);
    if (this.#py) this.#pathMethods();
    this.#uploads();
    this.#literals();
    return { acts: this.#acts.length > 0 ? this.#acts : [is('plain')], loads: this.#loads };
  }

  #hidden(note?: string): void {
    this.#acts.push(unread(note ?? 'This code hides what it does (code made from text, a decoded string or a hidden name). Write it plainly.'));
  }

  // -------------------------------------------------------------- strings out, code left

  #keep(text: string, known: boolean): string {
    this.#strings.push({ text, known });
    return `\uE001${String(this.#strings.length - 1)}\uE001`;
  }

  #maskPython(s: string): string {
    let out = '';
    let i = 0;
    while (i < s.length) {
      const c = s[i] ?? '';
      if (c === '#') {
        while (i < s.length && s[i] !== '\n') i++;
        continue;
      }
      const open = /^([rRbBuUfFtT]{0,2})('''|"""|'|")/.exec(s.slice(i, i + 5));
      if (!open || (open[1] !== '' && /\w/.test(s[i - 1] ?? ''))) {
        if (c === '\\' && s[i + 1] !== '\n') throw new Unreadable('a stray backslash');
        out += c === '\\' ? ' ' : c;
        i += c === '\\' ? 2 : 1;
        continue;
      }
      const raw = /r/i.test(open[1] ?? '');
      const format = /[ft]/i.test(open[1] ?? '');
      const q = open[2] ?? '';
      let text = '';
      let known = true;
      const inner: string[] = [];
      i += open[0].length;
      for (;;) {
        const d = s[i];
        if (d === undefined || (d === '\n' && q.length === 1)) throw new Unreadable('open quote');
        if (s.startsWith(q, i)) break;
        if (d === '\\') {
          const e = unescape(s.slice(i, i + 12));
          if (raw) text += s.slice(i, i + 2);
          else if (e) text += e.text;
          else known = false;
          i += raw ? 2 : (e?.length ?? 2);
        } else if (format && (d === '{' || d === '}')) {
          if (s[i + 1] === d) {
            text += d;
            i += 2;
            continue;
          }
          const end = balanced(s, i + 1, '}');
          inner.push(s.slice(i + 1, end));
          text += HOLE;
          i = end + 1;
        } else {
          text += d;
          i++;
        }
      }
      i += q.length;
      out += this.#keep(this.#fillPython(text, inner), known) + inner.map((code) => ` (${this.#maskPython(code)}) `).join('');
      // What stands in the braces runs too, but the string itself comes first for the readers below.
    }
    return out;
  }

  /** Names in the braces of an f-string are filled in when the string is read. */
  #fillPython(text: string, inner: readonly string[]): string {
    let n = 0;
    return text.replaceAll(HOLE, () => `${HOLE}${inner[n++] ?? ''}${HOLE}`);
  }

  #maskJs(s: string): string {
    let out = '';
    let i = 0;
    while (i < s.length) {
      const c = s[i] ?? '';
      const two = s.slice(i, i + 2);
      if (two === '//' || (i === 0 && two === '#!')) {
        while (i < s.length && s[i] !== '\n') i++;
      } else if (two === '/*') {
        const end = s.indexOf('*/', i + 2);
        if (end === -1) throw new Unreadable('open comment');
        out += s.slice(i, end).includes('\n') ? '\n' : ' ';
        i = end + 2;
      } else if (c === "'" || c === '"') {
        let text = '';
        let known = true;
        i++;
        while (s[i] !== c) {
          const d = s[i];
          if (d === undefined || d === '\n') throw new Unreadable('open quote');
          const e = d === '\\' ? unescape(s.slice(i, i + 12)) : { text: d, length: 1 };
          if (e) text += e.text;
          else known = false;
          i += e?.length ?? 2;
        }
        i++;
        out += this.#keep(text, known);
      } else if (c === '`') {
        let text = '';
        let known = true;
        const inner: string[] = [];
        i++;
        while (s[i] !== '`') {
          const d = s[i];
          if (d === undefined) throw new Unreadable('open quote');
          if (s.startsWith('${', i)) {
            const end = balanced(s, i + 2, '}');
            inner.push(s.slice(i + 2, end));
            text += HOLE;
            i = end + 1;
            continue;
          }
          const e = d === '\\' ? unescape(s.slice(i, i + 12)) : { text: d, length: 1 };
          if (e) text += e.text;
          else known = false;
          i += e?.length ?? 2;
        }
        i++;
        out += this.#keep(this.#fillPython(text, inner), known) + inner.map((code) => ` (${this.#maskJs(code)}) `).join('');
      } else if (c === '/') {
        const before = out.trimEnd();
        const last = before.at(-1) ?? '';
        const word = /[\w$]+$/.exec(before)?.[0] ?? '';
        const divides = (/[\w$\uE001\])]/.test(last) && !/^(return|typeof|case|in|of|do|else|void|delete|await|yield|throw|new)$/.test(word)) || (last === '>' && /<\s*$/.test(before.slice(0, -1)));
        const body = /^\/((?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\[\n])+)\/[a-z]*/.exec(s.slice(i, i + 2_000));
        if (divides || !body) {
          // After `)` or `}` a slash can open a pattern too, and a quote in it would hide what follows.
          if (body && /[)\]]/.test(last) && /['"`]/.test(body[1] ?? '')) throw new Unreadable('a pattern or a division');
          out += c;
          i++;
        } else {
          if (last === '}' && /['"`]/.test(body[1] ?? '')) throw new Unreadable('a pattern or a division');
          out += this.#keep('', false);
          i += body[0].length;
        }
      } else if (c === '\\') throw new Unreadable('an escaped name');
      else {
        out += c;
        i++;
      }
    }
    return out;
  }

  // -------------------------------------------------------------- what is loaded, under which name

  /** Gives every module and name back the one the rules know. */
  #pythonImports(): void {
    const watched = /^(os|shutil|subprocess|pathlib|io|sqlite3|asyncio|tempfile)$/;
    const renames = new Map<string, string>();
    this.#code = this.#code.replace(/(?<=(?:^|[;:])[ \t]*)import[ \t]+([^\n;]+)/gm, (_line, list: string) => {
      for (const item of list.split(',')) {
        const [, name = '', alias] = /^\s*([\w.]+)(?:\s+as\s+(\w+))?\s*$/.exec(item) ?? [];
        if (name === '') throw new Unreadable('an import');
        this.#loads.push(name);
        if (alias !== undefined && watched.test(name)) renames.set(alias, name);
      }
      return '';
    });
    this.#code = this.#code.replace(/\bfrom[ \t]+(\.*[\w.]*)[ \t]+import[ \t]*(\([^)]*\)|[^\n;]+)/g, (_line, module: string, list: string) => {
      const names = list.replace(/[()]/g, '').split(',');
      this.#loads.push(module);
      for (const item of names) {
        const [, name = '', alias] = /^\s*(\w+|\*)(?:\s+as\s+(\w+))?\s*$/.exec(item) ?? [];
        if (name === '' && item.trim() !== '') throw new Unreadable('an import');
        if (name === '*' && watched.test(module)) this.#hidden();
        if (watched.test(module) && /\w/.test(name)) renames.set(alias ?? name, `${module}.${name}`);
        else if (name !== '' && name !== '*') this.#loads.push(module.endsWith('.') ? `${module}${name}` : `${module}.${name}`);
      }
      return '';
    });
    for (const [alias, name] of renames) this.#code = this.#code.replace(new RegExp(`(?<![\\w.])${alias}\\b(?!\\s*=[^=])`, 'g'), name);
    this.#code = this.#code.replace(/\bpathlib\.(Path|PurePath|PosixPath|WindowsPath)\b/g, 'Path').replace(/\bio\.open\b/g, 'open');
    // A module or one of its calls that is handed on instead of used.
    if (/(?<![\w.])(os|shutil|subprocess)\b(?!\s*\.)/.test(this.#code)) this.#hidden();
    if (/\b(?:shutil\.(?:rmtree|move|copy\w*)|os\.(?:remove|unlink|rmdir|removedirs|system|popen|rename|replace)|subprocess\.(?:run|call|check_\w+|Popen))\b(?!\s*\()/.test(this.#code)) this.#hidden();
    if (/(?<![\w.])open\b(?!\s*\()|\.(unlink|rmdir|write_text|write_bytes)\b(?!\s*\()/.test(this.#code)) this.#hidden();
    if (/\.(rmtree|removedirs|system|popen|Popen|check_output)\s*\((?!\s*\))/.test(this.#code.replace(/\b(os|shutil|subprocess)\.\w+/g, ''))) this.#hidden();
    if (this.#loads.some((name) => PY_HIDING_MODULES.test(name))) this.#hidden();
    if (/\bgetattr\s*\(\s*(os|shutil|subprocess|sys|Path)\b/.test(this.#code)) this.#hidden();
  }

  #jsImports(): void {
    const runners = new Map<string, 'module' | 'call'>();
    /** Names of the whole file system module. */
    const drives = new Set(['fsloaded']);
    const renames = new Map<string, string>();
    const load = (names: string, module: string): void => {
      if (JS_HIDING_MODULES.test(module)) this.#hidden(`This code uses ${JSON.stringify(module.slice(0, 40))}, which can start or reach anything. Do it with a plain command.`);
      if (/^\.{1,2}(\/|$)|^\//.test(module)) this.#loads.push(module);
      const runs = JS_RUNNERS.test(module);
      const files = /^(node:)?fs(\/promises)?$|^(fs-extra|graceful-fs|rimraf|del)$/.test(module);
      const braces = /\{([^}]*)\}/.exec(names)?.[1];
      for (const part of braces?.split(',') ?? []) {
        const [, name = '', alias = name] = /^\s*(?:type\s+)?([\w$]+)(?:\s*(?:as|:)\s*([\w$]+))?\s*$/.exec(part) ?? [];
        if (name === '') {
          if (part.trim() !== '') throw new Unreadable('an import');
          continue;
        }
        if (runs) runners.set(alias, 'call');
        if (files && alias !== name) renames.set(alias, name);
      }
      const whole = /(?:\*\s+as\s+)?([\w$]+)/.exec(names.replace(/\{[^}]*\}/, '').replace(/\btype\b/, ''))?.[1];
      if (whole !== undefined && /^(node:)?fs(\/promises)?$|^(fs-extra|graceful-fs)$/.test(module)) drives.add(whole);
      if (whole !== undefined && runs) runners.set(whole, /child_process/.test(module) ? 'module' : 'call');
      if (whole !== undefined && files && module !== whole && /^(rimraf|del)$/.test(module)) renames.set(whole, 'rimraf');
      if (braces === undefined && whole === undefined && runs) this.#hidden();
    };
    const text = (id: string): string => {
      const s = this.#strings[Number(id)];
      if (!s?.known || s.text.includes(HOLE)) throw new Unreadable('a computed import');
      return s.text;
    };
    let code = this.#code.replace(/\b(?:import|export)\s+([\w$*\s{},:]+?)\s+from\s*\uE001(\d+)\uE001/g, (_m, names: string, id: string) => {
      load(names, text(id));
      return '';
    });
    code = code.replace(/\bimport\s*\uE001(\d+)\uE001/g, (_m, id: string) => {
      load('', text(id));
      return '';
    });
    code = code.replace(/\b(?:const|let|var)\s+([\w$]+|\{[^}]*\})\s*=\s*(?:await\s+)?(?:require|import)\s*\(\s*\uE001(\d+)\uE001\s*\)(?=\s*(?:[;\n]|$))/g, (_m, names: string, id: string) => {
      load(names, text(id));
      return '';
    });
    code = code.replace(/\b(?:require(?:\.resolve)?|import)\s*\(\s*\uE001(\d+)\uE001\s*\)/g, (_m, id: string) => {
      const module = text(id);
      if (!JS_RUNNERS.test(module)) load('loaded', module);
      if (JS_RUNNERS.test(module)) {
        runners.set('cploaded', /child_process/.test(module) ? 'module' : 'call');
        return ' cploaded';
      }
      return /^(node:)?fs|^(fs-extra|graceful-fs)$/.test(module) ? ' fsloaded' : ' loaded';
    });
    // Under another name, or handed on.
    if (/(?<![\w$.])require\b(?!\s*[.(])/.test(code.replace(/\btypeof\s+require\b/g, ''))) this.#hidden();
    if (/\b(require|import)\s*\((?!\s*\))/.test(code.replace(/\bimport\.meta/g, ''))) throw new Unreadable('a computed import');
    for (const [alias, name] of renames) code = code.replace(new RegExp(`(?<![\\w$.])${alias.replace(/\$/g, '\\$')}(?![\\w$])`, 'g'), name);
    this.#code = code;
    for (const [name, kind] of runners) {
      const id = name.replace(/\$/g, '\\$');
      const uses = [...code.matchAll(new RegExp(`(?<![\\w$.])${id}(?![\\w$])(\\s*\\.\\s*\\w+)?(\\s*\\()?`, 'g'))];
      for (const use of uses) {
        // Handed on, not called: what it runs is not in the text.
        if (use[2] === undefined || (kind === 'module' && use[1] === undefined)) this.#hidden();
        else this.#call('run', use[0], use.index + use[0].length, false);
      }
    }
    drives.delete('loaded');
    for (const name of drives) if (new RegExp(`(?<![\\w$.])${name.replace(/\$/g, '\\$')}(?![\\w$])(?!\\s*\\.)`).test(code)) this.#hidden();
    if ([...code.matchAll(/([\w$]+)(?=\s*[,)\]=;}.]|\s*$)/gm)].some((m) => JS_NAMES.test(m[1] ?? '') && !/^(process|constructor|exec|fork|require)$/.test(m[1] ?? ''))) this.#hidden();
    if ([...code.matchAll(/\[\s*\uE001(\d+)\uE001\s*\]/g)].some((m) => JS_NAMES.test(this.#strings[Number(m[1])]?.text ?? ''))) this.#hidden();
    // `x[name](…)` and `x['a' + 'b']`, where a file or a program can be reached at all.
    if ((drives.size > 1 || runners.size > 0 || code.includes('fsloaded')) && /[\w$)\]]\s*\[(?:[^\]\uE001]+\]\s*\(|[^\]]*\uE001[^\]]*\+)/.test(code)) this.#hidden();
  }

  // -------------------------------------------------------------- calls

  #call(then: Rule['then'], name: string, from: number, moves: boolean): void {
    const { args, named } = this.#args(from);
    const path = (text: string | undefined): Arg => {
      const value = text === undefined ? null : this.#value(text);
      return value === null || (moves && !/^([/\\~]|[A-Za-z]:)/.test(value.text)) ? UNKNOWN : value;
    };
    const first = path(args[0] ?? named.get('path') ?? named.get('dst') ?? named.get('src'));
    switch (then) {
      case 'delete':
        // `rm()` of a page element, `remove()` of a list.
        if (args.length > 0) this.#acts.push({ act: 'delete', paths: this.#list(args[0]) ?? [first] });
        return;
      case 'bin':
        this.#acts.push({ act: 'delete', paths: this.#list(args[0]) ?? [first], bin: true });
        return;
      case 'write':
        if (args.length > 0 && first.text !== ':memory:') this.#acts.push({ act: 'write', paths: [first] });
        return;
      case 'move':
        this.#acts.push({ act: 'write', paths: [first], how: 'away' }, { act: 'write', paths: [path(args[1])] });
        return;
      case 'copy':
      case 'link':
        if (then === 'link') this.#acts.push({ act: 'link', paths: [path(args[1])] });
        this.#acts.push({ act: 'read', paths: [first] }, { act: 'write', paths: [path(args[1])] });
        return;
      case 'open': {
        const mode = this.#value(args[1] ?? named.get('mode') ?? '\uE001-1\uE001');
        const writes = (args[1] ?? named.get('mode')) !== undefined && (mode === null || !/^[rbtU]+$/.test(mode.text));
        if (writes) this.#acts.push({ act: 'write', paths: [first] });
        else if (first.known) this.#acts.push({ act: 'read', paths: [first] });
        return;
      }
      case 'data': {
        const text = this.#value(args[0] ?? '');
        if (text?.known === true && sqlActs(text.text).some((a) => a.act === 'is' && a.kind === 'data')) this.#acts.push(is('data'));
        return;
      }
      case 'run':
        this.#acts.push(...(moves ? [unread('This changes the folder and then starts something. Start it with a plain command, in its folder.')] : this.#starts(name, args, named)));
    }
  }

  #starts(name: string, args: readonly string[], named: ReadonlyMap<string, string>): Act[] {
    const options = this.#py ? [...named.keys()].filter((k) => /^(cwd|executable|env|preexec_fn)$/.test(k)) : [];
    const js = this.#py ? undefined : args.find((a, i) => i > 0 && a.trim().startsWith('{'));
    if (options.length > 0 || (js !== undefined && /\b(cwd|env|shell|argv0)\b/.test(js))) return [unread('Start this with a plain command, in its folder.')];
    const program = args[0] === undefined ? null : this.#value(args[0]);
    const list = this.#list(args[0]);
    if (list && this.#py) return [list.every((a) => a.known) || list[0]?.known ? { act: 'argv', args: list } : unread()];
    if (program === null) return [unread()];
    // spawn and execFile take the words on their own; exec takes a line.
    const more = this.#py ? undefined : args[1];
    if (/\b(spawn|spawnSync|execFile|execFileSync|fork|execa|execaSync|crossSpawn)\b/.test(name) || (more !== undefined && more.trim().startsWith('['))) {
      const rest = more === undefined || more.trim().startsWith('{') ? [] : this.#list(more);
      if (!rest) return [unread()];
      return [/\bfork\b/.test(name) ? { act: 'file', path: program, lang: 'js' } : { act: 'argv', args: [program, ...rest] }];
    }
    return [{ act: 'text', text: program, shell: this.#at.shell === 'posix' ? 'posix' : 'cmd' }];
  }

  /** `Path(x).unlink()`, `p.write_text(...)`. */
  #pathMethods(): void {
    for (const m of this.#code.matchAll(/\.(unlink|rmdir|write_text|write_bytes|touch|mkdir|rename|replace|symlink_to|hardlink_to|chmod|open|read_text|read_bytes)\s*\(/g)) {
      const method = m[1] ?? '';
      const before = receiver(this.#code, m.index);
      const { args, named } = this.#args(m.index + m[0].length);
      const target = this.#value(before) ?? UNKNOWN;
      if (/^(os|shutil|Image|webbrowser|zipfile|tarfile|gzip|wave)$/.test(before)) continue;
      if (method === 'replace' && args.length !== 1) continue;
      if (method === 'unlink' || method === 'rmdir') this.#acts.push({ act: 'delete', paths: [target] });
      else if (method.startsWith('read_') || method === 'open') {
        const mode = args[0] === undefined ? (named.has('mode') ? null : arg('r')) : this.#value(args[0]);
        if (method === 'open' && (mode === null || !/^[rbt]+$/.test(mode.text))) this.#acts.push({ act: 'write', paths: [target] });
        else if (target.known) this.#acts.push({ act: 'read', paths: [target] });
      } else if (method === 'rename' || method === 'replace') this.#acts.push({ act: 'write', paths: [target], how: 'away' }, { act: 'write', paths: [this.#value(args[0] ?? '') ?? UNKNOWN] });
      else this.#acts.push({ act: 'write', paths: [target] }, ...(method === 'symlink_to' ? [{ act: 'link' as const, paths: [target] }] : []));
    }
  }

  /** Code that sends something and opens files: each file counts as sent. */
  #uploads(): void {
    const code = this.#code;
    const loads = this.#loads.join(' ');
    const sends = this.#py ? PY_SENDS.test(loads) : JS_SENDS.test(code);
    if (!sends) return;
    if (this.#py && /\.(delete)\s*\(\s*\uE001/.test(code) && /\b(requests|httpx)\b/.test(loads)) this.#acts.push(is('data', 'This deletes something on a web service.'));
    if (!this.#py && /\bmethod\s*:\s*\uE001(\d+)\uE001/.test(code) && [...code.matchAll(/\bmethod\s*:\s*\uE001(\d+)\uE001/g)].some((m) => /^delete$/i.test(this.#strings[Number(m[1])]?.text ?? ''))) this.#acts.push(is('data', 'This deletes something on a web service.'));
    const puts = this.#py ? /\.(post|put|patch|request|urlopen|upload\w*|put_object|send\w*)\s*\(|\bdata\s*=|\bfiles\s*=/.test(code) : /\bbody\s*[:,}]|\.(post|put|patch|write|send|append)\s*\(|\bnet\.|\bdgram\b/.test(code);
    if (!puts) return;
    const files: Arg[] = [];
    const opens = this.#py ? /(?<![\w.])open\s*\(|\.upload_file(?:obj)?\s*\(/g : JS_READS;
    for (const m of code.matchAll(opens)) files.push(this.#value(this.#args(m.index + m[0].length).args[0] ?? '') ?? UNKNOWN);
    if (this.#py) for (const m of code.matchAll(/\.(read_text|read_bytes)\s*\(/g)) files.push(this.#value(receiver(code, m.index)) ?? UNKNOWN);
    this.#acts.push({ act: 'send', files, text: [], piped: false });
  }

  /** Every string that is the path of a key or password file, however it is used. */
  #literals(): void {
    const kept = new Set([...this.#code.matchAll(/\uE001(\d+)\uE001/g)].filter((m) => LOADS_ENV.test(this.#code.slice(Math.max(0, m.index - 40), m.index).replace(/\{\s*path\s*:\s*$/, ''))).map((m) => Number(m[1])));
    const paths = this.#strings.flatMap((s, i) => (kept.has(i) || s.text.length > 1_000 || !/^[^\s]*[./~][^\s]*$/.test(s.text) || /^[a-z][\w+.-]*:\/\//i.test(s.text) ? [] : [arg(s.text.split(HOLE).map((part, k) => (k % 2 === 0 ? part : 'x')).join(''))]));
    if (paths.length > 0) this.#acts.push({ act: 'names', paths });
    if (!this.#py) for (const m of this.#code.matchAll(JS_READS)) {
      const read = this.#value(this.#args(m.index + m[0].length).args[0] ?? '');
      if (read?.known) this.#acts.push({ act: 'read', paths: [read] });
    }
  }

  // -------------------------------------------------------------- values

  /** The arguments of the call whose bracket is just before `from`. */
  #args(from: number): { args: string[]; named: Map<string, string> } {
    const text = this.#code.slice(from, balanced(this.#code, from, ')'));
    const args: string[] = [];
    const named = new Map<string, string>();
    for (const part of splitTop(text, ',')) {
      const name = this.#py ? /^\s*(\w+)\s*=(?!=)/.exec(part) : null;
      if (name) named.set(name[1] ?? '', part.slice(name[0].length));
      else if (part.trim() !== '') args.push(part);
    }
    return { args, named };
  }

  /** The values of `[a, b]`, or null when it is no such list. */
  #list(text: string | undefined): Arg[] | null {
    let t = text?.trim() ?? '';
    // A list can grow after it was made: only one that is used here and nowhere else.
    if (/^\w+$/.test(t) && [...this.#code.matchAll(new RegExp(`(?<!\\w)${t}(?!\\w)`, 'g'))].length === 2) t = this.#definition(t)?.trim() ?? t;
    if (!/^[[(].*[\])]$/s.test(t)) return null;
    return splitTop(t.slice(1, -1), ',').filter((p) => p.trim() !== '').map((p) => (/^\s*(\*|\.\.\.)/.test(p) ? UNKNOWN : (this.#value(p) ?? UNKNOWN)));
  }

  /** What an expression is worth when the text says so; null when only the running program knows. */
  #value(source: string, depth = 0): Arg | null {
    const text = source.trim().replace(/^await\s+/, '');
    if (depth > 12 || text === '') return null;
    const home = arg(this.#at.home);
    const script = this.#at.script;
    if (/^\((.*)\)$/s.test(text) && balanced(text, 1, ')') === text.length - 1) return this.#value(text.slice(1, -1), depth + 1);
    if (/^(\uE001\d+\uE001\s*(\([^()]*\)\s*)*)+$/.test(text)) return this.#string(text, depth);
    const plus = splitTop(text, '+');
    if (plus.length > 1) return this.#join(plus, '', depth);
    const slash = splitTop(text, '/');
    if (slash.length > 1) return this.#join(slash, '/', depth);
    if (/^(Path\.home\(\)|(os\.)?homedir\(\)|(process\.)?env\.HOME|(process\.)?env\.USERPROFILE)$/.test(text)) return home;
    if (/^(Path\.cwd\(\)|os\.getcwd\(\)|process\.cwd\(\)|Path\(\))$/.test(text)) return arg('.');
    if (/^(tempfile\.(gettempdir|mkdtemp|mktemp)\([^()]*\)|(os\.)?tmpdir\(\))$/.test(text)) return arg(/gettempdir|tmpdir/.test(text) ? this.#at.temp : `${this.#at.temp}/x`);
    if (script) {
      if (/^(__file__|__filename|(fileURLToPath\()?import\.meta\.(url|filename)\)?)$/.test(text)) return arg(script.path);
      if (/^(__dirname|import\.meta\.(dirname|dir))$/.test(text)) return arg(script.folder);
      if (/^sys\.argv\[0\]$/.test(text)) return arg(script.path);
    }
    const parent = /^(.*)\.parent$/s.exec(text);
    if (parent) return dirOf(this.#value(parent[1] ?? '', depth + 1));
    const env = /^os\.(?:environ\s*\[|environ\.get\(|getenv\()\s*(\uE001\d+\uE001)\s*[\])]$/.exec(text);
    if (env) return /^(HOME|USERPROFILE)$/.test(this.#string(env[1] ?? '', depth)?.text ?? '') ? home : null;
    const call = /^([\w.$]+)\s*\((.*)\)$/s.exec(text);
    if (call && balanced(text, text.indexOf('(') + 1, ')') === text.length - 1) return this.#valueOfCall(call[1] ?? '', call[2] ?? '', depth);
    const method = /^(.*)\.(joinpath|with_name|resolve|absolute|expanduser|as_posix|toString)\((.*)\)$/s.exec(text);
    if (method) {
      const base = this.#value(method[1] ?? '', depth + 1);
      if (base === null) return null;
      if (method[2] === 'joinpath') return this.#join([method[1] ?? '', ...splitTop(method[3] ?? '', ',')], '/', depth);
      if (method[2] === 'expanduser') return arg(base.text.replace(/^~(?=\/|$)/, this.#at.home));
      return method[2] === 'with_name' ? null : base;
    }
    if (/^[A-Za-z_$][\w$]*$/.test(text)) {
      const known = this.#names.get(text);
      if (known !== undefined) return known;
      this.#names.set(text, null);
      const definition = this.#definition(text);
      const value = definition === null ? null : this.#value(definition, depth + 1);
      this.#names.set(text, value);
      return value;
    }
    return /^\d+$/.test(text) ? arg(text) : null;
  }

  #valueOfCall(name: string, inner: string, depth: number): Arg | null {
    const args = splitTop(inner, ',').filter((p) => p.trim() !== '');
    if (/^(Path|os\.path\.join|(path|posix)?\.?(join|resolve))$/.test(name)) return args.length > 0 ? this.#join(args, '/', depth) : arg('.');
    if (/^(str|String|os\.fspath|os\.path\.(abspath|realpath|normpath)|path\.normalize|fileURLToPath)$/.test(name) && args.length === 1) return this.#value(args[0] ?? '', depth + 1);
    if (/^(os\.path\.dirname|(path\.)?dirname)$/.test(name)) return dirOf(this.#value(args[0] ?? '', depth + 1));
    if (name === 'os.path.expanduser') {
      const value = this.#value(args[0] ?? '', depth + 1);
      return value && arg(value.text.replace(/^~(?=\/|$)/, this.#at.home));
    }
    return null;
  }

  /** `join('a', '/b')` is `/b`: a later whole path starts again. */
  #join(parts: readonly string[], by: '' | '/', depth: number): Arg | null {
    let text = '';
    for (const [i, part] of parts.entries()) {
      const value = this.#value(part, depth + 1);
      if (value === null) return null;
      text = i === 0 || (by === '/' && /^([/\\~]|[A-Za-z]:)/.test(value.text)) ? value.text : `${text}${by}${value.text}`;
    }
    return arg(text);
  }

  #string(text: string, depth: number): Arg | null {
    let out = '';
    // The code of the braces follows its string in brackets; it is no string of its own.
    for (const m of text.replace(/\([^()]*\)/g, '').matchAll(/\uE001(-?\d+)\uE001/g)) {
      const s = this.#strings[Number(m[1])];
      if (!s?.known) return null;
      const parts = s.text.split(HOLE);
      for (const [i, part] of parts.entries()) {
        if (i % 2 === 0) out += part;
        else {
          // What stands in the braces of an f-string or a template.
          const value = /^[\w$.]+$/.test(part.trim()) ? this.#value(part, depth + 1) : null;
          if (value === null) return null;
          out += value.text;
        }
      }
    }
    return arg(/^~(?=[/\\]|$)/.test(out) ? out.replace('~', this.#at.home) : out);
  }

  /** The one value a name is ever given, or null. */
  #definition(name: string): string | null {
    const id = name.replace(/\$/g, '\\$');
    const code = this.#code;
    const gives = [...code.matchAll(new RegExp(`(?<![\\w$.])${id}\\s*(?::\\s*[\\w$.[\\]| ]+?)?\\s*([-+*/%|&^]|\\*\\*|//|\\?\\?|\\|\\|)?=(?![=>])`, 'g'))];
    const give = gives[0];
    if (gives.length !== 1 || !give || give[1] !== undefined) return null;
    const bound = new RegExp(
      `\\b(?:for|as|global|nonlocal|del)\\s+(?:const\\s+|let\\s+|var\\s+)?[(\\[{]?[^\\n=:;]*(?<![\\w$.])${id}(?![\\w$])|\\bdef\\s+\\w+\\s*\\([^)]*(?<![\\w$.])${id}(?![\\w$])|\\bfunction\\s*\\w*\\s*\\([^)]*(?<![\\w$.])${id}(?![\\w$])|\\blambda\\s[^:]*(?<![\\w$.])${id}(?![\\w$])|(?<![\\w$.])${id}\\s*=>|\\([^()]*(?<![\\w$.])${id}(?![\\w$])[^()]*\\)\\s*(?::[^=\\n]*)?(?:=>|\\{)|(?<![\\w$.])${id}\\s*(?::=|\\+\\+|--)|[{[][^{}[\\]]*(?<![\\w$.])${id}(?![\\w$])[^{}[\\]]*[}\\]]\\s*=(?![=>])|(?<![\\w$.])${id}\\s*,[^\\n;()]*=(?!=)|,\\s*${id}\\s*=(?!=)`,
    );
    const rest = `${code.slice(0, give.index)}${code.slice(give.index + give[0].length)}`;
    if (bound.test(rest)) return null;
    // `x = y = ...`, `f(x=...)`: the head of the statement has to be the name.
    const head = code.slice(code.lastIndexOf('\n', give.index) + 1, give.index).split(';').at(-1) ?? '';
    if (!/^\s*(?:export\s+)?(?:const\s+|let\s+|var\s+)?$/.test(head)) return null;
    const start = give.index + give[0].length;
    let end = start;
    let depth = 0;
    while (end < code.length) {
      const c = code[end] ?? '';
      // JavaScript goes on when the next line starts with an operator.
      if (depth === 0 && c === '\n' && !this.#py && /^\s*[-+*/%.?&|,([=<>]/.test(code.slice(end))) return null;
      if (/[([{]/.test(c)) depth++;
      else if (/[)\]}]/.test(c)) depth--;
      if (depth < 0 || (depth === 0 && (c === '\n' || c === ';'))) break;
      end++;
    }
    return code.slice(start, end);
  }
}

const UNKNOWN: Arg = { text: HOLE, known: false, glob: false };

const dirOf = (path: Arg | null): Arg | null => (path === null ? null : arg(path.text.replace(/[/\\]+[^/\\]*$/, '') || (/^[/\\]/.test(path.text) ? '/' : '.')));

/** One escape at the start of `s`; null when it is not followed. */
function unescape(s: string): { text: string; length: number } | null {
  const code = /^\\(?:x([0-9a-fA-F]{2})|u([0-9a-fA-F]{4})|u\{([0-9a-fA-F]{1,6})\}|U([0-9a-fA-F]{8})|([0-7]{1,3}))/.exec(s);
  if (code) {
    const n = code[5] !== undefined ? parseInt(code[5], 8) : parseInt(code[1] ?? code[2] ?? code[3] ?? code[4] ?? '', 16);
    return n > 0 && n <= 0x10ffff ? { text: String.fromCodePoint(n), length: code[0].length } : null;
  }
  const e = s[1] ?? '';
  if (e === 'N' || e === 'x' || e === 'u' || e === 'U' || e === '') return null;
  const simple: Record<string, string> = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', a: '\x07', '\n': '' };
  return { text: simple[e] ?? (/[\\'"`/$]/.test(e) ? e : `\\${e}`), length: 2 };
}

/** The place of the bracket that closes the one before `from`; strings may still be in the text. */
function balanced(s: string, from: number, close: ')' | '}'): number {
  const stack = [close as string];
  for (let i = from; i < s.length; i++) {
    const c = s[i] ?? '';
    if (/['"`]/.test(c)) {
      const end = s.indexOf(c, i + 1);
      if (end === -1 || s.slice(i, end).includes('\\')) throw new Unreadable('a quote inside a quote');
      i = end;
    } else if (/[([{]/.test(c)) stack.push(c === '(' ? ')' : c === '[' ? ']' : '}');
    else if (/[)\]}]/.test(c)) {
      if (stack.pop() !== c) throw new Unreadable('brackets do not match');
      if (stack.length === 0) return i;
    }
  }
  throw new Unreadable('open bracket');
}

/** Splits at `by` where no bracket is open. */
function splitTop(s: string, by: ',' | '+' | '/'): string[] {
  const out: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i] ?? '';
    if (/[([{]/.test(c)) depth++;
    else if (/[)\]}]/.test(c)) depth--;
    else if (depth === 0 && c === by) {
      out.push(s.slice(from, i));
      from = i + 1;
    }
  }
  return [...out, s.slice(from)];
}

/** The expression that ends just before `at`: names, dots and whole brackets. */
function receiver(s: string, at: number): string {
  let i = at - 1;
  let depth = 0;
  while (i >= 0) {
    const c = s[i] ?? '';
    if (/[)\]}]/.test(c)) depth++;
    else if (/[([{]/.test(c)) {
      if (depth === 0) break;
      depth--;
    } else if (depth === 0 && !/[\w$.\uE001]/.test(c)) break;
    i--;
  }
  return s.slice(i + 1, at);
}

// ---------------------------------------------------------------- PowerShell expressions

const PS_TYPES = /^(system\.)?(math|datetime|datetimeoffset|timespan|guid|string|char|byte|int|int16|int32|int64|uint32|uint64|long|double|decimal|single|float|bool|boolean|version|uri|console|io\.path|text\.encoding|text\.regularexpressions\.regex|regex|environment|net\.webutility|web\.httputility|array|globalization\.cultureinfo|stringcomparison|consolecolor|collections\.\S+|runtime\.interopservices\.runtimeinformation)$/;
const PS_METHODS = /^(tostring|trim|trimstart|trimend|split|replace|substring|startswith|endswith|contains|indexof|lastindexof|toupper|tolower|padleft|padright|add|addrange|adddays|addhours|addminutes|addseconds|addmonths|addyears|format|join|equals|compareto|containskey|insert|round|floor|ceiling|max|min|abs|parse|tryparse|isnullorempty|isnullorwhitespace|newguid|getfilename|getfilenamewithoutextension|getextension|getdirectoryname|combine|getfolderpath|getenvironmentvariable|writeline|write|count|getenumerator|toarray|ismatch|match|matches|exists|readalltext|readalllines|gettemppath)$/;

/** What a PowerShell expression does: arithmetic and text go, .NET calls that delete or write are read, others are not. */
export function psExpression(source: string): Act[] {
  const acts: Act[] = [];
  const code = source.replace(/'(?:[^']|'')*'/g, "''").replace(/"(?:[^"`]|`[\s\S]|"")*"/g, '""');
  // `&` starts a job, and what stands after it is a command of its own.
  if (code.includes('&')) return [unread()];
  if (/psdefaultparametervalues|\$executioncontext|\$host\.ui\.prompt|\$ps(cmdlet|session\w*)/i.test(code)) return [unread()];
  for (const m of code.matchAll(/\[([\w.]+)(?:\[[\w.,\s]*\])*\]\s*::\s*(\$?\w+)/g)) {
    const type = (m[1] ?? '').toLowerCase();
    if (/^(system\.)?io\.(file|directory)$/.test(type)) acts.push(...fileCall(source, (m[2] ?? '').toLowerCase()));
    else if (type.replace('system.', '') === 'environment' && /^setenvironmentvariable$/i.test(m[2] ?? '')) acts.push(environment(source));
    else if (!PS_TYPES.test(type) || /^(exit|failfast|frombase64string)$/i.test(m[2] ?? '')) return [unread()];
  }
  if (/::/.test(code.replace(/\[([\w.]+)(?:\[[\w.,\s]*\])*\]\s*::/g, ''))) return [unread()];
  if (/\[(system\.management\.automation\.)?(scriptblock|powershell|wmi\w*|adsi\w*|ref)\]/i.test(code)) return [unread()];
  for (const m of code.matchAll(/(?<!::\s*\w*)\.\s*(\$?\w+|['"({])\s*(\()?/g)) {
    const name = (m[1] ?? '').toLowerCase();
    if (/^['"({$]/.test(name) || (m[2] !== undefined && !PS_METHODS.test(name))) return [unread()];
  }
  return acts.length > 0 ? acts : [is('plain')];
}

/** `[Environment]::SetEnvironmentVariable('A', 'b', 'User')` lasts; without the last word it is a variable of this shell. */
function environment(source: string): Act {
  const [, name, scope] = /::\s*SetEnvironmentVariable\(\s*['"](\w+)['"]\s*,[^,()]*,\s*['"](\w+)['"]\s*\)\s*$/i.exec(source) ?? [];
  if (name === undefined || (changesWhatRuns(name) && !/^path$/i.test(name))) return unread(ENV_NOTE);
  return /^user$/i.test(scope ?? '') ? userVariables : /^machine$/i.test(scope ?? '') ? is('admin') : unread();
}

/** `[IO.File]::Delete('x')`: only with the path written out. */
function fileCall(source: string, member: string): Act[] {
  const call = new RegExp(`::\\s*${member}\\s*\\(([^()]*)\\)`, 'i').exec(source)?.[1];
  if (/^(exists|readall\w*|readlines|getfiles|getdirectories|enumerate\w+|get\w*time\w*)$/.test(member)) {
    const read = /^\s*'([^']*)'|^\s*"([^"$`]*)"/.exec(call ?? '');
    return [read ? { act: 'read', paths: [arg(read[1] ?? read[2] ?? '')] } : unread()];
  }
  const paths = (call ?? '').split(',').map((p) => /^\s*(?:'([^']*)'|"([^"$`]*)")\s*$/.exec(p)).map((p) => (p ? arg(p[1] ?? p[2] ?? '') : UNKNOWN));
  if (member === 'delete') return [{ act: 'delete', paths: paths.slice(0, 1) }];
  if (/^(writeall\w*|appendall\w*|create|createdirectory|createtext|openwrite)$/.test(member)) return [{ act: 'write', paths: paths.slice(0, 1) }];
  if (/^(move|copy|replace)$/.test(member)) return [{ act: 'write', paths: paths.slice(0, 1), how: 'away' }, { act: 'write', paths: paths.slice(1, 2) }];
  return [unread()];
}
