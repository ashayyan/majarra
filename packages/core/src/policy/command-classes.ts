import { HOLE, arg, type Arg, type Shell } from './command-parse.js';
import {
  ENV_NOTE,
  Options,
  changesWhatRuns,
  couldBeOption,
  floor,
  from,
  go,
  is,
  joined,
  lower,
  plainArgs,
  under,
  unread,
  userVariables,
  words,
  type Act,
  type Call,
  type Handler,
  type Lang,
} from './command-table.js';

/**
 * What a program start does, by the program's name (God mode). Pure: no file is opened here.
 * A program that is not listed is "cannot read" for the judge, never "go". Lists are long because
 * of that: a tool that is missing costs the bot a detour, a wrong one costs the person files.
 */

const PROGRAMS = new Map<string, Handler>();
const define = (names: string, handler: Handler): void => {
  for (const name of words(names)) PROGRAMS.set(name, handler);
};

/** Null when Majarra does not know the program. */
export const programActs = (call: Call): Act[] | null => PROGRAMS.get(call.name)?.(call) ?? null;
export const isProgram = (name: string): boolean => PROGRAMS.has(name);

/** Programs whose words are text for a person or a pattern, not something they do. */
const TEXT_ONLY = words('echo printf grep egrep fgrep rg ag ack git gh glab write-host write-output write-information write-verbose write-warning write-error write-debug select-string findstr');
export const textOnly = (name: string): boolean => TEXT_ONLY.has(name);

// ---------------------------------------------------------------- reading and looking

define(
  `ls dir vdir cat head tail less more wc stat file tree du df nl tac rev fold fmt column cut tr paste comm diff cmp colordiff md5sum sha1sum sha224sum sha256sum sha384sum sha512sum shasum
   cksum b2sum base32 xxd od hexdump strings realpath readlink basename dirname lsattr getfacl jq ffprobe identify exiftool pdftotext pdfinfo mediainfo zcat bzcat xzcat zless zgrep bat eza exa hexyl cloc
   tokei look tsort join unexpand expand iconv getent lsusb lspci lsmod modinfo`,
  ({ name, args }) => {
    // `less +'!x'` types keys into it.
    if (/^(less|more|zless)$/.test(name) && args.some((a) => /^(\+|--?(P|k|o|O|lesskey|prompt|log))/.test(a.text))) return [unread()];
    const o = new Options(args, 'o output n c w s d f t k b N L F');
    const out = [...o.values('o', 'output'), ...(name === 'xxd' ? o.rest.slice(1) : name === 'exiftool' && args.some((a) => /=|^-(overwrite|delete)/.test(a.text)) ? o.rest : [])];
    return [{ act: 'read', paths: plainArgs(args) }, ...(out.length > 0 && !/^(ls|dir|vdir|od|strings|ps|lsusb|eza|exa)$/.test(name) ? [{ act: 'write' as const, paths: out }] : [])];
  },
);
define('grep egrep fgrep rg ag ack', ({ name, args }) => {
  const o = new Options(args, 'e f A B C m d D regexp file glob g t type max-count include exclude exclude-dir directories pre');
  // ripgrep starts the program that --pre names on each file.
  if (o.has('pre')) return [unread()];
  const deep = /^(rg|ag|ack)$/.test(name) ? o.has('hidden', 'uu', 'uuu', 'no-ignore') : o.has('r', 'R', 'recursive', 'dereference-recursive') || o.values('d', 'directories').some((v) => v.text === 'recurse');
  return [{ act: 'read', paths: [...o.values('f', 'file'), ...o.rest.slice(o.values('e', 'f', 'regexp', 'file').length > 0 ? 0 : 1)], deep }];
});
define(
  `pwd echo printf whoami id uname hostname date uptime ps free which whereis type arch nproc lscpu lsblk lsof netstat ss ping ping6 dig nslookup host traceroute tracert mtr locale printenv seq sleep true false test [ [[ : exit
   return shopt shift wait ulimit umask jobs fg bg disown times cal lsb_release sw_vers expr numfmt shuf bc yes tty stty clear reset tput groups last w who users vmstat iostat top htop pgrep pidof
   ver vol systeminfo tasklist chcp title cls path color prompt setlocal endlocal goto nvidia-smi sensors uuidgen logger say notify-send break continue let unset local export declare typeset
   readonly getopts read set mktemp`,
  () => [go],
);
define('mapfile readarray', ({ args }) => [args.some((a) => /^-C/.test(a.text)) ? unread() : go]);
define('alias bind complete enable hash', ({ args }) => [args.every((a) => /^-[lpr]$/.test(a.text)) ? go : unread('Do not give a command another name. Write the command out.')]);
define('eval', ({ args }) => [{ act: 'text', text: joined(args), shell: 'posix' }]);
define('trap', ({ args }) => {
  const [code, ...signals] = plainArgs(args);
  return [code && signals.length > 0 && code.text !== '' ? { act: 'text', text: code, shell: 'posix' } : go];
});
define('. source', ({ args, shell }) => [args[0] ? { act: 'file', path: args[0], lang: shell, here: true } : go]);
define('cd chdir pushd', ({ args, shell }) => [shell === 'cmd' && args.length === 0 ? go : { act: 'cd', to: args.find((a) => !/^-[LPe@]+$/.test(a.text) && lower(a) !== '/d') ?? 'home' }]);
define('popd', () => [{ act: 'cd', to: null }]);
define('dmesg journalctl', ({ args }) => [new Options(args, 'u n S U since until').has('C', 'c', 'clear', 'read-clear', 'rotate') || args.some((a) => /^--vacuum/.test(a.text)) ? is('admin') : go]);
define('hostnamectl timedatectl localectl', ({ args }) => [/^set-/.test(lower(plainArgs(args)[0])) ? is('admin') : go]);
define('sysctl', ({ args }) => [args.some((a) => /^-[wp]|=|^--(write|load|system)/.test(a.text)) ? is('admin') : go]);
define('man info tldr', ({ args }) => [new Options(args, 'P').has('P', 'pager', 'H', 'html') ? unread() : go]);
define('sort', ({ args }) => {
  const o = new Options(args, 'o k t S T output key compress-program temporary-directory files0-from');
  if (o.loose || o.has('compress-program', 'files0-from')) return [unread()];
  return [
    { act: 'read', paths: o.rest },
    { act: 'write', paths: o.values('o', 'output') },
  ];
});
define('uniq', ({ args }) => {
  const o = new Options(args, 'f s w');
  return [
    { act: 'read', paths: o.rest.slice(0, 1) },
    { act: 'write', paths: o.rest.slice(1) },
  ];
});
define('base64', ({ args }) => {
  const o = new Options(args, 'w i o');
  return [
    { act: 'read', paths: [...o.rest, ...o.values('i')] },
    { act: 'write', paths: o.values('o') },
  ];
});
define('yq', ({ args }) => [{ act: new Options(args).has('i', 'inplace', 'in-place') ? 'write' : 'read', paths: plainArgs(args).slice(1) }]);
define('awk gawk mawk nawk', ({ args }) => {
  const o = new Options(args, 'F v f i e E l file include assign field-separator source load exec', true);
  const program = o.rest[0];
  if (o.loose || !program?.known || o.has('f', 'i', 'e', 'E', 'l', 'file', 'include', 'source', 'load', 'exec')) return [unread()];
  // A program can start another one, open a pipe or write a file from inside.
  const code = program.text
    .replace(/"(\\.|[^"\\])*"/g, '""')
    .replace(/\/(\\.|[^/\\\n])*\//g, '//')
    .replace(/\|\|/g, '');
  if (/system|getline|[|@]|print[^;}\n]*>|close|fflush/.test(code)) return [unread()];
  return [{ act: 'read', paths: o.rest.slice(1).filter((a) => !/^\w+=/.test(a.text)) }];
});
define('sed gsed', ({ args }) => {
  const o = new Options(args, 'e f l expression file line-length');
  const given = o.values('e', 'expression');
  const code = given.length > 0 ? given : o.rest.slice(0, 1);
  if (o.loose || o.has('f', 'file') || !code.every((c) => c.known && plainSed(c.text))) return [unread()];
  // On a Mac `-i ''` takes a word of its own, which is no file.
  const files = (given.length > 0 ? o.rest : o.rest.slice(1)).filter((f) => f.text !== '');
  return [{ act: o.has('i', 'I', 'in-place') ? 'write' : 'read', paths: files }];
});

/** A sed script made only of the commands that cannot start a program or write another file. */
function plainSed(script: string): boolean {
  let i = 0;
  const take = (re: RegExp): string => {
    const found = re.exec(script.slice(i))?.[0] ?? '';
    i += found.length;
    return found;
  };
  /** Past the next `mark` that is not escaped. */
  const past = (mark: string): boolean => {
    while (i < script.length && script[i] !== mark) i += script[i] === '\\' ? 2 : 1;
    i++;
    return i <= script.length;
  };
  while (i < script.length) {
    take(/^[\s;{}]*/);
    for (let n = 0; n < 2; n++) {
      take(/^([+~]?\d+(~\d+)?|\$)/);
      if (script[i] === '/') {
        i++;
        if (!past('/')) return false;
        take(/^I/);
      }
      if (take(/^\s*,\s*/) === '') break;
    }
    take(/^[\s!]*/);
    const c = script[i];
    if (c === undefined) return true;
    i++;
    if (c === 's' || c === 'y') {
      const mark = script[i] ?? '';
      i++;
      if (mark === '' || /[\s\\]/.test(mark) || !past(mark) || !past(mark)) return false;
      if (!/^[gpiIM0-9]*$/.test(take(/^[A-Za-z0-9]*/))) return false;
    } else if (/[aic]/.test(c)) take(/^(\\[\s\S]|[^\\\n])*/);
    else if (/[:bt]/.test(c)) take(/^\s*[\w.-]*/);
    else if (!/[dDpPnNgGhHxlqQz=}]/.test(c)) return false;
    take(/^[ \t]*\d*[ \t]*/);
    if (i < script.length && !/[;\n}]/.test(script[i] ?? '')) return false;
  }
  return true;
}

/** The folders `find` looks in, and whether its tests keep only files with a certain name. */
function searched(args: readonly Arg[]): { roots: Arg[]; tests: readonly Arg[]; narrow: boolean } {
  const start = args.findIndex((a) => /^[-!(]/.test(a.text) && !/^-([HLPD]|O\d?)$/.test(a.text));
  const named = (start === -1 ? args : args.slice(0, start)).filter((a) => !a.text.startsWith('-'));
  const tests = start === -1 ? [] : args.slice(start);
  // An "or" or a "not" can widen what a name narrows.
  const narrow =
    !tests.some((a) => /^(-o|-or|!|-not|,)$/.test(a.text)) && tests.some((a, i) => /^-i?(name|path|wholename)$/.test(a.text) && /[A-Za-z0-9]/.test((tests[i + 1]?.text ?? '').replace(/\[[^\]]*\]/g, '')));
  return { roots: named.length > 0 ? named : [arg('.')], tests, narrow };
}
define('find gfind', ({ args }) => {
  if (args.some(couldBeOption)) return [unread()];
  const { roots, tests, narrow } = searched(args);
  const acts: Act[] = [{ act: 'read', paths: roots }];
  for (const [i, test] of tests.entries()) {
    if (test.text === '-files0-from') return [unread()];
    if (test.text === '-delete') acts.push({ act: 'delete', paths: roots, narrow });
    if (/^-f(ls|print)/.test(test.text)) acts.push({ act: 'write', paths: tests.slice(i + 1, i + 2) });
    if (!/^-(exec|execdir|ok|okdir)$/.test(test.text)) continue;
    const end = tests.findIndex((a, k) => k > i && /^[;+]$/.test(a.text));
    const inner = tests.slice(i + 1, end === -1 ? undefined : end);
    for (const root of roots) {
      acts.push({ act: 'argv', args: inner.map((a) => (a.text === '{}' ? under(root, narrow) : a.text.includes('{}') ? { ...a, text: a.text.replaceAll('{}', HOLE), known: false } : a)) });
    }
  }
  return acts;
});
define('fd fdfind', ({ args }) => {
  const o = new Options(args, 'e E t d x X exec exec-batch extension exclude type max-depth');
  return [o.loose || o.has('x', 'X', 'exec', 'exec-batch') ? unread() : { act: 'read', paths: o.rest.slice(1) }];
});
define('xargs gxargs', ({ args }) => {
  const o = new Options(args, 'I L n P s d E a max-args max-procs delimiter arg-file max-lines max-chars', true);
  if (o.has('a', 'arg-file', 'i', 'replace') || o.head.some(couldBeOption)) return [unread()];
  return [{ act: 'xargs', args: o.rest.length > 0 ? o.rest : [arg('echo')], mark: o.values('I')[0]?.text ?? null, whole: o.has('0', 'null') }];
});
/** The files whose names a step prints, as patterns under the folders it looks in, and whether each name ends in a zero; null when it prints something else. */
export function filesPrinted([program, ...args]: readonly Arg[]): { files: Arg[]; whole: boolean } | null {
  const name = lower(program);
  if (!args.every((a) => a.known)) return null;
  if (/^g?find$/.test(name)) {
    if (args.some((a) => /^-(printf|fprint\w*|exec|execdir|ok|okdir|ls|fls)$/.test(a.text))) return null;
    const { roots, narrow } = searched(args);
    return { files: roots.map((root) => under(root, narrow)), whole: args.some((a) => a.text === '-print0') };
  }
  const o = new Options(args, 'e f A B C m g t type glob include exclude exclude-dir');
  const lists = (/^(e|f)?grep$/.test(name) || name === 'rg') && o.has('l', 'files-with-matches');
  const git = name === 'git' && /^(ls-files|grep|diff)$/.test(o.rest[0]?.text ?? '') && (o.rest[0]?.text === 'ls-files' || o.has('l', 'name-only'));
  // The names are under this folder unless another one is named.
  if (!(lists || git) || args.some((a) => /^([/~:]|[A-Za-z]:)|\.\./.test(a.text))) return null;
  return { files: [under(arg('.'), true)], whole: o.has('z', 'Z', 'null') || (name === 'rg' && o.has('0')) };
}

// ---------------------------------------------------------------- files

define('rm unlink shred srm', ({ args }) => [{ act: 'delete', paths: new Options(args, 'n s iterations size random-source').rest }]);
define('rmdir rimraf del-cli', ({ args }) => [{ act: 'delete', paths: plainArgs(args) }]);
define('trash trash-put trash-cli recycle', ({ args }) => [{ act: 'delete', paths: plainArgs(args), bin: true }]);
define('gio', ({ args }) => {
  const [verb, ...rest] = plainArgs(args);
  if (lower(verb) === 'trash') return [args.some((a) => a.text === '--empty') ? is('delete') : { act: 'delete', paths: rest, bin: true }];
  return [/^(info|list|tree|cat|mime|help|version)$/.test(lower(verb)) ? { act: 'read', paths: rest } : unread()];
});
define('touch mkdir mkfifo truncate mkdirp', ({ args }) => [{ act: 'write', paths: new Options(args, 'm d t r s mode date reference size').rest }]);
define('tee sponge', ({ args }) => [{ act: 'write', paths: plainArgs(args) }]);
define('cp gcp install ln link cpx copyfiles', ({ name, args }) => {
  const o = new Options(args, 't S g o m target-directory suffix group owner mode strip-program');
  if (o.loose || o.has('strip-program')) return [unread('Write ./ in front of the names.')];
  const into = o.values('t', 'target-directory');
  const to = into.length > 0 ? into : o.rest.length > 1 ? o.rest.slice(-1) : [arg('.')];
  return [
    { act: 'read', paths: into.length > 0 ? o.rest : o.rest.slice(0, -1), deep: o.has('r', 'R', 'a', 'recursive', 'archive') },
    { act: 'write', paths: to },
    ...(/^(ln|link)$/.test(name) || o.has('s', 'symbolic-link') ? [{ act: 'link' as const, paths: to }] : []),
  ];
});
define('mv gmv rename', ({ args }) => {
  const o = new Options(args, 't S target-directory suffix');
  const into = o.values('t', 'target-directory');
  return moved(into.length > 0 ? o.rest : o.rest.slice(0, -1), into.length > 0 ? into : o.rest.slice(-1));
});
/** Moved into nothing, a file is gone. */
export const moved = (what: readonly Arg[], to: readonly Arg[]): Act[] =>
  to.some((t) => /^(\/dev\/|nul$)/i.test(t.text))
    ? [{ act: 'delete', paths: what }]
    : [
        { act: 'write', paths: what, how: 'away' },
        { act: 'write', paths: to },
      ];
define('dd', ({ args }) => {
  const named = (name: string): Arg[] => args.filter((a) => a.text.startsWith(`${name}=`)).map((a) => from(a, 3));
  if (!args.every((a) => /^\w+=/.test(a.text) || a.text.startsWith('--'))) return [unread()];
  return [
    { act: 'read', paths: named('if') },
    { act: 'write', paths: named('of') },
  ];
});
define('chmod chown chgrp setfacl', ({ name, args }) => {
  const o = new Options(args, 'm x M X');
  // Runs as its owner from then on.
  if (name === 'chmod' && /(^|[,+=ugoa])[rwxX]*s|^0?[2467]\d{3}$/.test(o.rest[0]?.text ?? '')) return [is('users')];
  if (o.rest.length > 0 && !o.rest[0]?.known) return [unread()];
  return [{ act: 'write', paths: name === 'setfacl' || o.has('reference') ? o.rest : o.rest.slice(1), how: 'rights' }];
});
define('tar gtar bsdtar', ({ args }) => {
  // `tar xzf a.tgz`: the first word may be the letters without a dash.
  const first = args[0];
  const list = first && /^[A-Za-z]+$/.test(first.text) ? [{ ...first, text: `-${first.text}` }, ...args.slice(1)] : args;
  const o = new Options(list, 'f C I T X b L F exclude file directory use-compress-program files-from exclude-from transform xform strip-components checkpoint-action to-command rsh-command info-script new-volume-script');
  if (o.loose || o.has('I', 'use-compress-program', 'checkpoint-action', 'to-command', 'rsh-command', 'F', 'info-script', 'new-volume-script', 'T', 'files-from')) {
    return [unread('This tar line can start another program. Leave out such options, and write ./ in front of the names.')];
  }
  if (o.has('P', 'absolute-names', 'absolute-paths')) return [unread('Unpack without -P, so the files stay in the folder.')];
  const file = o.values('f', 'file');
  if (file.some((f) => /^[^/\\]{2,}:/.test(f.text))) return [is('other_computer')];
  const at = o.values('C', 'directory');
  if (o.has('t', 'list')) return [{ act: 'read', paths: file }];
  if (o.has('x', 'extract', 'get')) {
    return [
      { act: 'read', paths: file },
      { act: 'write', paths: at.length > 0 ? at : [arg('.')] },
    ];
  }
  const what = at[0] ? [at[0]] : o.rest;
  return [{ act: 'read', paths: what, deep: true }, { act: 'write', paths: file.filter((f) => f.text !== '-') }, ...(o.has('remove-files') ? [{ act: 'delete' as const, paths: what }] : [])];
});
define('zip', ({ args }) => {
  // -T with -TT starts a program, and -m deletes what it packed.
  if (args.some(couldBeOption) || args.some((a) => /^-[A-Za-z]*[mT]|^--(move|test|unzip)/.test(a.text))) return [unread()];
  const [file, ...what] = plainArgs(args);
  return [
    { act: 'write', paths: file ? [file] : [] },
    { act: 'read', paths: what, deep: true },
  ];
});
define('7z 7za 7zz rar', ({ args }) => {
  if (args.some(couldBeOption) || args.some((a) => /^-(sdel|sfx|df|dw)/.test(a.text))) return [unread()];
  const [verb, file, ...more] = plainArgs(args);
  const files = file ? [file] : [];
  const out = args.filter((a) => /^-o./.test(a.text)).map((a) => from(a, 2));
  if (/^[ltih]$/.test(lower(verb))) return [{ act: 'read', paths: files }];
  if (/^[xe]$/.test(lower(verb))) {
    return [
      { act: 'read', paths: files },
      { act: 'write', paths: out.length > 0 ? out : [arg('.')] },
    ];
  }
  if (!/^[au]$/.test(lower(verb))) return [unread()];
  return [
    { act: 'write', paths: files },
    { act: 'read', paths: more, deep: true },
  ];
});
define('unzip unrar', ({ args }) => {
  const o = new Options(args, 'd x P');
  if (o.has(':')) return [unread('Unpack without -:, so the files stay in the folder.')];
  const into = o.values('d');
  return [{ act: 'read', paths: o.rest.slice(0, 1) }, ...(o.has('l', 't', 'Z', 'p', 'v') ? [] : [{ act: 'write' as const, paths: into.length > 0 ? into : [arg('.')] }])];
});
define('gzip gunzip bzip2 bunzip2 xz unxz zstd unzstd lz4 dos2unix unix2dos', ({ args }) => [{ act: 'write', paths: plainArgs(args) }]);
define('patch', ({ args }) => [{ act: 'write', paths: plainArgs(args).length > 0 ? plainArgs(args).slice(0, 1) : [arg('.')] }]);
define('split csplit', ({ args }) => [args.some((a) => /^--f/.test(a.text)) ? unread() : { act: 'write', paths: [plainArgs(args)[1] ?? arg('.')] }]);
define('rsync', ({ args }) => {
  const o = new Options(
    args,
    'e f T rsh exclude include filter files-from exclude-from include-from rsync-path log-file bwlimit chmod chown port password-file out-format max-size min-size backup-dir suffix temp-dir link-dest',
  );
  if (o.rest.some((a) => /^[^/\\]+:|^rsync:/.test(a.text))) return [is('other_computer')];
  if (o.loose || o.has('e', 'rsh', 'rsync-path', 'files-from')) return [unread()];
  const what = o.rest.slice(0, -1);
  const to = o.rest.slice(-1);
  return [
    { act: 'read', paths: what, deep: true },
    { act: 'write', paths: to },
    ...(o.has('delete', 'del', 'delete-before', 'delete-after', 'delete-during', 'delete-delay', 'delete-excluded') ? [{ act: 'delete' as const, paths: to }] : []),
    ...(o.has('remove-source-files') ? [{ act: 'delete' as const, paths: what }] : []),
  ];
});
define('ed ex vi vim nvim view emacs nano pico joe micro gdb lldb', () => [unread('An editor that waits for a person cannot be used here. Write the file instead.')]);

// ---------------------------------------------------------------- programs that start another one

const inner = (args: readonly Arg[]): Act[] => [args.length > 0 ? { act: 'argv', args } : go];
/** Skips the program's own options, then `skip` words of its own. */
const wrapper =
  (valued = '', skip = 0): Handler =>
  ({ args }) => {
    const o = new Options(args, valued, true);
    return o.head.some(couldBeOption) ? [unread()] : inner(o.rest.slice(skip));
  };
define('nohup setsid command builtin chronic unbuffer xvfb-run dbus-run-session winpty caffeinate catchsegv fakeroot eatmydata corepack shx busybox toybox', wrapper('a e s'));
define('time gtime', wrapper('o f output format'));
define('stdbuf', wrapper('i o e input output error'));
define('nice ionice chrt', wrapper('n c p t adjustment class classdata'));
define('timeout gtimeout', wrapper('k s kill-after signal', 1));
define('taskset faketime', wrapper('', 1));
define('exec', wrapper('a'));
define('strace ltrace', (call) => (call.args.some((a) => /^-[a-z]*o/.test(a.text)) ? [unread()] : wrapper('e p s a E')(call)));

/** Leading `NAME=value` words, the way env and sudo read them. */
function afterSets(args: readonly Arg[]): { sets: Arg[]; program: Arg[] } {
  let first = 0;
  while (/^[A-Za-z_]\w*=/.test(args[first]?.text ?? '')) first++;
  return { sets: args.slice(0, first), program: args.slice(first) };
}
const redirects = (sets: readonly Arg[]): boolean => sets.some((s) => changesWhatRuns(s.text.split('=')[0] ?? ''));

define('sudo doas pkexec gsudo', ({ args }) => {
  const o = new Options(args, 'u g h p C r t T U D user group host prompt chdir chroot role type other-user command-timeout close-from', true);
  // The password would have to come from the bot, and it never types one.
  if (o.has('S', 'stdin', 'A', 'askpass')) return [floor('credential')];
  if (o.has('e', 'edit', 'R', 'chroot') || o.head.some(couldBeOption)) return [unread()];
  if (o.rest.length === 0) return [o.has('l', 'v', 'k', 'K', 'V', 'list', 'version', 'validate') ? go : unread('Name the one command that needs an administrator.')];
  const { sets, program } = afterSets(o.rest);
  if (redirects(sets)) return [unread(ENV_NOTE)];
  const at = o.values('D', 'chdir')[0];
  return [{ act: 'argv', args: program, ...(at && { at }) }];
});
define('su runuser setpriv', ({ name, args }) => {
  const o = new Options(args, 'c u g s command user group shell session-command');
  const text = o.values('c', 'command', 'session-command')[0];
  if (text) return [{ act: 'text', text, shell: 'posix' }];
  return name === 'runuser' && o.has('u', 'user') && !o.loose ? inner(o.rest) : [unread()];
});
define('gosu su-exec', ({ args }) => inner(args.slice(1)));
define('env genv', ({ args }) => {
  const o = new Options(args, 'u C S unset chdir split-string', true);
  const line = o.values('S', 'split-string')[0];
  if (line) return [{ act: 'text', text: joined([line, ...o.rest]), shell: 'posix' }];
  if (o.head.some(couldBeOption)) return [unread()];
  const { sets, program } = afterSets(o.rest);
  if (redirects(sets)) return [unread(ENV_NOTE)];
  const at = o.values('C', 'chdir')[0];
  return [program.length > 0 ? { act: 'argv', args: program, ...(at && { at }) } : go];
});
define('cross-env', ({ args }) => {
  const { sets, program } = afterSets(args);
  return redirects(sets) ? [unread(ENV_NOTE)] : inner(program);
});
define('flock', ({ args }) => {
  const o = new Options(args, 'w E timeout conflict-exit-code', true);
  const [, ...rest] = o.rest;
  return /^(-c|--command)$/.test(rest[0]?.text ?? '') ? [rest[1] ? { act: 'text', text: rest[1], shell: 'posix' } : unread()] : inner(rest);
});
define('watch', ({ args }) => {
  const o = new Options(args, 'n interval', true);
  return [o.rest.length > 0 ? { act: 'text', text: joined(o.rest), shell: 'posix' } : unread()];
});
define('script', ({ args }) => {
  const o = new Options(args, 'c command t T E B I O log-out');
  const text = o.values('c', 'command')[0];
  return [{ act: 'write', paths: o.rest.slice(0, 1) }, text ? { act: 'text', text, shell: 'posix' } : o.rest.length > 1 ? { act: 'argv', args: o.rest.slice(1) } : unread()];
});
define('systemd-run', ({ args }) => {
  const o = new Options(args, 'u p E M H unit property setenv on-calendar on-active slice description uid gid working-directory machine host', true);
  if (o.has('H', 'M', 'host', 'machine')) return [is('other_computer')];
  return [{ act: 'is', kind: 'keeps_running', keeps: joined(o.rest).text }, ...inner(o.rest)];
});
define('concurrently', ({ args }) => {
  const o = new Options(args, 'n c l p t names prefix-colors prefix restart-tries');
  if (o.loose) return [unread()];
  return o.rest.map((text): Act => (/^(npm|pnpm|yarn|bun|node):/.test(text.text) ? { act: 'script', names: [text.text.replace(/^\w+:/, '')] } : { act: 'text', text, shell: 'posix' }));
});
define('npm-run-all run-s run-p npm-run-all2', ({ args }) => {
  const names = plainArgs(args);
  return [names.every((n) => n.known && !n.text.includes('*')) ? { act: 'script', names: names.map((n) => n.text) } : unread('Name each script.')];
});
define('nodemon', ({ args }) => {
  const o = new Options(args, 'x w e i d exec watch ext ignore delay', true);
  const text = o.values('x', 'exec')[0];
  if (text) return [{ act: 'text', text: joined([text, ...o.rest]), shell: 'posix' }];
  return [o.rest[0] ? { act: 'file', path: o.rest[0], lang: 'js' } : unread()];
});
define(
  'dotenv dotenvx direnv mise asdf nix-shell parallel watchexec entr hyperfine expect socat unshare nsenter chroot proot at batch start-stop-daemon tclsh wish osascript lua luajit rscript fish csh tcsh nu xonsh elvish',
  () => [unread()],
);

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
    if (full('file')) return [rest[0] ? { act: 'file', path: rest[0], lang: 'powershell' } : unread()];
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
  if (/^(json\.tool|compileall|py_compile|tabnanny|calendar|sysconfig|platform|site)$/.test(module.text)) return [{ act: 'read', paths: plainArgs(rest) }];
  if (/^(venv|virtualenv)$/.test(module.text)) return [{ act: 'write', paths: plainArgs(rest) }];
  if (/^(http\.server|ensurepip)$/.test(module.text)) return [go];
  if (/^(zipfile|tarfile)$/.test(module.text)) return [{ act: 'write', paths: [arg('.')] }];
  const tool = module.text.split('.')[0]?.toLowerCase() ?? '';
  if (PYTHON_TOOLS.has(tool)) return [{ act: 'argv', args: [arg(tool), ...rest] }];
  return [/^(pdb|cProfile|profile|trace|timeit|runpy|code|doctest|idlelib)$/.test(module.text) || PROGRAMS.has(tool) ? unread() : { act: 'module', name: module.text }];
});
const node = language(
  'js',
  'e eval p print pe',
  'r require import loader experimental-loader env-file env-file-if-exists max-old-space-size conditions C input-type title inspect-port watch-path stack-size',
  /^--(no-warnings|inspect(-brk)?|enable-source-maps|trace-\w+|experimental-[\w-]+|watch|preserve-symlinks|expose-gc|harmony[\w-]*|version|help)$|^-[vh]$/,
);
define('node nodejs', (call) => {
  const { args } = call;
  const run = args.findIndex((a) => a.text === '--run');
  if (run !== -1) return [{ act: 'script', names: [args[run + 1]?.text ?? ''] }];
  if (args.some((a) => a.text === '--test')) return [go];
  // Code that is loaded before the program itself.
  const loaded = args.flatMap((a, i) => {
    const option = /^(-r|--require|--import|--loader|--experimental-loader)(=|$)/.exec(a.text);
    if (!option) return [];
    const name = option[2] === '=' ? from(a, option[0].length) : args[i + 1];
    if (!name || !name.known || /^\w{2,}:/.test(name.text)) return [unread()];
    return /^[./\\~]|^[A-Za-z]:/.test(name.text) ? [{ act: 'file' as const, path: name, lang: 'js' as const }] : [];
  });
  return [...node(call), ...loaded];
});
define('tsx ts-node ts-node-esm vite-node babel-node swc-node jiti', (call) =>
  language('js', 'e eval p print', 'r require P project tsconfig O', /^-(-?(transpile-only|T|esm|files|no-cache|swc|version|help|inspect(-brk)?|experimental-[\w-]+))$/)({
    ...call,
    args: call.args[0]?.text === 'watch' ? call.args.slice(1) : call.args,
  }),
);
define('ruby', language('ruby', 'e', 'I r', /^-(-?(w|W\d?|v|version|help|c|n|p|a|l))$/));
define('perl', ({ args }) => {
  const at = args.findIndex((a) => /^-[a-zA-Z0-9]*[eE]$/.test(a.text));
  const flags = at === -1 ? args.filter((a) => a.text.startsWith('-')) : args.slice(0, at);
  if (args.some(couldBeOption) || !flags.every((a) => /^-([wWnpalscTtvi0-7]+|i\.\w+|M(strict|warnings|utf8|JSON::PP|Data::Dumper|POSIX|List::Util)(=.*)?)$/.test(a.text))) return [unread()];
  const code = args[at + 1];
  if (at === -1) return [code ? { act: 'file', path: plainArgs(args)[0] ?? code, lang: 'perl' } : { act: 'input', lang: 'perl' }];
  const edits = args.slice(0, at + 1).some((a) => /^-[a-zA-Z0-9]*i/.test(a.text));
  return code ? [{ act: 'code', text: code, lang: 'perl' }, { act: edits ? 'write' : 'read', paths: args.slice(at + 2) }] : [unread()];
});
define('php', (call) => {
  if (/^(-S|-v|-m|-i|--version)$/.test(call.args[0]?.text ?? '')) return [go];
  if (/(^|\/)artisan$/.test(call.args[0]?.text ?? '')) return [dataTask(call.args) ?? go];
  return language('php', 'r', 'd c t', /^-[nq]$/)(call);
});
define('make gmake', ({ args }) => {
  const o = new Options(args, 'C f j l o W I directory file makefile jobs eval include-dir');
  const sets = o.rest.filter((a) => /^\w+[:+?]?=/.test(a.text));
  const vars = new Map(sets.map((a) => [a.text.split(/[:+?]?=/)[0] ?? '', a.known ? a.text.slice(a.text.indexOf('=') + 1) : HOLE] as const));
  if (o.loose || o.has('eval', 'I', 'include-dir', 'e', 'environment-overrides') || vars.has('SHELL')) return [unread()];
  const file = o.values('f', 'file', 'makefile')[0];
  const at = o.values('C', 'directory')[0];
  return [{ act: 'make', targets: o.rest.filter((a) => !sets.includes(a)).map((a) => a.text), vars, ...(file && { file }), ...(at && { at }) }];
});
const CMAKE_TOOLS: Readonly<Record<string, string>> = { rm: 'rm', remove: 'rm', remove_directory: 'rm', copy: 'cp', copy_directory: 'cp', copy_if_different: 'cp', rename: 'mv', make_directory: 'mkdir', touch: 'touch', echo: 'echo', env: 'env', time: 'time', cat: 'cat', sleep: 'sleep' };
define('cmake', (call) => {
  const [option, name, ...rest] = call.args;
  if (call.args.some((a) => a.text === '-P')) return [unread()];
  if (option?.text !== '-E') return tool(call);
  const program = CMAKE_TOOLS[lower(name)];
  return [program === undefined ? unread() : { act: 'argv', args: [arg(program), ...rest] }];
});

// ---------------------------------------------------------------- tools of a project

/** They build, test, check, serve or convert. The code of the project and its packages is not read line by line. */
const TOOLS = words(
  `tsc vue-tsc vite vitest webpack rollup esbuild eslint prettier biome oxlint jest mocha ava c8 nyc playwright cypress next nuxt nuxi astro svelte-kit svelte-check ng vue vue-cli-service react-scripts remix
   gatsby expo eas turbo nx lerna changeset storybook sb gulp grunt parcel tailwindcss postcss sass lessc babel swc terser serve http-server live-server json-server wait-on depcheck madge tsup unbuild tsdown knip
   stylelint husky lint-staged commitlint degit create-react-app create-vite create-next-app size-limit lighthouse electron electron-builder electron-forge electron-vite capacitor cap
   black ruff flake8 mypy pyright pylint isort coverage bandit tox nox pre-commit uvicorn gunicorn hypercorn daphne flask streamlit jupyter jupyter-lab mkdocs sphinx-build autopep8 yapf cython pyinstaller pytest unittest
   rustc rustfmt clippy-driver wasm-pack trunk gofmt goimports golangci-lint gopls staticcheck air protoc buf build twine celery
   gcc g++ cc c++ clang clang++ clang-format clang-tidy ld ar as nasm ninja meson bazel bazelisk buck2 autoconf automake pkg-config ccache msbuild xcodebuild javac jar kotlinc scalac sbt ant
   ffmpeg convert magick mogrify pandoc wkhtmltopdf inkscape gs dot neato sox qpdf pdftk tesseract cwebp dwebp optipng pngquant jpegoptim svgo rsvg-convert soffice libreoffice yt-dlp gifsicle
   redis-server postgres mongod mysqld caddy traefik minio mailhog mailpit localstack hugo jekyll zola eleventy actionlint shellcheck shfmt hadolint tflint checkov trivy semgrep gitleaks
   rspec rubocop openapi-generator swagger graphql-codegen qrencode figlet lolcat hey ab wrk k6 locust code codespell vale typos dart flutter swift elixir mix iex ghc cabal stack zig nim crystal opam ocaml dune`,
);
/** An option by which a tool starts something else. */
const STARTS = /^--?(exec|execute|command|run-cmd|shell-cmd|shell-escape|preload|onload|onsuccess|on-success|rsh|eval|pre-?exec|post-?exec|use-pager|to-command|plugin-command)(=|$)/i;
const OUTPUT = ['o', 'output', 'outfile', 'out-file', 'outdir', 'outDir', 'out-dir', 'output-dir', 'output-file', 'outputFile', 'dist-dir'];
function tool({ name, args }: Call): Act[] {
  if (args.some((a) => STARTS.test(a.text))) return [unread()];
  const o = new Options(args, OUTPUT.join(' '));
  const paths = o.rest.filter((a) => /[/\\.~]/.test(a.text) && !/^[a-z][\w+.-]*:\/\//i.test(a.text));
  const edits = args.some((a) => /^(--(write|fix|in-place|inplace)|-w|-i)$/.test(a.text)) && !/^(convert|magick|ffmpeg|gcc|g\+\+|cc|c\+\+|clang|clang\+\+|tesseract)$/.test(name);
  const last = /^(ffmpeg|convert|magick|wkhtmltopdf|gs|sox|qpdf)$/.test(name) ? paths.slice(-1) : /^(mogrify|optipng|jpegoptim|svgo)$/.test(name) ? paths : [];
  return [go, { act: 'write', paths: [...o.values(...OUTPUT), ...(edits ? paths : last)] }];
}
for (const name of TOOLS) PROGRAMS.set(name, tool);
define('pdflatex xelatex lualatex latexmk', (call) => (call.args.some((a) => /shell-escape|^-e$/.test(a.text)) ? [unread()] : tool(call)));
define('openssl', (call) => [...tool(call), ...(call.args[0]?.text === 's_client' ? [{ act: 'send' as const, files: [], text: [], piped: true }] : [])]);
const PYTHON_TOOLS = words('pip pytest unittest black ruff flake8 mypy pylint isort coverage bandit tox nox build twine uvicorn gunicorn hypercorn flask django-admin streamlit jupyter mkdocs alembic celery poetry uv pipx');
define('ngrok cloudflared lt localtunnel tunnelmole bore', () => [is('port', 'This opens this computer to the internet.')]);
define('java', ({ args }) => [args.some((a) => /^-(-?version|help)$/.test(a.text)) ? go : unread('Start it through its build tool, such as gradle run or mvn exec.')]);

/** Tasks that empty or drop a database, by the name the tool gives them. */
const DATA_TASK =
  /^(db:(drop|reset|wipe|purge|truncate|schema:load|structure:load|setup)(:\w+)?|migrate:(fresh|reset|refresh)|db:migrate:reset|schema:drop|flush|reset_db|sqlflush|database:drop|ecto\.(drop|reset)|--force-reset|--accept-data-loss)$/i;
export const dataTask = (args: readonly Arg[]): Act | null => (args.some((a) => DATA_TASK.test(a.text)) ? is('data') : null);
define('rails rake sequelize sequelize-cli knex typeorm doctrine django-admin alembic flyway liquibase dbmate goose migrate drizzle-kit hanami artisan', ({ args }) => [dataTask(args) ?? go]);
define('prisma', ({ args }) => {
  const line = joined(args).text;
  return [dataTask(args) ?? (/\bmigrate\s+reset\b/.test(line) ? is('data') : /\bexecute\b/.test(line) ? unread() : go)];
});

// ---------------------------------------------------------------- packages of a project

/** The words of a program that is not known, read as if it ran them. */
function told(args: readonly Arg[]): Act[] {
  if (args.some((a) => STARTS.test(a.text))) return [unread()];
  const at = args.findIndex((a) => PROGRAMS.has(a.text) && !TOOLS.has(a.text));
  const lines = args.filter((a) => /\s/.test(a.text) && PROGRAMS.has(a.text.trim().split(/\s/)[0] ?? ''));
  return [...(at === -1 ? [] : [{ act: 'argv' as const, args: args.slice(at) }]), ...lines.map((text): Act => ({ act: 'text', text, shell: 'posix' }))];
}
const npx: Handler = ({ args }) => {
  const o = new Options(args, 'p c w package call workspace', true);
  const text = o.values('c', 'call')[0];
  if (text) return [{ act: 'text', text, shell: 'posix' }];
  return o.head.some(couldBeOption) ? [unread()] : packaged(o.rest);
};
/** A program of a package: its own code is not read, but what it is told to run is. */
export function packaged(args: readonly Arg[]): Act[] {
  const [program, ...rest] = args;
  if (!program) return [go];
  if (!program.known || /^[.~/\\]|:/.test(program.text)) return [unread()];
  const name = program.text.replace(/(?<=.)@.*$/, '').replace(/^@[^/]+\//, '').toLowerCase();
  return [is('packages'), ...(PROGRAMS.has(name) ? [{ act: 'argv' as const, args: [arg(name), ...rest] }] : told(rest))];
}
define('npx bunx pnpx uvx', npx);
const NODE_PACKAGES =
  /^(i|install|ci|cit|it|install-test|add|remove|rm|r|un|uninstall|up|update|upgrade|dedupe|prune|link|unlink|ln|rebuild|import|audit|outdated|ls|list|ll|la|view|info|show|search|pack|init|create|version|why|explain|fund|doctor|ping|whoami|root|prefix|bin|help|get|fetch|store|patch|patch-commit|licenses|cache|publish|dist-tag|deprecate|setup|self-update|workspaces|query|completion|node|approve-builds|catalog)$/;
/** The project's own scripts that a verb starts by itself. */
const HOOKS: readonly (readonly [RegExp, readonly string[]])[] = [
  [/^(i|install|ci|cit|it|install-test|add|up|update|upgrade|rebuild|dedupe|prune|remove|rm|r|un|uninstall|link|ln)$/, ['pnpm:devPreinstall', 'preinstall', 'install', 'postinstall', 'prepublish', 'prepare']],
  [/^(pack|publish)$/, ['prepublishOnly', 'prepack', 'prepare', 'postpack', 'publish', 'postpublish']],
  [/^version$/, ['preversion', 'version', 'postversion']],
];
define('npm pnpm yarn bun', (call) => {
  const { name, args } = call;
  const o = new Options(args, 'C w F prefix dir workspace filter cwd loglevel registry reporter', true);
  if (o.head.some(couldBeOption) || args.some((a) => /^--(script-shell|node-options)/.test(a.text))) return [unread()];
  const [verb, ...rest] = o.rest;
  // `npm run x --prefix dir` works in that folder too.
  const at = [...o.values('C', 'prefix', 'dir', 'cwd'), ...new Options(rest, 'prefix').values('prefix')][0];
  const script = (names: readonly string[], more: readonly Arg[] = []): Act[] => [{ act: 'script', names, args: more.filter((a) => a.text !== '--'), ...(at && { at }) }];
  if (!verb) return name === 'yarn' ? [is('packages'), { act: 'script', names: HOOKS[0]?.[1] ?? [], ...(at && { at }), or: [] }] : [go];
  if (!verb.known) return [unread()];
  const v = verb.text;
  if (/^(run|run-script|rum|urn|task)$/.test(v)) {
    const target = plainArgs(rest)[0];
    if (!target) return [go];
    if (!target.known) return [unread()];
    return name === 'bun' && /[./\\]/.test(target.text) ? [{ act: 'file', path: target, lang: 'js' }] : script([target.text], rest.slice(rest.indexOf(target) + 1));
  }
  if (name === 'bun' && v === 'test') return [go];
  if (/^(test|t|tst|start|stop)$/.test(v)) return script([v.startsWith('t') ? 'test' : v], rest);
  if (v === 'restart') return script(['stop', 'start', 'restart']);
  if (/^(exec|x|dlx)$/.test(v)) return npx({ ...call, args: rest });
  if (v === 'token') return [floor('credential')];
  if (/^(login|adduser|logout|profile|owner|access|team|org|hook)$/.test(v)) return [is('users')];
  if (v === 'unpublish') return [is('data')];
  if (/^(config|c|set)$/.test(v)) {
    const line = joined(rest).text;
    if (/shell|node-options|_auth|token|password|prefix/i.test(line)) return [unread()];
    return [/\b(get|list|ls)\b/.test(line) ? go : is('settings')];
  }
  if (/^(pkg|set-script)$/.test(v)) return [{ act: 'write', paths: [arg('package.json')] }];
  if (NODE_PACKAGES.test(v)) {
    const given = new Options(rest, 'C prefix dir workspace filter registry');
    const everywhere = o.has('g', 'global') || given.has('g', 'global') || (name === 'yarn' && v === 'global');
    const hooks = everywhere || given.has('ignore-scripts') ? undefined : HOOKS.find(([verbs]) => verbs.test(v))?.[1];
    return [is(everywhere ? 'system_packages' : 'packages'), ...(hooks ? [{ act: 'script' as const, names: hooks, ...(at && { at }), or: [] }] : [])];
  }
  if (name === 'bun' && v === 'build') return tool({ ...call, args: rest });
  if (name === 'bun' && /\.[cm]?[jt]sx?$/.test(v)) return [{ act: 'file', path: verb, lang: 'js' }];
  // `pnpm vite`, `yarn build`: a script of the project, or one of its programs.
  return name === 'npm' ? [unread()] : [{ act: 'script', names: [v], args: rest, or: o.rest, ...(at && { at }) }];
});
define('pip pip3 pipx', ({ args }) => {
  const [verb, ...rest] = plainArgs(args);
  if (lower(verb) === 'run') return [is('packages'), ...told(rest.slice(1))];
  if (/^(install|uninstall|upgrade|download|wheel|inject|ensurepath|reinstall)$/.test(lower(verb))) return [is(args.some((a) => /^--(break-system|root|target|prefix)/.test(a.text)) ? 'system_packages' : 'packages')];
  return [/^(|list|show|freeze|check|index|search|cache|config|debug|help|environment)$/.test(lower(verb)) ? go : unread()];
});
/** `poetry run x`: the program after the word starts; `uv run x.py` and `uv run -m x` start Python. */
const project =
  (run: RegExp, packages: RegExp, valued = ''): Handler =>
  ({ args }) => {
    const o = new Options(args, valued, true);
    const [verb, ...rest] = o.rest;
    if (o.head.some(couldBeOption) || verb?.known === false) return [unread()];
    if (!verb) return [go];
    if (!run.test(verb.text)) return [packages.test(verb.text) ? is('packages') : unread()];
    const program = new Options(rest, `${valued} p with python from`, true);
    const module = program.head.some((a) => /^(-m|--module)$/.test(a.text));
    const file = /\.py$/.test(program.rest[0]?.text ?? '');
    return inner([...(module ? [arg('python'), arg('-m')] : file ? [arg('python')] : []), ...program.rest]);
  };
const uv = project(/^run$/, /^(add|remove|sync|lock|init|venv|build|publish|python|cache|version|tree|export|help|self|tool)$/, 'directory project');
define('uv', (call) => (call.args[0]?.text === 'pip' ? (PROGRAMS.get('pip')?.({ ...call, args: call.args.slice(1) }) ?? [unread()]) : call.args[0]?.text === 'tool' && call.args[1]?.text === 'run' ? npx({ ...call, args: call.args.slice(2) }) : uv(call)));
define('poetry pdm hatch pipenv rye', project(/^run$/, /^(install|add|remove|update|lock|sync|build|publish|init|new|show|check|config|env|shell|version|export|graph|uninstall|clean|test|fmt)$/, 'C P directory project'));
define('bundle', project(/^exec$/, /^(install|update|add|remove|check|outdated|lock|show|info|init|config|clean|package|cache)$/));
define('conda mamba micromamba', project(/^run$/, /^(install|create|update|remove|env|list|info|search|config|init|activate|deactivate|clean|export|upgrade)$/, 'n name'));
define('composer', ({ args }) => [/^(run|run-script|exec|global)$/.test(lower(plainArgs(args)[0])) ? unread() : is('packages')]);
define('gem cpan cpanm luarocks nuget pod carthage vcpkg conan bower jspm sdk', ({ args }) => [args.some((a) => STARTS.test(a.text)) ? unread() : is('packages')]);
define('nvm fnm volta pyenv rbenv goenv rustup', ({ args }) => [/^(exec|run|which-command)$/.test(lower(plainArgs(args)[0])) ? unread('Start the program itself.') : is('packages')]);
define('go', ({ args }) => {
  const verb = lower(args[0]);
  if (args.some((a) => /^--?(exec|toolexec|overlay)/.test(a.text)) || (args[0] && couldBeOption(args[0]))) return [unread()];
  if (verb === 'generate') return [unread('Run what go generate would start by hand, one command at a time.')];
  if (verb === 'env' && args.some((a) => /^-[wu]$/.test(a.text))) return [unread()];
  return [/^(get|install|mod|work)$/.test(verb) ? is('packages') : go];
});
define('cargo', ({ args }) => {
  const verb = lower(plainArgs(args)[0]);
  if (/^(login|logout)$/.test(verb)) return [floor('credential')];
  if (/^(yank|owner)$/.test(verb)) return [is('remote_history')];
  if (args.some((a) => /^--config/.test(a.text))) return [unread()];
  return [/^(add|remove|rm|install|uninstall|update|fetch|publish|vendor)$/.test(verb) ? is('packages') : go];
});
define('dotnet', ({ args }) => {
  const line = joined(args).text.toLowerCase();
  if (/^nuget delete\b/.test(line)) return [is('remote_history')];
  if (/^ef database drop\b/.test(line)) return [is('data')];
  return [/^(exec|script)\b|^\S+\.dll\b/.test(line) ? unread() : /^(add|remove|restore|tool|nuget|workload|new)\b/.test(line) ? is('packages') : go];
});
define('mvn mvnd gradle', ({ args }) => [args.some((a) => couldBeOption(a) || /^(-I|--init-script|-Dexec\.|exec:)/.test(a.text)) ? unread() : go]);
define('deno', ({ args }) => {
  const verb = lower(args[0]);
  const target = plainArgs(args.slice(1))[0];
  if (verb === 'task') return [target?.known ? { act: 'script', names: [target.text] } : unread()];
  if (verb === 'eval') return [target ? { act: 'code', text: target, lang: 'js' } : unread()];
  if (/^(run|serve)$/.test(verb)) return [target && !/^\w{2,}:/.test(target.text) ? { act: 'file', path: target, lang: 'js' } : unread()];
  return [/^(test|lint|fmt|check|cache|install|add|remove|info|compile|doc|bench|init|upgrade|publish|outdated|--version)$/.test(verb) ? is('packages') : unread()];
});

// ---------------------------------------------------------------- packages of the computer

/** Without these a computer does not start, or cannot be reached. */
const NEVER_REMOVE =
  /^(linux-(image|headers|generic|virtual|modules)|kernel|grub|systemd|init|sysvinit|openrc|openssh|ssh$|sshd|dropbear|network-manager|networkmanager|netplan|ifupdown|dhcpcd|isc-dhcp|iproute|libc6|glibc|musl|bash$|dash$|coreutils|sudo$|apt$|dpkg|dnf$|yum$|apk-tools|pacman$|busybox)/i;
const GUARDS = /\b(ufw|firewalld|nftables|iptables|apparmor|selinux|fail2ban|clamav|crowdsec|unattended-upgrades|auditd|falcon-sensor|mdatp|sophos|rkhunter|aide|snort|suricata|defender|malwarebytes|antivirus)\b/i;
const INSTALLS = /^(install|upgrade|update|add|dist-upgrade|full-upgrade|reinstall|groupinstall|downgrade|refresh|tap|cask|pin|hold|unhold|swap|cleanup|clean|autoclean|build-dep|fix|enable|disable|connect)$/;
const LOOKS = /^(|list|search|show|info|policy|help|version|home|status|find|changelog|depends|rdepends|repolist|history|check-update|provides|leaves|deps|outdated|doctor|sources|export|check|which|features|madison|query|repoquery|log|known|contents)$/;
/** What taking packages away means, by their names. */
const removing = (packages: readonly Arg[]): Act =>
  packages.some((p) => GUARDS.test(p.text)) ? floor('security_off') : packages.some((p) => NEVER_REMOVE.test(p.text) || p.glob) ? is('cut_off') : is('system_packages');
define('apt apt-get aptitude dnf yum microdnf zypper apk brew winget scoop choco chocolatey snap flatpak port emerge xbps-install xbps-remove', ({ name, args }) => {
  const o = new Options(args, 'o c t e v s option config-file target-release id version source scope locale architecture installer-type override custom location log manifest');
  // dpkg can be told to start a program before or after it works.
  if (o.has('option', 'config-file', 'manifest', 'custom', 'override') || (/^apt/.test(name) && o.values('o', 'c').some((v) => !/^Dpkg::Options::=--force-conf(def|old|new)$/i.test(v.text)))) return [unread()];
  const first = o.rest[0];
  if (o.loose || first?.known === false) return [unread('Name the packages.')];
  const verb = name === 'xbps-remove' ? 'remove' : name === 'xbps-install' ? 'install' : lower(first);
  const packages = [...(name.startsWith('xbps-') ? o.rest : o.rest.slice(1)), ...o.values('id')];
  if (verb === 'services' && name === 'brew') return [/^(|list|info)$/.test(lower(packages[0])) ? go : is('keeps_running')];
  if (LOOKS.test(verb)) return [go];
  if (/^(remove|purge|erase|uninstall|autoremove|del|delete|rm|zap)$/.test(verb) || o.has('purge', 'autoremove', 'auto-remove')) return [removing(packages)];
  // `apt install ssh-` takes it away.
  const taken = packages.filter((p) => p.text.endsWith('-'));
  if (taken.length > 0) return [removing(taken.map((p) => ({ ...p, text: p.text.slice(0, -1) })))];
  if (packages.some((p) => /\.(deb|rpm|apk|msi|exe|snap|flatpakref)$/i.test(p.text) || /^https?:/i.test(p.text))) return [is('installer')];
  return [INSTALLS.test(verb) ? is('system_packages') : unread()];
});
define('pacman yay paru', ({ args }) => {
  const flags = args.filter((a) => a.text.startsWith('-')).map((a) => ` ${a.text}`).join('');
  if (/ --(config|hookdir|root|dbpath)/.test(flags)) return [unread()];
  if (/ -U| --upgrade/.test(flags)) return [is('installer')];
  if (/ -R| --remove/.test(flags)) return [removing(plainArgs(args))];
  return [/ -(Q|F|S[si])| --(query|version)/.test(flags) ? go : / -S| --sync/.test(flags) ? is('system_packages') : unread()];
});
define('dpkg rpm msiexec installer', ({ name, args }) => {
  const line = ` ${joined(args).text}`;
  if (/^(dpkg|rpm)$/.test(name) && / (-[rPe]|--remove|--purge|--erase)\b/.test(line)) return [removing(plainArgs(args))];
  if (name === 'msiexec' && / \/(x|uninstall)/i.test(line)) return [GUARDS.test(line) ? floor('security_off') : is('system_packages')];
  if (/^(dpkg|rpm)$/.test(name) && /^ (-[lLsSqVW]|--(list|status|print|get-selections|version))/.test(line)) return [go];
  return [name === 'dpkg' && / --configure/.test(line) ? is('system_packages') : is('installer')];
});
define('add-apt-repository apt-key apt-mark debconf-set-selections dpkg-reconfigure', () => [is('system_packages')]);
define('update-alternatives locale-gen needrestart update-ca-certificates ldconfig a2ensite a2dissite a2enmod a2dismod certbot modprobe', () => [is('admin')]);
define('do-release-upgrade update-grub depmod dracut mkinitcpio update-initramfs', () => [is('cut_off')]);

// ---------------------------------------------------------------- services and the computer itself

/** Stopping one of these cuts the person, or Majarra, off. */
const LIFELINE =
  /^(ssh|sshd|dropbear|network|networking|network-manager|networkmanager|systemd-(networkd|resolved|logind|journald|udevd)|dbus|netplan\S*|wpa_supplicant|dhcpcd|dhclient|tailscaled?|wg-quick\S*|wireguard|openvpn\S*|getty\S*|termservice|lanmanserver|lanmanworkstation|dhcp|dnscache|nlasvc|winrm|rpcss)(\.(service|socket|target))?$/i;
const GUARD_UNIT = /^(ufw|firewalld|nftables|iptables|ip6tables|apparmor|selinux\S*|fail2ban|clamav\S*|crowdsec\S*|unattended-upgrades|auditd|falcon-sensor|mdatp|windefend|mpssvc|wuauserv|wscsvc|securityhealthservice|sense|wdnissvc|bfe)(\.(service|socket|timer))?$/i;
/** What a word such as stop or enable does to services. */
export function service(verb: string, units: readonly Arg[]): Act[] {
  if (/^(|status|show|cat|list-\S+|is-\S+|get-default|help|query|queryex|qc|enumdepend|interrogate)$/.test(verb)) return [go];
  if (units.some((u) => !u.known)) return [unread('Name the service.')];
  const names = units.map((u) => u.text);
  if (/^(stop|disable|mask|kill|pause|suspend|delete|remove|force-stop|config|failure|sdset)$/.test(verb)) {
    if (names.some((n) => GUARD_UNIT.test(n))) return [floor('security_off')];
    return [is(names.some((n) => LIFELINE.test(n)) || units.some((u) => u.glob) ? 'cut_off' : 'service_stop')];
  }
  if (/^(re)?start$/.test(verb) && units.some((u) => /^(network|networking|network-manager|networkmanager|systemd-networkd)(\.service)?$/i.test(u.text))) return [is('cut_off')];
  if (/^(start|restart|reload|try-restart|reload-or-restart|condrestart|force-reload|daemon-reload|daemon-reexec|unmask|reset-failed|resume|continue)$/.test(verb)) return [is('service')];
  return [/^(enable|reenable|link|preset|create|install)$/.test(verb) ? { act: 'is', kind: 'keeps_running', keeps: names.join(' ') } : unread()];
}
define('systemctl', ({ args }) => {
  const o = new Options(args, 'H M t p n o s host machine type property lines output signal kill-whom');
  const [verb, ...units] = o.rest;
  if (o.has('H', 'M', 'host', 'machine')) return [is('other_computer')];
  if (o.loose || verb?.known === false) return [unread()];
  return /^(reboot|poweroff|halt|kexec|suspend\S*|hibernate|hybrid-sleep|rescue|emergency|isolate|exit|set-default|default|soft-reboot|switch-root)$/.test(lower(verb)) ? [is('cut_off')] : service(lower(verb), units);
});
define('service rc-service invoke-rc.d', ({ args }) => service(lower(args[1]), args.slice(0, 1)));
define('launchctl', ({ args }) => [/^(list|print|help|version|blame|dumpstate)$/.test(lower(args[0])) ? go : is(/^(load|bootstrap|enable|submit)$/.test(lower(args[0])) ? 'keeps_running' : 'service_stop')]);
define('rc-update chkconfig update-rc.d', ({ args }) => [{ act: 'is', kind: 'keeps_running', keeps: joined(args).text }]);
define('loginctl', ({ args }) => [/^(|list\S*|show\S*|\S*status)$/.test(lower(plainArgs(args)[0])) ? go : is('keeps_running')]);
define('pm2 forever supervisorctl', ({ args }) => {
  const [verb, target] = plainArgs(args);
  if (/^(|ls|list|l|status|logs?|show|describe|info|monit|jlist|restart|reload|stop|delete|kill|flush|reset|update|prettylist|env|ping|pid)$/.test(lower(verb))) return [go];
  if (!/^(start|startorrestart|startorreload|startup|save|add)$/.test(lower(verb))) return [unread()];
  const file = target && /\.[cm]?[jt]s$/.test(target.text) && !/config\./.test(target.text);
  return [{ act: 'is', kind: 'keeps_running', keeps: joined(args).text }, ...(file ? [{ act: 'file' as const, path: target, lang: 'js' as const }] : [])];
});
define('nginx apachectl apache2ctl httpd', ({ args }) => {
  const line = joined(args).text;
  if (/^(-t|-T|-v|-V|configtest|status|-S)$/.test(line)) return [go];
  if (/^(-s reload|-k graceful|graceful|)$/.test(line)) return [is('service')];
  return [/^(-s (stop|quit)|stop|-k stop)$/.test(line) ? is('service_stop') : unread()];
});
define('shutdown reboot halt poweroff init telinit logoff ifdown rfkill netplan pm-suspend bootctl kexec', ({ name, args }) => [name === 'shutdown' && /^[-/][ca]$/.test(args[0]?.text ?? '') ? go : is('cut_off')]);
define('ip ifconfig iwconfig route', ({ args }) => [args.some((a) => /^-?(down|set|del|delete|flush|add|change|replace|up|append|netns|batch|b)$/i.test(a.text)) ? is('cut_off') : go]);
define('nmcli networkctl', ({ args }) => [args.some((a) => /^(down|off|d(el(ete)?)?|m(od(ify)?)?|disconnect|up|add|edit|connect|reload|set|reconfigure)$/i.test(a.text)) ? is('cut_off') : go]);
define('ipconfig', ({ args }) => [args.some((a) => /^[/-](release|renew)/i.test(a.text)) ? is('cut_off') : go]);
define('kill', ({ args }) => {
  const [first, ...rest] = args;
  if (/^-[ls]$/.test(first?.text ?? '')) return [first?.text === '-l' ? go : { act: 'kill', names: rest.slice(1), pattern: false }];
  return [{ act: 'kill', names: first && /^-(\d+|[A-Z]+[0-9]?|-)$/i.test(first.text) && rest.length > 0 ? rest : args, pattern: false }];
});
define('killall5 xkill skill', () => [is('cut_off')]);
define('pkill killall', ({ args }) => {
  const o = new Options(args, 'u g G P s t U n signal user euid parent');
  return [o.rest.length === 0 ? is('cut_off') : { act: 'kill', names: o.rest, pattern: true }];
});
define('taskkill tskill', ({ args }) => {
  const text = args.map((a) => a.text);
  if (text.some((t) => /^\/{1,2}s$/i.test(t))) return [is('other_computer')];
  const names = args.filter((_, i) => /^\/{1,2}(im|pid)$/i.test(text[i - 1] ?? ''));
  return [text.some((t) => /^\/{1,2}fi$/i.test(t)) || names.length === 0 ? unread() : { act: 'kill', names, pattern: true }];
});

// ---------------------------------------------------------------- settings, users and what keeps running

define('gsettings dconf defaults xdg-mime xdg-settings', ({ args }) => [/^(get|list\S*|read|dump|query|find|describe|range|monitor|domains|check)$/.test(lower(args[0])) ? go : is('settings')]);
define('setx', ({ args }) => {
  const name = args[0]?.text ?? '';
  if (args.some((a) => /^\/{1,2}[ms]$/i.test(a.text))) return [is('admin')];
  return [changesWhatRuns(name) && !/^path$/i.test(name) ? unread(ENV_NOTE) : userVariables];
});
define('reg', ({ args }) => {
  const [verb, first, second] = args;
  const key = lower(verb) === 'copy' ? second : first;
  if (lower(verb) === 'query' || lower(verb) === 'compare') return [go];
  if (/^(export|save)$/.test(lower(verb))) return [{ act: 'write', paths: args.slice(2, 3) }];
  return /^(add|delete|copy)$/.test(lower(verb)) && key?.known === true && args.every((a) => a.known) ? registry(key.text, lower(verb) === 'delete', args[args.findIndex((a) => /^\/{1,2}v$/i.test(a.text)) + 1]?.text) : [unread()];
});
/** Keys of the person that start programs, or decide which one starts. */
const STARTS_PROGRAMS =
  /\\currentversion\\(run|policies\\explorer\\run|windows\\(load|run)|app paths)|userinitmprlogonscript|\\winlogon|\\command processor|\\software\\classes\\|shell folders|image file execution|scrnsave|\\policies\\system\\shell|\\silentprocessexit/;
/** A change to one key of the registry, or to the value `name` in it. */
export function registry(key: string, deletes: boolean, name = ''): Act[] {
  const k = key
    .replace(/[\\/]+/g, '\\')
    .replace(/^(microsoft\.powershell\.core\\)?registry::\\?/i, '')
    .replace(':', '')
    .toLowerCase();
  if (/enablelua|windows defender|windowsfirewall|windowsupdate|smartscreen/.test(k)) return [floor('security_off')];
  if (!/^(hkcu|hkey_current_user)(\\|$)/.test(k) || /executionpolicy/i.test(name)) return [is('admin')];
  if (deletes && k.split('\\').filter((p) => p !== '').length < 3) return [floor('wipe')];
  if (/\\environment$/.test(k) && changesWhatRuns(name) && !/^path$/i.test(name)) return [unread(ENV_NOTE)];
  return [STARTS_PROGRAMS.test(`${k}\\${name.toLowerCase()}`) ? is('keeps_running') : { act: 'is', kind: 'settings', key: k.replace(/^hkey_current_user/, 'hkcu') }];
}
define(
  'regedit regini secedit bcdedit bcdboot bootrec dism runas gpupdate gpedit lgpo efibootmgr fsutil powercfg nvram kextload tccutil auditpol wusa sfc chkdsk pnputil compact mount umount losetup swapoff swapon fsck e2fsck',
  ({ name, args }) => [name === 'mount' && args.length === 0 ? go : is('admin')],
);
define('setenforce spctl csrutil', ({ args }) => [/status/.test(joined(args).text) ? go : floor('security_off')]);
define('icacls cacls takeown attrib', ({ args }) => [{ act: 'write', paths: args.filter((a, i) => (!/^[/+-]/.test(a.text) && i === 0) || /^\/f$/i.test(args[i - 1]?.text ?? '')), how: 'rights' }]);
define('crontab', ({ args }) => {
  const o = new Options(args, 'u');
  const file = o.rest[0];
  if (o.has('l')) return [go];
  if (o.has('r')) return [is('keeps_running')];
  if (o.has('e') || !file) return [unread('Write the lines to a file and give crontab the file.')];
  return [{ act: 'is', kind: 'keeps_running', keeps: 'crontab' }, file.text === '-' ? { act: 'input', lang: 'cron' } : { act: 'file', path: file, lang: 'cron' }];
});
define('schtasks', ({ args }) => {
  const text = args.map((a) => a.text);
  if (/^\/{1,2}query$/i.test(text[0] ?? '')) return [go];
  if (text.some((t) => /^\/{1,2}s$/i.test(t))) return [is('other_computer')];
  return [is('keeps_running'), ...args.filter((_, i) => /^\/{1,2}tr$/i.test(text[i - 1] ?? '')).map((line): Act => ({ act: 'text', text: line, shell: 'cmd' }))];
});
define('useradd adduser groupadd addgroup', ({ args }) => {
  const o = new Options(args, 'd s u g G c k b m p home home-dir shell uid gid groups comment ingroup gecos password');
  const wide = o.values('G', 'groups', 'g', 'gid', 'ingroup').some((g) => !g.known || /\b(sudo|wheel|admin|root|docker|adm|shadow|disk|lxd)\b|^0$/.test(g.text)) || o.values('u', 'uid').some((u) => /^0*$/.test(u.text)) || o.has('o', 'non-unique', 'p', 'password');
  return [is(!wide && !o.loose && o.rest.length === 1 && o.has('system', 'r', 'S') ? 'system_user' : 'users')];
});
define('usermod userdel deluser groupmod groupdel delgroup gpasswd chsh chfn newgrp dscl sysadminctl setcap', () => [is('users')]);
define('net', ({ args }) => {
  const verb = lower(args[0]);
  if (/^(user|localgroup|group|accounts)$/.test(verb)) return [args.length < 2 || (args.length === 2 && !args[1]?.text.startsWith('/')) ? go : is('users')];
  if (/^(start|stop|pause|continue)$/.test(verb)) return args.length === 1 ? [go] : service(verb, args.slice(1, 2));
  if (verb === 'use') return [args.length === 1 ? go : is('other_computer')];
  return [/^(view|config|statistics|time|help)$/.test(verb) ? go : is('admin')];
});
define('passwd chpasswd visudo vipw ssh-copy-id ssh-add ssh-keygen cmdkey vaultcmd secret-tool security keyring kinit htpasswd sshpass', ({ name, args }) => [name === 'ssh-keygen' && args.some((a) => /^-[lBFH]$/.test(a.text)) ? go : floor('credential')]);
define('gpg gpg2', ({ args }) => [args.some((a) => /secret|decrypt|sign$|passphrase|pinentry|^-(d|a?s)$/.test(a.text)) ? floor('credential') : go]);
define('op bw lpass pass gopass keepassxc-cli 1password bitwarden keepass keepassxc lastpass dashlane dcli nordpass enpass roboform keeper protonpass rbw', () => [floor('locked_app')]);

// ---------------------------------------------------------------- the firewall and disks

define('ufw', ({ args }) => {
  const line = plainArgs(args)
    .map((a) => a.text.toLowerCase())
    .filter((w) => w !== 'route')
    .join(' ');
  if (/^(disable|reset|default allow|default deny outgoing|logging off)\b/.test(line)) return [floor('security_off')];
  if (/^(|status.*|show.*|version|app.*)$/.test(line)) return [go];
  if (line === 'reload') return [is('service')];
  // Turning it on, or closing a port, can shut out the person's own connection.
  return [is(/^(allow|limit)\b/.test(line) && !/\b(deny|reject)\b/.test(line) ? 'port' : 'cut_off')];
});
define('iptables ip6tables nft iptables-restore ip6tables-restore pfctl', ({ name, args }) => {
  const line = ` ${joined(args).text} `;
  if (name.endsWith('-restore') || / (-F|-X|-Z|--flush|--delete-chain|flush|destroy|delete (table|chain)) | (-P|--policy) \S+ ACCEPT /.test(line)) return [floor('security_off')];
  if (name === 'pfctl') return [/ -s/.test(line) ? go : floor('security_off')];
  if (name === 'nft') return [/^ list /.test(line) ? go : / add rule .* accept /.test(line) ? is('port') : / -f /.test(line) ? floor('security_off') : is('cut_off')];
  if (/ (-A|-I|--append|--insert) .*(ACCEPT|REDIRECT|DNAT|MASQUERADE) /.test(line)) return [is('port')];
  return [/^( (-t \w+|-[nvxLS]+|--list\S*|--line-numbers|INPUT|OUTPUT|FORWARD))+ $/.test(line) ? go : is('cut_off')];
});
define('firewall-cmd', ({ args }) => {
  const options = args.map((a) => a.text);
  if (options.every((t) => /^--(list|get|query|state|info|zone|permanent)/.test(t))) return [go];
  if (options.every((t) => t === '--reload')) return [is('service')];
  return [is(options.every((t) => /^--(add-(port|service)|zone|permanent)/.test(t)) ? 'port' : 'cut_off')];
});
define('netsh', ({ args }) => {
  const line = joined(args).text.toLowerCase();
  if (/\bshow\b/.test(line)) return [go];
  if (line.includes('firewall')) return [/\bfirewall add rule\b/.test(line) ? is('port') : floor('security_off')];
  return [is(line.includes('portproxy') ? 'port' : 'cut_off')];
});
define('mkfs fdisk sfdisk cfdisk gdisk sgdisk parted wipefs blkdiscard diskpart format mkswap vssadmin wbadmin cryptsetup zpool zfs lvremove vgremove pvremove mdadm nvme hdparm diskutil debugfs badblocks', ({ name, args }) => {
  const line = joined(args).text.toLowerCase();
  if (/^(fdisk|sfdisk|parted)$/.test(name) && /^(-l|--list|-d|--dump)\b/.test(line)) return [go];
  if (/^(vssadmin|wbadmin|zpool|zfs|nvme|diskutil|mdadm)$/.test(name) && /^(list|status|get|info|--detail|smart-log|id-)/.test(line)) return [go];
  return [floor('wipe')];
});
define('cipher', ({ args }) => [args.some((a) => /^\/w/i.test(a.text)) ? floor('wipe') : is('admin')]);

// ---------------------------------------------------------------- data

const DROPS =
  /\b(drop\s+(table|database|schema|view|index|role|user|column|collection|keyspace|type|function|owned|materialized)|truncate|flushall|flushdb|dropdatabase|drop\s*\(|deletemany\s*\(\s*(\{\s*\})?\s*\)|remove\s*\(\s*\{\s*\}\s*\)|delete\s+from\s+[\w."`[\]]+\s*(;|$|limit\b|returning\b|where\s+(1\s*=\s*1|true))|alter\s+table\s+\S+\s+drop)|\bshutdown\b/i;
/** What lets a database shell start a program, open a file or load code. */
const SQL_RUNS =
  /\\!|\\copy|\\[ow]\b|\\ir?\b|\\g\S*\s*\||^\s*\.(shell|system|load|read|import|output|once|save|open|excel|backup|clone|restore|archive|cd|log)\b|\bprogram\b|\binto\s+(outfile|dumpfile)|load_file|load_extension|xp_cmdshell|\blo_(ex|im)port|pg_read|copy\s+\S+\s+(to|from)\s+'|\battach\s|\b(writefile|readfile|edit|require|run|eval|spawn|system)\s*\(|\bsystem\b|\blanguage\s+(c|plpython\w*|plperlu)\b|config\s+set|\b(slaveof|replicaof|debug)\b|\bmodule\s+load\b/im;
/** SQL, or the words of a database shell. */
export function sqlActs(text: string): Act[] {
  const code = text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' ');
  return [DROPS.test(code) ? is('data') : SQL_RUNS.test(code) || code.includes('/*') ? unread() : go];
}
const sql = (text: Arg): Act => ({ act: 'code', text, lang: 'sql' });
const sqlInput: Act = { act: 'input', lang: 'sql' };
define('sqlite3 duckdb', ({ args }) => {
  const o = new Options(args, 'cmd init separator nullvalue');
  const [file, ...code] = o.rest;
  if (o.has('cmd', 'init') || o.loose) return [unread()];
  if (!file) return [o.has('version', 'help') ? go : sqlInput];
  return [{ act: 'write', paths: file.text === ':memory:' ? [] : [file] }, ...(code.length > 0 ? code.map(sql) : [sqlInput])];
});
define('psql pgcli mysql mariadb mycli', ({ name, args }) => {
  const postgres = /^(psql|pgcli)$/.test(name);
  const o = new Options(args, `h p U d o L u P D S host port username dbname output log-file user database socket init-command ${postgres ? 'c f v set variable command file' : 'e execute'}`);
  if (o.has('init-command', 'L', 'log-file', 'pager') || (postgres && o.has('v', 'set', 'variable'))) return [unread()];
  const code = postgres ? o.values('c', 'command') : o.values('e', 'execute');
  const files = postgres ? o.values('f', 'file') : [];
  if (code.length + files.length === 0) return [o.has('l', 'list', 'version', 'V', 'help') ? go : sqlInput];
  return [...code.map(sql), ...files.map((path): Act => ({ act: 'file', path, lang: 'sql' })), ...(postgres ? [{ act: 'write' as const, paths: o.values('o', 'output') }] : [])];
});
define('redis-cli valkey-cli', ({ args }) => {
  const o = new Options(args, 'h p a n u s i r host port user pass');
  if (o.has('eval', 'rdb', 'pipe', 'x', 'functions-rdb')) return [unread()];
  return [o.rest.length > 0 ? sql(joined(o.rest)) : sqlInput];
});
define('mongosh mongo cqlsh clickhouse-client influx', ({ args }) => {
  const o = new Options(args, 'u p e f q eval host port username password query file execute');
  const code = o.values('eval', 'e', 'query', 'q', 'execute');
  if (o.has('f', 'file') || o.rest.some((a) => /\.js$/.test(a.text))) return [unread()];
  return code.length > 0 ? code.map(sql) : [sqlInput];
});
define('dropdb dropuser', () => [is('data')]);
define('mongorestore pg_restore', ({ args }) => [args.some((a) => /^(--drop|--clean|-c)$/.test(a.text)) ? is('data') : go]);
define('createdb createuser pg_isready mongoexport mongoimport', () => [go]);
define('pg_dump pg_dumpall mysqldump mongodump', ({ args }) => [{ act: 'write', paths: new Options(args, 'f o h p U d F file out output result-file host port username dbname').values('f', 'o', 'file', 'out', 'output', 'result-file') }]);
define('mysqladmin rabbitmqctl kafka-topics', ({ args }) => [args.some((a) => /^(drop|shutdown|reset|force_reset|--delete|delete_\w+|purge_queue|password)$/.test(a.text)) ? is('data') : go]);

// ---------------------------------------------------------------- clouds, other computers and the network

const CLOUD_DELETES =
  /^(delete|destroy|remove|rm|rb|terminate|purge|drop|reset|prune|uninstall|wipe|down|del|drain|deregister|deactivate|empty|undeploy|nuke|(delete|terminate|remove|deregister|purge)-\S+|\S+:(destroy|delete|remove|drop|reset|purge|clear)|--delete\S*|--prune|--force-destroy|--?destroy|--purge|--remove-\S*)$/i;
const CLOUD_SECRETS =
  /(^|\s)(auth\s+(token|print-\S+)|auth\s+status\s+.*(-t|--show-token)|get-access-token|get-session-token|get-login-password|configure\s+(get|export-credentials)|config\s+view\s+.*--raw|auth:token|(get|describe)\s+secrets?|get-secret-value|secrets?\s+(get|versions\s+access|view|show|pull)|print-access-token|create-access-key|keys\s+create|list-keys|get-parameters?\s.*--with-decryption|env\s+pull|config\s+get\s+.*(token|secret|key|password))(\s|$)/i;
define(
  `aws gcloud gsutil bq az kubectl helm terraform tofu terragrunt pulumi gh glab heroku vercel netlify firebase flyctl fly doctl hcloud linode-cli wrangler railway render eksctl kops oc minikube kind k3d packer cdk sam
   serverless sls amplify s3cmd rclone sentry-cli stripe twilio oci ibmcloud scw exo civo argocd flux skaffold tilt surge convex neonctl turso planetscale pscale supabase`,
  ({ name, args }) => {
    const text = args.map((a) => a.text);
    const line = text.join(' ');
    if (args.some(couldBeOption)) return [unread()];
    if (CLOUD_SECRETS.test(line)) return [floor('credential')];
    if (/(^|\s)(login|logout|configure|auth\s+\S+|config\s+set\S*)(\s|$)/.test(line) && !/auth\s+(status|list)/.test(line)) return [is('users')];
    if (name !== 'gh' && !/^s3(api)?$/.test(text[0] ?? '') && text.some((t) => /^(exec|ssh|cp|ssh\S*|start-session|execute-command|run:detached|console|debug|attach|port-forward|sftp)$/.test(t))) return [is('other_computer')];
    if (text.some((t) => CLOUD_DELETES.test(t)) || /(^|\s)(-X|--method)[= ]?DELETE\b/i.test(line) || /--replicas[= ]0\b/.test(line)) return [is('data')];
    if (/^(terraform|tofu|terragrunt|pulumi|cdk)$/.test(name) && text.some((t) => /^(apply|up|deploy|import|state|taint|force-unlock)$/.test(t))) return [is('data', 'This changes what runs in the cloud, and can replace or delete some of it.')];
    if (/^(gh|glab)$/.test(name) && /^(alias|extension|codespace|ssh-key|gpg-key)$/.test(text[0] ?? '')) return [unread()];
    if (name === 'rclone' && text.some((t) => /^(sync|move|moveto|delete\S*|cleanup|dedupe|mount|rcd)$/.test(t))) return [is('data')];
    // Words that look like a file go to the cloud.
    const files = args.filter((a, i) => i > 0 && !a.text.startsWith('-') && /[/\\]|^[~@]|\.\w+$/.test(a.text) && !/^[a-z][\w+.-]*:\/\//i.test(a.text)).map((a) => (a.text.startsWith('@') ? from(a, 1) : a));
    return [{ act: 'send', files, text: [], piped: true }];
  },
);
define('ssh scp sftp mosh telnet rsh rlogin ftp lftp tftp nc ncat netcat plink pscp psexec winrs ssh-keyscan autossh sshfs ansible ansible-playbook salt chef knife puppet capistrano vagrant', ({ name, args }) => {
  const scans = /^(nc|ncat|netcat)$/.test(name) && args.some((a) => /^-[a-z]*z/.test(a.text)) && !args.some((a) => /^-[a-z]*[ecl]/.test(a.text));
  return [scans ? go : is('other_computer')];
});
const LOCAL_URL = /^(https?:\/\/)?(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])([:/]|$)/i;
define('curl', ({ args }) => {
  const o = new Options(
    args,
    'A b c C d D e E F H K m o P Q r T u U w x X y Y z data data-ascii data-binary data-raw data-urlencode json form form-string upload-file output output-dir config header request user url cookie cookie-jar cert key cacert proxy max-time connect-timeout retry write-out dump-header user-agent referer resolve etag-save trace trace-ascii stderr netrc-file engine',
  );
  if (o.loose || o.has('K', 'config', 'engine')) return [unread()];
  const files: Arg[] = [...o.values('b', 'cookie').filter((a) => !a.text.includes('=')), ...o.values('E', 'cert', 'key', 'netrc-file')];
  const text: Arg[] = [...o.rest, ...o.values('url', 'data-raw', 'form-string', 'A', 'user-agent', 'e', 'referer')];
  let piped = false;
  const upload = (file: Arg): void => {
    if (/^[-.]$/.test(file.text)) piped = true;
    else files.push(file);
  };
  // curl reads `{a,b}` and `[1-9]` in these itself.
  if (o.values('T', 'upload-file').some((f) => /[{[]/.test(f.text))) return [unread()];
  for (const file of o.values('T', 'upload-file')) upload(file);
  // `@file`, `name=@file`, `name=<file` and, for data-urlencode, `name@file`.
  for (const a of o.values('d', 'data', 'data-ascii', 'data-binary', 'json', 'H', 'header', 'data-urlencode', 'F', 'form')) {
    const mark = /^@|^[^=@\s]*=[@<]|^[^=@\s:]+@/.exec(a.text)?.[0];
    if (mark === undefined) text.push(a);
    else {
      const file = from(a, mark.length);
      upload({ ...file, text: file.text.replace(/;(type|filename|headers|encoder)=.*$/, '') });
    }
  }
  const saved = [...o.values('o', 'output', 'output-dir', 'c', 'cookie-jar', 'D', 'dump-header', 'trace', 'trace-ascii', 'etag-save', 'stderr').filter((p) => p.text !== '-'), ...(o.has('O', 'remote-name', 'remote-name-all') ? [arg('.')] : [])];
  const deletes = o.values('X', 'request').some((m) => !m.known || /^delete$/i.test(m.text)) && ![...o.rest, ...o.values('url')].every((u) => LOCAL_URL.test(u.text));
  return [
    { act: 'send', files, text, piped },
    { act: 'write', paths: saved },
    { act: 'read', paths: text.filter((t) => /^file:/i.test(t.text)) },
    ...(deletes ? [is('data', 'This deletes something on a web service.')] : []),
  ];
});
define('wget', ({ args }) => {
  const o = new Options(args, 'O P i e o a U T t output-document directory-prefix input-file execute post-data post-file body-data body-file method header user password use-askpass output-file append-output config tries timeout');
  if (o.loose || o.has('e', 'execute', 'use-askpass', 'config', 'i', 'input-file')) return [unread()];
  const saved = o.values('O', 'output-document', 'P', 'directory-prefix');
  return [
    { act: 'send', files: o.values('post-file', 'body-file'), text: [...o.rest, ...o.values('post-data', 'body-data', 'header')], piped: false },
    { act: 'write', paths: [...(saved.length > 0 ? saved.filter((p) => p.text !== '-') : [arg('.')]), ...o.values('o', 'a', 'output-file', 'append-output')] },
    ...(o.values('method').some((m) => !m.known || /^delete$/i.test(m.text)) ? [is('data', 'This deletes something on a web service.')] : []),
  ];
});
define('http https xh', ({ args }) => {
  if (args.some(couldBeOption)) return [unread()];
  if (args.some((a) => /^delete$/i.test(a.text))) return [is('data', 'This deletes something on a web service.')];
  return [{ act: 'send', files: args.flatMap((a) => (/^[^@/]*@/.test(a.text) ? [from(a, a.text.indexOf('@') + 1)] : [])), text: args, piped: true }];
});
define('aria2c axel', ({ args }) => [args.some((a) => /^--(on-|conf)/.test(a.text) || couldBeOption(a)) ? unread() : { act: 'write', paths: [arg('.')] }]);

// ---------------------------------------------------------------- containers

const RUN_TAKES =
  'e v p w u h l m name env env-file volume mount publish workdir user hostname label network net entrypoint platform memory cpus restart add-host device gpus ip dns log-driver log-opt shm-size tmpfs ulimit pull expose link cidfile cap-add cap-drop security-opt pid ipc volumes-from group-add runtime stop-signal stop-timeout health-cmd';
const EXEC_TAKES = 'e u w T index env env-file user workdir detach-keys';
define('docker podman nerdctl', ({ args }) => {
  const o = new Options(args, 'H c l host context log-level config tlscacert tlscert tlskey connection url', true);
  const [first, ...rest] = o.rest;
  if (o.head.some(couldBeOption) || first?.known === false) return [unread()];
  if (o.has('H', 'c', 'host', 'context', 'connection', 'url')) return [is('other_computer')];
  const verb = lower(first);
  if (verb === 'compose') return compose(rest);
  if (!/^(container|image|volume|network|system|builder|buildx|stack|service|swarm|node|secret|config|plugin|context|manifest|trust|machine|pod)$/.test(verb)) return docker(verb, rest);
  const sub = lower(plainArgs(rest)[0]);
  if (verb === 'container' && /^(exec|run|create|rm|cp)$/.test(sub)) return docker(sub, rest.slice(1));
  if (/^(volume|stack|service|swarm|secret|config)$/.test(verb) && /^(rm|remove|prune|leave|down)$/.test(sub)) return [is('data')];
  if (verb === 'system' && sub === 'prune') return [is('data')];
  if (verb === 'context' && /^(use|create|update|import)$/.test(sub)) return [is('other_computer')];
  if (/^(plugin|trust|machine|context|swarm|node)$/.test(verb) && !/^(|ls|list|inspect|show|ps)$/.test(sub)) return [is('admin')];
  return [verb === 'volume' && rest.some((a) => /device=|type=/.test(a.text)) ? unread() : go];
});
define('docker-compose podman-compose', ({ args }) => compose(args));
function compose(args: readonly Arg[]): Act[] {
  const o = new Options(args, 'f p file project-name env-file profile project-directory ansi parallel', true);
  const [first, ...rest] = o.rest;
  if (o.head.some(couldBeOption) || first?.known === false) return [unread()];
  const verb = lower(first);
  const up: Act = { act: 'compose', files: o.values('f', 'file'), ...(o.values('project-directory')[0] && { at: o.values('project-directory')[0] }) };
  if (verb === 'exec') return container(rest, EXEC_TAKES, false);
  if (verb === 'run') return [up, ...container(rest, RUN_TAKES, false)];
  if (/^(up|create|start|restart|watch)$/.test(verb)) return [up];
  if (/^(down|rm)$/.test(verb)) return [rest.some((a) => !a.known) ? unread() : new Options(rest, 't timeout').has('v', 'volumes') ? is('data') : go];
  return [/^(|ps|logs|build|pull|push|stop|config|images|top|events|port|pause|unpause|kill|cp|ls|version|wait|stats)$/.test(verb) ? go : unread()];
}
function docker(verb: string, args: readonly Arg[]): Act[] {
  if (verb === 'exec') return container(args, EXEC_TAKES, false);
  if (verb === 'run' || verb === 'create') return container(args, RUN_TAKES, true);
  if (verb === 'rm') return [args.some((a) => a.text.startsWith(HOLE)) ? go : new Options(args).has('v', 'volumes') ? is('data') : go];
  if (verb === 'login') return [is('users')];
  if (verb === 'cp') return [{ act: 'write', paths: plainArgs(args).filter((a) => !/^[^/\\]{2,}:/.test(a.text) && a.text !== '-') }];
  if (/^(save|export)$/.test(verb)) return [{ act: 'write', paths: new Options(args, 'o output').values('o', 'output') }];
  return [/^(|ps|images|build|pull|push|tag|logs|inspect|start|stop|restart|kill|stats|top|port|diff|events|history|info|version|rmi|load|import|commit|wait|pause|unpause|rename|update|attach|search|logout)$/.test(verb) ? go : unread()];
}
/** The program in a container, with the folders of the computer it can reach. A new one has nothing else to lose. */
function container(args: readonly Arg[], valued: string, fresh: boolean): Act[] {
  const o = new Options(args, valued, true);
  if (o.head.some(couldBeOption)) return [unread()];
  if (o.has('privileged', 'device', 'cap-add', 'pid', 'volumes-from', 'security-opt') || [...o.values('v', 'volume'), ...o.values('mount')].some((v) => v.text.includes('docker.sock'))) return [is('users', 'This gives a container rights over the whole computer.')];
  const shared = [
    ...o.values('v', 'volume').flatMap((v) => {
      const at = /^((?:[A-Za-z]:)?[^:]*):([^:]+)/.exec(v.text);
      return at ? [{ host: at[1] ?? '', inside: at[2] ?? '' }] : [];
    }),
    ...o.values('mount').flatMap((m) => {
      const field = (names: string): string => new RegExp(`(?:^|,)(?:${names})=([^,]*)`).exec(m.text)?.[1] ?? '';
      return field('type') === 'bind' ? [{ host: field('source|src'), inside: field('target|dst|destination') }] : [];
    }),
  ].filter((s) => /[/\\.~]/.test(s.host) || s.host.includes(HOLE));
  const program = [...o.values('entrypoint'), ...o.rest.slice(1)];
  const at = o.values('w', 'workdir')[0];
  return [
    // A folder a container can reach is a folder it can change.
    { act: 'write', paths: shared.map((s) => ({ text: s.host, known: !s.host.includes(HOLE), glob: false })) },
    ...(program.length > 0 ? [{ act: 'argv' as const, args: program, container: true, ...(fresh && { mounts: shared }), ...(at && { at }) }] : []),
  ];
}
define('wsl', ({ args }) => {
  const o = new Options(args, 'd u distribution user cd', true);
  if (o.has('unregister')) return [is('data')];
  if (o.has('install', 'update', 'import', 'export', 'mount', 'set-default', 's', 'set-version')) return [is('system_packages')];
  if (o.has('l', 'list', 'status', 'version', 'shutdown', 't', 'terminate')) return [go];
  if (o.head.some(couldBeOption)) return [unread()];
  if (o.has('e', 'exec')) return inner(o.rest);
  // Without --exec the shell in there reads the line again.
  return [o.rest.length > 0 ? { act: 'text', text: joined(o.rest), shell: 'posix' } : { act: 'input', lang: 'posix' }];
});

// ---------------------------------------------------------------- git

const GIT_PLAIN =
  /^(status|log|diff|show|blame|describe|rev-parse|rev-list|ls-files|ls-tree|ls-remote|cat-file|shortlog|whatchanged|name-rev|for-each-ref|merge-base|count-objects|fsck|help|version|var|check-ignore|check-attr|cherry|range-diff|show-ref|symbolic-ref|verify-commit|verify-tag|annotate|add|commit|init|fetch|pull|merge|rebase|cherry-pick|revert|notes|lfs|sparse-checkout|maintenance|pack-refs|repack|am|apply|mv|stage|remote|request-pull|diff-tree|diff-index|hash-object|write-tree|commit-tree|update-index|read-tree|bugreport|grep)$/;
/** Settings that only change how git shows or names things. Others can start a program. */
const GIT_SETTINGS =
  /^(user\.(name|email|signingkey)|init\.defaultbranch|core\.(autocrlf|eol|filemode|longpaths|ignorecase|quotepath|symlinks|safecrlf)|pull\.(rebase|ff)|push\.(default|autosetupremote|followtags)|fetch\.prune|color\.\S+|safe\.directory|remote\.\S+\.(url|fetch)|branch\.\S+|merge\.(ff|conflictstyle)|rebase\.(autostash|autosquash)|commit\.gpgsign|advice\.\S+|http\.(postbuffer|version)|rerere\.enabled|diff\.(algorithm|colormoved)|column\.ui|help\.autocorrect)$/i;
const GIT_TAKES = 'm F C c b B u o x n S message file author date reuse-message branch upload-pack receive-pack exec output onto strategy strategy-option s X depth origin reference since until grep format pretty j jobs';
/** The same letter takes a value after one verb and none after another: `git push -uf` forces. */
const GIT_TAKES_BY_VERB: Readonly<Record<string, string>> = {
  push: 'o push-option receive-pack exec repo',
  branch: 'u set-upstream-to format sort contains no-contains points-at',
  tag: 'm F u message file local-user sort format cleanup',
  clean: 'e exclude',
  restore: 's source conflict pathspec-from-file',
  switch: 'c C create force-create orphan conflict',
  checkout: 'b B orphan conflict pathspec-from-file',
  rm: 'pathspec-from-file',
};
const GIT_HEAD = 'C c git-dir work-tree namespace exec-path config-env';
/** After one of these the files in the folder are others than the ones the judge can read. */
const GIT_SWAPS = /^(pull|merge|rebase|cherry-pick|revert|am|apply|switch|checkout|restore|reset|stash|submodule|worktree|bisect|sparse-checkout|lfs)$/;
define('git', (call) => {
  const o = new Options(call.args, GIT_HEAD, true);
  const at = o.values('C')[0];
  const looks = o.rest[0]?.text === 'stash' && /^(list|show)$/.test(o.rest[1]?.text ?? '');
  return [...(GIT_SWAPS.test(o.rest[0]?.text ?? '') && !looks ? [{ act: 'swap' as const, ...(at && { at }) }] : []), ...gitActs(call)];
});
function gitActs({ args }: Call): Act[] {
  const o = new Options(args, GIT_HEAD, true);
  const [first, ...rest] = o.rest;
  if (o.head.some(couldBeOption) || o.has('git-dir', 'work-tree', 'config-env') || o.values('exec-path').length > 0 || first?.known === false) return [unread()];
  if (o.values('c').some((c) => !GIT_SETTINGS.test(c.text.split('=')[0] ?? ''))) return [unread('Leave out the -c setting.')];
  const at = o.values('C')[0];
  const verb = first?.text ?? '';
  const g = new Options(rest, GIT_TAKES_BY_VERB[verb] ?? GIT_TAKES);
  const named = g.rest.map((a) => a.text);
  const undo = (yes: boolean): Act[] => [yes ? { act: 'undo', ...(at && { at }) } : go];
  const vague = rest.some(couldBeOption);
  // These start a program on the other side that the line can name.
  if (/^(clone|fetch|pull|push|ls-remote|archive)$/.test(verb) && (vague || g.has('upload-pack', 'receive-pack', 'exec') || (verb === 'clone' && g.has('u', 'c', 'config')) || named.some((n) => /^ext::/.test(n)))) {
    return [unread('Write the name of the remote and of the branch.')];
  }
  switch (verb) {
    case '':
      return [go];
    case 'push':
      return [g.has('force', 'f', 'force-with-lease', 'force-if-includes', 'mirror', 'delete', 'd', 'prune') || named.some((n) => /^\+|^:|:$/.test(n)) ? is('remote_history') : g.rest.every((a) => a.known) ? go : unread('Write the name of the branch.')];
    case 'clone':
      return [{ act: 'write', paths: [g.rest[1] ?? at ?? arg('.')] }];
    case 'worktree':
      return named[0] === 'add' ? [{ act: 'write', paths: g.rest.slice(1, 2) }] : undo(named[0] === 'remove');
    case 'clean':
      return undo(vague || !g.has('n', 'dry-run') || g.has('f', 'force'));
    case 'reset':
      return undo(vague || g.has('hard', 'merge', 'keep'));
    case 'restore':
      return undo(!g.has('staged', 'S') || g.has('worktree', 'W'));
    case 'switch':
      return undo(vague || g.has('discard-changes', 'f', 'force', 'C'));
    case 'checkout':
      // `git checkout name` can be a branch or a file; only a plain name alone is surely no loss.
      return undo(!(g.has('b', 'orphan') || (rest.length === 1 && /^[\w-]+$/.test(named[0] ?? ''))));
    case 'branch':
      return undo(vague || g.has('d', 'D', 'delete', 'M', 'C', 'f', 'force'));
    case 'tag':
      return undo(vague || g.has('d', 'delete', 'f', 'force'));
    case 'stash':
      return undo(/^(drop|clear)$/.test(named[0] ?? ''));
    case 'reflog':
      return undo(/^(expire|delete)$/.test(named[0] ?? ''));
    case 'gc':
      return undo(rest.some((a) => /^--p/.test(a.text)));
    case 'filter-repo':
    case 'update-ref':
    case 'prune':
      return undo(true);
    case 'rm':
      return [g.has('cached') ? go : { act: 'delete', paths: at ? [at] : g.rest }];
    case 'submodule':
      return named[0] === 'foreach' ? [{ act: 'text', text: joined(g.rest.slice(1)), shell: 'posix' }] : undo(named[0] === 'deinit');
    case 'bisect':
      return named[0] === 'run' ? inner(rest.slice(1)) : [go];
    case 'bundle':
      return [named[0] === 'create' ? { act: 'write', paths: g.rest.slice(1, 2) } : go];
    case 'archive':
    case 'format-patch':
      return [{ act: 'write', paths: g.values('o', 'output') }];
    case 'credential':
    case 'credential-store':
    case 'credential-cache':
    case 'credential-manager':
      return [floor('credential')];
    case 'config': {
      if (g.has('l', 'list', 'get', 'get-all', 'get-regexp') || /^(get|list)$/.test(named[0] ?? '')) return [go];
      const names = named.filter((n) => !/^(set|unset)$/.test(n));
      if (g.has('e', 'edit', 'f', 'file', 'blob') || !GIT_SETTINGS.test(names[0] ?? '')) return [names.length === 1 && rest.length === 1 ? go : unread('Leave this git setting to the person.')];
      return [g.has('system') ? is('admin') : g.has('global') ? is('settings') : go];
    }
  }
  if (verb === 'rebase' && g.has('x', 'exec')) return g.values('x', 'exec').map((text) => ({ act: 'text', text, shell: 'posix' }));
  if ((verb === 'rebase' && g.has('i', 'interactive')) || (verb === 'grep' && rest.some((a) => /^(-O|--open)/.test(a.text))) || g.has('ext-diff')) return [unread()];
  // Any other word is an alias, or a program called git-something.
  return [GIT_PLAIN.test(verb) ? go : unread()];
}

// ---------------------------------------------------------------- opening things, and Windows programs

const INSTALLER = /\.(exe|msi|msix|appx|deb|rpm|pkg|dmg|appimage|run)$/i;
export const isInstaller = (path: string): boolean => INSTALLER.test(path);
export const opens: Handler = ({ args }) => {
  const target = plainArgs(args)[0];
  if (!target?.known) return [unread()];
  if (/^(https?|mailto):/i.test(target.text)) return [go];
  if (/^[\w+.-]{2,}:/.test(target.text) || INSTALLER.test(target.text) || /\.(bat|cmd|ps1|vbs|js|sh|command|app|scr|lnk|jar)$/i.test(target.text) || !/[./\\]/.test(target.text)) return [unread('Start the program by its name.')];
  return [{ act: 'read', paths: [target] }];
};
define('open xdg-open explorer gnome-open wslview', opens);
define('mshta rundll32 regsvr32 cscript wscript installutil regasm bitsadmin forfiles hh pcalua conhost control odbcconf cmstp', () => [unread()]);
define('certutil', ({ args }) => [/^[-/]hashfile$/i.test(args[0]?.text ?? '') ? go : unread()]);
define('wmic', ({ args }) => {
  const line = joined(args).text.toLowerCase();
  return [line.includes('/node') ? is('other_computer') : /\b(call|delete|create|set)\b/.test(line) ? unread() : go];
});
define('sc', ({ args }) => (args[0]?.text.startsWith('\\\\') === true ? [is('other_computer')] : service(lower(args[0]), args.slice(1, 2))));
define('xcopy robocopy', ({ args }) => {
  const flags = args.filter((a) => a.text.startsWith('/')).map((a) => a.text.toLowerCase());
  const [what, to] = args.filter((a) => !a.text.startsWith('/')).map((a) => [a]);
  if (flags.some((f) => /^\/(job|if|save)/.test(f))) return [unread()];
  return [
    { act: 'read', paths: what ?? [], deep: true },
    { act: 'write', paths: to ?? [arg('.')] },
    ...(flags.some((f) => /^\/(mir|purge)/.test(f)) ? [{ act: 'delete' as const, paths: to ?? [] }] : []),
    ...(flags.some((f) => /^\/mov/.test(f)) ? [{ act: 'delete' as const, paths: what ?? [] }] : []),
  ];
});

/** The shell that reads a language, when it is one. */
export const shellOf = (lang: Lang): Shell | null => (lang === 'posix' || lang === 'cmd' || lang === 'powershell' ? lang : null);
