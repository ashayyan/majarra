import { HOLE, arg, type Arg, type Sought } from './command-parse.js';
import { isEnvName } from './command-paths.js';
import { plainAwk, plainSed } from './command-scripts.js';
import {
  ENV_NOTE,
  Options,
  changesWhatRuns,
  couldBeOption,
  define,
  filesOf,
  floor,
  from,
  go,
  is,
  joined,
  known,
  lower,
  plainArgs,
  simple,
  under,
  unread,
  words,
  type Act,
} from './command-table.js';

/**
 * What a program start does, by the program's name (God mode). Pure: no file is opened here.
 *
 * Every program stands here with the options it is known by, and with what each of them reads or
 * writes. A program or an option that is not listed is "cannot read" for the judge, never "go".
 * The lists are long because of that: one that is missing costs the bot a detour, a wrong one
 * costs the person files. The tools of a project are in command-tools.ts, and what reaches other
 * computers, containers, databases and git is in command-net.ts.
 */

/** Programs whose words are text for a person or a pattern, not something they do. */
const TEXT_ONLY = words('echo printf grep egrep fgrep rg ag ack git gh glab write-host write-output write-information write-verbose write-warning write-error write-debug select-string findstr');
export const textOnly = (name: string): boolean => TEXT_ONLY.has(name);

// ---------------------------------------------------------------- reading and looking

simple(
  'ls dir vdir gls',
  `-aAbBcCdDfFgGhHiI:klLmnNopPqQrRsStT:uUvw:xXzZ1@eO% --all --almost-all --author --escape --block-size= --ignore-backups --color= --directory --dired --classify= --file-type --format: --full-time
   --group-directories-first --no-group --human-readable --si --dereference --hide: --hyperlink= --indicator-style: --inode --ignore: --kibibytes --numeric-uid-gid --literal --hide-control-chars --show-control-chars
   --quote-name --quoting-style: --reverse --recursive --size --sort: --time: --time-style: --tabsize: --width: --context --zero`,
  'read',
);
simple('eza exa', `-1lGxRTFaAdDL:rs:I:bBghHimnSuUtZo@ --all --long --grid --oneline --tree --level: --recurse --sort: --reverse --only-dirs --only-files --ignore-glob: --git --git-ignore --icons= --color= --colour= --header --group
   --group-directories-first --binary --bytes --inode --links --modified --time: --time-style: --total-size --no-permissions --no-user --no-time --no-filesize --hyperlink --classify=`, 'read');
simple('cat gcat tac nl rev fold expand unexpand', '-AbeEnstTuvl:w:c:d:f:h:i:p:r:q --show-all --number-nonblank --show-ends --number --squeeze-blank --show-tabs --show-nonprinting --before --separator: --regex --width: --spaces --tabs: --body-numbering:', 'read');
simple('head tail ghead gtail', '-n:c:fFqvzrs:# --lines: --bytes: --quiet --silent --verbose --follow= --retry --pid: --sleep-interval: --max-unchanged-stats: --zero-terminated', 'read');
simple('wc', '-cmlLw --bytes --chars --lines --words --max-line-length --files0-from< --total:', 'read');
simple('stat gstat', '-LftxsrFnqc:f: --dereference --file-system --cached: --format: --printf: --terse', 'read');
simple('file', '-bchiIkLnNprsSzZ0dEe:F:m<P: --brief --mime --mime-type --mime-encoding --dereference --no-dereference --keep-going --raw --uncompress --extension --separator: --print0 --special-files --parameter: --exclude:', 'read');
define(
  'tree',
  known('-adfgiIlL:nNopP:qQrRsStuUvxACDFhHJT:Xo>I:c --dirsfirst --filesfirst --filelimit: --prune --noreport --charset: --du --si --timefmt: --sort= --gitignore --matchdirs --ignore-case --inodes --device --metafirst', (o) => [...filesOf(o), { act: 'read', paths: o.rest }]),
);
simple('du gdu', '-0abcd:B:DhHklLmPsSt:xX<I:n --all --apparent-size --block-size: --bytes --total --dereference --max-depth: --human-readable --inodes --si --summarize --separate-dirs --threshold: --time= --one-file-system --exclude: --exclude-from<', 'read');
simple('df gdf', '-aB:hHiklmPt:Tx:Yg --all --block-size: --total --human-readable --si --inodes --local --no-sync --output= --portability --sync --type: --print-type --exclude-type:', 'read');
simple('fmt column', '-cdmnpstuw:xeo:s:N:T:R:E:H:C:l:O:JLn:g:p: --width: --table --separator: --output-separator: --table-columns: --table-right: --table-truncate: --table-hide: --json --keep-empty-lines --fillrows --split-only', 'read');
simple('cut', '-b:c:d:f:nsz --bytes: --characters: --delimiter: --fields: --complement --only-delimited --output-delimiter: --zero-terminated', 'read');
simple('tr', '-cCdst --complement --delete --squeeze-repeats --truncate-set1');
simple('paste join comm', '-d:sz123a:e:i1:2:j:o:t:v: --delimiters: --serial --check-order --nocheck-order --header --output-delimiter: --total --ignore-case --zero-terminated', 'read');
define('diff cmp colordiff gdiff', known(`-abBcdeEilnNpqrstTuwyBC:U:F:I:L:S:W:x:X<Zo:n: --normal --brief --report-identical-files --context= --unified= --ed --rcs --side-by-side --width: --left-column --suppress-common-lines --show-c-function
   --show-function-line: --label: --expand-tabs --initial-tab --tabsize: --recursive --no-dereference --new-file --unidirectional-new-file --ignore-file-name-case --exclude: --exclude-from< --starting-file: --ignore-case
   --ignore-tab-expansion --ignore-trailing-space --ignore-space-change --ignore-all-space --ignore-blank-lines --ignore-matching-lines: --text --strip-trailing-cr --minimal --speed-large-files --color= --verbose --silent
   --quiet --bytes: --print-bytes`, (o) => [...filesOf(o), { act: 'read', paths: o.rest, deep: o.has('r', 'recursive') }]));
simple('md5sum md5 sha1sum sha224sum sha256sum sha384sum sha512sum shasum cksum b2sum b3sum sum', '-a:bctUzwqrspl: --algorithm: --binary --check --tag --text --zero --ignore-missing --quiet --status --strict --warn --length: --untagged --raw --base64', 'read');
simple('base32', '-diw: --decode --ignore-garbage --wrap:', 'read');
define('xxd', known('-abc:Cdeg:il:n:o:prs:uvER: _ps _len _seek _cols', (o) => [{ act: 'read', paths: o.rest.slice(0, 1) }, { act: 'write', paths: o.rest.slice(1) }]));
simple('od hexdump hd hexyl', '-A:j:N:S:t:vw=abcdfhilosxCe:n:s: --address-radix: --skip-bytes: --read-bytes: --strings= --format: --output-duplicates --width= --endian: --length: --skip: --block-size: --color: --border: --plain', 'read');
simple('strings', '-afn:wt:e:T:ds:oU:# --all --data --print-file-name --bytes: --radix: --encoding: --include-all-whitespace', 'read');
simple('realpath grealpath readlink greadlink', '-emLPqszfnv --canonicalize --canonicalize-existing --canonicalize-missing --logical --physical --quiet --relative-to: --relative-base: --strip --no-symlinks --zero --no-newline --silent --verbose', 'read');
simple('basename dirname', '-as:z --multiple --suffix: --zero', 'read');
simple('lsattr getfacl', '-adRvplcEestnP --access --all --default --omit-header --recursive --absolute-names --numeric', 'read');
define('jq gojq jaq', (call) => {
  // `--arg name value` and its like take two words.
  const args: Arg[] = [];
  const files: Arg[] = [];
  for (let i = 0; i < call.args.length; i++) {
    const a = call.args[i];
    if (a && /^--(arg|argjson|slurpfile|rawfile)$/.test(a.text)) {
      const file = call.args[i + 2];
      if (/file$/.test(a.text) && file) files.push(file);
      i += 2;
    } else if (a) args.push(a);
  }
  return known(
    `-acCeMnrRsjShL<f< --compact-output --null-input --exit-status --color-output --monochrome-output --raw-output --raw-output0 --raw-input --slurp --join-output --ascii-output --sort-keys --seq --stream --stream-errors --tab
     --indent: --unbuffered --from-file< --args --jsonargs --binary`,
    (o) => [
      ...filesOf(o),
      { act: 'read', paths: [...files, ...o.rest.slice(o.has('f', 'from-file') ? 0 : 1)] },
      ...(!o.has('f', 'from-file') && /\$ENV\b|(?<![.\w"$])env\b/.test(o.rest[0]?.text ?? '') ? [{ act: 'tells' as const }] : []),
    ],
  )({ ...call, args });
});
define('yq', (call) => known('-aceEijnNrPsyYSI:Lo:p:M --arg: --exit-status --inplace --in-place --indent: --input-format: --output-format: --prettyPrint --no-colors --colors --null-input --no-doc --yaml-output --raw-output --unwrapScalar= --slurp --compact-output', (o) => [
  { act: o.has('i', 'inplace', 'in-place') ? 'write' : 'read', paths: o.rest.slice(/^(e|ea|eval|eval-all)$/.test(o.rest[0]?.text ?? '') ? 2 : 1) },
])(call));
simple('ffprobe', '_v: _hide_banner _show_streams _show_format _show_entries: _of: _print_format: _select_streams: _loglevel: _i< _count_frames _show_chapters _show_frames _show_packets _pretty', 'read');
simple('identify', '_format: _verbose _quiet _ping', 'read');
define('exiftool', ({ args }) => [args.every((a) => /^-[A-Za-z]*$|^[^-]/.test(a.text)) && !args.some((a) => /^-(o|tagsfromfile|config|if|p|w|execute|stay_open|delete\w*|overwrite\w*|api|argfile|z)$/i.test(a.text)) ? { act: 'read', paths: plainArgs(args) } : unread()]);
define('pdftotext', known('-f:l:r:x:y:W:H:qhv _layout _raw _nopgbrk _enc: _table _simple _fixed: _bbox', (o) => [{ act: 'read', paths: o.rest.slice(0, 1) }, { act: 'write', paths: o.rest.slice(1).filter((p) => p.text !== '-') }]));
simple('pdfinfo mediainfo', '-f:l:h _box _meta _js _rawdates _isodates --Output: --Full', 'read');
simple('zcat bzcat xzcat zstdcat zgrep zegrep', '-cfhHilLnovqrsweEFA:B:C:m:', 'read');
simple('bat batcat', '-AnprPl:H:m:u --plain --number --show-all --language: --line-range: --highlight-line: --style: --color: --theme: --paging: --wrap: --tabs: --decorations: --list-languages --list-themes --file-name: --diff', 'read');
simple('cloc tokei scc sloccount', '-efshot: --exclude-dir: --include-lang: --exclude-lang: --by-file --json --csv --yaml --md --quiet --files --sort: --type: --exclude: --hidden --vcs: --git --no-ignore --languages --include-ext:', 'read');
simple('look tsort', '-abdft:', 'read');
define('iconv', known('-f:t:lco>s --from-code: --to-code: --list --output> --silent', (o) => [...filesOf(o), { act: 'read', paths: o.rest }]));
simple('getent lsusb lspci lsmod modinfo', '-s:d:tvknmD:F:ps:x --service:');
define('less more zless', ({ name, args }) => [
  // `less +'!x'` types keys into it.
  args.some((a) => a.text.startsWith('+')) ? unread() : { act: 'read', paths: plainArgs(args) },
  ...(new Options(args, '-aeEfFgGiIJLmMnNqQrRsSuUwWXx:y:z:j:dlc# --no-init --quit-if-one-screen --raw-control-chars --chop-long-lines --line-numbers --ignore-case --squeeze-blank-lines').strange === null ? [] : [unread(`Give ${name} only the file.`)]),
]);
define(
  'grep egrep fgrep ggrep zfgrep',
  known(
    `-aA:bB:cC:d:D:e:EFf<GhHiIlLm:noPqrRsTuUvVwxyzZ# --regexp: --file< --extended-regexp --fixed-strings --basic-regexp --perl-regexp --ignore-case --no-ignore-case --word-regexp --line-regexp --null-data --no-messages
     --invert-match --max-count: --byte-offset --line-number --line-buffered --with-filename --no-filename --label: --only-matching --quiet --silent --binary-files: --text --directories: --devices: --recursive
     --dereference-recursive --include: --exclude: --exclude-from< --exclude-dir: --files-without-match --files-with-matches --count --initial-tab --null --before-context: --after-context: --context: --color= --colour= --binary`,
    (o) => {
      const deep = o.has('r', 'R', 'recursive', 'dereference-recursive') || o.values('d', 'directories').some((v) => v.text === 'recurse');
      return [...filesOf(o), { act: 'read', paths: o.rest.slice(o.has('e', 'f', 'regexp', 'file') ? 0 : 1), deep }];
    },
  ),
);
define(
  'rg ag ack',
  known(
    `-aA:B:C:cd:e:Ef:FgG:g:hHiIjlLm:M:nNoPqQr:sST:t:uUvwxzZ0p# --regexp: --file< --glob: --iglob: --type: --type-not: --type-list --type-add: --files --files-with-matches --files-without-match --count --count-matches --max-count:
     --max-depth: --maxdepth: --max-columns: --max-columns-preview --max-filesize: --after-context: --before-context: --context: --context-separator: --color: --colors: --column --line-number --no-line-number --no-heading --heading
     --with-filename --no-filename --hidden --no-hidden --no-ignore --no-ignore-vcs --no-ignore-parent --ignore-case --case-sensitive --smart-case --word-regexp --line-regexp --fixed-strings --pcre2 --engine: --multiline
     --multiline-dotall --only-matching --replace: --passthru --json --vimgrep --pretty --null --null-data --sort: --sortr: --stats --quiet --follow --no-messages --trim --text --binary --no-config --threads: --unrestricted
     --invert-match --crlf --encoding: --ignore-file< --ignore-dir: --ignore: --literal --nocolor --nogroup --one-file-system --no-require-git --line-buffered --field-match-separator: --path-separator: --no-mmap --mmap --auto-hybrid-regex
     --sort-files --include-zero --stop-on-nonmatch`,
    (o, { name }) => {
      // `-g` takes a pattern in ripgrep and lists files in the others; `-G` takes one there.
      const deep = o.has('hidden', 'u', 'no-ignore', 'unrestricted') ? true : 'shown';
      return [...filesOf(o), { act: 'read', paths: o.rest.slice(o.has('e', 'f', 'regexp', 'file', 'files') || (name !== 'rg' && o.has('g')) ? 0 : 1), deep }];
    },
  ),
);
/** Words of the shell, and programs that show something and take nothing they could harm. */
define('pwd true false : [ [[ test exit return shift wait times ver vol cls color title prompt setlocal endlocal goto popup break continue let unset local export declare typeset readonly getopts read set shopt ulimit umask jobs fg bg disown echo printf', () => [go]);
simple('whoami id uname arch nproc groups tty logname', '-aAGgnruzsmpivo --all --group --groups --name --real --user --zero --kernel-name --nodename --kernel-release --kernel-version --machine --processor --hardware-platform --operating-system --ignore: --silent');
simple('uptime free who w users last lsb_release sw_vers', '-psabcdhHiklmgtuswvfn:qrTSxjaclrA# --pretty --since --human --total --bytes --kibi --mebi --gibi --kilo --mega --giga --tera --wide --si --seconds: --count: --short --description --release --codename --id --all --no-header _productVersion _buildVersion _productName');
define('hostname', ({ args }) => [args.every((a) => /^-[aAdfiIsy]$|^--(alias|all-fqdns|all-ip-addresses|domain|fqdn|long|ip-address|short|help|version)$/.test(a.text)) ? go : is('admin')]);
define('date gdate', known('-d:f:Iu:Rur:sjv:nz: --date: --file: --iso-8601= --rfc-email --rfc-2822 --rfc-3339: --utc --universal --reference<', (o, { name }) => [name !== '' && o.has('s') ? is('admin') : o.rest.every((a) => a.text.startsWith('+') || o.has('j')) ? go : is('admin')]));
define('ps gps', () => [go]);
simple('which whereis type command-v hash-r', '-abmsuSBMSfPptwf: --all --skip-alias --skip-functions --skip-dot --skip-tilde --show-dot --show-tilde --tty-only --read-alias');
simple('lscpu lsblk findmnt blkid', '-aAbdDeE:fhiI:JlLmMnNo:Op:PrsSTtvx:yzcu --all --bytes --nodeps --discard --exclude: --fs --include: --json --list --perms --noheadings --output: --output-all --paths --pairs --raw --inverse --topology --sort: --extended= --parse= --target: --source: --types: --verbose');
simple('lsof', '-aAbCD:dhi=KlnNoOPp:Rs=tTu:Uvc:+wXgF:rL:', 'read');
simple('netstat ss sockstat', '-aAbcC:deEfFgGhHiIklmMnNoOpPrRsStTuUvVwWxXzZ046f:F<K:q --all --numeric --listening --processes --tcp --udp --raw --unix --extended --memory --info --summary --route --interfaces --program --programs --continuous --wide --statistics --symbolic --no-header --oneline --ipv4 --ipv6 --options --resolve');
simple('locale', '-acmk --all-locales --charmaps');
define('printenv', () => [go]);
simple('seq gseq sleep gsleep', '-f:s:wt: --format: --separator: --equal-width --terminator:');
simple('cal ncal expr numfmt factor bc yes', '-13jmsywhlJbCNeoqAB:A:H:m:d: --format: --from: --to: --padding: --grouping --suffix: --field: --round: --header= --invalid: --from-unit: --to-unit: --delimiter: --mathlib --quiet --year --monday --sunday --three');
simple('shuf gshuf', '-ei:n:o>rz --echo --input-range: --head-count: --output> --repeat --random-source< --zero-terminated', 'read');
define('stty', ({ args }) => [args.every((a) => /^(-a|-g|size|-?echo|sane|cols|rows|\d+)$/.test(a.text)) ? go : unread()]);
simple('clear reset tput', '-xT:VSw');
simple('vmstat iostat top htop sar mpstat pidstat glances nvidia-smi sensors', '-abcdfimnpstuwzhkNxyHSoL:LqrPlejIn:d:p:u:w:s:o:E:P:i:# --query-gpu: --format: --list-gpus --loop: --delay: --iterations: --sort-key: --user: --pid: --json --query --display:');
simple('pgrep pidof', '-acd:flg:G:in:ov:xP:s:t:u:U:LrFsqNz --delimiter: --list-name --list-full --full --newest --oldest --parent: --exact --count --euid: --uid: --ignore-case --terminal:');
simple('systeminfo tasklist chcp', '');
simple('uuidgen mktemp', '-rtdquVp>n:N: --random --time --directory --dry-run --quiet --suffix: --tmpdir=');
simple('say notify-send logger', '-v:r:u:t:i:p:a:c:h:sn: --urgency: --expire-time: --icon: --category: --app-name: --priority: --tag:');
define('ping ping6 dig nslookup host traceroute traceroute6 tracepath tracert mtr whois', ({ args }) => [
  // A name that is looked up is a message to whoever answers for it.
  args.some((a) => /^-(f|b|k)$|^--(psk|config)/.test(a.text)) ? unread() : { act: 'send', files: [], text: args, piped: false },
]);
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
define(
  'dmesg journalctl',
  known(
    `-aBb=c:CdDeEfF:gHk:klLmn:No:p:P:qrS:t:TuU:u:wxW --unit: --user-unit: --user --system --boot= --since: --until: --lines: --no-pager --pager-end --follow --output: --priority: --grep: --case-sensitive= --reverse --catalog --all
     --dmesg --identifier: --list-boots --disk-usage --no-hostname --no-tail --quiet --utc --merge --field: --fields --level: --facility: --human --ctime --decode --time-format: --color= --kernel --verify --clear --read-clear --rotate
     --vacuum-size: --vacuum-time: --vacuum-files: --flush --sync`,
    (o, { name }) => {
      const kernel = name === 'dmesg';
      if (o.has('vacuum-size', 'vacuum-time', 'vacuum-files') || (kernel && o.has('C', 'c', 'clear', 'read-clear'))) return [is('data', 'This deletes the logs of the computer, which cannot be put back.')];
      return [o.has('rotate', 'flush') || (kernel && o.has('D', 'E', 'n')) ? is('admin') : go];
    },
  ),
);
define('hostnamectl timedatectl localectl', ({ args }) => [/^(|status|show|show-timesync|timesync-status|list-\\S+|hostname)$/.test(lower(plainArgs(args)[0])) && plainArgs(args).length < 2 ? go : is('admin')]);
define('sysctl', ({ args }) => [args.every((a) => /^-[aenNqbdox]+$|^--(all|names|values|pattern|help|version)$|^[\w./]+$/.test(a.text)) ? go : is('admin')]);
define('man info tldr apropos whatis', known('-kfaws:lu --update --list --platform: --apropos --whatis --all --where', () => [go]));
define(
  'sort gsort',
  known(
    '-bcCdfghiMmnRrsuVzk:t:S:T:o> --ignore-leading-blanks --dictionary-order --ignore-case --general-numeric-sort --human-numeric-sort --month-sort --numeric-sort --random-sort --reverse --version-sort --sort: --check= --merge --key: --field-separator: --output> --stable --unique --zero-terminated --parallel: --buffer-size: --batch-size: --debug',
    (o) => (o.loose ? [unread('Write ./ in front of the names.')] : [...filesOf(o), { act: 'read', paths: o.rest }]),
  ),
);
define('uniq guniq', known('-cdDf:is:uw:z --count --repeated --all-repeated= --skip-fields: --group= --ignore-case --skip-chars: --unique --zero-terminated --check-chars:', (o) => [
  { act: 'read', paths: o.rest.slice(0, 1) },
  { act: 'write', paths: o.rest.slice(1) },
]));
simple('base64 gbase64', '-dDi:o>w:b:h --decode --ignore-garbage --wrap: --input< --output> --break:', 'read');
define(
  'awk gawk mawk nawk',
  known(
    '-F:v: --field-separator: --assign: --csv --posix --traditional --re-interval --sandbox --use-lc-numeric',
    (o) => {
      const program = o.rest[0];
      if (o.head.some(couldBeOption) || !program?.known || !plainAwk(program.text)) return [unread('Majarra reads awk only when it computes and prints: no system, pipe, getline or print to a file. Write the result with > outside it.')];
      return [{ act: 'read', paths: o.rest.slice(1).filter((a) => !/^\w+=/.test(a.text)) }];
    },
    true,
  ),
);
define('sed gsed', (call) => {
  // On a Mac `-i ''` takes a word of its own, which is no file.
  const args = call.args.filter((a, i) => !(a.text === '' && /^-[nEr]*i$/.test(call.args[i - 1]?.text ?? '')));
  return known('-nEreszubl:i=I=e: --quiet --silent --regexp-extended --separate --null-data --unbuffered --line-length: --in-place= --expression: --posix --debug --follow-symlinks --sandbox --binary', (o) => {
    const given = o.values('e', 'expression');
    const code = given.length > 0 ? given : o.rest.slice(0, 1);
    if (o.loose || !code.every((c) => c.known && plainSed(c.text))) return [unread('Majarra reads sed only when it changes and prints text: no e, r, w or F script, and no sign inside [ ] that also ends the pattern.')];
    // The copy `-i` leaves behind can go to another folder.
    const suffix = o.values('i', 'I', 'in-place').some((s) => /[/\\*]/.test(s.text));
    return [suffix ? unread() : { act: o.has('i', 'I', 'in-place') ? 'write' : 'read', paths: given.length > 0 ? o.rest : o.rest.slice(1) }];
  })({ ...call, args });
});

const FIND_TESTS = words(
  `-maxdepth: -mindepth: -name: -iname: -path: -ipath: -wholename: -iwholename: -regex: -iregex: -regextype: -type: -xtype: -size: -empty -newer: -newermt: -newerct: -newerat: -anewer: -cnewer: -mtime: -mmin: -atime: -amin: -ctime:
   -cmin: -user: -group: -uid: -gid: -nouser -nogroup -perm: -links: -inum: -samefile: -readable -writable -executable -true -false -daystart -depth -d -xdev -mount -noleaf -not -a -and -o -or -print -print0 -printf: -ls -prune -quit
   -warn -nowarn -ignore_readdir_race -fstype: -lname: -ilname: -used: -delete -fls: -fprint: -fprint0: -fprintf: -exec -execdir -ok -okdir -E -X -s -x ! ( ) ,`,
);
/** The folders `find` looks in, and whether its tests keep only files with a certain name. */
function searched(args: readonly Arg[]): { roots: Arg[]; tests: readonly Arg[]; narrow: boolean; names: readonly Sought[]; links: boolean } {
  const start = args.findIndex((a) => /^[-!(]/.test(a.text) && !/^-([HLPD]|O\d?)$/.test(a.text));
  const named = (start === -1 ? args : args.slice(0, start)).filter((a) => !a.text.startsWith('-'));
  const tests = start === -1 ? [] : args.slice(start);
  // An "or" or a "not" can widen what a name narrows.
  const plain = !tests.some((a) => /^(-o|-or|!|-not|,)$/.test(a.text));
  const narrow = plain && tests.some((a, i) => /^-i?(name|path|wholename)$/.test(a.text) && /[A-Za-z0-9]/.test((tests[i + 1]?.text ?? '').replace(/\[[^\]]*\]/g, '')));
  const names = tests.flatMap((a, i): Sought[] => {
    const test = /^-i?(name|path|wholename)$/.exec(a.text)?.[1];
    const next = tests[i + 1];
    // A path that starts in the folder it was given is written another way than the one it leads to.
    return !plain || test === undefined || !next?.known || (test !== 'name' && !/^[*/]/.test(next.text)) ? [] : [{ glob: next.text, whole: test !== 'name' }];
  });
  return { roots: named.length > 0 ? named : [arg('.')], tests, narrow, names, links: args.some((a) => /^-(L|follow)$/.test(a.text)) };
}
/** The files `find` lists under a folder, for the program that gets them: one that only names or counts them reads nothing in them. */
const listed = (root: Arg, { narrow, names }: { narrow: boolean; names: readonly Sought[] }, program: string): Arg => ({ ...under(root, narrow), ...(!filesNamed(program) && { found: names }) });
const LINKED = 'This follows links while it deletes or changes files, so it can leave the folder. Do it without -L and -follow.';
define('find gfind', ({ args }) => {
  if (args.some(couldBeOption)) return [unread()];
  const search = searched(args);
  const { roots, tests, narrow, links } = search;
  const acts: Act[] = [{ act: 'read', paths: roots }];
  for (let i = 0; i < tests.length; i++) {
    const test = tests[i]?.text ?? '';
    if (!FIND_TESTS.has(test) && !FIND_TESTS.has(`${test}:`)) return [test === '-follow' ? unread(LINKED) : unread(`Majarra does not know ${test.replaceAll(HOLE, '…').slice(0, 40)} of find, so it cannot tell what this does.`)];
    if (test === '-delete') acts.push(links ? unread(LINKED) : { act: 'delete', paths: roots, narrow });
    if (/^-f(ls|print)/.test(test)) acts.push({ act: 'write', paths: tests.slice(i + 1, i + 2) });
    if (test === '-fprintf') i++;
    if (FIND_TESTS.has(`${test}:`)) i++;
    if (!/^-(exec|execdir|ok|okdir)$/.test(test)) continue;
    const end = tests.findIndex((a, k) => k > i && /^[;+]$/.test(a.text));
    const inner = tests.slice(i + 1, end === -1 ? undefined : end);
    if (links && !filesShown(inner[0]?.text ?? '')) acts.push(unread(LINKED));
    for (const root of roots) {
      acts.push({ act: 'argv', args: inner.map((a) => (a.text === '{}' ? listed(root, search, inner[0]?.text ?? '') : a.text.includes('{}') ? { ...a, text: a.text.replaceAll('{}', HOLE), known: false } : a)) });
    }
    i = end === -1 ? tests.length : end;
  }
  return acts;
});
/** Programs that show a file's name, size or hash, and nothing of what is in it. */
const filesNamed = (name: string): boolean => /^(wc|ls|stat|file|du|md5sum|sha1sum|sha256sum|basename|dirname|echo)$/.test(name);
/** The words of a program start that may name a file with keys: whether it is there, where an example goes, and the certificate that is shown. */
export function namesOnly(name: string, args: readonly Arg[]): readonly Arg[] {
  if (/^(\[\[?|test)$/.test(name)) return args.filter((_, i) => /^-[defrsw]$/.test(args[i - 1]?.text ?? ''));
  if (name === 'cp') {
    const [from, to, ...more] = plainArgs(args);
    return from && to && more.length === 0 && /\.(example|sample|template)$/.test(from.text) && isEnvName(from.text) && isEnvName(to.text) ? [to] : [];
  }
  return name === 'openssl' && showsCertificate(args) ? args : [];
}
/** `openssl x509` without a key to sign with shows what everybody may see. */
export const showsCertificate = (args: readonly Arg[]): boolean => args[0]?.text === 'x509' && !args.some((a) => !a.known || /^-(\w*key\w*|CA\w*|sign\w*|req|engine|provider\S*|passin)$/i.test(a.text));
/** Programs that only show the files they are given. */
export const filesShown = (name: string): boolean => /^(cat|head|tail|wc|ls|stat|file|du|grep|egrep|fgrep|rg|md5sum|sha1sum|sha256sum|basename|dirname|jq|echo)$/.test(name);
/** The same, and sed: a script that only puts one text in place of another is all it goes on with. */
export const takesFiles = (name: string): boolean => filesShown(name) || /^g?sed$/.test(name);
define(
  'fd fdfind',
  known(
    '-HIuse:E:t:d:LapF0lgc:S:j:1q --hidden --no-ignore --no-ignore-vcs --unrestricted --case-sensitive --ignore-case --glob --regex --fixed-strings --absolute-path --list-details --follow --full-path --print0 --max-depth: --min-depth: --exact-depth: --exclude: --prune --type: --extension: --size: --changed-within: --changed-before: --owner: --color: --threads: --max-results: --quiet --show-errors --strip-cwd-prefix= --one-file-system --path-separator:',
    (o) => [{ act: 'read', paths: o.rest.slice(1) }],
  ),
);
define(
  'xargs gxargs',
  known(
    '-0rtxoI:L:n:P:s:d:E:R:S: --null --no-run-if-empty --verbose --exit --max-lines: --max-args: --max-procs: --max-chars: --delimiter: --open-tty --show-limits',
    (o) => [o.head.some(couldBeOption) ? unread() : { act: 'xargs', args: o.rest.length > 0 ? o.rest : [arg('echo')], mark: o.values('I')[0]?.text ?? null, whole: o.has('0', 'null') }],
    true,
  ),
);
/** The files whose names a step prints for the program `to`, as patterns under the folders it looks in, and whether each name ends in a zero; null when it prints something else. */
export function filesPrinted([program, ...args]: readonly Arg[], to: string): { files: Arg[]; whole: boolean } | null {
  const name = lower(program);
  if (!args.every((a) => a.known)) return null;
  if (/^g?find$/.test(name)) {
    const search = searched(args);
    if (search.links || args.some((a) => /^-(printf|fprint\w*|exec|execdir|ok|okdir|ls|fls)$/.test(a.text))) return null;
    return { files: search.roots.map((root) => listed(root, search, to)), whole: args.some((a) => a.text === '-print0') };
  }
  const has = (letters: string, ...names: string[]): boolean => args.some((a) => new RegExp(`^-[a-zA-Z0-9]*[${letters}]`).test(a.text) || names.includes(a.text));
  const lists = (/^(e|f|g)?grep$/.test(name) || name === 'rg') && has('l', '--files-with-matches');
  const verb = plainArgs(args)[0]?.text ?? '';
  const git = name === 'git' && (verb === 'ls-files' || (/^(grep|diff)$/.test(verb) && has('l', '--name-only')));
  // The names are under this folder unless another one is named.
  if (!(lists || git) || args.some((a) => /^([/~:]|[A-Za-z]:)|\.\./.test(a.text))) return null;
  return { files: [under(arg('.'), true)], whole: has('zZ', '--null') || (name === 'rg' && has('0')) };
}

// ---------------------------------------------------------------- files

/** With these rights a program runs as its owner from then on. */
const runsAsOwner = (mode: Arg): boolean => /[+=][rwxXtugo]*s|^[-+=]?0*[2-7]\d{3}$/.test(mode.text);
define('rm grm unlink shred srm', known('-fiIrRdvPWxn:s:uz --force --interactive= --recursive --dir --verbose --one-file-system --preserve-root= --no-preserve-root --iterations: --size: --remove= --zero --exact --random-source<', (o) => [{ act: 'delete', paths: o.rest }]));
define('rmdir rimraf del-cli', known('-pvrfsgG= --parents --verbose --ignore-fail-on-non-empty --glob --no-glob --force --dry-run --preserve-root --impl=', (o) => [{ act: 'delete', paths: o.rest }]));
define('trash trash-put trash-cli recycle', known('-rfvi --verbose', (o) => [{ act: 'delete', paths: o.rest, bin: true }]));
define('gio', ({ args }) => {
  const [verb, ...rest] = plainArgs(args);
  if (lower(verb) === 'trash') return [args.some((a) => a.text === '--empty') ? is('delete') : { act: 'delete', paths: rest, bin: true }];
  return [/^(info|list|tree|cat|mime|help|version)$/.test(lower(verb)) ? { act: 'read', paths: rest } : unread()];
});
simple('touch gtouch mkdir gmkdir mkfifo mkdirp', '-acd:hmr<t:pvm:Z --no-create --date: --no-dereference --reference< --time: --parents --mode: --verbose', 'write');
// What is cut off is gone, though the file stays.
simple('truncate', '-cor<s: --no-create --io-blocks --reference< --size:', 'write');
simple('tee gtee sponge', '-aip --append --ignore-interrupts --output-error=', 'write');
define(
  'cp gcp install ginstall ln gln link cpx copyfiles',
  known(
    `-aAbdDfFhHilLnPprRsSTuvxZcCEe:t:g:o:m:S:U:u:w --archive --attributes-only --backup= --copy-contents --debug --force --interactive --link --dereference --no-clobber --no-dereference --preserve= --no-preserve: --parents --recursive
     --reflink= --remove-destination --sparse: --strip-trailing-slashes --symbolic-link --symbolic --suffix: --target-directory: --no-target-directory --update= --verbose --one-file-system --directory --group: --mode: --owner: --compare
     --strip --logical --physical --relative --all --flat --exclude: --up: --clean`,
    (o, { name }) => {
      if (o.loose) return [unread('Write ./ in front of the names.')];
      const into = o.values('t', 'target-directory');
      // `install -d a b` makes folders.
      if (/^g?install$/.test(name) && o.has('d', 'directory')) return [{ act: 'write', paths: o.rest }];
      const to = into.length > 0 ? into : o.rest.length > 1 ? o.rest.slice(-1) : [arg('.')];
      return [
        // `install -m` gives rights like chmod does.
        ...(o.values('m', 'mode').some((m) => /install$/.test(name) && runsAsOwner(m)) ? [is('users')] : []),
        { act: 'read', paths: into.length > 0 ? o.rest : o.rest.slice(0, -1), deep: o.has('r', 'R', 'a', 'recursive', 'archive') },
        { act: 'write', paths: to },
        ...(o.has('clean') ? [{ act: 'delete' as const, paths: to }] : []),
        ...(/^(g?ln|link)$/.test(name) || o.has('s', 'symbolic-link') ? [{ act: 'link' as const, paths: to }] : []),
      ];
    },
  ),
);
define(
  'mv gmv',
  known('-bfhinTuvS:t:Z --backup= --force --interactive --no-clobber --strip-trailing-slashes --suffix: --target-directory: --no-target-directory --update= --verbose --debug', (o) => {
    const into = o.values('t', 'target-directory');
    return moved(into.length > 0 ? o.rest : o.rest.slice(0, -1), into.length > 0 ? into : o.rest.slice(-1));
  }),
);
// One program of this name runs Perl on every file name, the other swaps words.
define('rename', ({ args }) => [
  args.length > 2 && !args.some((a) => a.text.startsWith('-')) && /^[\w .-]*$/.test(args[0]?.text ?? '') && /^[\w .-]*$/.test(args[1]?.text ?? '') ? { act: 'write', paths: args.slice(2) } : unread('Rename the files with mv.'),
]);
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
  if (!args.every((a) => /^(if|of|bs|ibs|obs|cbs|count|skip|seek|iseek|oseek|conv|status|iflag|oflag)=|^--(help|version)$/.test(a.text))) return [unread()];
  return [
    { act: 'read', paths: named('if') },
    { act: 'write', paths: named('of') },
  ];
});
define(
  'chmod chown chgrp setfacl gchmod gchown',
  known('-cfvRhHLPwrxXstugoam:M<X<b:kndpe --changes --quiet --silent --verbose --recursive --reference< --dereference --no-dereference --preserve-root --from: --modify: --modify-file< --remove: --remove-all --remove-default --default --physical --logical', (o, { name, args }) => {
    if (/chmod$/.test(name) && o.rest[0] && runsAsOwner(o.rest[0])) return [is('users')];
    // `chmod -w file`: the mode looks like an option.
    const mode = name === 'chmod' && args.some((a) => /^-[rwxX]+$/.test(a.text));
    if (o.rest.length > 0 && !o.rest[0]?.known) return [unread()];
    return [...filesOf(o), { act: 'write', paths: name === 'setfacl' || o.has('reference') || mode ? o.rest : o.rest.slice(1), how: 'rights' }];
  }),
);
const TAR_NOTE = 'This tar line can start another program, or Majarra does not know one of its options. Leave out such options, and write ./ in front of the names.';
define('tar gtar bsdtar', ({ args }) => {
  // `tar xzf a.tgz`: the first word may be the letters without a dash.
  const first = args[0];
  const list = first && /^[A-Za-z]+$/.test(first.text) ? [{ ...first, text: `-${first.text}` }, ...args.slice(1)] : args;
  const o = new Options(
    list,
    `-AcrtuxzjJZavwkUhplmOoSWBiRnGdf:C:X<b:g>N:K:L:V:H:s:P --create --extract --get --list --append --update --concatenate --catenate --diff --compare --gzip --gunzip --ungzip --bzip2 --xz --zstd --lzma --lz4 --lzip --auto-compress
     --verbose --file: --directory: --exclude: --exclude-from< --exclude-vcs --exclude-vcs-ignores --exclude-caches --exclude-backups --strip-components: --transform: --xform: --keep-old-files --overwrite --keep-newer-files --skip-old-files
     --unlink-first --no-same-owner --same-owner --no-same-permissions --preserve-permissions --same-permissions --preserve-order --dereference --hard-dereference --sparse --numeric-owner --owner: --group: --mode: --mtime: --sort: --to-stdout
     --touch --wildcards --no-wildcards --no-recursion --recursion --one-file-system --totals= --checkpoint= --warning: --ignore-failed-read --anchored --no-anchored --blocking-factor: --format: --pax-option: --newer: --newer-mtime: --after-date:
     --quoting-style: --no-xattrs --xattrs --acls --no-acls --selinux --no-selinux --no-mac-metadata --disable-copyfile --remove-files --absolute-names --options: --uid: --gid: --uname: --gname: --verify --label: --listed-incremental>
     --no-overwrite-dir --null --verbatim-files-from --ignore-zeros --occurrence= --delay-directory-restore --utc --full-time --show-transformed-names --show-stored-names`,
  );
  if (o.loose || o.strange !== null) return [unread(TAR_NOTE)];
  if (o.has('P', 'absolute-names')) return [unread('Unpack without -P, so the files stay in the folder.')];
  // Such a rule can give a file any name, and `e` in it starts a program.
  if (o.values('transform', 'xform', 's').some((v) => !/^s([,|/#])(?:(?!\1)[^\\])*\1(?:(?!\1)[^\\])*\1[gxriRhs]*$/.test(v.text) || /[,|/#](?:\/|\.\.)/.test(v.text.slice(2)))) return [unread(TAR_NOTE)];
  const file = o.values('f', 'file');
  if (file.some((f) => /^[^/\\]{2,}:/.test(f.text))) return [is('other_computer')];
  const at = o.values('C', 'directory');
  const more = filesOf(o);
  if (o.has('t', 'list')) return [...more, { act: 'read', paths: file }];
  if (o.has('x', 'extract', 'get')) return [...more, { act: 'read', paths: file }, { act: 'write', paths: at.length > 0 ? at : [arg('.')] }];
  const what = at[0] ? at : o.rest;
  return [...more, { act: 'read', paths: what, deep: true }, { act: 'write', paths: file.filter((f) => f.text !== '-') }, ...(o.has('remove-files') ? [{ act: 'delete' as const, paths: what }] : [])];
});
define('zip', ({ args }) => {
  // -x and -i take every word after them as a pattern.
  const cut = args.findIndex((a) => /^-[xi]$/.test(a.text));
  const o = new Options(cut === -1 ? args : args.slice(0, cut), '-rjq9876543210yXuFfeDlnoSvAJcz#s:t:b:@ --recurse-paths --junk-paths --quiet --symlinks --update --freshen --no-extra --no-dir-entries --must-match --verbose');
  // -T with -TT starts a program, and -m deletes what it packed.
  if (o.strange !== null || o.loose) return [unread()];
  const [file, ...what] = o.rest;
  return [
    { act: 'write', paths: file ? [file] : [] },
    { act: 'read', paths: what, deep: true },
  ];
});
define('7z 7za 7zz rar', ({ args }) => {
  if (args.some(couldBeOption) || !args.every((a) => !a.text.startsWith('-') || /^-(o.+|y|r\d?|t\w+|m\w+(=\w+)?|ao[asut]|bs\S*|bb\d|bd|x[r!].*|i[r!].*|ssc-?|spf2?|slt|v\w+|ep\d?|inul|idq)$/.test(a.text))) return [unread()];
  const [verb, file, ...more] = plainArgs(args);
  const files = file ? [file] : [];
  const out = args.filter((a) => /^-o./.test(a.text)).map((a) => from(a, 2));
  if (/^[ltih]$/.test(lower(verb))) return [{ act: 'read', paths: files }];
  if (args.some((a) => /^-spf/.test(a.text))) return [unread('Unpack without whole paths, so the files stay in the folder.')];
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
  // -: lets a file leave the folder.
  if (args.some((a) => /^-[a-zA-Z]*:/.test(a.text))) return [unread('Unpack without -:, so the files stay in the folder.')];
  return known('-aAbBcCfjKlLMnNopqStTuUvVWXZd:P:x', (o) => [
    { act: 'read', paths: o.rest.slice(0, 1) },
    ...(o.has('l', 't', 'Z', 'p', 'v', 'c') ? [] : [{ act: 'write' as const, paths: o.values('d').length > 0 ? o.values('d') : [arg('.')] }]),
  ])({ name: 'unzip', args, shell: 'posix' });
});
simple(
  'gzip gunzip bzip2 bunzip2 xz unxz zstd unzstd lz4 brotli pigz dos2unix unix2dos',
  '-cdfhkKlnNqrRtvzemsoT:0123456789S:o>D<b:B:p:w:M:j= --stdout --to-stdout --decompress --uncompress --force --keep --list --no-name --name --quiet --recursive --suffix: --test --verbose --fast --best --rsyncable --threads: --compress --extreme --ultra --rm --output> --quality: --keep-newer --keepdate --newfile --no-progress --long=',
  'write',
);
define('patch gpatch', (call) => {
  const input = call.args.findIndex((a) => /^-i$|^--input$/.test(a.text));
  const glued = call.args.find((a) => /^--input=/.test(a.text));
  return known('-bcEflnNRstTuvp:i:F:d:V:B:z:Y:r>o> --backup --batch --forward --reverse --dry-run --strip: --input: --fuzz: --directory: --silent --quiet --verbose --binary --remove-empty-files --ignore-whitespace --unified --context --normal --reject-file> --output> --merge= --suffix: --posix --force', (o) => {
    const file = glued ? from(glued, 8) : (call.args[input + (input === -1 ? 0 : 1)] ?? null);
    return [
      { act: 'patch', file: input === -1 && !glued ? (o.rest[1] ?? null) : file },
      ...filesOf(o),
      { act: 'write', paths: [...o.values('d', 'directory'), ...(o.rest.length > 0 ? o.rest.slice(0, 1) : [arg('.')])] },
    ];
  })(call);
});
define('split csplit gsplit', known('-a:b:C:d=x=l:n:tuvekfsz: --suffix-length: --additional-suffix: --bytes: --line-bytes: --numeric-suffixes= --hex-suffixes= --lines: --number: --elide-empty-files --separator: --verbose --prefix: --digits: --quiet --silent', (o) => [
  { act: 'read', paths: o.rest.slice(0, 1) },
  { act: 'write', paths: [...o.values('prefix'), o.rest[1] ?? arg('.')] },
]));
define(
  'rsync',
  known(
    `-vqcabuzhnPSxrRlLkKHpEAXogtDOJWCiIyMdm0486f:T:@: --verbose --quiet --checksum --archive --no-relative --relative --recursive --no-implied-dirs --backup --backup-dir> --suffix: --update --inplace --append --append-verify --dirs --links
     --copy-links --copy-unsafe-links --safe-links --munge-links --copy-dirlinks --keep-dirlinks --hard-links --perms --executability --chmod: --acls --xattrs --owner --group --devices --specials --times --omit-dir-times --super --fake-super
     --sparse --dry-run --whole-file --no-whole-file --one-file-system --block-size: --existing --ignore-existing --ignore-non-existing --remove-source-files --del --delete --delete-before --delete-during --delete-delay --delete-after
     --delete-excluded --ignore-errors --force --max-delete: --max-size: --min-size: --partial --partial-dir> --delay-updates --prune-empty-dirs --numeric-ids --usermap: --groupmap: --chown: --timeout: --ignore-times --size-only
     --modify-window: --temp-dir> --fuzzy --compare-dest: --copy-dest: --link-dest: --compress --compress-level: --cvs-exclude --filter: --exclude: --exclude-from< --include: --include-from< --stats --human-readable --progress
     --itemize-changes --out-format: --log-file> --list-only --bwlimit: --info: --no-perms --no-owner --no-group --no-times --mkpath --open-noatime --no-motd`,
    (o) => {
      if (o.rest.some((a) => /^[^/\\]+:|^rsync:/.test(a.text))) return [is('other_computer')];
      if (o.loose) return [unread()];
      const what = o.rest.slice(0, -1);
      const to = o.rest.slice(-1);
      return [
        ...filesOf(o),
        { act: 'read', paths: what, deep: true },
        { act: 'write', paths: to },
        ...(o.has('delete', 'del', 'delete-before', 'delete-after', 'delete-during', 'delete-delay', 'delete-excluded') ? [{ act: 'delete' as const, paths: to }] : []),
        ...(o.has('remove-source-files') ? [{ act: 'delete' as const, paths: what }] : []),
      ];
    },
  ),
);
define('ed ex vi vim nvim view emacs nano pico joe micro gdb lldb', () => [unread('An editor that waits for a person cannot be used here. Write the file instead.')]);

// ---------------------------------------------------------------- programs that start another one

export const inner = (args: readonly Arg[]): Act[] => [args.length > 0 ? { act: 'argv', args } : go];
/** The program's own options, then `skip` words of its own, then the program it starts. */
const wrapper = (names: string, spec: string, skip = 0): void =>
  define(names, known(spec, (o) => (o.head.some(couldBeOption) ? [unread()] : inner(o.rest.slice(skip))), true));
wrapper('nohup chronic unbuffer dbus-run-session fakeroot eatmydata catchsegv shx busybox toybox corepack winpty builtin', '-pev');
wrapper('setsid', '-cfw --ctty --fork --wait');
wrapper('caffeinate', '-dimsut:w:');
wrapper('xvfb-run', '-ae:s:n: --auto-servernum --server-args: --server-num:');
wrapper('command', '-pvV');
wrapper('time gtime', '-apvqf:o:lh --append --portability --verbose --quiet --format:');
wrapper('stdbuf', '-i:o:e: --input: --output: --error:');
wrapper('nice gnice', '-n:# --adjustment:');
wrapper('ionice chrt', '-c:n:tu:bdfiormav --class: --classdata: --ignore');
wrapper('timeout gtimeout', '-k:s:vfp --kill-after: --signal: --preserve-status --foreground --verbose', 1);
wrapper('taskset', '-ac --all-tasks --cpu-list', 1);
wrapper('faketime', '-f', 1);
wrapper('exec', '-a:cl');
wrapper('strace ltrace', '-cCdfFhiqrtTvxXyYze:p:s:a:E:P:u:O:S:b:');

/** Leading `NAME=value` words, the way env and sudo read them. */
function afterSets(args: readonly Arg[]): { sets: Arg[]; program: Arg[] } {
  let first = 0;
  while (/^[A-Za-z_]\w*=/.test(args[first]?.text ?? '')) first++;
  return { sets: args.slice(0, first), program: args.slice(first) };
}
const redirects = (sets: readonly Arg[]): boolean => sets.some((s) => changesWhatRuns(s.text.split('=')[0] ?? ''));

define('sudo doas pkexec gsudo', ({ name, args }) => {
  const o = new Options(args, '-ABbEHikKlnPsSVveu:g:h:p:C:r:t:T:U:D:R: --user: --group: --host: --prompt: --chdir: --chroot: --role: --type: --other-user: --command-timeout: --close-from: --stdin --askpass --edit --login --shell --list --validate --non-interactive --preserve-env= --reset-timestamp --remove-timestamp --set-home --background --preserve-groups', true);
  // The password would have to come from the bot, and it never types one.
  if (o.has('S', 'stdin', 'A', 'askpass')) return [floor('credential')];
  if (o.strange !== null || o.has('e', 'edit', 'R', 'chroot') || o.head.some(couldBeOption)) return [unread(`Majarra does not know this form of ${name}. Put sudo in front of the one command that needs it.`)];
  if (o.rest.length === 0) return [o.has('l', 'v', 'k', 'K', 'V', 'list', 'version', 'validate') ? go : unread('Name the one command that needs an administrator.')];
  const { sets, program } = afterSets(o.rest);
  if (redirects(sets)) return [unread(ENV_NOTE)];
  const at = o.values('D', 'chdir')[0];
  return [{ act: 'argv', args: program, ...(at && { at }) }];
});
define(
  'su runuser setpriv',
  known('-lmpPfc:u:g:s:w:G: --login --preserve-environment --command: --user: --group: --shell: --session-command: --pty', (o, { name }) => {
    const text = o.values('c', 'command', 'session-command')[0];
    if (text) return [{ act: 'text', text, shell: 'posix' }];
    return name === 'runuser' && o.has('u', 'user') && !o.loose ? inner(o.rest) : [unread()];
  }),
);
define('gosu su-exec', ({ args }) => inner(args.slice(1)));
define(
  'env genv',
  known(
    '-iv0u:C:S: --ignore-environment --null --unset: --chdir: --split-string: --debug',
    (o) => {
      const line = o.values('S', 'split-string')[0];
      if (line) return [{ act: 'text', text: joined([line, ...o.rest]), shell: 'posix' }];
      if (o.head.some(couldBeOption)) return [unread()];
      const { sets, program } = afterSets(o.rest);
      if (redirects(sets)) return [unread(ENV_NOTE)];
      const at = o.values('C', 'chdir')[0];
      return [program.length > 0 ? { act: 'argv', args: program, ...(at && { at }) } : go];
    },
    true,
  ),
);
define('cross-env', ({ args }) => {
  const { sets, program } = afterSets(args);
  return redirects(sets) ? [unread(ENV_NOTE)] : inner(program);
});
define(
  'flock',
  known(
    '-senoxuFvw:E: --shared --exclusive --nonblock --nb --unlock --close --no-fork --verbose --timeout: --wait: --conflict-exit-code:',
    (o) => {
      const [, ...rest] = o.rest;
      return /^(-c|--command)$/.test(rest[0]?.text ?? '') ? [rest[1] ? { act: 'text', text: rest[1], shell: 'posix' } : unread()] : inner(rest);
    },
    true,
  ),
);
define('watch', known('-bcdegtxwn:q: --beep --color --differences= --errexit --chgexit --interval: --no-title --exec --precise', (o) => [o.rest.length > 0 ? { act: 'text', text: joined(o.rest), shell: 'posix' } : unread()], true));
define(
  'script',
  known(
    '-aefqc:t=T>E:B>I>O>o: --append --command: --return --flush --force --quiet --timing= --log-timing> --log-out> --log-in> --log-io> --output-limit:',
    (o) => {
      const text = o.values('c', 'command')[0];
      return [...filesOf(o), { act: 'write', paths: o.rest.slice(0, 1) }, text ? { act: 'text', text, shell: 'posix' } : o.rest.length > 1 ? { act: 'argv', args: o.rest.slice(1) } : unread()];
    },
    true,
  ),
);
define(
  'systemd-run',
  known(
    '-u:p:E:M:H:GPtqdS --unit: --property: --setenv: --on-calendar: --on-active: --on-boot: --on-unit-active: --slice: --description: --uid: --gid: --working-directory: --machine: --host: --user --system --scope --pty --pipe --wait --collect --quiet --remain-after-exit --no-block --same-dir --nice: --service-type:',
    (o) => {
      if (o.has('H', 'M', 'host', 'machine')) return [is('other_computer')];
      if (o.values('p', 'property', 'E', 'setenv').some((v) => /^Exec|^Environment|^LD_|^PATH/i.test(v.text))) return [unread()];
      return [{ act: 'is', kind: 'keeps_running', keeps: joined(o.rest).text }, ...inner(o.rest)];
    },
    true,
  ),
);
define(
  'dotenv dotenvx direnv mise asdf nix-shell parallel watchexec entr hyperfine expect socat unshare nsenter chroot proot at batch start-stop-daemon tclsh wish osascript lua luajit rscript fish csh tcsh nu xonsh elvish',
  () => [unread()],
);
