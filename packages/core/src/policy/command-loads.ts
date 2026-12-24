import { arg, type Arg } from './command-parse.js';
import { from, plainArgs, words, type Act, type Call, type Lang } from './command-table.js';

/**
 * Files a tool of a project reads on its own, without a word of them on the command line (God mode,
 * command-judge.ts): settings written as code, what a test runner takes in before the tests, and the
 * lists and settings that say where packages come from and what starts them.
 */

const code = (names: string): string[] =>
  [...words(names)].flatMap((name) => ['ts', 'mts', 'cts', 'js', 'mjs', 'cjs'].map((ending) => `${name}.${ending}`));

interface Loads {
  readonly names: readonly string[];
  readonly lang: Lang;
  /** It looks in the folders above too. */
  readonly up: boolean;
}
const LOADS = new Map<string, Loads[]>();
const loads = (programs: string, names: readonly string[], { lang = 'js', up = false }: { lang?: Lang; up?: boolean } = {}): void => {
  for (const program of words(programs)) LOADS.set(program, [...(LOADS.get(program) ?? []), { names, lang, up }]);
};
const STYLES = code('postcss.config tailwind.config .postcssrc');
loads('vitest', code('vitest.config vitest.workspace'));
loads('vite vitest storybook sb react-router remix svelte-kit', code('vite.config'));
loads('vite next nuxt nuxi astro webpack webpack-cli webpack-dev-server parcel postcss tailwindcss gatsby storybook sb react-router remix ng vue-cli-service react-scripts craco', STYLES, { up: true });
loads('jest', code('jest.config'), { up: true });
loads('jest webpack webpack-cli webpack-dev-server babel expo eas react-scripts craco gatsby', code('babel.config .babelrc'), { up: true });
loads('playwright', code('playwright.config'));
loads('eslint eslint_d', [...code('eslint.config'), '.eslintrc.js', '.eslintrc.cjs'], { up: true });
loads('prettier', code('prettier.config .prettierrc'), { up: true });
loads('stylelint', ['stylelint.config.js', 'stylelint.config.mjs', 'stylelint.config.cjs', '.stylelintrc.js', '.stylelintrc.cjs', '.stylelintrc.mjs'], { up: true });
loads('commitlint', code('commitlint.config .commitlintrc'), { up: true });
loads('lint-staged', code('lint-staged.config .lintstagedrc'), { up: true });
loads('next', code('next.config'));
loads('nuxt nuxi', code('nuxt.config'));
loads('astro', code('astro.config'));
loads('svelte-kit svelte-check vite', code('svelte.config'));
loads('remix', code('remix.config'));
loads('react-router', code('react-router.config'));
loads('vue-cli-service', code('vue.config'));
loads('craco', code('craco.config'));
loads('gatsby', code('gatsby-config gatsby-node'));
loads('expo eas', code('app.config metro.config'));
loads('storybook sb', code('.storybook/main'));
loads('webpack webpack-cli webpack-dev-server', code('webpack.config'));
loads('rollup', code('rollup.config'));
loads('rolldown', code('rolldown.config'));
loads('tsup', code('tsup.config'));
loads('tsdown', code('tsdown.config'));
loads('unbuild', code('build.config'));
loads('mocha', ['.mocharc.js', '.mocharc.cjs', '.mocharc.mjs'], { up: true });
loads('ava', ['ava.config.js', 'ava.config.mjs', 'ava.config.cjs']);
loads('karma', code('karma.conf'));
loads('cypress', code('cypress.config'));
loads('web-test-runner wtr', code('web-test-runner.config'));
loads('cucumber cucumber-js', ['cucumber.js', 'cucumber.cjs', 'cucumber.mjs']);
loads('prisma', code('prisma.config'));
loads('drizzle-kit', code('drizzle.config'));
loads('knex', code('knexfile'));
loads('mikro-orm', code('mikro-orm.config'));
loads('typeorm typeorm-ts-node-commonjs typeorm-ts-node-esm', code('ormconfig'));
loads('sequelize sequelize-cli', ['.sequelizerc', ...code('config/config')]);
loads('electron-vite', code('electron.vite.config'));
loads('electron-forge', code('forge.config'));
loads('electron-builder', code('electron-builder.config'));
loads('knip', code('knip.config knip'));
loads('release-it', code('.release-it'));
loads('semantic-release', code('release.config'));
loads('graphql-codegen', code('codegen'));
loads('orval', code('orval.config'));
loads('gulp', code('gulpfile'));
loads('grunt', ['Gruntfile.js', 'Gruntfile.cjs', 'gruntfile.js']);
loads('plop', code('plopfile'));
loads('docusaurus', code('docusaurus.config'));
loads('vitepress', code('.vitepress/config docs/.vitepress/config'));
loads('eleventy', ['.eleventy.js', 'eleventy.config.js', 'eleventy.config.mjs', 'eleventy.config.cjs']);
loads('commitizen', code('.cz-config'));
loads('pnpm pnpx', ['.pnpmfile.cjs', '.pnpmfile.mjs', 'pnpmfile.cjs'], { up: true });
loads('nox', ['noxfile.py'], { lang: 'python' });
loads('fab', ['fabfile.py'], { lang: 'python' });
loads('invoke inv', ['tasks.py'], { lang: 'python' });
loads('sphinx-build', ['conf.py', 'docs/conf.py', 'source/conf.py', 'docs/source/conf.py'], { lang: 'python' });
loads('build uv', ['setup.py'], { lang: 'python' });
loads('rspec', ['spec/spec_helper.rb', 'spec/rails_helper.rb'], { lang: 'ruby' });
loads('rake rails', ['Rakefile', 'rakefile'], { lang: 'ruby' });
loads('bundle', ['Gemfile'], { lang: 'ruby', up: true });
loads('pod', ['Podfile'], { lang: 'ruby' });

const folderOf = (a: Arg): Arg => ({ ...a, text: /[/\\]/.test(a.text) ? a.text.replace(/[/\\][^/\\]*$/, '') || '/' : '.' });
/** A folder the tool is told to work in. */
const ROOT = /^--(root|rootDir|rootdir|dir|cwd|prefix|project-dir)(=|$)/;

/** The files a program start loads by itself; a file that is not there is not loaded. */
export function loadsOf({ name, args }: Call): Act[] {
  const roots = args.flatMap((a, i) => {
    const option = ROOT.exec(a.text);
    const folder = option && (option[2] === '=' ? from(a, option[0].length) : args[i + 1]);
    return folder ? [folder] : [];
  });
  const out: Act[] = (LOADS.get(name) ?? []).map(({ names, lang, up }) => ({ act: 'loads', names, lang, up, at: [arg('.'), ...roots] }));
  if (name === 'pytest' || name === 'py.test') {
    const tests = plainArgs(args).map((a) => ({ ...a, text: a.text.replace(/::.*$/s, '') }));
    const at = tests.flatMap((a) => (/\.py$/.test(a.text) ? [folderOf(a)] : /[/\\]|^[\w-]+$/.test(a.text) ? [a] : []));
    out.push({ act: 'loads', names: ['conftest.py'], lang: 'python', up: true, at: [arg('.'), arg('tests'), arg('test'), ...roots, ...at] });
  }
  if (/^pip3?$/.test(name)) {
    const folders = plainArgs(args.slice(1)).filter((a) => /^\.{1,2}([/\\[]|$)|^[/\\~]|^[A-Za-z]:[/\\]/.test(a.text) && !/\.(whl|zip|tar\.\w+|tgz|txt)$/.test(a.text));
    out.push(...folders.map((folder): Act => ({ act: 'loads', names: ['setup.py'], lang: 'python', up: false, at: [{ ...folder, text: folder.text.replace(/\[[^\]]*\]$/, '') }] })));
  }
  return out;
}

// ---------------------------------------------------------------- where packages come from

/** Files that say it for this program, looked for from the folder up. */
const MANIFESTS: Readonly<Record<string, readonly string[]>> = {
  npm: ['.npmrc', 'package.json'],
  npx: ['.npmrc'],
  pnpm: ['.npmrc', 'pnpm-workspace.yaml', 'package.json'],
  pnpx: ['.npmrc', 'pnpm-workspace.yaml'],
  yarn: ['.npmrc', '.yarnrc.yml', '.yarnrc', 'package.json'],
  bun: ['.npmrc', 'bunfig.toml', 'package.json'],
  bunx: ['.npmrc', 'bunfig.toml'],
  uv: ['uv.toml', 'pyproject.toml'],
  uvx: ['uv.toml'],
  poetry: ['pyproject.toml'],
  pdm: ['pyproject.toml'],
  hatch: ['pyproject.toml'],
  rye: ['pyproject.toml'],
  cargo: ['Cargo.toml', '.cargo/config.toml'],
};

/** `installs`: the program gets packages, and not only starts something. */
export function sourcesOf({ name, args }: Call, installs: boolean): Act[] {
  const out: Act[] = [];
  const names = MANIFESTS[name];
  if (names) out.push({ act: 'sources', names, installs });
  if (installs && /^(pip3?|pipx|uv)$/.test(name)) {
    const lists = args.flatMap((a, i) => {
      const option = /^(-[rc]|--(requirements?|constraints?))(=|$)|^-[rc](?=[^-])/.exec(a.text);
      const file = option && (a.text.length > option[0].length ? from(a, option[0].length) : args[i + 1]);
      return file ? [file] : [];
    });
    if (lists.length > 0) out.push({ act: 'requirements', files: lists });
  }
  return out;
}

export interface Settings {
  /** An address packages come from, or a package that is named by one. */
  readonly from: readonly string[];
  /** Files and programs that are started in place of the usual ones. */
  readonly starts: readonly string[];
  /** Options Node gets each time. */
  readonly options: readonly string[];
}

/** What a file of settings or a manifest says about packages. */
export function settingsIn(file: string, text: string): Settings {
  if (file === 'package.json') return { from: named(text), starts: [], options: [] };
  const out = { from: [] as string[], starts: [] as string[], options: [] as string[] };
  for (const raw of text.split(/\r?\n/)) {
    if (/^\s*[#;]/.test(raw)) continue;
    const [, key = '', value = ''] = (/\.ya?ml$/.test(file) ? /^[\s-]*["']?([\w@./-]+)["']?\s*:\s*["']?(.*?)["']?\s*$/ : /^\s*["']?([\w@./:-]+)["']?(?:\s*=\s*|\s+)["']?(.*?)["']?\s*,?\s*$/).exec(raw) ?? [];
    const name = key.replace(/^.*:/, '').replace(/[-_]/g, '').toLowerCase();
    if (/registry(server)?$|^(extra)?indexurl$|^findlinks$|^(git|url|index|indexserver)$/.test(name)) out.from.push(value);
    // `x = { git = "https://…" }`, `"x @ git+https://…"`
    out.from.push(...[...raw.matchAll(/\b(?:git|url|registry)\s*=\s*"([^"]+)"|["']?[\w[\],.-]+ ?@ ?((?:git\+|[a-z]+:\/\/)[^"'\s]+)/g)].map((m) => m[1] ?? m[2] ?? ''));
    if (/^(scriptshell|yarnpath|onloadscript|shell)$/.test(name) || (file === '.yarnrc.yml' && name === 'path')) out.starts.push(value);
    else if (name === 'nodeoptions') out.options.push(value);
  }
  return out;
}

/** Packages of a package.json that come from an address. */
function named(text: string): string[] {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return [];
  }
  const lists = ['dependencies', 'devDependencies', 'optionalDependencies', 'overrides', 'resolutions'].map((key) => (json as Record<string, unknown> | null)?.[key]);
  return lists.flatMap((list) => (typeof list === 'object' && list !== null ? Object.values(list) : [])).flatMap((v) => (typeof v === 'string' && /^(git|github|gitlab|bitbucket|gist|https?|file|link|portal)\b.*[:/]|^[\w.-]+\/[\w.-]+(#.*)?$/.test(v) ? [v] : []));
}

/** The lines of a requirements file as pip gets them, and the files it takes in. */
export function requirementsIn(text: string): { words: string[]; files: string[] } {
  const files: string[] = [];
  const out: string[] = [];
  for (const raw of text.replace(/\\\r?\n/g, ' ').split(/\r?\n/)) {
    const line = raw.replace(/(^|\s)#.*$/, '').trim();
    if (line === '') continue;
    const file = /^(?:-[rc]|--requirement|--constraint)[\s=]*(\S+)$/.exec(line)?.[1];
    if (file !== undefined) files.push(file);
    // An option and its value are two words, a package with its conditions is one.
    else out.push(...(line.startsWith('-') ? line.split(/[\s=]+/) : [line]));
  }
  return { words: out, files };
}
