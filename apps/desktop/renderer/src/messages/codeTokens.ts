/** What a piece of code is, for its colour. `add` and `remove` are lines of a diff. */
export type CodeKind = 'plain' | 'comment' | 'string' | 'number' | 'keyword' | 'name' | 'add' | 'remove';

export interface CodeToken {
  text: string;
  kind: CodeKind;
}

/**
 * How a language is cut: a pattern for each kind, tried in this order at each place. `word` is
 * looked up in `keywords`; one that is not there is a name when it is called (`f(`), or when
 * `types` is set and it starts with a capital.
 */
interface Rules {
  comment?: string;
  /** A string that names a value: a key in JSON. */
  key?: string;
  string?: string;
  number?: string;
  name?: string;
  keyword?: string;
  word?: string;
  keywords?: ReadonlySet<string>;
  /** Keywords count in any case. */
  anyCase?: boolean;
  types?: boolean;
}

const list = (words: string): ReadonlySet<string> => new Set(words.split(' '));

// Every pattern runs once over what it matches: no part of one can match the same text in two ways.
const DOUBLE = '"[^"\\\\\\n]*(?:\\\\[^\\n][^"\\\\\\n]*)*"?';
const SINGLE = "'[^'\\\\\\n]*(?:\\\\[^\\n][^'\\\\\\n]*)*'?";
const TICKS = '`[^`\\\\]*(?:\\\\[\\s\\S][^`\\\\]*)*`?';
const LINE = '\\/\\/[^\\n]*';
const BLOCK = '\\/\\*(?:[^*]|\\*(?!\\/))*(?:\\*\\/)?';
const HASH = '(?<![^\\s;(])#[^\\n]*';
const NUMBER = '\\b(?:0[xX][\\da-fA-F_]+|0[bB][01_]+|\\d[\\d_]*(?:\\.\\d[\\d_]*)?(?:[eE][+-]?\\d+)?)[a-zA-Z]{0,3}\\b';
const WORD = '[\\p{L}_$][\\p{L}\\p{N}_$]*';
const CHARACTER = "'(?:[^'\\\\\\n]|\\\\[^\\n][^'\\n]{0,8})'";

const C_LIKE: Rules = { comment: `${LINE}|${BLOCK}`, string: `${DOUBLE}|${SINGLE}`, number: NUMBER, word: WORD, types: true };

const SCRIPT: Rules = {
  ...C_LIKE,
  string: `${DOUBLE}|${SINGLE}|${TICKS}`,
  name: '@[\\w$]+',
  keywords: list(
    'abstract as async await break case catch class const continue debugger declare default delete do else enum export extends false finally for from function get if implements import in instanceof interface is keyof let namespace new null of private protected public readonly return satisfies set static super switch this throw true try type typeof undefined var void while with yield any boolean never number object string unknown',
  ),
};

const RULES: Readonly<Record<string, Rules>> = {
  ts: SCRIPT,
  json: { comment: `${LINE}|${BLOCK}`, key: '"[^"\\\\\\n]*(?:\\\\[^\\n][^"\\\\\\n]*)*"(?=[ \\t]{0,8}:)', string: DOUBLE, number: '-?\\b\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?\\b', word: WORD, keywords: list('true false null') },
  python: {
    comment: '#[^\\n]*',
    string: `\\b[rbfuRBFU]{0,2}(?:"""(?:[^"]|"(?!""))*(?:""")?|'''(?:[^']|'(?!''))*(?:''')?)|"""(?:[^"]|"(?!""))*(?:""")?|'''(?:[^']|'(?!''))*(?:''')?|${DOUBLE}|${SINGLE}`,
    number: NUMBER,
    name: '@[\\w.]+',
    word: WORD,
    types: true,
    keywords: list('False None True and as assert async await break case class continue def del elif else except finally for from global if import in is lambda match nonlocal not or pass raise return self try while with yield'),
  },
  bash: {
    comment: HASH,
    string: `"[^"\\\\]*(?:\\\\[\\s\\S][^"\\\\]*)*"?|'[^']*'?`,
    number: '(?<![\\w./:-])\\d+(?![\\w./:-])',
    name: '\\$(?:\\{[^}\\n]*\\}?|\\w+|[@#?*!$-])',
    word: '[\\w.\\/-]+',
    keywords: list('if then else elif fi for while until do done case esac in function select return exit export local readonly set unset source alias echo cd sudo eval exec trap true false'),
  },
  powershell: {
    comment: `<#(?:[^#]|#(?!>))*(?:#>)?|${HASH}`,
    string: `"[^"\`]*(?:\`[\\s\\S][^"\`]*)*"?|'[^']*'?`,
    number: NUMBER,
    name: '\\$(?:\\{[^}\\n]*\\}?|[\\w:]+)|\\b[A-Za-z]{1,30}-[A-Za-z][A-Za-z\\d]*\\b',
    word: WORD,
    anyCase: true,
    keywords: list('begin break catch class continue data do dynamicparam else elseif end enum exit filter finally for foreach from function if in param process return switch throw trap try until using while'),
  },
  css: {
    comment: BLOCK,
    string: `${DOUBLE}|${SINGLE}`,
    number: '#[\\da-fA-F]{3,8}\\b|(?<![\\w-])-?(?:\\d+(?:\\.\\d+)?|\\.\\d+)(?:%|[a-zA-Z]{1,5}\\b)?',
    keyword: '@[\\w-]+|![a-z]+',
    name: '(?<![\\w-])-{0,2}[a-zA-Z][\\w-]*(?=[ \\t]{0,8}:[ \\t])',
    word: '[\\w-]+',
  },
  sql: {
    comment: `--[^\\n]*|${BLOCK}`,
    string: "'[^']*'?",
    name: '"[^"\\n]*"?|`[^`\\n]*`?',
    number: NUMBER,
    word: WORD,
    anyCase: true,
    keywords: list(
      'add all alter and as asc begin between by case cast check column commit constraint create cross database default delete desc distinct drop else end exists false foreign from full group having if in index inner insert into is join key left like limit not null offset on or order outer over partition primary references returning right rollback select set table then true union unique update using values view when where window with bigint boolean char date decimal int integer json jsonb numeric real serial text timestamp timestamptz uuid varchar',
    ),
  },
  yaml: {
    comment: HASH,
    key: '(?<![^\\s\\[{,"\'])[\\w./$-]+(?=[ \\t]{0,8}:(?:\\s|$))',
    string: `${DOUBLE}|'[^'\\n]*'?`,
    number: '(?<![\\w./:-])-?\\d+(?:\\.\\d+)?(?![\\w./:-])',
    name: '[&*][\\w-]+',
    word: '[\\w./:#-]+',
    keywords: list('true false null yes no on off'),
  },
  go: {
    ...C_LIKE,
    string: `${DOUBLE}|\`[^\`]*\`?|${CHARACTER}`,
    keywords: list('break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var any bool byte error false float32 float64 int int32 int64 iota nil rune string true uint uint32 uint64'),
  },
  rust: {
    ...C_LIKE,
    string: `"[^"\\\\]*(?:\\\\[\\s\\S][^"\\\\]*)*"?|${CHARACTER}`,
    name: `'[a-z_]\\w*|\\b[a-z_]\\w{0,60}!(?=[(\\[{])`,
    keywords: list('as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while bool char f32 f64 i32 i64 str u8 u32 u64 usize isize'),
  },
  java: {
    ...C_LIKE,
    name: '@\\w+',
    keywords: list('abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for if implements import instanceof int interface long native new null package private protected public record return sealed short static super switch synchronized this throw throws transient true false try var void volatile while yield'),
  },
  c: {
    ...C_LIKE,
    keyword: '(?<=^[ \\t]{0,8})#[ \\t]{0,8}\\w+',
    keywords: list(
      'alignas alignof auto bool break case catch char char8_t class const consteval constexpr continue co_await co_return co_yield decltype default delete do double else enum explicit export extern false final float for friend goto if inline int long mutable namespace new noexcept nullptr NULL operator override private protected public register requires return short signed sizeof static static_assert struct switch template this throw true try typedef typename union unsigned using virtual void volatile while size_t uint8_t uint32_t int32_t int64_t uint64_t',
    ),
  },
  'c#': {
    ...C_LIKE,
    keyword: '(?<=^[ \\t]{0,8})#[ \\t]{0,8}\\w+',
    keywords: list(
      'abstract as async await base bool break byte case catch char checked class const continue decimal default delegate do double dynamic else enum event explicit extern false finally fixed float for foreach from get goto if implicit in init int interface internal is lock long nameof namespace new null object operator out override params partial private protected public readonly record ref required return sbyte sealed select set short sizeof static string struct switch this throw true try typeof uint ulong unchecked unsafe ushort using value var virtual void volatile when where while with yield',
    ),
  },
  php: {
    ...C_LIKE,
    comment: `${LINE}|${BLOCK}|${HASH}`,
    keyword: '<\\?(?:php|=)?|\\?>',
    name: '\\$\\w+',
    keywords: list(
      'abstract and array as bool break callable case catch class clone const continue declare default do echo else elseif empty enum extends false final finally float fn for foreach function global if implements include include_once instanceof int interface isset list match mixed namespace new null or print private protected public readonly require require_once return self static string switch this throw trait true try unset use var void while yield',
    ),
  },
};

const ALIASES: Readonly<Record<string, string>> = {
  typescript: 'ts', tsx: 'ts', mts: 'ts', cts: 'ts', js: 'ts', jsx: 'ts', mjs: 'ts', cjs: 'ts', javascript: 'ts',
  jsonc: 'json', json5: 'json', jsonl: 'json',
  py: 'python', python3: 'python',
  sh: 'bash', shell: 'bash', zsh: 'bash', console: 'bash', dockerfile: 'bash',
  ps1: 'powershell', pwsh: 'powershell', ps: 'powershell',
  xml: 'html', svg: 'html', vue: 'html', svelte: 'html', htm: 'html',
  scss: 'css', less: 'css',
  postgres: 'sql', postgresql: 'sql', mysql: 'sql', sqlite: 'sql',
  yml: 'yaml', toml: 'yaml',
  golang: 'go', rs: 'rust', kotlin: 'java', kt: 'java',
  h: 'c', cpp: 'c', 'c++': 'c', cc: 'c', cxx: 'c', hpp: 'c',
  cs: 'c#', csharp: 'c#',
  patch: 'diff',
};

type Put = (text: string, kind: CodeKind) => void;

const GROUPS = ['comment', 'key', 'string', 'number', 'name', 'keyword', 'word'] as const;
const patterns = new Map<Rules, RegExp>();
function patternOf(rules: Rules): RegExp {
  let made = patterns.get(rules);
  if (!made) {
    made = new RegExp(GROUPS.flatMap((group) => (rules[group] ? [`(?<${group}>${rules[group]})`] : [])).join('|'), 'gmu');
    patterns.set(rules, made);
  }
  return made;
}

function cut(code: string, rules: Rules, put: Put): void {
  let at = 0;
  for (const match of code.matchAll(patternOf(rules))) {
    const { comment, key, string, number, name, keyword, word } = match.groups ?? {};
    const text = match[0];
    const end = match.index + text.length;
    const kind: CodeKind =
      comment !== undefined ? 'comment'
      : string !== undefined ? 'string'
      : number !== undefined ? 'number'
      : key !== undefined || name !== undefined ? 'name'
      : keyword !== undefined || rules.keywords?.has(rules.anyCase ? text.toLowerCase() : text) ? 'keyword'
      : word !== undefined && (code[end] === '(' || (rules.types && /^\p{Lu}/u.test(word))) ? 'name'
      : 'plain';
    put(code.slice(at, match.index), 'plain');
    put(text, kind);
    at = end;
  }
  put(code.slice(at), 'plain');
}

const TAG = /(<!--(?:[^-]|-(?!->))*(?:-->)?)|(<[/!?]?[a-zA-Z][\w:.-]*)([^<>]*)([/?]?>)?/gu;
const ATTRIBUTE = /("[^"]*"?|'[^']*'?)|([^\s=/"']+)/gu;

function cutTags(code: string, put: Put): void {
  let at = 0;
  for (const match of code.matchAll(TAG)) {
    const [text, comment, open = '', inside = '', close = ''] = match;
    put(code.slice(at, match.index), 'plain');
    at = match.index + text.length;
    if (comment !== undefined) {
      put(comment, 'comment');
      continue;
    }
    put(open, 'keyword');
    let from = 0;
    for (const part of inside.matchAll(ATTRIBUTE)) {
      put(inside.slice(from, part.index), 'plain');
      put(part[0], part[1] === undefined ? 'name' : 'string');
      from = part.index + part[0].length;
    }
    put(inside.slice(from), 'plain');
    put(close, 'keyword');
  }
  put(code.slice(at), 'plain');
}

function cutDiff(code: string, put: Put): void {
  code.split('\n').forEach((line, i) => {
    if (i > 0) put('\n', 'plain');
    if (/^(?:\+\+\+|---|diff |index |@@)/.test(line)) put(line, 'comment');
    else put(line, line.startsWith('+') ? 'add' : line.startsWith('-') ? 'remove' : 'plain');
  });
}

/** `code` by line, cut into pieces that each have one colour. A language not known here stays plain. */
export function tokenize(code: string, lang: string): CodeToken[][] {
  const lines: CodeToken[][] = [[]];
  const put: Put = (text, kind) => {
    text.split('\n').forEach((part, i) => {
      if (i > 0) lines.push([]);
      if (part === '') return;
      const line = lines[lines.length - 1] ?? [];
      const last = line[line.length - 1];
      if (last?.kind === kind) last.text += part;
      else line.push({ text: part, kind });
    });
  };
  const asked = lang.toLowerCase();
  const known = Object.hasOwn(ALIASES, asked) ? (ALIASES[asked] ?? '') : asked;
  const rules = Object.hasOwn(RULES, known) ? RULES[known] : undefined;
  if (known === 'html') cutTags(code, put);
  else if (known === 'diff') cutDiff(code, put);
  else if (rules) cut(code, rules, put);
  else put(code, 'plain');
  return lines;
}
