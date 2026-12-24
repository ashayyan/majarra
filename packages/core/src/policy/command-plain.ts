import { Unreadable, arg } from './command-parse.js';
import { is, unread, words, type Act, type Lang } from './command-table.js';

/**
 * Reads Ruby, Perl and PHP for God mode. Every word that can call something has to be on the list of
 * its language or be made by the code itself; code with any other word is sent back. That lets the
 * short filters and sums through that people run every day, and little more.
 */

const NOTE = 'Majarra cannot tell what this code does. Do it with a plain command, or in Python or JavaScript.';

interface Word {
  /** A name, a text, a number, a pattern, a variable with its sign, or a sign. */
  readonly k: 'n' | 's' | 'd' | 'r' | 'v' | 'o';
  readonly t: string;
}

const LISTED: Readonly<Record<'ruby' | 'perl' | 'php', ReadonlySet<string>>> = {
  ruby: words(`and or not if elsif else unless case when then while until for in do end begin rescue ensure raise return yield break next redo retry self nil true false def class module super lambda proc loop puts print p pp printf format sprintf putc gets rand srand sleep exit abort at_exit
    Integer Float String Array Hash Rational Complex Struct Set Time Date DateTime Math Random Comparable Enumerable Range Regexp Symbol NilClass Numeric Object Exception StandardError ArgumentError RuntimeError TypeError KeyError IndexError ZeroDivisionError NotImplementedError JSON SecureRandom Digest BigDecimal ENV ARGV STDIN STDOUT STDERR ARGF
    MD5 SHA1 SHA256 SHA512 PI E attr_accessor attr_reader attr_writer private public protected include extend initialize new to_s to_i to_f to_a to_h to_sym to_r to_c to_json to_str inspect sum map each each_with_index each_with_object each_slice each_cons each_char each_line each_byte each_pair each_key each_value each_entry flat_map collect select filter filter_map
    reject find detect find_index index rindex inject reduce count size length first last min max minmax min_by max_by sort sort_by reverse reverse_each uniq compact flatten group_by partition chunk_while slice_when zip product permutation combination transpose take drop take_while drop_while cycle tally any? all? none? one? empty? include? member? key? has_key? value?
    has_value? start_with? end_with? match match? scan sub gsub sub! gsub! tr squeeze delete_prefix delete_suffix strip lstrip rstrip chomp chop chars lines bytes split join upcase downcase capitalize swapcase center ljust rjust succ next ord hex oct concat prepend insert push pop shift unshift append slice dig fetch store merge merge! update keys values key invert transform_values
    transform_keys values_at sample shuffle round floor ceil truncate abs divmod modulo fdiv pow gcd lcm digits times upto downto step zero? positive? negative? even? odd? nil? is_a? kind_of? instance_of? respond_to? frozen? freeze dup clone class name hash object_id equal? eql? between? clamp now today at local utc parse strftime iso8601 year month day hour min sec wday yday
    generate pretty_generate hexdigest hexdigest base64digest uuid random_number alphanumeric sqrt sin cos tan atan log log2 log10 exp hypot cbrt read readlines readline write flush sync sync= to_set add tap then itself lazy with_index with_object step encoding encode force_encoding unicode_normalize valid_encoding? message backtrace full_message getlocal bsearch rotate fill sum none
    <=> __method__ __FILE__ __dir__ __LINE__ __name__ defined? alias undef`),
  perl: words(`if elsif else unless while until for foreach and or not xor eq ne lt gt le ge cmp x my our local sub return last next redo use no strict warnings utf8 feature say print printf sprintf die warn exit length substr index rindex uc lc ucfirst lcfirst reverse join split sort keys values each map grep push pop shift unshift splice scalar defined undef exists delete
    wantarray ref abs int sqrt sin cos atan2 exp log hex oct rand srand time localtime gmtime chomp chop chr ord lc uc quotemeta pos sprintf pack unpack vec sum sum0 min max first any all none uniq uniqnum shuffle reduce product List Util Scalar blessed looks_like_number POSIX floor ceil strftime fmod STDIN STDOUT STDERR BEGIN END eof a b qw binmode tr s m y Data Dumper JSON PP
    encode_json decode_json constant integer bigint bignum sleep`),
  php: words(`php if else elseif endif while endwhile do for endfor foreach endforeach as switch case default break continue endswitch match return echo print function fn static global const var public private protected abstract final readonly class interface trait enum extends implements new instanceof insteadof namespace use try catch finally throw null true false and or xor not
    array list isset empty unset exit die declare strict_types int float string bool mixed void iterable object self parent this NULL TRUE FALSE PHP_EOL PHP_VERSION PHP_OS PHP_INT_MAX PHP_INT_MIN PHP_FLOAT_EPSILON M_PI E_ALL JSON_PRETTY_PRINT JSON_UNESCAPED_SLASHES JSON_UNESCAPED_UNICODE JSON_THROW_ON_ERROR STDIN STDOUT STDERR ENT_QUOTES SORT_STRING SORT_NUMERIC
    phpversion php_sapi_name printf sprintf vsprintf print_r var_dump var_export number_format strlen mb_strlen strtoupper strtolower mb_strtoupper mb_strtolower ucfirst ucwords lcfirst trim ltrim rtrim str_replace str_ireplace substr mb_substr strpos stripos strrpos strstr str_contains str_starts_with str_ends_with str_repeat str_pad str_split mb_str_split strrev strcmp strcasecmp explode
    implode join nl2br wordwrap htmlspecialchars htmlentities strip_tags addslashes preg_match preg_match_all preg_replace preg_split preg_quote json_encode json_decode json_last_error json_last_error_msg md5 sha1 hash crc32 bin2hex random_int random_bytes rand mt_rand uniqid password_hash password_verify PASSWORD_DEFAULT PASSWORD_BCRYPT urlencode rawurlencode http_build_query parse_url
    count sizeof in_array array_keys array_values array_merge array_combine array_flip array_sum array_product array_unique array_reverse array_slice array_splice array_search array_key_exists array_key_first array_key_last array_column array_chunk array_fill array_fill_keys array_pad array_diff array_diff_key array_intersect array_intersect_key array_push array_pop array_shift
    array_unshift array_rand range sort rsort asort arsort ksort krsort shuffle min max sum abs ceil floor round sqrt pow intdiv fmod sin cos tan log log10 exp pi is_null is_int is_float is_string is_bool is_array is_numeric is_object is_callable intval floatval strval boolval settype gettype get_debug_type date time mktime strtotime microtime hrtime checkdate date_default_timezone_set
    date_default_timezone_get usleep sleep memory_get_usage memory_get_peak_usage gc_collect_cycles error_reporting function_exists class_exists extension_loaded get_loaded_extensions php_uname DateTime DateTimeImmutable DateInterval DateTimeZone Exception RuntimeException InvalidArgumentException Throwable Error ArrayObject ArrayIterator stdClass format modify diff getMessage
    getTimestamp getCode __construct __toString __invoke __DIR__ __FILE__ __LINE__ basename dirname pathinfo file_exists is_file is_dir filesize filemtime getcwd`),
};
/** After these words of Perl comes a value, not a sign between two. */
const PERL_TAKES = /^(if|elsif|unless|while|until|for|foreach|and|or|not|return|print|say|split|grep|map|join|x|my|our|local|keys|values|each|sort|reverse|delete|exists|defined|scalar|push|unshift|ref)$/;
/** They take the name of a function, so only one that is written there will do. */
const CALLS_BACK = words('array_map array_filter array_reduce array_walk usort uasort uksort preg_replace_callback');
/** Reads or writes the file its first argument names. */
const FILES: Readonly<Record<string, 'read' | 'write'>> = {
  'File.read': 'read',
  'File.readlines': 'read',
  'File.foreach': 'read',
  'File.exist?': 'read',
  'File.size': 'read',
  'File.write': 'write',
  file_get_contents: 'read',
  file: 'read',
  file_put_contents: 'write',
};
/** What every object of Ruby can call by its bare name: code cannot take these names for its own. */
const RUBY_OWN = /^(system|exec|spawn|fork|syscall|open|eval|load|require\w*|autoload|trap|select|test|`|binding|send|__send__|public_send|method|instance_eval|class_eval|module_eval|instance_exec|class_exec|define_method|const_get|const_missing|method_missing|respond_to_missing\?|callcc|set_trace_func|trace_var|warn|gem|exit!)$/;
const RUBY_LIBRARIES = /^(json|set|date|time|securerandom|digest(\/\w+)?|bigdecimal(\/util)?|pp|prime|matrix|ostruct|optparse|benchmark|English)$/;

export function plainScript(source: string, lang: Lang): Act[] {
  if (lang !== 'ruby' && lang !== 'perl' && lang !== 'php') return [unread(NOTE)];
  const not = [unread(NOTE), ...plainHarm(source)];
  let text = source.replace(/\r\n?/g, '\n');
  if (text.startsWith('#!')) text = text.replace(/^.*/, '');
  if (lang === 'php' && text.includes('<?')) text = phpOnly(text);
  const cut = lex(text, lang);
  if (cut === null) return not;
  const acts = judge(cut, lang);
  return acts.some((a) => a.act === 'is' && a.kind === 'unread') ? not : acts;
}

/** What code that is not followed still says in plain words: the files it deletes and the commands it starts. */
function plainHarm(source: string): Act[] {
  const texts = (calls: RegExp): string[] => [...source.matchAll(calls)].map((m) => m[2] ?? '').filter((text) => !/[$#\\]/.test(text));
  return [
    ...texts(/\b(?:rm|rm_r|rm_f|rm_rf|rmtree|remove_dir|remove_entry\w*|remove_tree|safe_unlink|unlink|rmdir|delete)\b[\s([]*(["'])([^"'\n]+)\1/g).map((path): Act => ({ act: 'delete', paths: [arg(path)] })),
    ...texts(/\b(?:system|exec|spawn|shell_exec|passthru|popen)\b[\s(]*(["'])([^"'\n]+)\1/g).map((text): Act => ({ act: 'text', text: arg(text), shell: 'posix' })),
  ];
}

/** What stands between `<?php` and `?>`; the page around it is only printed. */
function phpOnly(text: string): string {
  const out: string[] = [];
  for (let at = 0; ; ) {
    const open = text.indexOf('<?', at);
    if (open === -1) return out.join('\n;\n');
    const close = text.indexOf('?>', open);
    out.push(text.slice(open + 2, close === -1 ? undefined : close).replace(/^(php\b|=)/, ' '));
    if (close === -1) return out.join('\n;\n');
    at = close + 2;
  }
}

/** The words of the code; null when some of it could hide what runs. */
function lex(s: string, lang: 'ruby' | 'perl' | 'php'): Word[] | null {
  const out: Word[] = [];
  const NAME = lang === 'ruby' ? /[A-Za-z_]\w*[?!]?/y : /[A-Za-z_]\w*/y;
  const VARIABLE = lang === 'ruby' ? /\$[A-Za-z_]\w*|\$[~0-9]|@@?[A-Za-z_]\w*/y : lang === 'perl' ? /[$@%]#?[A-Za-z_]\w*|\$[_&0-9.,;/\\!@]/y : /\$[A-Za-z_]\w*/y;
  const NUMBER = /\d[\w]*(?:\.\d+)?/y;
  const match = (re: RegExp, at: number): string | null => {
    re.lastIndex = at;
    return re.exec(s)?.[0] ?? null;
  };
  /** Up to the closing sign, past what is escaped. */
  const until = (from: number, close: string): number => {
    const open = close === ')' ? '(' : close === ']' ? '[' : close === '}' ? '{' : close === '>' ? '<' : '';
    let deep = 0;
    for (let i = from; i < s.length; i++) {
      const c = s[i];
      if (c === '\\') i++;
      else if (c === close && deep-- === 0) return i;
      else if (open !== '' && c === open) deep++;
    }
    throw new Unreadable('open quote');
  };
  const closing = (c: string): string => ({ '(': ')', '[': ']', '{': '}', '<': '>' })[c] ?? c;
  /** A value stands before, so a slash divides and a name is a method. */
  const value = (): boolean => {
    const before = out.at(-1);
    return before !== undefined && (/^[sdrv]$/.test(before.k) || /^[)\]}]$/.test(before.t) || (before.k === 'n' && !(lang === 'perl' ? PERL_TAKES : /^(if|elsif|unless|while|until|and|or|not|return|when|in|then|do|print|puts|p)$/).test(before.t)));
  };
  /** Filled in code: a plain name may stand there, no call. */
  const harmless = (text: string): boolean =>
    lang === 'ruby'
      ? [...text.matchAll(/#\{([^{}]{0,200})(\}?)/g)].every((m) => m[2] === '}' && /^\s*[$@]*\w+(\[[\w: ]*\])?\s*$/.test(m[1] ?? '') && !RUBY_OWN.test((m[1] ?? '').trim()))
      : lang === 'perl'
        ? !/[$@]\s*\{|->|\[[^\]]*\(/.test(text)
        : !/\{\s*\$|\$\s*\{/.test(text) || [...text.matchAll(/\{\s*\$([^{}]{0,200})(\}?)/g)].every((m) => m[2] === '}' && /^\w+((->\w+)|\[['\w]*\])*$/.test(m[1] ?? '')) && !/\$\s*\{/.test(text);
  for (let i = 0; i < s.length; ) {
    const c = s[i] ?? '';
    if (/\s/.test(c)) {
      if (c === '\n') out.push({ k: 'o', t: '\n' });
      i++;
      continue;
    }
    if (c === '#' && !(lang === 'php' && s[i + 1] === '[')) {
      const end = s.indexOf('\n', i);
      i = end === -1 ? s.length : end;
      continue;
    }
    if (lang === 'php' && (s.startsWith('//', i) || s.startsWith('/*', i))) {
      const end = s.indexOf(s[i + 1] === '/' ? '\n' : '*/', i + 2);
      if (end === -1) i = s.length;
      else i = end + (s[i + 1] === '/' ? 0 : 2);
      continue;
    }
    // A program between backquotes, a text that runs to a later line, a page of Perl's own notes.
    if (c === '`' || (s.startsWith('<<', i) && /^<<[-~<]?\s*['"A-Za-z_]/.test(s.slice(i, i + 8))) || (c === '=' && (i === 0 || s[i - 1] === '\n') && /[a-z]/.test(s[i + 1] ?? ''))) return null;
    if (c === '"' || c === "'") {
      const end = until(i + 1, c);
      const text = s.slice(i + 1, end);
      if (c === '"' && !harmless(text)) return null;
      out.push({ k: 's', t: text.includes('\\') || (c === '"' && /[$@]\w|#\{/.test(text)) ? '\u0000' : text });
      i = end + 1;
      continue;
    }
    const variable = match(VARIABLE, i);
    if (variable !== null && !(variable.startsWith('%') && value())) {
      out.push({ k: 'v', t: variable });
      i += variable.length;
      continue;
    }
    if (lang === 'ruby' && c === '%' && !value()) {
      const quoted = /^%[wi]([([{<|])/.exec(s.slice(i, i + 3));
      if (!quoted) return null;
      i = until(i + 3, closing(quoted[1] ?? '')) + 1;
      out.push({ k: 's', t: '\u0000' });
      continue;
    }
    if (lang !== 'php' && c === '/' && !value()) {
      const end = until(i + 1, '/');
      const flags = match(/[a-z]*/y, end + 1) ?? '';
      if (/\(\?\??\{/.test(s.slice(i, end)) || !harmless(s.slice(i + 1, end)) || flags.includes('e')) return null;
      out.push({ k: 'r', t: '' });
      i = end + 1 + flags.length;
      continue;
    }
    const quoting = lang === 'perl' && !/^(\{|->)$/.test(out.at(-1)?.t ?? '') ? /^(qw|qq|qr|q|tr|s|m|y)([^\w\s,;=)}]|(?<=q[wq]?)\s+[([{])/.exec(s.slice(i, i + 4)) : null;
    if (quoting) {
      const kind = quoting[1] ?? '';
      const open = i + quoting[0].length - 1;
      const sign = s[open] ?? '';
      let end = until(open + 1, closing(sign));
      if (/^(s|tr|y)$/.test(kind)) {
        // `s{a}{b}` has a pair of its own for the second half.
        const next = closing(sign) === sign ? end : end + 1;
        if (next !== end && s[next] !== sign) return null;
        end = until(next + 1, closing(sign));
      }
      const flags = /^(s|tr|y|m|qr)$/.test(kind) ? (match(/[a-z]*/y, end + 1) ?? '') : '';
      const text = s.slice(open + 1, end);
      if ((/^(s|m|qr)$/.test(kind) && (flags.includes('e') || /\(\?\??\{/.test(text))) || (!/^(q|qw|tr|y)$/.test(kind) && !harmless(text))) return null;
      out.push({ k: kind === 'q' || kind === 'qq' || kind === 'qw' ? 's' : 'r', t: '\u0000' });
      i = end + 1 + flags.length;
      continue;
    }
    const number = match(NUMBER, i);
    if (number !== null) {
      out.push({ k: 'd', t: number });
      i += number.length;
      continue;
    }
    const name = match(NAME, i);
    if (name !== null) {
      out.push({ k: 'n', t: name });
      i += name.length;
      if (lang === 'perl' && /^__(END|DATA)__$/.test(name)) return out.slice(0, -1);
      continue;
    }
    const sign = match(/->|=>|::|&\.|\*\*|&&|\|\||==|=~|!~|<=>|<=|>=|!=|\+=|-=|\.\.\.?|[-+*/%&|^~!<>=?:;,.(){}[\]\\@$]/y, i);
    if (sign === null) return null;
    out.push({ k: 'o', t: sign });
    i += sign.length;
  }
  return out;
}

/** `ENV.to_h`, `%ENV`, `$_ENV`: every variable the code was started with, not one that is named. */
function everyVariable(list: readonly Word[], i: number, lang: 'ruby' | 'perl' | 'php'): boolean {
  const word = list[i]?.t;
  if (lang === 'perl') return word === '%ENV';
  const next = list[i + 1]?.t;
  if (lang === 'php') return word === '$_ENV' && next !== '[';
  return word === 'ENV' && next !== '[' && !(next === '.' && /^(fetch|key\?|has_key\?|include\?|member\?)$/.test(list[i + 2]?.t ?? ''));
}

function judge(list: readonly Word[], lang: 'ruby' | 'perl' | 'php'): Act[] {
  const listed = LISTED[lang];
  const own = new Set<string>();
  const t = (i: number): string => list[i]?.t ?? '';
  const k = (i: number): string => list[i]?.k ?? '';
  for (let i = 0; i < list.length; i++) {
    if (k(i) !== 'n') continue;
    const made = lang === 'ruby' ? /^(def|class|module)$/.test(t(i - 1)) || (/^(=|\+=|-=)$/.test(t(i + 1)) && t(i - 1) !== '.') || (/^[|,]$/.test(t(i - 1)) && /^[|,]$/.test(t(i + 1)) && !RUBY_OWN.test(t(i))) : /^(sub|function|class|interface|trait|const)$/.test(t(i - 1));
    if (!made) continue;
    if (lang === 'ruby' && RUBY_OWN.test(t(i))) return [unread(NOTE)];
    own.add(t(i));
  }
  // `def add(a, b)`.
  for (let i = 0; lang === 'ruby' && i < list.length; i++) {
    if (t(i - 1) !== 'def' || t(i + 1) !== '(') continue;
    for (i += 2; i < list.length && t(i) !== ')'; i++) {
      if (k(i) !== 'n' || !/^[(,*&]$/.test(t(i - 1))) continue;
      if (RUBY_OWN.test(t(i))) return [unread(NOTE)];
      own.add(t(i));
    }
  }
  const acts: Act[] = [];
  if (list.some((_, i) => everyVariable(list, i, lang))) acts.push(is('plain'), { act: 'tells' });
  for (let i = 0; i < list.length; i++) {
    const before = t(i - 1);
    const next = t(i + 1);
    if (k(i) === 'v') {
      // `$f()`, `->$m`, `@ARGV`, which Perl opens as files and as programs.
      if (lang !== 'ruby' && ((next === '(' && lang === 'php') || before === '->' || before === '::' || before === '&' || t(i) === '@ARGV')) return [unread(NOTE)];
      if (lang === 'php' && next === '::') return [unread(NOTE)];
      continue;
    }
    if (k(i) === 'o') {
      if (lang === 'php' && t(i) === '(' && (k(i - 1) === 's' || /^[)\]}]$/.test(before))) return [unread(NOTE)];
      if (lang === 'perl' && ((t(i) === '->' && next === '(') || (t(i) === '&' && /^[{$]$/.test(next)) || (/^[*<]$/.test(t(i)) && !/^[sdv]$/.test(k(i - 1)) && !/^[)\]}]$/.test(before) && !(t(i) === '<' && next === 'STDIN')))) return [unread(NOTE)];
      if (/^[$@\\]$/.test(t(i)) && lang !== 'php' && !(t(i) === '\\' && k(i + 1) === 'v')) return [unread(NOTE)];
      if (t(i) === '$') return [unread(NOTE)];
      // `lambda.('x')` and `x.()`.
      if (lang === 'ruby' && t(i) === '.' && next === '(') return [unread(NOTE)];
      continue;
    }
    if (k(i) !== 'n') continue;
    // A key or a symbol, unless it is turned into a call.
    if (next === '=>' || (before === '{' && next === '}' && lang === 'perl') || (lang === 'ruby' && ((next === ':' && /^[{(,]$/.test(before)) || (before === ':' && t(i - 2) !== '&' && !/^[?:]$/.test(t(i - 2)))))) continue;
    const whole = before === '.' && k(i - 2) === 'n' ? `${t(i - 2)}.${t(i)}` : t(i);
    const file = FILES[whole];
    if (file !== undefined && (lang === 'php' ? before !== '->' && before !== '::' : lang === 'ruby' && before === '.')) {
      const at = next === '(' ? i + 2 : i + 1;
      const path = list[at];
      // `File.read("a" + b)`: the path goes on.
      if (path?.k !== 's' || path.t.includes('\u0000') || !/^([,);\n}]|do|)$/.test(t(at + 1)) || /^\s*\||^[a-z][\w+.-]*:\/\//i.test(path.t)) return [unread(NOTE)];
      acts.push({ act: file, paths: [arg(path.t)] });
      continue;
    }
    if (lang === 'ruby' && t(i) === 'File' && next === '.' && (`File.${t(i + 2)}` in FILES || /^(basename|dirname|extname|join)$/.test(t(i + 2)))) {
      if (!(`File.${t(i + 2)}` in FILES)) i += 2;
      continue;
    }
    if (lang === 'ruby' && t(i) === 'require' && k(i + 1) === 's' && RUBY_LIBRARIES.test(next)) continue;
    if (lang === 'php' && CALLS_BACK.has(t(i))) {
      if (!callsWritten(list, i + 1, t(i) === 'array_map', t(i) === 'array_filter')) return [unread(NOTE)];
      continue;
    }
    // A member of a thing whose kind is not known has to be listed as well.
    if (!listed.has(t(i)) && !own.has(t(i))) return [unread(NOTE)];
  }
  return acts.length > 0 ? acts : [is('plain')];
}

/** The function that is handed on is written out in the call. */
function callsWritten(list: readonly Word[], open: number, first: boolean, may: boolean): boolean {
  if (list[open]?.t !== '(') return false;
  let depth = 0;
  let commas = 0;
  for (let i = open; i < list.length; i++) {
    const t = list[i]?.t ?? '';
    if (list[i]?.k !== 'o' && !(list[i]?.k === 'n' && /^(fn|function|static)$/.test(t))) continue;
    if (/^[([{]$/.test(t)) depth++;
    else if (/^[)\]}]$/.test(t)) {
      if (--depth === 0) return may && commas === 0;
    } else if (t === ',' && depth === 1) commas++;
    else if (depth === 1 && /^(fn|function|static)$/.test(t)) {
      const before = list[i - 1]?.t;
      return first ? i === open + 1 : before === ',';
    }
  }
  return false;
}
