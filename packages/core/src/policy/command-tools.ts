import { HOLE, arg, type Arg } from './command-parse.js';
import { inner, showsCertificate } from './command-classes.js';
import {
  Options,
  couldBeOption,
  define,
  filesOf,
  floor,
  from,
  go,
  is,
  isProgram,
  joined,
  known,
  lower,
  plainArgs,
  programActs,
  unread,
  words,
  type Act,
  type Call,
  type Handler,
  type Lang,
} from './command-table.js';

/**
 * Shells and languages, the tools of a project and its package managers (God mode).
 *
 * What a tool of a project does with the project is its work, so a tool that is listed goes with
 * the options that are listed. An option that is not listed, a package nobody here knows, and the
 * project's own code started through a build tool cost a copy of the job folder first. An option
 * that starts another program, or hands over a file or a line that nobody has read, sends the step
 * back.
 */

// ---------------------------------------------------------------- shells and languages

define('sh bash zsh dash ash ksh', ({ args }) => {
  let command = false;
  let i = 0;
  for (; i < args.length; i++) {
    const a = args[i];
    if (a === undefined || couldBeOption(a)) return [unread()];
    if (/^--?$/.test(a.text)) {
      i++;
      break;
    }
    if (!/^[-+]/.test(a.text)) break;
    if (a.text.startsWith('--')) {
      if (!/^--(login|noprofile|norc|posix|verbose|version|help|noediting)$/.test(a.text)) return [unread()];
      continue;
    }
    if (!/^[-+][a-zA-Z]+$/.test(a.text)) return [unread()];
    if (a.text.includes('c')) command = true;
    if (a.text.includes('s') && !command) return [{ act: 'input', lang: 'posix' }];
    if (/[oO]$/.test(a.text)) i++;
  }
  const next = args[i];
  if (command) return [next ? { act: 'text', text: next, shell: 'posix' } : unread()];
  return [next ? { act: 'file', path: next, lang: 'posix' } : { act: 'input', lang: 'posix' }];
});
define('cmd', ({ args }) => {
  // Git Bash writes `/c` as `//c`.
  const at = args.findIndex((a) => /^\/{1,2}[ckr]/i.test(a.text));
  const run = args[at];
  if (run === undefined) return [args.length === 0 ? { act: 'input', lang: 'cmd' } : unread()];
  if (!args.slice(0, at).every((a) => /^\/{1,2}[sqdaeufvt](:\w+)?$/i.test(a.text))) return [unread()];
  const glued = from(run, /^\/{1,2}./.exec(run.text)?.[0].length ?? 0);
  const rest = args.slice(at + 1);
  // One word is the whole line; more than one were quoted by the shell outside.
  const parts = rest.length > 1 ? rest.map((a) => (/\s/.test(a.text) && !a.text.includes('"') ? { ...a, text: `"${a.text}"` } : a)) : rest;
  const text = joined(glued.text === '' ? parts : [glued, ...parts]);
  return [text.text === '' ? unread() : { act: 'text', text, shell: 'cmd' }];
});
define('powershell pwsh', ({ name, args }) => {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === undefined || couldBeOption(a)) return [unread()];
    // Without -Command the shell reads its input.
    if (a.text === '-') return [{ act: 'input', lang: 'powershell' }];
    const option = /^[-/\u2013\u2014\u2015]+([A-Za-z]+)$/.exec(a.text)?.[1]?.toLowerCase();
    const rest = args.slice(i + 1);
    if (option === undefined) {
      const file = a.text.toLowerCase().endsWith('.ps1') || name === 'pwsh';
      return [file ? { act: 'file', path: a, lang: 'powershell' } : { act: 'text', text: joined(args.slice(i)), shell: 'powershell' }];
    }
    /** An option may be cut short, down to `least` letters. */
    const full = (word: string, least = 1): boolean => option.length >= least && word.startsWith(option);
    if (full('command')) return [rest.length === 0 || rest[0]?.text === '-' ? { act: 'input', lang: 'powershell' } : { act: 'text', text: joined(rest), shell: 'powershell' }];
    if (full('encodedcommand') || option === 'ec') {
      const text = rest[0]?.known === true ? decodeBase64(rest[0].text, 'utf16le') : null;
      return [text === null ? unread() : { act: 'text', text: arg(text), shell: 'powershell' }];
    }
    if (full('file')) return [rest[0]?.text === '-' ? { act: 'input', lang: 'powershell' } : rest[0] ? { act: 'file', path: rest[0], lang: 'powershell' } : unread()];
    if (/^(help|version)$/.test(option)) return [rest.length === 0 ? go : unread()];
    if (full('executionpolicy', 2) || option === 'ep' || full('windowstyle') || full('outputformat') || full('inputformat', 2)) i++;
    else if (!full('noprofile', 3) && !full('nologo', 3) && !full('noninteractive', 4) && !/^(noexit|sta|mta)$/.test(option)) return [unread()];
  }
  return [{ act: 'input', lang: 'powershell' }];
});

/** The text a base64 string stands for, or null when it stands for none. */
export function decodeBase64(text: string, encoding: 'utf8' | 'utf16le'): string | null {
  const clean = text.replace(/\s/g, '');
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(clean)) return null;
  const out = Buffer.from(clean, 'base64').toString(encoding);
  return out.includes('\u0000') || out.includes('\ufffd') ? null : out;
}

/** A language's own options: those with code, those that take a value, and those that are harmless alone. */
const language =
  (lang: Lang, code: string, valued: string, flags: RegExp): Handler =>
  ({ args }) => {
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      const next = args[i + 1];
      if (a === undefined || couldBeOption(a)) return [unread()];
      if (a.text === '-') return [{ act: 'input', lang }];
      if (a.text === '--') return [next ? { act: 'file', path: next, lang } : unread()];
      if (!a.text.startsWith('-')) return [{ act: 'file', path: a, lang }];
      const name = a.text.replace(/^--?/, '').split('=')[0] ?? '';
      const eq = a.text.indexOf('=');
      if (words(code).has(name)) {
        const text = eq === -1 ? next : from(a, eq + 1);
        return [text ? { act: 'code', text, lang } : unread()];
      }
      if (words(valued).has(name)) i += eq === -1 ? 1 : 0;
      else if (!flags.test(a.text)) return [unread()];
      else if (/^-(-version|-help|V|v|h)$/.test(a.text) && args.length === 1) return [go];
    }
    return [{ act: 'input', lang }];
  };
const python = language('python', 'c', 'W X', /^-([bBdEiIOPqsSuvVxh]+|-version|-help)$/);
const RUNS_PYTHON = /^(pdb|cProfile|profile|trace|timeit|runpy|doctest)$/;
define('python python2 python3 py pypy pypy3', (call) => {
  const args = call.name === 'py' && /^-[23]/.test(call.args[0]?.text ?? '') ? call.args.slice(1) : call.args;
  const at = args.findIndex((a) => !/^-[bBdEiIOPqsSuvx]+$/.test(a.text));
  const first = args[at];
  // `-cCODE` in one word.
  if (first && /^-c./s.test(first.text)) return [{ act: 'code', text: from(first, 2), lang: 'python' }];
  if (first?.text !== '-m') return python({ ...call, args });
  const module = args[at + 1];
  const rest = args.slice(at + 2);
  if (!module?.known) return [unread()];
  const name = module.text;
  if (/^(json\.tool|compileall|py_compile|tabnanny|calendar|sysconfig|platform|site)$/.test(name)) return [{ act: 'read', paths: plainArgs(rest).slice(0, 1) }, { act: 'write', paths: name === 'json.tool' ? plainArgs(rest).slice(1) : [] }];
  if (/^(venv|virtualenv)$/.test(name)) return known('--system-site-packages --symlinks --copies --clear --upgrade --without-pip --prompt: --upgrade-deps --without-scm-ignore-files -p:q --python:', (o) => [{ act: o.has('clear') ? 'delete' : 'write', paths: o.rest }])({ ...call, name, args: rest });
  if (name === 'ensurepip') return [is('packages')];
  if (/^http\.server$/.test(name)) return known('-d:b:p: --directory: --bind: --cgi --protocol:', (o) => [o.has('cgi') ? unread() : { act: 'share', folders: o.values('d', 'directory').length > 0 ? o.values('d', 'directory') : [arg('.')] }])({ ...call, name, args: rest });
  if (/^(zipfile|tarfile)$/.test(name)) return unpacks(rest);
  // They start another file, or a module, under their own eye.
  if (RUNS_PYTHON.test(name)) {
    const file = rest.findIndex((a) => !a.text.startsWith('-'));
    const module2 = rest.findIndex((a) => a.text === '-m');
    if (name === 'timeit') return rest.filter((a) => !a.text.startsWith('-')).map((text) => ({ act: 'code', text, lang: 'python' }));
    const next = module2 !== -1 && (file === -1 || module2 < file) ? rest.slice(module2) : rest.slice(Math.max(file, 0));
    return next.length > 0 ? inner([arg('python'), ...next]) : [unread()];
  }
  const tool = name.split('.')[0]?.toLowerCase() ?? '';
  if (PYTHON_TOOLS.has(tool)) return [{ act: 'argv', args: [arg(tool), ...rest] }];
  return [/^(code|idlelib)$/.test(name) || isProgram(tool) ? unread() : { act: 'module', name }];
});
/** `python -m zipfile -e a.zip dir`, and the same of tarfile. */
const unpacks = (rest: readonly Arg[]): Act[] => {
  const [option, file, ...more] = rest;
  const files = file ? [file] : [];
  if (/^-(l|t|-list|-test)$/.test(option?.text ?? '')) return [{ act: 'read', paths: files }];
  if (/^-(e|-extract)$/.test(option?.text ?? '')) return [{ act: 'read', paths: files }, { act: 'write', paths: more.length > 0 ? more : [arg('.')] }];
  if (/^-(c|-create)$/.test(option?.text ?? '')) return [{ act: 'write', paths: files }, { act: 'read', paths: more, deep: true }];
  return [unread()];
};
const node = language(
  'js',
  'e eval p print pe',
  'r require import loader experimental-loader env-file env-file-if-exists max-old-space-size conditions C input-type title inspect-port watch-path stack-size',
  /^--(no-warnings|inspect(-brk)?|enable-source-maps|trace-\w+|experimental-[\w-]+|watch|preserve-symlinks|expose-gc|harmony[\w-]*|version|help)$|^-[vh]$/,
);
const CODE_FILE = /\.([cm]?[jt]sx?|py|rb)$/i;
/** Files that a runner of tests or tasks loads. A name with `*` stands for many, as the whole suite does. */
const loaded = (paths: readonly Arg[], lang?: Lang): Act[] =>
  paths
    // `file.py::test_x`, `file.rb:12`
    .map((p) => ({ ...p, text: p.text.replace(/(\.\w+)(::.*|:\d.*)$/s, '$1') }))
    .filter((p) => !p.glob && (lang !== undefined || CODE_FILE.test(p.text)) && !/^[a-z][\w+.-]+:/i.test(p.text))
    .map((path) => ({ act: 'file', path, lang: lang ?? (/\.py$/i.test(path.text) ? 'python' : /\.rb$/i.test(path.text) ? 'ruby' : 'js'), soft: true }));
define('node nodejs', (call) => {
  const { args } = call;
  // It only looks whether the file can be read as code.
  if (/^(-c|--check)$/.test(args[0]?.text ?? '')) return [{ act: 'read', paths: args.slice(1) }];
  const run = args.findIndex((a) => a.text === '--run');
  if (run !== -1) return [run === 0 ? { act: 'script', names: [args[1]?.text ?? ''] } : unread()];
  // Code that is loaded before the program itself.
  const before = args.flatMap((a, i): Act[] => {
    const option = /^(-r|--require|--import|--loader|--experimental-loader)(=|$)/.exec(a.text);
    if (!option) return [];
    const name = option[2] === '=' ? from(a, option[0].length) : args[i + 1];
    if (!name || !name.known || /^\w{2,}:/.test(name.text)) return [unread()];
    return /^[./\\~]|^[A-Za-z]:/.test(name.text) ? [{ act: 'file', path: name, lang: 'js' }] : [/^(tsx|ts-node|dotenv|source-map-support|esbuild-register|@swc-node|@babel)\b/.test(name.text) ? go : unread()];
  });
  if (args.some((a) => a.text === '--test')) {
    return known(
      '-r:C: --test --test-only --test-name-pattern: --test-skip-pattern: --test-reporter: --test-reporter-destination> --test-concurrency: --test-timeout: --test-shard: --test-force-exit --test-update-snapshots --test-isolation: --test-coverage-include: --test-coverage-exclude: --experimental-test-coverage --experimental-test-module-mocks --experimental-strip-types --experimental-transform-types --experimental-vm-modules --no-warnings --enable-source-maps --watch --require: --import: --loader: --conditions: --env-file:',
      (o) => [...before, ...filesOf(o), ...loaded(o.rest, 'js')],
    )(call);
  }
  return [...node(call), ...before];
});
define('tsx ts-node ts-node-esm vite-node babel-node swc-node jiti esno esmo esbuild-runner esr', (call) =>
  language('js', 'e eval p print', 'P project tsconfig O', /^-(-?(transpile-only|T|esm|files|no-cache|swc|version|help|inspect(-brk)?|experimental-[\w-]+))$/)({
    ...call,
    args: call.args[0]?.text === 'watch' ? call.args.slice(1) : call.args,
  }),
);
define('zx google-zx', ({ args }) => [args[0]?.text.endsWith('.sh') ? { act: 'file', path: args[0], lang: 'posix' } : unread('Run the commands of this script one at a time.')]);
define('electron', ({ args }) => {
  const at = args.findIndex((a) => !a.text.startsWith('-'));
  const app = args[at];
  if (args.slice(0, Math.max(at, 0)).some((a) => /^(-r|--require|--import)/.test(a.text))) return [unread()];
  return app === undefined || /^\.?[/\\]?$/.test(app.text) || !CODE_FILE.test(app.text) ? [is('package_code')] : [{ act: 'file', path: app, lang: 'js' }];
});
define('ruby', (call) => {
  const adds = call.args.some((a, i) => /^-[rI]/.test(a.text) && !/^(json|csv|yaml|set|date|time|uri|pp|bigdecimal|digest|securerandom|erb|fileutils)$/.test(a.text.length > 2 ? a.text.slice(2) : (call.args[i + 1]?.text ?? '')));
  return adds ? [unread()] : language('ruby', 'e', 'r', /^-(-?(w|W\d?|v|version|help|c|n|p|a|l)|r\w+)$/)(call);
});
define('perl', ({ args }) => {
  const at = args.findIndex((a) => /^-[a-zA-Z0-9]*[eE]$/.test(a.text));
  const flags = at === -1 ? args.filter((a) => a.text.startsWith('-')) : args.slice(0, at);
  if (args.some(couldBeOption) || !flags.every((a) => /^-([wWnpalscTtv0-7]*(i(\.\w+)?)?|M(strict|warnings|utf8|JSON::PP|Data::Dumper|POSIX|List::Util)(=[\w,: ]*)?)$/.test(a.text))) return [unread()];
  const code = args[at + 1];
  if (at === -1) return [code ? { act: 'file', path: plainArgs(args)[0] ?? code, lang: 'perl' } : { act: 'input', lang: 'perl' }];
  const edits = args.slice(0, at + 1).some((a) => /^-[a-zA-Z0-9]*i/.test(a.text));
  const files = args.slice(at + 2);
  // -n and -p open each name the old way, and `name |` starts a program.
  if (!code || files.some((f) => !f.known || /^\s*[|<>+]|\|\s*$/.test(f.text))) return [unread()];
  return [{ act: 'code', text: code, lang: 'perl' }, { act: edits ? 'write' : 'read', paths: files }];
});
define('php', (call) => {
  const first = call.args[0]?.text ?? '';
  if (/^(-v|-m|-i|--version)$/.test(first)) return [go];
  const settings = call.args.filter((_, i) => call.args[i - 1]?.text === '-d');
  if (settings.some((s) => !/^(memory_limit|display_errors|error_reporting|max_execution_time|xdebug\.mode|date\.timezone|opcache\.\w+|post_max_size|upload_max_filesize)(=[\w./-]*)?$/.test(s.text))) return [unread('Leave out the -d setting.')];
  if (first === '-S') {
    return known('-S:t:d:q', (o) => [{ act: 'share', folders: o.values('t').length > 0 ? o.values('t') : [arg('.')] }, ...o.rest.slice(0, 1).map((path): Act => ({ act: 'file', path, lang: 'php', soft: true }))])(call);
  }
  if (/(^|\/)artisan$/.test(first)) return projectTask({ ...call, name: 'artisan', args: call.args.slice(1) });
  return language('php', 'r', 'd', /^-[nql]$/)(call);
});
define('make gmake', ({ args }) => {
  const o = new Options(args, '-C:f:j=l=o:W:nksiBqtw --directory: --file: --makefile: --jobs= --keep-going --silent --quiet --dry-run --just-print --always-make --question --touch --no-print-directory --print-directory --output-sync= --warn-undefined-variables --load-average= --ignore-errors --trace --debug=');
  const sets = o.rest.filter((a) => /^\w+[:+?]?=/.test(a.text));
  const vars = new Map(sets.map((a) => [a.text.split(/[:+?]?=/)[0] ?? '', a.known ? a.text.slice(a.text.indexOf('=') + 1) : HOLE] as const));
  if (o.loose || o.strange !== null || vars.has('SHELL')) return [unread()];
  const file = o.values('f', 'file', 'makefile')[0];
  const at = o.values('C', 'directory')[0];
  return [{ act: 'make', targets: o.rest.filter((a) => !sets.includes(a)).map((a) => a.text), vars, ...(file && { file }), ...(at && { at }) }];
});

// ---------------------------------------------------------------- tools of a project

/** An option by which a tool starts something else. */
const STARTS =
  /^--?(exec\w*|execute|command|run-?cmd|run_under|shell-?cmd|shell-?mode|shell-escape|script-shell|preload|onload|onsuccess|on-success|on-\w+|rsh|eval|pre-?exec|post-?exec|use-pager|to-command|plugin-command|(\w+-)*(command|cmd|wrapper|launcher|filter|hook|toolexec|exec)|toolexec|vettool|overlay|netrc-cmd|downloader|external-\w+|init-script)(=|$)/i;
/** A value nobody can place: a line, a path elsewhere, a file with code, or the name of a program. */
const strangeValue = (a: Arg): boolean => /[\s~|;&`$]|^[/\\]|^[A-Za-z]:|(^|[/\\=,])\.\.([/\\]|$)|^\.[/\\]|\.(sh|bash|[cm]?[jt]sx?|py|rb|pl|php|ps1|bat|cmd|exe|so|dll|dylib|lua|ini|toml)$/i.test(a.text) || !a.known || isProgram(a.text.toLowerCase());
/** An option that is not listed: a copy first, or no when it hands over something nobody has read. */
function oddOption(args: readonly Arg[]): Act[] {
  const values = args.map((a) => (/^-[^=]*=/.test(a.text) ? from(a, a.text.indexOf('=') + 1) : a));
  return [values.some((v) => !/^-/.test(v.text) && strangeValue(v)) ? unread('Majarra does not know an option here, so it cannot tell what this starts or changes. Leave out the unusual options.') : is('package_code')];
}

/** Options that mean the same in most tools, or something harmless. */
const SHARED = `-hvqVswydnl:t:j:p:m:c<o>uf: --quiet --verbose --silent --debug --watch= --no-watch --fix --fix-dry-run --write --check --list-different --dry-run --force --yes --ci --color= --no-color --colors --no-colors --mode: --env: --port: --host=
  --open= --no-open --strict --cache --no-cache --cache-location: --cache-strategy: --cache-dir: --max-warnings: --ext: --format: --reporter: --reporters: --config< --project: --tsconfig< --coverage= --no-coverage --run --ui --bail= --retry: --retries:
  --workers: --max-workers: --maxWorkers: --minWorkers: --threads= --no-threads --pool: --shard: --grep: --grep-invert: --headed --headless --update --update-snapshots= --updateSnapshot --passWithNoTests --pass-with-no-tests --testNamePattern: --testPathPattern:
  --testPathPatterns: --testPathIgnorePatterns: --testTimeout: --test-timeout: --runInBand --watchAll= --onlyChanged --only-changed= --changed= --findRelatedTests --related --detectOpenHandles --forceExit --logHeapUsage --clearCache --silent= --listTests --minify= --sourcemap= --source-map= --bundle
  --target: --outdir> --outDir> --out-dir> --outfile> --out-file> --output> --output-file> --outputFile> --output-dir> --out> --dist-dir> --declaration= --declarationMap= --emitDeclarationOnly= --noEmit= --skipLibCheck= --pretty= --incremental= --build --clean --watch --listFiles --showConfig --traceResolution
  --diagnostics --extendedDiagnostics --lib: --module: --moduleResolution: --jsx: --esModuleInterop= --resolveJsonModule= --allowJs= --checkJs= --noImplicitAny= --rootDir: --baseUrl: --types: --isolatedModules= --strictNullChecks= --ignoreConfig --platform: --packages: --external: --loader: --define:
  --splitting --metafile= --tree-shaking= --legal-comments: --keep-names --alias: --servedir: --serve= --public-path: --asset-names: --chunk-names: --entry-names: --log-level: --logLevel: --loglevel: --log-limit: --jsx-factory: --banner: --footer: --charset: --global-name: --base: --emptyOutDir --ssr=
  --strictPort --cors --clearScreen= --manifest= --ignore-path< --ignore-pattern: --ignore: --no-error-on-unmatched-pattern --report-unused-disable-directives --no-eslintrc --no-inline-config --stdin --stdin-filename: --stdin-filepath: --stdin-file-path: --rule: --print-config< --parser: --global: --no-ignore
  --tab-width: --print-width: --single-quote= --semi= --no-semi --trailing-comma: --end-of-line: --prose-wrap: --arrow-parens: --use-tabs --ignore-unknown --write --unsafe --staged --changed --since: --turbo --turbopack --webpack --experimental-https --hostname: --profile --no-lint --inspect --prefer-offline
  --use-npm --use-pnpm --use-yarn --use-bun --ts --typescript --js --javascript --eslint --no-eslint --tailwind --no-tailwind --app --no-app --src-dir --no-src-dir --import-alias: --template: --example: --skip-install --no-git --git --default --defaults --framework: --name: --version --content: --input<
  --postcss --optimize --map --no-map --autoprefixer --with-deps --only-shell --browser: --browsers: --spec: --trace= --video= --screenshot= --timeout: --repeat-each: --last-failed --list --max-failures: --fully-parallel --ui-port: --record --parallel --config-file< --headless= --quiet
  --production --prod --configuration: --aot --stats --stats-json --progress= --no-progress --verify --no-verify --json= --recursive --include: --exclude: --files --only: --skip: --all --no-restore --dev --debug-brk --no-interactive --non-interactive --yes --channel: --tag: --analyze --prerender= --single --cors= --prerelease
  --concurrency: --summary --no-daemon --experimental --stable --help --depth: --allow-empty --generate --types-only --languages: --scope: --title: --description: --locale: --region: --interactive= --clipboard --no-clipboard --symlinks --listen: --no-compression --gzip`;
/** How a tool treats the words that are no options. */
type Rest = 'read' | 'write' | 'load' | 'text';
const isUrl = (a: Arg): boolean => /^[a-z][\w+.-]+:\/\//i.test(a.text);
function toolActs(call: Call, spec: string, rest: Rest): Act[] {
  if (call.args.some((a) => STARTS.test(a.text))) return [unread()];
  const o = new Options(call.args, spec);
  if (o.strange !== null) return oddOption(call.args);
  const plain = o.rest.filter((a) => !isUrl(a) && /[/\\.~]/.test(a.text));
  const outside = o.rest.filter((a) => !isUrl(a) && (a.text.startsWith(HOLE) || !a.known));
  const edits = o.has('write', 'fix', 'in-place', 'inplace', 'i', 'w');
  const files = o.paths('<');
  return [
    go,
    { act: 'read', paths: files },
    { act: 'write', paths: o.paths('>').filter((p) => p.text !== '-') },
    // A setting file of a tool is a program too.
    ...loaded(files),
    { act: 'settings', paths: o.settings() },
    ...(rest === 'text' ? [] : [{ act: rest !== 'write' && !edits ? 'read' : 'write', paths: [...plain, ...outside] } as const]),
    ...(rest === 'load' ? loaded(o.rest) : []),
  ];
}
/** Tools by the words they take, with the options that are theirs or mean something else there. */
const tools = (names: string, rest: Rest = 'write', spec = ''): void => define(names, (call) => toolActs(call, `${SHARED} ${spec}`, rest));

tools('tsc vue-tsc tsgo', 'write', '-p<b --project< --module: --watch --tsBuildInfoFile> --declarationDir> --generateTrace> --generateCpuProfile> --outFile> --types: --init --locale: --listEmittedFiles --explainFiles --plugins');
tools('vite vitest', 'load', '-c<l:d:m: --dir: --root: --environment: --globals --isolate= --no-isolate --typecheck --fileParallelism= --no-file-parallelism --inspect= --sequence.shuffle --coverage.enabled= --coverage.reporter: --coverage.provider: --coverage.include: --coverage.exclude: --hideSkippedTests --allowOnly --ssrManifest --app --no-clearScreen');
tools('webpack webpack-cli webpack-dev-server rollup rolldown tsup unbuild tsdown parcel esbuild swc babel terser postcss', 'write', '-d>c<i<w:s:r:e:x: --dir> --file> --input< --plugin: --use: --dts= --entry: --extensions: --presets: --only: --copy-files --analyze --devtool: --hot --compress= --mangle= --comments= --module --sourceMap --shims --treeshake --public-url: --no-optimize --no-source-maps --no-scope-hoist --replace --env: --ignore:');
tools('eslint eslint_d prettier biome oxlint oxfmt stylelint depcheck madge knip svelte-check commitlint size-limit publint attw svgo markdownlint markdownlint-cli2 cspell alex secretlint jscpd dprint standard xo tslint', 'read', '-c<e:x:f:o>l:p:i:t:u --circular --extensions: --cwd: --from: --to: --edit= --last --ignores: --skip-missing= --ignore-dirs: --threshold: --fail-on-warnings --production --no-exit-code --image> --syntax: --allowEmptyInput --custom-syntax: --cache-location> --fix-type: --folder: --words-only --no-summary --unique --show-context');
tools('jest mocha ava playwright cypress vitest-run jasmine karma cucumber-js cucumber web-test-runner wtr codecept testcafe', 'load', '-c<w:t:i:g:R:r:u:b:x:C:G:p:a:z:s:e: --selectProjects: --ignoreProjects: --rootDir: --roots: --env: --verbose= --expand --notify --coverageDirectory> --coverageReporters: --collectCoverageFrom: --watchman --seed: --randomize --ignore: --extension: --recursive --exit --sort --slow: --match: --serial --tap --project: --last-failed --quiet --debug --tags: --config<');
// They run what the settings of the project say, whatever it is.
define('gulp grunt lint-staged turbo nx lerna wireit moon rush lage ultra changeset semantic-release release-it np standard-version npm-check-updates ncu plop hygen patch-package husky simple-git-hooks lefthook', ({ name, args }) => {
  const at = args.findIndex((a) => /^(exec|--)$/.test(a.text));
  if (/^(nx|lerna)$/.test(name) && args[at]?.text === 'exec') return inner(args.slice(at + 1).filter((a, i, all) => a.text !== '--' && (all.some((b) => b.text === '--') ? i >= all.findIndex((b) => b.text === '--') : true)));
  if (/^(husky|patch-package|changeset|ncu|npm-check-updates|simple-git-hooks)$/.test(name) && !args.some((a, i) => STARTS.test(a.text) || (strangeValue(a) && !(i === 0 && /^(init|install)$/.test(a.text))))) return [go];
  return args.some((a) => STARTS.test(a.text)) ? [unread()] : oddOption(args);
});
define('c8 nyc', ({ args }) => {
  const o = new Options(args, '-r:x:n:ae:t:o:C --reporter: --exclude: --include: --all --extension: --check-coverage= --lines: --branches: --functions: --statements: --temp-directory> --reports-dir> --report-dir> --temp-dir> --src: --skip-full --100 --clean= --silent --source-map= --instrument= --cache= --exclude-after-remap= --per-file', true);
  const verb = o.rest[0]?.text ?? '';
  return o.strange !== null || o.head.some(couldBeOption) ? [unread()] : [...filesOf(o), ...(/^(report|check-coverage)$/.test(verb) ? toolActs({ name: 'c8', args: o.rest.slice(1), shell: 'posix' }, `${SHARED} -r: --lines: --branches: --functions: --statements:`, 'text') : inner(o.rest))];
});
define('concurrently', ({ args }) => {
  const o = new Options(args, '-n:c:krs:gp:t:iP --names: --prefix-colors: --kill-others --kill-others-on-fail --raw --success: --group --prefix: --timings --restart-tries: --restart-after: --no-color --hide: --max-processes:');
  return o.strange !== null ? [unread()] : o.rest.map((text) => ({ act: 'text', text: { ...text, text: text.text.replace(/^(npm|pnpm|yarn|bun):/, '$1 run ') }, shell: 'posix' }));
});
define(
  'nodemon',
  known(
    '-w:e:i:x:d:qVLIC --watch: --ext: --ignore: --exec: --delay: --signal: --quiet --verbose --legacy-watch --no-stdin --exitcrash --on-change-only --inspect= --trace-warnings --enable-source-maps',
    (o) => {
      const line = o.values('exec', 'x');
      if (line.length > 0) return [{ act: 'text', text: joined([...line, ...o.rest]), shell: 'posix' }];
      return [o.rest[0] ? { act: 'file', path: o.rest[0], lang: 'js' } : is('package_code')];
    },
  ),
);
define('npm-run-all npm-run-all2 run-s run-p', ({ args }) => plainArgs(args).map((a) => (a.known && !/[*{ ]/.test(a.text) ? { act: 'script', names: [a.text] } : is('package_code'))));
define('serve http-server live-server', (call) =>
  known('-l:p:snCd:c:a:o=g:u:S:K:P:tieb --listen: --port: --single --cors= --no-clipboard --no-compression --no-request-logging --no-etag --symlinks --ssl-cert: --ssl-key: --host: --no-browser --quiet --wait: --watch: --ignore: --entry-file: --mount: --yes --silent --gzip --brotli --config: --debug', (o) => [
    o.has('mount', 'config') ? unread() : { act: 'share', folders: o.rest.length > 0 ? o.rest.slice(0, 1) : [arg('.')] },
  ])(call),
);
tools('json-server wait-on degit tiged create-react-app create-vite create-next-app create-svelte create-astro create-remix create-expo-app create-electron-vite create-vue create-t3-app create-turbo create-docusaurus create-electron-app lighthouse electron-builder electron-vite electron-packager capacitor cap ionic asar', 'write', '-dcrt:a:i:mwl --delay: --routes< --static: --interval: --template: --variant: --rolldown --win --mac --linux --x64 --arm64 --dir --publish: --only-categories: --output-path> --preset: --chrome-flags: --view --overwrite --platform: --arch: --asar --timeout: --log --empty --yes --no-examples --api');

/** Tools that do one thing per verb. `plain` goes; `code` runs the project's own program; `exec` starts what follows. */
interface Verbs {
  readonly plain: string;
  readonly code?: string;
  readonly exec?: string;
  readonly data?: string;
  readonly spec?: string;
  readonly rest?: Rest;
}
const verbs = (names: string, { plain, code = '', exec = '', data = '', spec = '', rest = 'write' }: Verbs): void =>
  define(names, (call) => {
    const at = call.args.findIndex((a) => !/^[-+]/.test(a.text));
    const verb = call.args[at];
    const other = call.args.filter((_, i) => i !== at);
    if (verb === undefined) return toolActs(call, `${SHARED} ${spec}`, 'text');
    if (!verb.known) return [unread()];
    if (words(data).has(verb.text)) return [is('data')];
    if (words(exec).has(verb.text)) {
      const next = call.args.slice(at + 1);
      const dash = next.findIndex((a) => a.text === '--');
      return next[0]?.text.startsWith('-') && dash === -1 ? [unread()] : inner(next.slice(dash + 1));
    }
    if (words(plain).has(verb.text)) return toolActs({ ...call, args: other }, `${SHARED} ${spec}`, rest);
    return words(code).has(verb.text) ? (other.some((a) => STARTS.test(a.text)) ? [unread()] : oddOption(other)) : [unread()];
  });
verbs('next', { plain: 'dev build start lint info export telemetry typegen upgrade', spec: '-H: --keepAliveTimeout: --dir:' });
verbs('nuxt nuxi', { plain: 'dev build generate preview prepare typecheck analyze info cleanup init add upgrade start module test', spec: '--dotenv< --prerender' });
verbs('astro', { plain: 'dev build preview check sync info add telemetry preferences', spec: '--root: --site:' });
verbs('svelte-kit', { plain: 'sync package dev build preview' });
verbs('sv', { plain: 'create add check migrate' });
verbs('remix react-router', { plain: 'build dev vite:build vite:dev routes typegen reveal init', spec: '--manual --tls-key< --tls-cert<' });
define('remix-serve react-router-serve', ({ args }) => [...loaded(args), go]);
verbs('ng', { plain: 'build serve test lint generate g new n version update add extract-i18n cache analytics config doc e2e b s t', code: 'run deploy', spec: '--code-coverage= --source-map= --standalone= --routing= --style: --inline-template --inline-style --flat --skip-tests= --browsers: --output-path> --base-href:' });
verbs('vue vue-cli-service', { plain: 'build serve lint test:unit test:e2e create add inspect info', spec: '--dest> --report --modern --preset: --merge' });
verbs('react-scripts craco', { plain: 'build start test eject' });
verbs('gatsby', { plain: 'build develop serve clean info new repl', spec: '--prefix-paths' });
verbs('expo', { plain: 'start prebuild export install lint config customize login whoami register doctor', code: 'run:android run:ios', spec: '--clear --tunnel --lan --localhost --android --ios --web --dump-sourcemap --platform: --fix --npm --pnpm --yarn' });
verbs('eas', { plain: 'build update submit build:list build:view init whoami project:info channel:list branch:list diagnostics config', spec: '--platform: --auto --local --message: --branch: --no-wait --auto-submit --clear-cache --limit: --environment:' });
verbs('storybook sb', { plain: 'dev build init upgrade add info automigrate migrate doctor', spec: '--docs --no-manager-cache --smoke-test --no-version-updates --quiet' });
define('start-storybook build-storybook', () => [go]);
tools('tailwindcss cli sass lessc stylus typedoc jsdoc docusaurus vitepress vuepress api-extractor wrangler-types graphql-codegen openapi-typescript openapi-typescript-codegen orval quicktype json2ts tsc-alias tspc resolve-tspaths copyfiles-cli cross-spawn-cli sharp-cli imagemin workbox pwa-assets-generator', 'write', '-i<w:s:I: --style: --load-path: --no-source-map --embed-sources --stop-on-error --clean-css --js --optimize --lang: --src: --src-lang: --just-types --client: --require: --schema< --dot --immutable --export-type');
define('electron-forge', (call) => (/^(package|make|import|start|init|publish)$/.test(lower(plainArgs(call.args)[0])) ? toolActs({ ...call, args: call.args.filter((a) => a !== plainArgs(call.args)[0]) }, `${SHARED} -a:p: --platform: --arch: --targets:`, 'text') : [unread()]));

/** They change the files they are given, so a path elsewhere counts as a change there. */
tools('black isort autopep8 yapf pyupgrade autoflake docformatter rustfmt goimports gofumpt shfmt clang-format', 'write', '-l:S:t:d:irwasi=n:c<pmg:v --line-length: --target-version: --diff --check-only --profile: --in-place --aggressive --remove-all-unused-imports --edition: --emit: --skip-string-normalization --preview --color --atomic --style: --extend-exclude: --simplify --local: --py39-plus --py310-plus --py311-plus --py312-plus --dry-run --Werror --filter-files --gitignore --settings-path< --settings< --case-indent');
define('gofmt', known('-ldwser: --help', (o) => [{ act: o.has('w') ? 'write' : 'read', paths: o.rest }]));
define('ruff', (call) => {
  const [verb, ...rest] = call.args;
  const spec = '-e:n:s --select: --ignore: --extend-select: --extend-ignore: --fixable: --unfixable: --output-format: --show-fixes --show-settings --add-noqa= --statistics --target-version: --preview --no-preview --unsafe-fixes --no-fix --diff --exit-zero --respect-gitignore --isolated --line-length: --exit-non-zero-on-fix --no-cache --per-file-ignores: --extend-exclude: --force-exclude --range: --select= --fix-only';
  return verb && /^(check|format|rule|linter|config|clean|version|analyze)$/.test(verb.text) ? toolActs({ ...call, args: rest }, `${SHARED} ${spec}`, verb.text === 'format' ? 'write' : 'read') : toolActs(call, `${SHARED} ${spec}`, 'read');
});
tools('flake8 mypy pyright basedpyright pylint bandit pydocstyle pycodestyle vulture radon xenon codespell typos yamllint djlint interrogate deptry safety pip-audit ty pyre', 'read', '-r:s:a:c:C:x:b:i:e:l:n:m:p: --strict --install-types --package: --python-version: --python-executable: --show-error-codes --ignore-missing-imports --no-incremental --namespace-packages --explicit-package-bases --follow-imports: --exclude: --html-report> --junit-xml> --max-line-length: --max-complexity: --select: --extend-ignore: --per-file-ignores: --count --statistics --show-source --disable: --enable: --rcfile< --fail-under: --score: --errors-only --reports: --jobs: --output-format: --pythonpath: --pythonversion: --outputjson --level: --skip: --aggregate: --severity-level: --confidence-level: --baseline< --ignore-words-list: --ignore-words< --write-changes --stats --warnings --lib --files');
const PYTEST = `${SHARED} -qvxslk:m:n:c<p:r:W:o:f --lf --ff --nf --sw --last-failed --failed-first --stepwise --stepwise-skip --exitfirst --maxfail: --cov= --cov-report: --cov-config< --cov-fail-under: --cov-branch --cov-append --no-cov --no-cov-on-fail --tb: --durations: --durations-min: --capture: --no-header --no-summary --junitxml> --junit-xml> --collect-only --co --markers
  --fixtures --setup-show --import-mode: --rootdir: --ignore: --ignore-glob: --deselect: --strict-markers --strict-config --asyncio-mode: --timeout: --reruns: --dist: --numprocesses: --basetemp> --html> --self-contained-html --snapshot-update --benchmark-only --benchmark-skip --disable-warnings --show-capture: --full-trace --exitfirst --override-ini: --log-cli-level: --log-level: --randomly-seed: --create-db --reuse-db --no-migrations --nomigrations --ds: --forked --headed --browser: --hypothesis-seed: --runslow --cache-clear --verbosity: --pyargs --doctest-modules --trace-config --setup-plan --setup-only -h`;
define('pytest py.test', (call) => {
  // `-p name` loads a module, except `-p no:name`.
  const adds = call.args.some((a, i) => (a.text === '-p' && !/^no:/.test(call.args[i + 1]?.text ?? '')) || /^-p(?!no:)./.test(a.text));
  return adds ? [unread('Leave out -p.')] : toolActs(call, PYTEST, 'load');
});
define('unittest', (call) => {
  const o = new Options(call.args, '-vqfcbk:s:p:t: --verbose --quiet --failfast --catch --buffer --locals --start-directory: --pattern: --top-level-directory: --durations:');
  if (o.strange !== null) return oddOption(call.args);
  if (o.rest[0]?.text === 'discover' || o.rest.length === 0) return [go, { act: 'read', paths: o.values('s', 'start-directory') }];
  return o.rest.map((name) => (/[/\\]|\.py$/.test(name.text) || !name.known ? { act: 'file', path: name, lang: 'python', soft: true } : { act: 'module', name: name.text, soft: true }));
});
define('coverage', (call) => {
  const [verb, ...rest] = call.args;
  if (verb?.text !== 'run') return /^(report|html|xml|json|combine|erase|lcov|annotate|debug|help|--version|)$/.test(verb?.text ?? '') ? toolActs({ ...call, args: rest }, `${SHARED} -d>i --directory> --show-missing --skip-covered --skip-empty --fail-under: --include: --omit: --keep --data-file: --precision: --sort: --append --rcfile<`, 'text') : [unread()];
  const o = new Options(rest, '-apLm --append --branch --source: --include: --omit: --parallel-mode --rcfile< --data-file> --timid --pylib --concurrency: --context: --module', true);
  if (o.strange !== null || o.head.some(couldBeOption)) return [unread()];
  return [...filesOf(o), { act: 'argv', args: [arg('python'), ...(o.has('m', 'module') ? [arg('-m')] : []), ...o.rest] }];
});
define('tox nox pre-commit invoke inv fab ansible-lint molecule', (call) => (/^(--version|run-all|install|autoupdate|-l|--list|list|validate-config|gc|clean)$/.test(lower(call.args[0])) && call.args.length < 3 ? [go] : call.args.some((a) => STARTS.test(a.text)) ? [unread()] : oddOption(call.args)));
/** `package.module:app`: the program that is served. */
define('uvicorn gunicorn hypercorn daphne granian waitress-serve celery dramatiq rq arq', (call) => {
  const o = new Options(call.args, '-b:w:k:t:p:u:A:c<l:Q:n:EBP:h: --bind: --workers: --worker-class: --timeout: --reload --reload-dir: --reload-include: --reload-exclude: --host: --port: --log-level: --loglevel: --access-log --no-access-log --factory --app-dir: --env-file: --proxy-headers --forwarded-allow-ips: --root-path: --ws: --http: --loop: --lifespan: --limit-concurrency: --timeout-keep-alive: --access-logfile> --error-logfile> --log-file> --graceful-timeout: --keep-alive: --threads: --max-requests: --max-requests-jitter: --name: --chdir: --listen: --app: --concurrency: --queues: --pool: --hostname: --beat --interface: --ssl-keyfile: --ssl-certfile: --use-colors --no-use-colors --config<');
  if (o.strange !== null || o.loose) return [unread()];
  const app = [...o.values('A', 'app'), ...o.rest].find((a) => /^[\w.]+(:[\w.()]+)?$/.test(a.text) && !/^(worker|beat|flower|inspect|control|status|report|purge)$/.test(a.text));
  return [...(o.rest.some((a) => a.text === 'purge') ? [is('data')] : []), ...filesOf(o), ...loaded(o.paths('<')), app ? { act: 'module', name: app.text.split(':')[0] ?? '', soft: true } : go];
});
verbs('flask', { plain: 'run routes db init migrate upgrade init-db seed', code: 'shell', data: '', spec: '-A: --app: --with-threads --no-reload --reload --no-debugger --cert: --key: --extra-files:' });
define('streamlit chainlit gradio panel bokeh', (call) => {
  const [verb, ...rest] = call.args;
  return /^(run|serve)$/.test(verb?.text ?? '') ? [go, ...loaded(plainArgs(rest).slice(0, 1), 'python')] : [/^(hello|version|help|cache|config|docs|--version)$/.test(verb?.text ?? '') ? go : unread()];
});
verbs('jupyter jupyter-lab jupyter-notebook', { plain: 'lab notebook kernelspec list troubleshoot --version server', code: 'nbconvert execute run', spec: '--no-browser --ip: --allow-root --notebook-dir: --NotebookApp.token: --ServerApp.token: --to: --execute' });
verbs('mkdocs', { plain: 'build serve new get-deps', code: 'gh-deploy', spec: '-d>a: --site-dir> --dev-addr: --theme: --dirty' });
tools('sphinx-build sphinx-quickstart sphinx-apidoc pdoc cython pyinstaller maturin nuitka protoc buf thrift flatc grpc_tools', 'write', '-b:D:d:a:E:n:F:p:P:I:3f --onefile --windowed --console --add-data: --icon: --hidden-import: --collect-all: --noconfirm --distpath> --workpath> --specpath> --embed --annotate --release --python_out> --grpc_python_out> --js_out> --ts_out> --go_out> --go-grpc_out> --go_opt: --go-grpc_opt: --cpp_out> --java_out> --descriptor_set_out> --proto_path: --include_imports --interpreter: --strip --experimental_allow_proto3_optional');
verbs('twine', { plain: 'check upload register', spec: '-r:u: --repository: --repository-url: --skip-existing --non-interactive', rest: 'read' });
define('build', (call) => toolActs(call, `${SHARED} -swno> --sdist --wheel --no-isolation --outdir> --skip-dependency-check`, 'write'));
define('scrapy locust kedro dvc mlflow dbt great_expectations prefect dagster airflow', (call) => oddOption(call.args));

// ---------------------------------------------------------------- compilers

/** Compilers take a hundred options; these shapes only choose what is made. Others can name the programs they start. */
const COMPILES =
  /^-(c|S|E|P|C|s|v|w|r|H|\?|###|g[\w=.-]*|O[\w]*|W(?![apl],)[\w=+/.-]*|Wl,(?!.*(plugin|@))[\w,=./$+-]+|std=[\w+.:]+|[DU][\w().]*(=.*)?|l[\w:.+-]+|f(?!plugin|dump|pass|use-ld|report)[\w-]+(=[\w.,+:-]+)?|m[\w=.,+-]+|pthread|shared|static[\w-]*|pie|no-pie|rdynamic|pipe|ansi|pedantic[\w-]*|M[MDPG]*|nostd\w+|nolibc|nodefaultlibs|nostartfiles|no-canonical-prefixes|print-[\w-]+(=[\w.+-]+)?|dump(machine|version|fullversion)|dM|stdlib=\S+|target=\S+|-target=\S+|-version|-help|-coverage|-std=\S+|-sysroot=[^\s]+)$/;
define('gcc g++ cc c++ clang clang++ cpp emcc em++ tcc arm-none-eabi-gcc aarch64-linux-gnu-gcc x86_64-w64-mingw32-gcc', ({ args }) => {
  const reads: Arg[] = [];
  const writes: Arg[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === undefined || couldBeOption(a) || a.text.startsWith('@')) return [unread()];
    const next = args[i + 1];
    const [, option = '', glued = ''] = /^-(o|I|L|MF|isystem|iquote|idirafter|include|imacros|isysroot|x|MT|MQ|D|U|arch|framework|target|l)(.*)$/s.exec(a.text) ?? [];
    if (option === '' || (glued !== '' && !/^[oIL]$|^(MF|include|isystem|iquote|isysroot)$/.test(option) && !(option === 'x' && /^[\w+-]+$/.test(glued)))) {
      if (!a.text.startsWith('-') || a.text === '-') reads.push(a);
      else if (!COMPILES.test(a.text)) return [unread(`Majarra does not know the option ${a.text.slice(0, 40)} of a compiler.`)];
      continue;
    }
    const value = glued === '' ? next : from(a, option.length + 1);
    if (glued === '') i++;
    if (value && /^(o|MF)$/.test(option)) writes.push(value);
    else if (value && /^(I|L|i\w+)$/.test(option)) reads.push(value);
  }
  const only = args.some((a) => /^-(c|S|E|shared|M|fsyntax-only)$/.test(a.text));
  const made = args.flatMap((a, i) => (a.text === '-o' ? (args[i + 1] ?? []) : /^-o./.test(a.text) ? from(a, 2) : []))[0] ?? arg('a.out');
  return [
    { act: 'read', paths: reads },
    { act: 'write', paths: writes },
    ...(only ? [] : [{ act: 'builds' as const, path: made }]),
  ];
});
define('ar ranlib strip objdump nm size ldd readelf addr2line c++filt otool lipo', ({ name, args }) => [
  args.some((a) => /plugin|^@/.test(a.text)) || couldBeOption(args[0] ?? arg('')) ? unread() : { act: /^(ar|ranlib|strip|lipo)$/.test(name) ? 'write' : name === 'ldd' ? 'read' : 'read', paths: plainArgs(args).filter((a) => /[./\\~]/.test(a.text) || !a.known) },
]);
define('rustc', (call) => (call.args.some((a, i) => /(linker|link-arg|plugin)/.test(a.text) || (/^-Z/.test(a.text) && i >= 0)) ? [unread()] : [...toolActs(call, `${SHARED} -C:L:Oo> --edition: --crate-type: --crate-name: --emit: --cfg: --explain: --test --extern: --print: --error-format:`, 'read'), { act: 'write', paths: [arg('.')] }, ...rustBuilds(call.args)]));
/** `rustc a.rs` makes `a` here, unless `-o` names it. */
function rustBuilds(args: readonly Arg[]): Act[] {
  if (args.some((a) => /^--(crate-type|emit|out-dir|crate-name|test|target)(=|$)/.test(a.text))) return [];
  const source = args.find((a) => a.text.endsWith('.rs'));
  const at = args.findIndex((a) => a.text === '-o');
  const made = at === -1 ? source && { ...source, text: (/[^/\\]*$/.exec(source.text)?.[0] ?? '').slice(0, -3) } : args[at + 1];
  return made ? [{ act: 'builds', path: made }] : [];
}
tools('nasm yasm javac javap jar kotlinc scalac clang-tidy cppcheck cpplint clangd clippy-driver sourcekit-lsp swiftc swiftlint swiftformat ktlint detekt checkstyle google-java-format', 'write', '-f:F:g:I:P:d>s:x:e:cp: _cp: _classpath: _source: _target: _d> _encoding: _Xlint= _parameters _nowarn _proc:none _jvm-target: _include-runtime _module-name: -xtcuvfme0MW: --release: --class-path: --enable: --suppress: --error-exitcode: --std= --language: --inline-suppr --checks: --quiet --lint --autocorrect --replace -a:i:');
define('ccache sccache', ({ args }) => (args[0]?.text.startsWith('-') ? [args.length === 1 && /^-(s|z|C|p|h|V|-show-stats|-zero-stats|-clear|-version|-help)$/.test(args[0].text) ? go : unread()] : inner(args)));
const CMAKE_TOOLS: Readonly<Record<string, string>> = { rm: 'rm', remove: 'rm', remove_directory: 'rm', copy: 'cp', copy_directory: 'cp', copy_if_different: 'cp', rename: 'mv', make_directory: 'mkdir', touch: 'touch', echo: 'echo', env: 'env', time: 'time', cat: 'cat', sleep: 'sleep' };
define('cmake ctest cpack', (call) => {
  const [option, name, ...rest] = call.args;
  if (option?.text === '-E') {
    const program = CMAKE_TOOLS[lower(name)];
    return [program === undefined ? unread() : { act: 'argv', args: [arg(program), ...rest] }];
  }
  const cut = call.args.findIndex((a) => a.text === '--');
  const o = new Options(cut === -1 ? call.args : call.args.slice(0, cut), '-S:B:D:G:T:A:U:j=LAHNR:E:vVC:L:LW: _Wno-dev _Wdev _DNDEBUG --build: --install: --target: --config: --parallel= --clean-first --preset: --prefix> --fresh --component: --verbose --output-on-failure --test-dir: --rerun-failed --graph-graphviz> --list-presets= --strip --use-stderr --timeout: --no-tests: --stop-on-failure --progress --repeat: --schedule-random');
  // Such a setting names a program that is started.
  if (o.strange !== null || o.loose || (call.name === 'cmake' && o.has('C')) || o.values('D').some((d) => /COMPILER(?!_FLAGS)|LAUNCHER|COMMAND|PROGRAM|TOOLCHAIN|LINKER|_EXECUTABLE|PROJECT_\w*INCLUDE/i.test(d.text.split('=')[0] ?? ''))) return [unread()];
  if (o.has('install') && !o.has('prefix')) return [is('admin', 'This installs into the folders of the computer. Give it --prefix with a folder of the job.')];
  return [{ act: 'write', paths: [...o.values('B'), ...o.values('build', 'test-dir'), ...o.paths('>')] }, { act: 'read', paths: [...o.values('S'), ...o.rest] }];
});
define('ninja meson scons bazel bazelisk buck2 pants msbuild ant autoconf automake autoreconf configure b2 bjam xmake premake5 node-gyp prebuildify', (call) => {
  const line = joined(call.args).text;
  if (/^(--version|-version|version|info|help|query .*|cquery .*|-list|-showsdks|-t (targets|query|clean).*)$/.test(line) && !STARTS.test(line)) return [go];
  return call.args.some((a) => STARTS.test(a.text)) ? [unread()] : oddOption(call.args.map((a) => (/^\/[a-z]+(:|$)/i.test(a.text) && call.name === 'msbuild' ? { ...a, text: `-${a.text.slice(1)}` } : a)));
});
tools('wasm-pack trunk pkg-config golangci-lint staticcheck govulncheck gotestsum gopls revive swag sqlc wire mockgen buf-lint', 'write', '--target: --release --cflags --libs --modversion --exists --out-name: --new-from-rev: --disable-all --enable: --enable-all --out-format: --tests= --public-url: --dist> --format: --checks: --junitfile> --jsonfile> -I:g:p: --timeout: --build-tags: --cflags-only-I --libs-only-L --static');
define('xcodebuild', ({ args }) => {
  const o = new Options(args, '_scheme: _project: _workspace: _configuration: _sdk: _destination: _target: _arch: _testPlan: _derivedDataPath> _archivePath> _exportPath> _resultBundlePath> _enableCodeCoverage: _jobs: _alltargets _parallelizeTargets _quiet _verbose _list _json _showBuildSettings _showsdks _showdestinations _version _allowProvisioningUpdates _exportArchive _exportOptionsPlist: _resolvePackageDependencies');
  if (o.strange !== null || !o.rest.every((a) => /^(build|clean|test|archive|analyze|install|build-for-testing|test-without-building|docbuild|(CODE_SIGNING_(ALLOWED|REQUIRED)|ONLY_ACTIVE_ARCH)=(YES|NO))$/.test(a.text))) return [unread()];
  return [go, ...filesOf(o)];
});
define('air', () => [is('package_code')]);

verbs('dart', { plain: 'analyze format fix compile create info pub test doc', code: 'run', spec: '-l:o> --set-exit-if-changed --apply --line-length:', rest: 'write' });
verbs('flutter', { plain: 'analyze build test pub clean create doctor devices emulators gen-l10n upgrade channel config precache screenshot logs', code: 'run drive', spec: '--release --profile --debug --flavor: --dart-define: --dart-define-from-file< --build-name: --build-number: --no-codesign --org: --platforms: --machine --update-goldens' });
verbs('swift', { plain: 'build test package format', code: 'run', spec: '--configuration: --package-path: --product: --enable-code-coverage --filter: --parallel --show-bin-path' });
verbs('mix', { plain: 'compile test deps.get deps.update deps.compile deps.tree deps.clean deps format new phx.new phx.server phx.routes phx.gen.html phx.gen.live phx.gen.context phx.gen.schema phx.gen.json phx.gen.auth phx.digest ecto.create ecto.migrate ecto.gen.migration ecto.migrations credo dialyzer help hex.info hex.outdated clean docs xref assets.build assets.setup release local.hex local.rebar archive.install', code: 'run do ecto.setup setup', exec: 'cmd', data: 'ecto.drop ecto.reset ecto.rollback', spec: '--only: --umbrella --no-ecto --no-html --warnings-as-errors --check-formatted --cover --failed --stale --trace --seed: --no-start --include: --exclude: --app: --sup --overwrite --step: -r:n:' });
define('elixir iex erl erlc rebar3 ocaml scala groovy julia guile racket sbcl clisp janet hy', ({ args }) => [args.length === 1 && /^-{1,2}(version|help|v|h)$/.test(args[0]?.text ?? '') ? go : unread()]);
define('ghc runghc', (call) => (call.args.some((a) => /^-(e|pgm|F|x|fplugin|package-db)|TemplateHaskell/.test(a.text)) || call.name === 'runghc' ? [unread()] : toolActs(call, `${SHARED} -OWi: -i: _Wall _Wextra _Werror _O2 _threaded _package: _outputdir> _dynamic _static --make`, 'write')));
verbs('cabal', { plain: 'build test update install init configure check sdist clean freeze outdated list info haddock bench', code: 'run repl', exec: 'exec', spec: '--enable-tests --disable-tests --enable-optimization= --only-dependencies --dependencies-only --lib' });
verbs('stack', { plain: 'build test install setup init new clean update path ls haddock bench upgrade', code: 'run ghci repl', exec: 'exec', spec: '--fast --pedantic --resolver: --file-watch --copy-bins --no-run-tests --system-ghc' });
verbs('zig', { plain: 'build-exe build-lib build-obj test fmt init version env targets ast-check translate-c fetch', code: 'build run', spec: '-O:D:lcf:I: _target: _mcpu= _femit-bin: _lc --release=' });
verbs('nim', { plain: 'c cpp js check compile doc', code: 'r e', spec: '-d:r --mm: --opt: --threads:' });
verbs('crystal', { plain: 'build spec tool init docs env version clear_cache', code: 'run play', spec: '--no-codegen --error-trace --static --release --order:' });
verbs('opam', { plain: 'install remove list show update upgrade switch pin init env info lint search config var', exec: 'exec', spec: '--deps-only --with-test --with-doc --locked --shell: --cli: --safe' });
verbs('dune', { plain: 'build test runtest fmt clean init describe install promote', code: 'exec utop', spec: '--root: --display: --auto-promote --profile:' });
verbs('sbt', { plain: 'compile test package clean update assembly scalafmt scalafmtAll scalafmtCheckAll reload projects dependencyTree doc testQuick stage dist', code: 'run runMain' });

// ---------------------------------------------------------------- pictures, sound, documents

const COMPUTES = /\b(movie|amovie|sendcmd|asendcmd|zmq|textfile|metadata=.*file|lut\w*=.*file|subtitles|ass|ladspa|frei0r|concat:|pipe:)/i;
define('ffmpeg', ({ args }) => {
  if (args.length === 1 || args.every((a) => /^-(version|hide_banner|codecs|formats|encoders|decoders|filters|h|help|hwaccels|pix_fmts|devices|list_devices|sources)$/.test(a.text))) return [go];
  const reads: Arg[] = [];
  const writes: Arg[] = [];
  const flags =
    /^-(y|n|hide_banner|nostdin|nostats|stats|an|vn|sn|dn|shortest|re|autorotate|noautorotate|copyts|ignore_unknown|accurate_seek|noaccurate_seek|bitexact)$/;
  const valued =
    /^-(c|codec|b|q|qscale|r|s|ss|sseof|t|to|f|vf|af|filter|filter_complex|lavfi|map|map_metadata|map_chapters|metadata|disposition|crf|preset|tune|profile|level|pix_fmt|ar|ac|g|bf|threads|frames|vframes|aframes|loop|framerate|aspect|movflags|loglevel|v|vsync|fps_mode|async|start_number|maxrate|minrate|bufsize|pass|passlogfile|vcodec|acodec|scodec|ab|vb|vol|strict|sws_flags|vtag|tag|quality|lossless|compression_level|row-mt|tile-columns|cpu-used|deadline|itsoffset|fflags|flags|rtbufsize|safe|probesize|analyzeduration|max_muxing_queue_size|hls_time|hls_list_size|segment_time|reset_timestamps|x264-params|x264opts|x265-params|sc_threshold|keyint_min|force_key_frames|video_size|sample_rate|channel_layout|stream_loop|init_hw_device|hwaccel|update|auto-alt-ref|application|vbr|color_primaries|color_trc|colorspace)(:[\w:]+)?$/;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === undefined || couldBeOption(a)) return [unread()];
    const next = args[i + 1];
    if (a.text === '-i' && next) {
      reads.push(next);
      i++;
    } else if (valued.test(a.text)) {
      if (!next || COMPUTES.test(next.text)) return [unread()];
      if (/^-passlogfile/.test(a.text)) writes.push(next);
      i++;
    } else if (!a.text.startsWith('-')) writes.push(a);
    else if (!flags.test(a.text) && a.text !== '-') return [unread(`Majarra does not know the option ${a.text.slice(0, 40)} of ffmpeg.`)];
  }
  // `concat:a|b`, `pipe:1` and `file:x` are words of ffmpeg's own.
  if ([...reads, ...writes].some((p) => /^(concat|concatf|subfile|crypto|data|async|cache|tee|md5|unix|ftp|sftp|srt|udp|rtp|tcp|tls|prompeg):/i.test(p.text))) return [unread()];
  return [
    { act: 'read', paths: reads.filter((p) => !isUrl(p)) },
    { act: 'write', paths: writes.filter((p) => !/^pipe:|^\/dev\/null$|^-$/.test(p.text)) },
  ];
});
define('convert magick mogrify montage composite compare gm', ({ name, args }) => {
  const verb = name === 'magick' && /^(convert|mogrify|montage|composite|compare|identify)$/.test(args[0]?.text ?? '') ? (args[0]?.text ?? '') : name;
  const rest = verb === name ? args : args.slice(1);
  // A name can carry the way it is read, and some of those start programs or fetch pages.
  if (rest.some((a) => couldBeOption(a) || /^(\w+:)?[|@]|^(msl|mvg|ephemeral|url|https?|ftp|pipe|x|show|win|print|scan|inline|ps|pdf|eps|video|mpeg):/i.test(a.text) || /^-(process|write|script|path|define|set|fx|authenticate|debug|log)$/i.test(a.text))) return [unread()];
  const files = rest.filter((a) => !/^[-+]/.test(a.text) && /[./\\~]/.test(a.text) && !/^[\w%#(),.+-]*\d[\w%#(),.+!^<>-]*$/.test(a.text));
  if (verb === 'identify') return [{ act: 'read', paths: files }];
  return verb === 'mogrify' ? [{ act: 'write', paths: files }] : [{ act: 'read', paths: files.slice(0, -1) }, { act: 'write', paths: rest.slice(-1) }];
});
define('pandoc', (call) => {
  const engine = call.args.flatMap((a, i) => (/^--pdf-engine(=|$)/.test(a.text) ? [a.text.includes('=') ? from(a, 13) : (call.args[i + 1] ?? arg(''))] : []));
  if (engine.some((e) => !/^(xelatex|pdflatex|lualatex|tectonic|weasyprint|wkhtmltopdf|typst|context)$/.test(e.text))) return [unread()];
  return toolActs(call, `${SHARED} -f:r:t:w:o>sV:M:H<B<A<Nc: --from: --to: --read: --write: --standalone --toc --toc-depth: --metadata: --metadata-file< --template< --css: --highlight-style: --number-sections --embed-resources --self-contained --mathjax= --mathml --katex= --wrap: --columns: --reference-doc< --extract-media> --resource-path: --slide-level: --shift-heading-level-by: --citeproc --bibliography< --csl< --variable: --reference-links --markdown-headings: --list-input-formats --list-output-formats --include-in-header< --include-before-body< --include-after-body< --file-scope --no-highlight --dpi: --pdf-engine:`, 'read');
});
define('pdflatex xelatex lualatex latexmk tectonic typst bibtex biber', (call) => (call.args.some((a) => /shell-escape|write18|^-e$|^-r$|\\|latex=/.test(a.text)) ? [unread()] : toolActs(call, `${SHARED} _pdf _interaction: _interaction= _halt-on-error _output-directory> _jobname: _synctex= _quiet _silent _c _C _xelatex _lualatex _pvc _file-line-error _shell-restricted --outdir>`, 'write')));
tools('tesseract', 'write', '-l: --psm: --oem: --dpi:');
/** The last word is the file that is made. */
define('wkhtmltopdf wkhtmltoimage weasyprint rsvg-convert cwebp dwebp avifenc sox qpdf pdftk pdftoppm pdfunite pdfseparate pdftocairo mutool ps2pdf dot neato fdp gs inkscape soffice libreoffice gifsicle exiv2 potrace ditaa mmdc plantuml d2 vtracer', (call) => {
  const { name, args } = call;
  if (args.some((a) => couldBeOption(a) || STARTS.test(a.text) || /^\|/.test(a.text)) || (name === 'gs' && args.some((a) => /^-(c|dNOSAFER|I)|%(pipe|stdin)/.test(a.text))) || (/office$/.test(name) && args.some((a) => /macro:|^(-accept|vnd\.)|^-env/i.test(a.text))) || (name === 'sox' && args.some((a) => /^["']?\|/.test(a.text)))) return [unread()];
  const glued = args.flatMap((a) => (/^-(o|T|sOutputFile=|-o=|-output=|-outdir=|-export-filename=)./.test(a.text) && !/^-T\w+$/.test(a.text) ? [from(a, /^-(o|sOutputFile=|-\w[\w-]*=)/.exec(a.text)?.[0].length ?? 0)] : []));
  const after = args.filter((_, i) => /^(-o|--output|--outdir|--export-filename)$/.test(args[i - 1]?.text ?? ''));
  const paths = plainArgs(args).filter((a) => /[./\\~]/.test(a.text) && !isUrl(a));
  const out = [...glued, ...after];
  return [
    { act: 'read', paths },
    { act: 'write', paths: out.length > 0 ? out : [...paths.slice(-1), arg('.')] },
  ];
});
tools('optipng pngquant jpegoptim jpegtran oxipng zopflipng', 'write', '-o:m:S:i:kP --quality: --ext: --speed: --strip-all --strip= --strip: --max: --max= --nofs --skip-if-larger --all-progressive --lossless --zopfli --preserve --dest>');
define('yt-dlp youtube-dl', (call) => (call.args.some((a) => /cookies|netrc|username|password|config|batch/.test(a.text)) ? [unread()] : toolActs(call, `-f:o:x:P>FJjqviwkNUr:S:a: --format: --extract-audio --audio-format: --audio-quality: --output: --write-subs --write-auto-subs --sub-langs: --sub-lang: --skip-download --list-formats --dump-json --print: --no-playlist --yes-playlist --playlist-items: --merge-output-format: --recode-video: --embed-thumbnail --embed-metadata --embed-subs --write-thumbnail --write-info-json --restrict-filenames --no-warnings --quiet --simulate --limit-rate: --retries: --continue --paths> --flat-playlist --convert-subs: --no-overwrites --version --update`, 'text')));
tools('hugo jekyll zola eleventy hexo gridsome bridgetown', 'write', '-Dds:b:EF --minify --buildDrafts --buildFuture --baseURL: --source: --destination> --gc --theme: --bind: --livereload --incremental --drafts --input: --serve --cleanDestinationDir --disableFastRender --navigateToChanged --appendPort= --baseurl: --passthroughall --formats:');
define('caddy', (call) => {
  const [verb, ...rest] = call.args;
  if (verb?.text === 'file-server') return known('-bvl:r: --root: --listen: --browse --domain: --templates --access-log --debug --no-compress --precompressed= --file-limit: --reveal-symlinks', (o) => [{ act: 'share', folders: o.values('r', 'root').length > 0 ? o.values('r', 'root') : [arg('.')] }])({ ...call, args: rest });
  return [/^(run|start|reload|adapt|validate|fmt|version|list-modules|environ|stop|hash-password|help)$/.test(verb?.text ?? '') ? (/^(run|start|reload)$/.test(verb?.text ?? '') ? is('service') : go) : unread()];
});
tools('actionlint shellcheck hadolint tflint checkov trivy semgrep gitleaks grype syft opa conftest kubeconform kubeval kube-linter kubescape terraform-docs infracost vale write-good dockle dive ajv spectral redocly swagger swagger-cli openapi-generator openapi-generator-cli', 'read', '-s:x:e:S:P:d<g:i<o>t:a --severity: --shell: --external-sources --exclude: --enable: --source-path: --failure-threshold: --framework: --directory: --file< --compact --scanners: --ignore-unfixed --exit-code: --input< --no-banner --redact --report-format: --report-path> --exclude-dir: --metrics: --error --json-output> --additional-properties: --package-name: --ruleset< --fail-severity: --skip-validate-spec --generator-name: --input-spec<');
tools('qrencode figlet toilet lolcat cowsay hey ab wrk k6 vegeta bombardier oha autocannon', 'load', '-n:c:d:H:T:s:z:q:m:D<A:i:l:f:w:r:a:k --duration: --vus: --iterations: --latency --rate: --out: --connections: --pipelining: --summary-export>');
define('redis-server postgres mongod mysqld traefik minio mailhog mailpit localstack elasticsearch influxd etcd consul nats-server rabbitmq-server', (call) => oddOption(call.args.filter((a) => !/^(--port|--bind|-p|\d+)$/.test(a.text))));
define('code cursor subl zed idea webstorm', ({ args }) => [args.every((a) => a.known && !/^-/.test(a.text)) || args.every((a) => /^(--list-extensions|--version|--status|-r|-n|-g|--goto|--wait|--diff|--install-extension)$/.test(a.text) || !/^-/.test(a.text)) ? { act: 'read', paths: args.filter((a) => /[/\\~]/.test(a.text)) } : unread()]);
define('openssl', (call) => {
  const [verb, ...rest] = call.args;
  if (showsCertificate(call.args)) {
    return known('_in: _out> _noout _text _subject _issuer _dates _enddate _startdate _fingerprint _checkend: _serial _sha256 _sha1 _md5 _outform: _inform: _pubkey _purpose _ext: _nameopt: _certopt: _email _modulus _hash _checkhost: _checkip:', (o) => [go, { act: 'write', paths: o.paths('>') }])({ ...call, args: rest });
  }
  const o = new Options(rest, '-hd _base64 _hex _out> _in< _inkey< _noout _text _subject _issuer _dates _enddate _startdate _fingerprint _checkend: _serial _sha256 _sha384 _sha512 _sha1 _md5 _r _hmac: _nodes _new _x509 _newkey: _keyout> _days: _subj: _addext: _key< _outform: _inform: _pubout _algorithm: _pkeyopt: _name: _genkey _verify: _signature< _CAfile< _connect: _servername: _showcerts _brief _tls1_2 _tls1_3 _alpn: _starttls: _pubin _check _modulus _aes-256-cbc _pbkdf2 _salt _d _e _a _A _iter: _nocerts _nokeys _clcerts _export _legacy _passout: _passin: _quiet _purpose _ext: _nameopt: _certopt: _verify_return_error');
  // -engine and -provider load a library.
  if (o.strange !== null || verb?.known === false || !/^(rand|dgst|sha\d*|md5|base64|enc|x509|req|genrsa|genpkey|ecparam|rsa|ec|pkey|pkcs12|pkcs8|verify|s_client|version|ciphers|dhparam|speed|list|help|crl|asn1parse|prime|passwd|)$/.test(verb?.text ?? '')) return [unread()];
  return [...filesOf(o), { act: 'read', paths: o.rest.filter((a) => /[./\\~]/.test(a.text)) }, ...(verb?.text === 's_client' ? [{ act: 'send' as const, files: [], text: [], piped: true }] : [])];
});
const PYTHON_TOOLS = words('pip pytest unittest black ruff flake8 mypy pylint isort coverage bandit tox nox build twine uvicorn gunicorn hypercorn flask django-admin streamlit jupyter mkdocs alembic celery poetry uv pipx autopep8 yapf pyupgrade');
define('ngrok cloudflared lt localtunnel tunnelmole bore', () => [is('port', 'This opens this computer to the internet.')]);
define('java', ({ args }) => [args.length === 1 && /^-(-?version|help)$/.test(args[0]?.text ?? '') ? go : unread('Start it through its build tool, such as gradle run or mvn exec.')]);

/** Tasks that empty or drop a database or take its changes back, by the name the tool gives them. */
const DATA_TASK =
  /^((db:)?(drop|reset|wipe|purge|truncate|schema:load|structure:load|setup|rollback|down|migrate:down|migrate:redo)(:\w+)?|migrate:(fresh|reset|refresh|rollback|undo|down)(:all)?|db:migrate:(reset|down|redo|undo(:all)?)|db:seed:undo(:all)?|migration:(revert|rollback|down)|schema:drop|schema:sync|flush|reset_db|sqlflush|database:drop|ecto\.(drop|reset)|downgrade|dropDatabase|drop-all|undo|clean|zero|--force-reset|--accept-data-loss|--fake-zero)$/i;
export const dataTask = (args: readonly Arg[]): Act | null => (args.some((a) => DATA_TASK.test(a.text)) ? is('data') : null);
/** Tasks of the frameworks' own command that only make, show, serve or bring a database up to date. */
const PLAIN_TASK =
  /^(|server|s|start|dev|serve|routes|route:\S+|test|test:\S+|spec|about|version|new|g|generate|gen|gen:\S+|make:\S+|create|create:\S+|init|init-config|assets:(precompile|clean)|tmp:\S+|log:clear|stats|notes|zeitwerk:check|db:(migrate|create|seed|seed:all|migrate:status|migrate:all|version|prepare|schema:dump|pull|generate|studio|push|show|table|monitor)|migrate|migrate:(up|latest|make|status|list|currentVersion|install)|migration|migration:\S+|migrations?|up|status|upgrade|revision|current|history|heads|branches|show|stamp|check|validate|info|repair|update|makemigrations|showmigrations|collectstatic|createsuperuser|runserver|compilemessages|makemessages|sqlmigrate|startapp|startproject|loaddata|dumpdata|optimize|optimize:clear|config:(cache|clear)|cache:(clear|table|forget)|view:(cache|clear)|event:(cache|clear)|key:generate|storage:link|queue:(work|listen|restart|failed|retry|table)|schedule:(run|list|work)|list|help|package:discover|vendor:publish|tinker|studio|introspect|pull|push|export|seed:(run|make)|latest|format|doctrine:\S+|cache:\S+|debug:\S+|lint:\S+|wait|dump|load)$/i;
function projectTask(call: Call): Act[] {
  const { args } = call;
  const verb = plainArgs(args)[0];
  const data = dataTask(args);
  if (data) return [data];
  if (args.some((a) => STARTS.test(a.text) && !/^--command/.test(a.text)) || verb?.known === false) return [unread()];
  if (/^(runner|r|console|c|dbconsole|db|shell|tinker|execute|dbshell|sql)$/.test(lower(verb))) return [unread('Write it as a file of the project that can be read, and run that.')];
  return PLAIN_TASK.test(verb?.text ?? '') && !args.some((a) => /^-/.test(a.text) && strangeValue(from(a, a.text.includes('=') ? a.text.indexOf('=') + 1 : 1)) && /=/.test(a.text)) ? [go] : oddOption(args);
}
define('rails sequelize sequelize-cli knex typeorm typeorm-ts-node-commonjs typeorm-ts-node-esm mikro-orm doctrine django-admin alembic flyway liquibase dbmate goose migrate drizzle-kit hanami artisan prisma sqlx diesel sea-orm-cli atlas node-pg-migrate db-migrate umzug', projectTask);
define('prisma', (call) => {
  const line = joined(call.args).text;
  return /\bmigrate\s+reset\b/.test(line) ? [is('data')] : /\bexecute\b/.test(line) ? [unread()] : projectTask(call);
});
define('rake', (call) => {
  const task = dataTask(call.args);
  if (task) return [task];
  return call.args.some((a) => /^-[erIpEfR]/.test(a.text) || STARTS.test(a.text)) ? [unread()] : call.args.every((a) => /^(-[TPv]|--(tasks|version|prereqs|dry-run)|-n)$/.test(a.text)) && call.args.length > 0 ? [go] : [...loaded([arg('Rakefile')], 'ruby'), ...oddOption(call.args.filter((a) => !/^[\w:-]+$/.test(a.text)))];
});
tools('rspec rubocop minitest brakeman reek standardrb erb_lint bundler-audit', 'load', '-f:e:t:r:a:A:I:bw: --format: --example: --tag: --require: --seed: --order: --fail-fast= --only-failures --next-failure --auto-correct --autocorrect --autocorrect-all --auto-gen-config --parallel --backtrace --only: --except:');

// ---------------------------------------------------------------- packages of a project

/** The words of a program that is not known, read as if it ran them. */
function told(args: readonly Arg[]): Act[] {
  if (args.some((a) => STARTS.test(a.text))) return [unread()];
  const at = args.findIndex((a) => isProgram(a.text) && !/^(test|build|dev|start|serve|init|new|create|format|lint|info|install|service|file|at|look|time|script|compare|convert|date|link|split|join|paste|factor|users|who|w|locale|host|view|open|code|sync|print|set|export|import)$/.test(a.text));
  const lines = args.filter((a) => /\s/.test(a.text) && isProgram(a.text.trim().split(/\s/)[0] ?? ''));
  return [...(at === -1 ? [] : [{ act: 'argv' as const, args: args.slice(at) }]), ...lines.map((text): Act => ({ act: 'text', text, shell: 'posix' }))];
}
const npx: Handler = ({ args }) => {
  const o = new Options(args, '-p:c:w:yq --package: --call: --workspace: --yes --no --no-install --quiet --bun --silent --ignore-existing --prefer-offline --prefer-online --python: --from: --with: --with-requirements< --isolated --allow-build:', true);
  if (o.strange !== null) return [unread()];
  const text = o.values('c', 'call')[0];
  if (text) return [{ act: 'text', text, shell: 'posix' }];
  return o.head.some(couldBeOption) ? [unread()] : packaged(o.rest);
};
/** Packages whose name is not the name of the program Majarra knows. */
const PACKAGE_PROGRAMS: Readonly<Record<string, string>> = { 'aws-cdk': 'cdk', 'netlify-cli': 'netlify', 'firebase-tools': 'firebase', '@tailwindcss/cli': 'tailwindcss', '@biomejs/biome': 'biome', '@playwright/test': 'playwright', '@angular/cli': 'ng', '@nestjs/cli': 'nest', typescript: 'tsc', '@railway/cli': 'railway', '@expo/cli': 'expo', '@electron/asar': 'asar', 'eas-cli': 'eas', '@redocly/cli': 'redocly', '@capacitor/cli': 'cap', '@changesets/cli': 'changeset', '@commitlint/cli': 'commitlint', '@graphql-codegen/cli': 'graphql-codegen' };
/** A program of a package: its own code is not read, but what it is told to run is. */
export function packaged(args: readonly Arg[]): Act[] {
  const [program, ...rest] = args;
  if (!program) return [go];
  if (program.known && /\s/.test(program.text)) return [{ act: 'text', text: joined(args), shell: 'posix' }];
  if (!program.known || /^[.~/\\]|:/.test(program.text)) return [unread()];
  const whole = program.text.replace(/(?<=.)@.*$/, '').toLowerCase();
  const name = PACKAGE_PROGRAMS[whole] ?? whole.replace(/^@[^/]+\//, '');
  if (isProgram(name)) return [is('packages'), { act: 'argv', args: [arg(name), ...rest] }];
  return [...told(rest), ...oddOption(rest)];
}
define('npx bunx pnpx uvx', npx);
verbs('nest', { plain: 'build start new generate g info add', spec: '--watch --path: --no-spec --flat' });
verbs('shadcn shadcn-ui', { plain: 'add init diff build search view list', spec: '-yoac: --overwrite --all --cwd: --base-color: --src-dir --css-variables' });
const REGISTRIES = /^(registry\.npmjs\.org|registry\.yarnpkg\.com|npm\.pkg\.github\.com|npm\.jsr\.io|pypi\.org|files\.pythonhosted\.org|test\.pypi\.org|download\.pytorch\.org|rubygems\.org|index\.crates\.io|crates\.io|repo\.packagist\.org|api\.nuget\.org|repo\.maven\.apache\.org|conda\.anaconda\.org)$/;
export const registry = (address: string): boolean => {
  const url = URL.canParse(address) ? new URL(address) : null;
  return url?.protocol === 'https:' && url.username === '' && url.port === '' && REGISTRIES.test(url.hostname);
};
/** Where the program works instead of the folder it is in. */
const ELSEWHERE = /^(?:--(?:prefix|dir|cwd|working-dir|directory|project|install-dir)(?:=|$)|-C)(.*)$/;
const MANIFEST: Readonly<Record<string, string>> = { npm: 'package.json', pnpm: 'package.json', yarn: 'package.json', bun: 'package.json', composer: 'composer.json', cargo: 'Cargo.toml', go: 'go.mod', uv: 'pyproject.toml', poetry: 'pyproject.toml', pdm: 'pyproject.toml', hatch: 'pyproject.toml', rye: 'pyproject.toml' };
/** What an install does beyond the packages of this project: work in another folder, or run code that comes from no known registry. */
export function installs({ name, args }: Call): Act[] {
  const folders = args.flatMap((a, i) => {
    const attached = ELSEWHERE.exec(a.text)?.[1] ?? (name === 'gem' && a.text === '-i' ? '' : null);
    const folder = attached === null ? undefined : attached === '' ? args[i + 1] : from(a, a.text.length - attached.length);
    return folder ? [{ ...folder, text: `${folder.text.replace(/[/\\]+$/, '')}/${MANIFEST[name] ?? 'packages'}` }] : [];
  });
  const odd = args.some((a, i) => {
    const before = args[i - 1]?.text ?? '';
    return (
      !a.known ||
      (a.text.match(/[a-z][\w+.-]*:\/\/[^\s'"]*/gi) ?? []).some((address) => !registry(address)) ||
      /(^|@ ?)(git\+|(git|github|gitlab|bitbucket|gist|file|link|portal):)|^--(git|find-links|trusted-host)(=|$)|^([/~]|\.\.([/\\]|$)|[A-Za-z]:[/\\])|^git@/.test(a.text) ||
      (/^(-f|--find-links)$/.test(before) && /[/\\]|\.html?$/.test(a.text)) ||
      (/^(npm|pnpm|yarn|bun)$/.test(name) && /^[\w.-]+\/[\w.-]+(#.*)?$/.test(a.text) && !/^(-[CFw]|--(filter|filter-prod|workspace|prefix|dir|cwd))$/.test(before))
    );
  });
  return [...(folders.length > 0 ? [{ act: 'write' as const, paths: folders }] : []), ...(odd ? [is('package_code')] : [])];
}
const NODE_PACKAGES =
  /^(i|install|ci|cit|it|install-test|add|remove|rm|r|un|uninstall|up|update|upgrade|dedupe|prune|link|unlink|ln|rebuild|import|audit|outdated|ls|list|ll|la|view|info|show|search|pack|init|create|version|why|explain|fund|doctor|ping|whoami|root|prefix|bin|help|get|fetch|store|patch|patch-commit|licenses|cache|publish|dist-tag|deprecate|setup|self-update|workspaces|query|completion|approve-builds|catalog)$/;
/** The project's own scripts that a verb starts by itself. */
const HOOKS: readonly (readonly [RegExp, readonly string[]])[] = [
  [/^(i|install|ci|cit|it|install-test|add|up|update|upgrade|rebuild|dedupe|prune|remove|rm|r|un|uninstall|link|ln)$/, ['pnpm:devPreinstall', 'preinstall', 'install', 'postinstall', 'prepublish', 'prepare']],
  [/^(pack|publish)$/, ['prepublishOnly', 'prepack', 'prepare', 'postpack', 'publish', 'postpublish']],
  [/^version$/, ['preversion', 'version', 'postversion']],
];
const NODE_SPEC =
  '-C:w=sqvrgDSPEOBdiy --prefix: --dir: --cwd: --workspace: --workspaces --include-workspace-root --workspace-root --loglevel: --registry: --reporter: --silent --quiet --verbose --recursive --global --if-present --no-color --color --parallel --stream --aggregate-output --json --yes --frozen-lockfile --no-frozen-lockfile --prefer-offline --offline --immutable';
const NODE_MORE = `${NODE_SPEC} -f:l:o:p:m:n:L: --save --save-dev --save-exact --save-optional --save-peer --save-prod --save-prefix: --no-save --dev --exact --optional --peer --prod --production --omit: --include: --depth: --force --legacy-peer-deps --strict-peer-deps --no-audit --no-fund --audit= --fund= --audit-level: --ignore-scripts --package-lock-only --no-package-lock --no-optional --long --all --parseable
  --access: --tag: --otp: --dry-run --provenance --no-git-checks --no-git-tag-version --message: --preid: --latest --interactive --shamefully-hoist --no-verify-store-integrity --lockfile-only --fix-lockfile --fix --ignore-engines --non-interactive --network-timeout: --cache: --pack-destination> --template: --scope: --packages: --link-workspace-packages --hoist --node-linker: --frozen --no-cache --trust --allow-build: --workspace-concurrency: --only-allow: --mode: --check-files --check-cache --inline-builds`;
define('npm pnpm yarn bun', (call) => {
  const { name, args } = call;
  const o = new Options(args, `${NODE_SPEC}${name === 'pnpm' ? ' -F: --filter: --filter-prod: --shell-mode' : ''}`, true);
  if (o.strange !== null || o.has('shell-mode') || o.head.some(couldBeOption) || args.some((a) => /^--(script-shell|node-options|shell-emulator|globalconfig|userconfig)/.test(a.text))) return [unread()];
  const [verb, ...rest] = o.rest;
  // The scripts of other packages of the project are not in the file that is read here.
  const others = o.has('F', 'filter', 'filter-prod', 'r', 'recursive', 'workspaces', 'w', 'workspace') || rest.some((a) => /^(-r|-w|--(recursive|workspaces?)(=.*)?|--filter(=.*)?)$/.test(a.text) && !rest.slice(0, rest.indexOf(a)).some((b) => b.text === '--'));
  // `npm run x --prefix dir` works in that folder too.
  const at = [...o.values('C', 'prefix', 'dir', 'cwd'), ...new Options(rest, '--prefix:').values('prefix')][0];
  const script = (names: readonly string[], more: readonly Arg[] = []): Act[] => (others ? [is('package_code'), ...told(more)] : [{ act: 'script', names, args: more.filter((a) => a.text !== '--'), ...(at && { at }) }]);
  if (!verb) return name === 'yarn' ? [is('packages'), { act: 'script', names: HOOKS[0]?.[1] ?? [], ...(at && { at }), or: [] }] : [go];
  if (!verb.known) return [unread()];
  const v = verb.text;
  if (/^(run|run-script|rum|urn|task)$/.test(v)) {
    const target = plainArgs(rest)[0];
    if (!target) return [go];
    if (!target.known) return [unread()];
    return name === 'bun' && /[./\\]/.test(target.text) ? [{ act: 'file', path: target, lang: 'js' }] : script([target.text], rest.slice(rest.indexOf(target) + 1));
  }
  if (name === 'bun' && v === 'test') return toolActs({ ...call, args: rest }, SHARED, 'load');
  if (/^(test|t|tst|start|stop)$/.test(v)) return script([v.startsWith('t') ? 'test' : v], rest);
  if (v === 'restart') return script(['stop', 'start', 'restart']);
  // yarn 1 hands the words to a shell.
  if (name === 'yarn' && v === 'exec') return rest.length > 0 ? [{ act: 'text', text: joined(rest.filter((a) => a.text !== '--')), shell: 'posix' }] : [unread()];
  if (v === 'node' && name !== 'npm') return inner([arg('node'), ...rest]);
  if (/^(exec|x|dlx)$/.test(v)) return npx({ ...call, args: rest[0]?.text === '--' ? rest.slice(1) : rest });
  if (v === 'token') return [floor('credential')];
  if (/^(login|adduser|logout|profile|owner|access|team|org|hook)$/.test(v)) return [is('users')];
  if (v === 'unpublish') return [is('data')];
  if (/^(config|c|set)$/.test(v)) {
    const line = joined(rest).text;
    if (/shell|node-options|_auth|token|password|prefix|globalconfig|userconfig/i.test(line)) return [unread()];
    return [/\b(get|list|ls)\b/.test(line) ? go : is('settings')];
  }
  if (/^(pkg|set-script)$/.test(v)) return [{ act: 'write', paths: [arg('package.json')] }];
  if (NODE_PACKAGES.test(v)) {
    const given = new Options(rest, NODE_MORE + (name === 'pnpm' ? ' -F: --filter:' : ''));
    const everywhere = o.has('g', 'global') || given.has('g', 'global') || (name === 'yarn' && v === 'global');
    const hooks = everywhere || given.has('ignore-scripts') ? undefined : HOOKS.find(([verbs]) => verbs.test(v))?.[1];
    return [
      ...(given.strange === null ? [is(everywhere ? 'system_packages' : 'packages')] : oddOption(rest.filter((a) => a.text.startsWith('-')))),
      ...(everywhere && given.strange !== null ? [is('system_packages')] : []),
      ...filesOf(given),
      ...(hooks ? [{ act: 'script' as const, names: hooks, ...(at && { at }), or: [] }] : []),
    ];
  }
  if (name === 'bun' && v === 'build') return toolActs({ ...call, args: rest }, SHARED, 'write');
  if (name === 'bun' && /\.[cm]?[jt]sx?$/.test(v)) return [{ act: 'file', path: verb, lang: 'js' }];
  if (others) return script([v], rest);
  // `pnpm vite`, `yarn build`: a script of the project, or one of its programs.
  return name === 'npm' ? [unread()] : [{ act: 'script', names: [v], args: rest, or: o.rest, ...(at && { at }) }];
});
const PIP = '-r<c<e:Uqvtyf:i:t>I --requirement< --constraint< --editable: --upgrade --quiet --verbose --yes --index-url: --extra-index-url: --find-links: --no-deps --no-cache-dir --user --pre --force-reinstall --ignore-installed --no-build-isolation --only-binary: --no-binary: --platform: --python-version: --dest> -d>w> --wheel-dir> --upgrade-strategy: --format: --outdated --not-required --local --all --prefer-binary --disable-pip-version-check --no-input --root-user-action: --use-pep517 --config-settings: --progress-bar: --exclude: --files --target> --break-system-packages --timeout: --retries: --trusted-host: --report> --dry-run --require-hashes --no-index --python: --include-deps --fetch-python: --suffix: --system-site-packages --no-warn-script-location --exists-action:';
define('pip pip3 pipx', (call) => {
  const [verb, ...rest] = call.args;
  if (verb && /^(--version|-V|--help|help)$/.test(verb.text)) return [go];
  if (lower(verb) === 'run' && call.name === 'pipx') {
    const o = new Options(rest, '--spec: --python: --no-cache --pip-args: --verbose', true);
    const file = o.rest[0];
    if (o.strange !== null || !file) return [unread()];
    return /\.py$/.test(file.text) ? inner([arg('python'), ...o.rest]) : packaged(o.rest);
  }
  const o = new Options(rest, PIP);
  if (o.strange !== null) return verb?.known === true && /^(install|uninstall|upgrade|download|wheel|list|show|freeze|check)$/.test(lower(verb)) ? oddOption(rest) : [unread()];
  if (/^(install|uninstall|upgrade|download|wheel|inject|ensurepath|reinstall)$/.test(lower(verb))) return [is(o.has('break-system-packages') ? 'system_packages' : 'packages'), ...filesOf(o)];
  if (lower(verb) === 'config') return [/^(list|get|debug)$/.test(o.rest[0]?.text ?? '') ? go : unread()];
  return [/^(|list|show|freeze|check|index|search|cache|debug|environment|inspect|hash)$/.test(lower(verb)) ? go : unread()];
});
/** `poetry run x`: the program after the word starts; `uv run x.py` and `uv run -m x` start Python. */
const project =
  (run: RegExp, packages: RegExp, spec = ''): Handler =>
  (call) => {
    const o = new Options(call.args, `-qv --quiet --verbose --no-interaction --no-ansi ${spec}`, true);
    const [verb, ...rest] = o.rest;
    if (o.strange !== null || o.head.some(couldBeOption) || verb?.known === false) return [unread()];
    if (!verb) return [go];
    if (!run.test(verb.text)) {
      if (!packages.test(verb.text)) return [unread()];
      return rest.some((a) => STARTS.test(a.text)) ? [unread()] : [is('packages')];
    }
    const program = new Options(rest, `${spec} -p:mn:qv --with: --with-requirements< --with-editable: --python: --from: --module --no-sync --frozen --locked --isolated --no-project --extra: --group: --all-extras --dev --no-dev --name: --script --no-capture-output --live-stream --active --refresh`, true);
    if (program.strange !== null || program.head.some(couldBeOption)) return [unread()];
    const module = program.has('m', 'module');
    const file = program.has('script') || /\.py$/.test(program.rest[0]?.text ?? '');
    return inner([...(module ? [arg('python'), arg('-m')] : file ? [arg('python')] : []), ...program.rest]);
  };
const uv = project(/^run$/, /^(add|remove|sync|lock|init|venv|build|publish|python|cache|version|tree|export|help|self|tool|format)$/, '--directory: --project: --no-cache --offline --color:');
define('uv', (call) => {
  const [verb, sub, ...rest] = call.args;
  if (verb?.text === 'pip') return programActs({ ...call, name: 'pip', args: call.args.slice(1) }) ?? [unread()];
  if (verb?.text === 'tool' && sub?.text === 'run') return npx({ ...call, args: rest });
  return verb?.text === 'python' && sub?.text === 'uninstall' ? [is('system_packages')] : uv(call);
});
define('poetry pdm hatch pipenv rye', project(/^run$/, /^(install|add|remove|update|lock|sync|build|publish|init|new|show|check|env|version|export|graph|uninstall|clean|test|fmt|search|about|self|cache)$/, '-C:P: --directory: --project:'));
define('bundle', project(/^exec$/, /^(install|update|add|remove|check|outdated|lock|show|info|init|clean|package|cache|list|audit|binstubs)$/));
define('conda mamba micromamba', project(/^run$/, /^(install|create|update|remove|env|list|info|search|init|activate|deactivate|clean|export|upgrade|shell)$/));
define('composer', ({ args }) => {
  const verb = lower(plainArgs(args)[0]);
  if (/^(run|run-script|exec|global|config)$/.test(verb)) return [unread()];
  if (!/^(|install|i|update|u|require|r|remove|dump-autoload|dumpautoload|show|outdated|validate|audit|create-project|init|why|why-not|depends|search|about|diagnose|fund|licenses|status|clear-cache|check-platform-reqs|bump|reinstall|suggests|--version)$/.test(verb)) return /^[\w:-]+$/.test(verb) ? [is('package_code')] : [unread()];
  return [is('packages')];
});
define('gem cpan cpanm luarocks nuget pod carthage vcpkg conan bower jspm sdk', ({ args }) => {
  const verb = lower(plainArgs(args)[0]);
  if (args.some((a) => STARTS.test(a.text) || /^-(e|E|I|P)$|post-?install|--config/.test(a.text))) return [unread()];
  return [/^(exec|run|shell|look|make|config|sources|trunk|build)$/.test(verb) ? unread() : is('packages')];
});
define('nvm fnm volta pyenv rbenv goenv rustup', ({ args }) => [/^(exec|run|which-command|init|hook|rehash)$/.test(lower(plainArgs(args)[0])) ? unread('Start the program itself.') : is('packages')]);
/** Flags that hand options on to the linker and the compiler: only plain ones. */
const plainFlags = (o: Options): boolean => o.values('ldflags', 'gcflags', 'asmflags', 'gccgoflags').every((v) => v.known && !/ext(ld|ar|flags)|toolexec|plugin/.test(v.text));
define('go', (call) => {
  const [first, ...rest] = call.args;
  const verb = lower(first);
  if (first && couldBeOption(first)) return [unread()];
  if (verb === 'generate') return [unread('Run what go generate would start by hand, one command at a time.')];
  if (verb === 'env') return [rest.some((a) => /^-[wu]$/.test(a.text)) ? unread() : go];
  if (verb === 'tool') return [/^(cover|pprof|nm|objdump|dist|)$/.test(rest[0]?.text ?? '') && !rest.some((a) => STARTS.test(a.text)) ? go : unread()];
  if (!/^(build|run|test|vet|fmt|get|install|mod|work|clean|list|doc|version|help|fix|telemetry|)$/.test(verb)) return [unread()];
  if (verb === 'fmt' || verb === 'version' || verb === 'help' || verb === 'doc' || verb === '') return [go];
  // What stands after the package of `go run`, and after -args, belongs to the program.
  const cut = rest.findIndex((a) => a.text === '-args');
  const o = new Options(
    cut === -1 ? rest : rest.slice(0, cut),
    `-anvxiuco>C:m _o> _race _msan _cover _v _x _n _a _work _trimpath _buildvcs= _ldflags: _gcflags: _asmflags: _tags: _mod: _modfile: _p: _run: _bench: _benchmem _benchtime: _count: _cpu: _short _timeout: _failfast _json _list: _parallel: _shuffle: _skip: _coverprofile> _covermode: _coverpkg: _cpuprofile> _memprofile> _blockprofile> _trace> _outputdir> _fuzz: _fuzztime: _vet: _u _t _e _m _f: _deps _test _buildmode: _installsuffix: _pkgdir: _C: _modcache _cache _testcache _fuzzcache _go: _compat: _require: _replace: _droprequire: _dropreplace: _module: _fmt _pgo: _diff _r _fix`,
    verb === 'run',
  );
  if (o.strange !== null) return [unread(`Majarra does not know the option ${o.strange} of go.`)];
  if (!plainFlags(o)) return [unread()];
  const paths = [...filesOf(o)];
  if (verb === 'run') return [is('package_code'), ...paths, { act: 'read', paths: o.rest.slice(0, 1) }];
  return [is(/^(get|install|mod|work)$/.test(verb) ? 'packages' : 'packages'), ...paths];
});
define('cargo', (call) => {
  const args = call.args[0]?.text.startsWith('+') ? call.args.slice(1) : call.args;
  const cut = args.findIndex((a) => a.text === '--');
  const own = cut === -1 ? args : args.slice(0, cut);
  const verb = lower(plainArgs(own)[0]);
  if (/^(login|logout)$/.test(verb)) return [floor('credential')];
  if (/^(yank|owner)$/.test(verb)) return [is('remote_history')];
  const o = new Options(own, '-rp:F:j:qvZ:C: --release --workspace --all --all-features --no-default-features --features: --package: --exclude: --bin: --bins --lib --example: --examples --test: --tests --bench: --benches --all-targets --target: --target-dir> --profile: --jobs: --keep-going --locked --offline --frozen --message-format: --manifest-path< --no-run --no-fail-fast --doc --open --no-deps --quiet --verbose --color: --fix --allow-dirty --allow-staged --check --all-files --dev --build --optional --rename: --path: --git: --branch: --tag: --rev: --version: --force --root> --edition: --name: --vcs: --lib --dry-run --token: --registry: --index: --precise: --depth: --invert: --duplicates --edges: --no-verify --list --aggressive --timings --future-incompat-report --recursive --ignore-rust-version --bins --set-version: --prefix: --emit: --no-dev --component:');
  if (o.has('token')) return [floor('credential')];
  if (o.strange !== null) return [unread(`Majarra does not know the option ${o.strange} of cargo.`)];
  if (/^(run|r)$/.test(verb)) return [is('package_code'), ...filesOf(o)];
  if (!/^(|build|b|check|c|test|t|bench|doc|d|clippy|fmt|clean|new|init|add|remove|rm|install|uninstall|update|fetch|publish|vendor|tree|metadata|search|fix|package|generate-lockfile|locate-project|pkgid|version|help|report|audit|outdated|nextest|watch|expand|deny|udeps|machete|sort|tarpaulin|llvm-cov|insta|binstall|set-version|upgrade|info|verify-project|rustdoc|rustc)$/.test(verb)) return [is('package_code')];
  if (/^(watch|rustc|rustdoc)$/.test(verb)) return [verb === 'watch' ? is('package_code') : unread()];
  return [/^(install|uninstall|add|remove|rm|update|fetch|publish|binstall)$/.test(verb) ? is('packages') : go, ...filesOf(o)];
});
define('dotnet', (call) => {
  const { args } = call;
  const line = joined(args).text.toLowerCase();
  if (/^nuget delete\b/.test(line)) return [is('remote_history')];
  if (/^ef database (drop|update 0)\b/.test(line)) return [is('data')];
  const [verb, ...rest] = args;
  if (/^(run|watch)$/.test(lower(verb))) return [is('package_code')];
  if (!/^(|build|test|restore|publish|pack|clean|format|new|add|remove|list|nuget|tool|sln|ef|workload|help|store|vstest|dev-certs|user-secrets|--\w[\w-]*)$/.test(lower(verb))) return [unread()];
  if (lower(verb) === 'user-secrets') return [floor('credential')];
  if (lower(verb) === 'tool' && /^(run|exec)$/.test(lower(rest[0]))) return packaged(rest.slice(1));
  const o = new Options(
    rest.map((a) => (/^[-/]p(roperty)?:/i.test(a.text) ? { ...a, text: `--property=${a.text.slice(a.text.indexOf(':') + 1)}` } : a)),
    '-c:o>f:r:v:l:p:n:sg --configuration: --output> --framework: --runtime: --verbosity: --no-restore --no-build --nologo --no-incremental --self-contained= --property: --filter: --logger: --collect: --results-directory> --settings< --blame --list-tests --version: --source: --name: --force --include: --exclude: --verify-no-changes --no-dependencies --packages: --configfile< --locked-mode --use-current-runtime --os: --arch: --global --prerelease --tool-path> --interactive --project: --startup-project: --context: --idempotent --info --list-sdks --list-runtimes --version --help --outdated --vulnerable --include-transitive --include-symbols --skip-duplicate --api-key: --language: --severity: --artifacts-path> --tl: --maxcpucount=',
  );
  if (o.strange !== null) return oddOption(rest);
  return [/^(add|remove|restore|tool|nuget|workload|new)$/.test(lower(verb)) ? is(o.has('g', 'global') ? 'system_packages' : 'packages') : go, ...filesOf(o)];
});
define('mvn mvnd', ({ args }) => {
  const files = args.flatMap((a, i) => (/^(-f|--file)$/.test(a.text) ? (args[i + 1] ?? []) : /^--file=|^-f./.test(a.text) ? from(a, a.text.startsWith('--') ? 7 : 2) : []));
  if (args.some((a) => couldBeOption(a) || STARTS.test(a.text) || /^(-Dexec\.|.*\b(exec|antrun|groovy|script)[\w-]*:|-Dmaven\.ext)/.test(a.text) || (/^-/.test(a.text) && !/^-(D[\w.-]+(=[\w./:, -]*)?|[qBUeXoVNTPprfa]+|[TPf]?[\w.,-]+|-(batch-mode|quiet|errors|debug|offline|update-snapshots|also-make|also-make-dependents|projects|threads|activate-profiles|version|no-transfer-progress|fail-at-end|fail-fast|show-version|file|resume-from)(=.*)?)$/.test(a.text)) || /^-(s|gs|gt|t|ep|emp)$/.test(a.text))) return [unread()];
  return plainArgs(args).some((a) => /:/.test(a.text) && !/^(dependency|versions|spotless|checkstyle|surefire|failsafe|jacoco|help|license|archetype|enforcer|compiler|site|javadoc|source|release|sonar|flyway|spring-boot:(build-\S+|repackage)|quarkus:(build|info))\b/.test(a.text)) ? [is('package_code')] : [go, { act: 'settings', paths: files }];
});
define('gradle', ({ args }) => {
  const o = new Options(args, '-P:D:x:p:b:c:qiwdsSam --project-prop: --system-prop: --exclude-task: --project-dir: --quiet --info --warn --debug --stacktrace --full-stacktrace --scan --no-scan --daemon --no-daemon --parallel --no-parallel --build-cache --no-build-cache --configuration-cache --no-configuration-cache --offline --refresh-dependencies --rerun-tasks --continue --dry-run --console: --warning-mode: --max-workers: --tests: --stop --status --version --gradle-version: --type: --dsl: --test-framework: --configuration: --dependency: --all --continuous --rerun --args: --profile --write-locks --package: --project-name:');
  if (o.strange !== null || o.loose || o.has('b', 'c') || o.values('D', 'system-prop').some((d) => !/^[\w.]+(=[\w./:, -]*)?$/.test(d.text))) return [unread()];
  const plain = /^:?([\w-]+:)*(build\w*|assemble\w*|test\w*|check\w*|clean\w*|compile\w*|lint\w*|bundle\w*|jar|war|bootJar|tasks|dependencies|dependencyInsight|help|projects|properties|wrapper|classes|testClasses|javadoc|publishToMavenLocal|install\w*|connected\w*|ktlint\w*|detekt\w*|spotless\w*|init|jacoco\w*|koverHtmlReport|signingReport|shadowJar|\d+)$/;
  return [o.rest.every((a) => a.known && plain.test(a.text)) ? go : is('package_code')];
});
define('deno', (call) => {
  const { args } = call;
  const verb = lower(args[0]);
  const target = plainArgs(args.slice(1))[0];
  if (args.some((a) => /^(--import-map|--preload|--config|-c)(=|$)/.test(a.text) && verb !== 'check')) return [unread()];
  if (verb === 'task') return [target?.known ? { act: 'script', names: [target.text] } : unread()];
  if (verb === 'eval') return [target ? { act: 'code', text: target, lang: 'js' } : unread()];
  if (/^(run|serve)$/.test(verb)) return [target && !/^\w{2,}:/.test(target.text) ? { act: 'file', path: target, lang: 'js' } : unread()];
  if (verb === 'test') return [go, ...loaded(plainArgs(args.slice(1)))];
  return [/^(lint|fmt|check|cache|install|add|remove|info|compile|doc|bench|init|upgrade|publish|outdated|--version)$/.test(verb) ? is('packages') : unread()];
});
