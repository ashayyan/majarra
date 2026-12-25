import { spawn } from 'node:child_process';
import { lstat, mkdir, readdir, rm, rmdir } from 'node:fs/promises';
import path from 'node:path';
import type { MachineExec } from './machine-exec.js';

/**
 * What God mode keeps on a machine before a step that could lose something: the job folder or one
 * file as a `.tgz`, and once for each session a record of the system (packages, units, crontab,
 * accounts, firewall and /etc). They stay on that machine, in `~/.majarra/god/<session>`, for that
 * account only; Majarra never reads them. The record leaves out password hashes, sudoers, private
 * keys and whatever else is named like a secret.
 *
 * Each script below is fixed and gets its values as arguments. It runs under any POSIX `sh`, with
 * GNU or busybox tools, and answers in lines that start with `@majarra`, so what a login profile
 * prints is not taken for an answer.
 */

export type CopyProblem = 'too_big' | 'disk_full' | 'timeout' | 'cancelled' | 'failed';

export interface MachineCopy {
  readonly of: 'folder' | 'file' | 'system';
  /** Where it really was, links followed. */
  readonly path: string;
  readonly kept: string;
  readonly files: number;
  readonly bytes: number;
  /** Folders a command builds again, such as node_modules: left out. */
  readonly skipped: readonly string[];
  /** Files this account may not read. */
  readonly missed: readonly string[];
}

export interface MachineRestored {
  readonly putBack: number;
  /** What came after the copy and is still there; at most 200 are named. */
  readonly keptNewer: readonly string[];
  /** Files that are still not what the copy holds. */
  readonly notPutBack: readonly string[];
  /** The copy of the moment before; null when there was nothing. */
  readonly undo: MachineCopy | null;
}

export interface MachineCopiesOptions {
  readonly exec: Pick<MachineExec, 'run'>;
  readonly maxBytes?: number;
  readonly maxFiles?: number;
  readonly maxMs?: number;
  /** Left free on the disk after a copy. */
  readonly spareBytes?: number;
  readonly etc?: string;
}

const SESSION = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const COMMON = `set -u
export LC_ALL=C
umask 077
say() { printf '@majarra %s\\n' "$*"; }
listed() { head -n 200 | sed "s/^/@majarra $1 /; s/^\\(@majarra $1 \\)\\.\\//\\1/"; }
problem() { say problem "$1"; exit 0; }
god=$HOME/.majarra/god
dir=$god/$1
gnu=
unquoted=
if tar --version 2>/dev/null | grep -q GNU; then gnu=--quoting-style=literal; unquoted=--no-unquote; fi
root=
if [ "$(id -u)" != 0 ] && sudo -n true 2>/dev/null; then root='sudo -n'; fi
begin() {
  mkdir -p "$dir" && chmod 700 "$god" "$dir" || problem failed
  rm -rf "$dir"/work.*
  work=$(mktemp -d "$dir/work.XXXXXX") || problem disk_full
  trap 'rm -rf "$work"' EXIT
}
# Too many kilobytes for the limit, or for the disk with some to spare.
room() {
  [ "$1" -le "$2" ] || problem too_big
  free=$(df -Pk "$dir" | awk 'NR == 2 { print $4 }')
  [ "$(($1 + $3))" -le "$free" ] || problem disk_full
}
# What tar said is fine when files only changed, or may not be read by this account.
packed() {
  grep -qi 'no space left\\|quota exceeded' "$work/err" && problem disk_full
  if [ "$1" -gt 1 ] || { [ "$1" = 1 ] && [ -z "$gnu" ]; }; then
    grep -qv 'Permission denied\\|xit.*fail\\|error exit delayed\\|changed as we read\\|removed before\\|No such file\\|ignored' "$work/err" && problem failed
    [ -s "$work/x.tgz" ] || problem failed
  fi
  sed -n "s/^tar: \\(.*\\): Cannot [a-z]*: Permission denied$/\\1/p; s/^tar: can't open '\\(.*\\)': Permission denied$/\\1/p" "$work/err" | listed missed
}
store() {
  n=1
  while [ -e "$dir/$n.tgz" ]; do n=$((n + 1)); done
  mv "$work/x.tgz" "$dir/$n.tgz" || problem failed
  say kept "$dir/$n.tgz"
}
# Folders a command builds again; some names count only beside, or with, the file that shows it.
rebuilt() {
  find . -name .git -prune -o -type d \\( -name node_modules -o -name bower_components -o -name __pycache__ -o -name .venv -o -name .tox -o -name .nox -o -name .mypy_cache -o -name .pytest_cache -o -name .ruff_cache -o -name .next -o -name .nuxt -o -name .turbo -o -name .parcel-cache -o -name .svelte-kit -o -name .angular -o -name .gradle \\) -prune -print -o -type d \\( -name target -o -name venv -o -name env \\) -print 2>/dev/null | {
    last=
    while IFS= read -r d; do
      if [ -n "$last" ]; then case $d in "$last"/*) continue ;; esac; fi
      # tar would read these as a pattern: such a folder is copied.
      case $d in *[*?[]* | *\\\\*) continue ;; esac
      case \${d##*/} in
        target) [ -e "\${d%/*}/Cargo.toml" ] || [ -e "\${d%/*}/pom.xml" ] || [ -e "\${d%/*}/build.sbt" ] || continue ;;
        venv | env) [ -e "$d/pyvenv.cfg" ] || continue ;;
      esac
      last=$d
      printf '%s\\n' "$d"
    done
  }
}
# Majarra's own copies, when the folder holds them.
own() {
  here=$(pwd -P)
  there=$(cd "$god" && pwd -P)
  case $there in "\${here%/}"/*) printf './%s\\n' "\${there#"\${here%/}/"}" ;; esac
}
really() {
  p=$1
  rest=
  while [ ! -d "$p" ]; do
    rest=/\${p##*/}$rest
    p=\${p%/*}
    [ -n "$p" ] || p=/
  done
  p=$(cd "$p" && pwd -P)
  printf '%s\\n' "\${p%/}$rest"
}
`;

/** Session, folder, most kilobytes, most files, kilobytes to spare. */
const FOLDER = `${COMMON}
[ -d "$2" ] || { say absent; exit 0; }
begin
cd "$2" || problem failed
rebuilt > "$work/rebuilt"
{ cat "$work/rebuilt"; own; } > "$work/skip"
size=$(du -sk . 2>/dev/null | cut -f1)
files=$(find . ! -type d 2>/dev/null | wc -l)
while IFS= read -r d; do
  size=$((size - $(du -sk "$d" 2>/dev/null | cut -f1)))
  files=$((files - $(find "$d" ! -type d 2>/dev/null | wc -l)))
done < "$work/skip"
[ "$files" -le "$4" ] || problem too_big
room "$size" "$3" "$5"
tar -czf "$work/x.tgz" -X "$work/skip" . 2>"$work/err"
packed $?
say path "$(pwd -P)"
say files "$files"
say bytes "$((size * 1024))"
listed skipped < "$work/rebuilt"
store`;

/** Session, file, most kilobytes, kilobytes to spare, and a copy whose files are kept too. The file behind a link is kept with it, each by its path from the root. */
const FILE = `${COMMON}
at=$(really "\${2%/*}/")
at=\${at%/}/\${2##*/}
begin
{
  printf '%s\\n' ".$at"
  p=$at
  n=0
  while $root test -L "$p" && [ "$n" -lt 40 ]; do
    to=$($root readlink "$p") || break
    case $to in /*) p=$to ;; *) p=\${p%/*}/$to ;; esac
    p=$(really "\${p%/*}/")/\${p##*/}
    p=/\${p#"\${p%%[!/]*}"}
    n=$((n + 1))
  done
  [ "$p" = "$at" ] || ! $root test -f "$p" || $root test -L "$p" || printf '%s\\n' ".$p"
  [ -z "\${5-}" ] || tar $gnu -tzf "$5"
} | awk '!seen[$0]++' > "$work/named"
cd / || problem failed
files=0
size=0
while IFS= read -r f; do
  $root test -e "$f" || $root test -L "$f" || continue
  printf '%s\\n' "$f"
done < "$work/named" > "$work/list"
while IFS= read -r f; do
  files=$((files + 1))
  k=$($root du -sk "$f" 2>/dev/null | cut -f1)
  size=$((size + \${k:-0}))
done < "$work/list"
[ "$files" -gt 0 ] || { say absent; exit 0; }
room "$size" "$3" "$4"
$root tar -czf - $unquoted -T "$work/list" 2>"$work/err" >"$work/x.tgz"
packed $?
say path "$at"
say files "$files"
say bytes "$((size * 1024))"
store`;

/** Session, the etc folder, kilobytes to spare. */
const SYSTEM = `${COMMON}
report() {
  say path "$1"
  say files "$(tar -tzf "$dir/system.tgz" | grep -vc '/$')"
  say bytes "$(wc -c < "$dir/system.tgz" | tr -d ' ')"
  say kept "$dir/system.tgz"
  exit 0
}
[ ! -f "$dir/system.tgz" ] || report "$2"
begin
parent=\${2%/*}
e=\${2##*/}
cd "$parent/" || problem failed
room "$($root du -sk "$e" 2>/dev/null | cut -f1)" 1000000 "$3"
mkdir "$work/record"
{ dpkg-query -W -f '\${Package} \${Version}\\n' || rpm -qa || apk info -v || pacman -Q; } > "$work/record/packages" 2>/dev/null
{ systemctl list-unit-files --state=enabled --no-legend --no-pager && systemctl list-units --type=service --state=running --no-legend --no-pager || rc-update show; } > "$work/record/units" 2>/dev/null
crontab -l > "$work/record/crontab" 2>/dev/null
{ cut -d: -f1,3,4,6,7 /etc/passwd; cut -d: -f1,3,4 /etc/group; } > "$work/record/users" 2>/dev/null
{ $root ufw status verbose; $root nft list ruleset || $root iptables-save; } > "$work/record/firewall" 2>/dev/null
$root ls -lnR "$e" > "$work/record/etc-rights" 2>/dev/null
$root find "$e" \\( -name '*shadow*' -o -name 'sudoers*' -o -name '*opasswd*' -o -name private -o -name '*.key' -o -name '*_key' -o -name '*.p12' -o -name '*.pfx' -o -name '*.jks' -o -name '*.keystore' -o -name '*.keytab' -o -name '*.ovpn' -o -name wireguard -o -name system-connections -o -name pki -o -name '*secret*' -o -name '*password*' -o -name '*credential*' -o -name '*token*' -o -name '.env*' -o -name '*.env' -o -name .netrc -o -name .pgpass -o -name .my.cnf -o -name debian.cnf -o -path "$e/letsencrypt/live" -o -path "$e/letsencrypt/archive" -o -path "$e/letsencrypt/accounts" -o -path "$e/letsencrypt/keys" \\) -prune -o \\( -type f -o -type l \\) -print 2>/dev/null | sort > "$work/files"
$root grep -rl -e '-----BEGIN [A-Z ]*PRIVATE KEY' "$e" 2>/dev/null | sort > "$work/keys"
comm -23 "$work/files" "$work/keys" > "$work/list"
$root tar -cf - $unquoted -T "$work/list" 2>/dev/null | tar -C "$work" -xf - 2>/dev/null
mkdir -p "$work/$e"
tar -C "$work" -czf "$work/x.tgz" record "$e" 2>"$work/err"
packed $?
mv "$work/x.tgz" "$dir/system.tgz" || problem failed
report "$2"`;

/** Session, copy, path: is the copy there, and does the path lead to the same place? */
const CHECK = `${COMMON}
[ -f "$2" ] || problem gone
at=$(really "$3")
[ ! -L "$3" ] || [ "$4" = file ] || problem moved
if [ "$4" = file ]; then at=$(really "\${3%/*}/"); at=\${at%/}/\${3##*/}; fi
[ "$at" = "$3" ] || problem moved
say ready`;

/** Session, copy, folder. Deletes nothing: what stands in the way is moved aside. */
const PUT_BACK_FOLDER = `${COMMON}
begin
tar $gnu -tzf "$2" > "$work/all" || problem gone
umask 022
mkdir -p "$3" && cd "$3" || problem failed
aside() {
  to=$1.newer
  i=2
  while [ -e "$to" ] || [ -L "$to" ]; do to=$1.newer$i; i=$((i + 1)); done
  mv "$1" "$to" || problem failed
}
grep '/$' "$work/all" | while IFS= read -r d; do
  d=\${d%/}
  if [ -L "$d" ] || { [ -e "$d" ] && [ ! -d "$d" ]; }; then aside "$d"; fi
done
grep -v '/$' "$work/all" > "$work/files"
while IFS= read -r f; do
  if [ -d "$f" ] && [ ! -L "$f" ]; then aside "$f"; fi
  [ -e "$f" ] || [ -L "$f" ] || printf '%s\\n' "$f"
done < "$work/files" > "$work/gone"
sort "$work/files" > "$work/was"
{ rebuilt; own; } > "$work/skip"
find . ! -type d 2>/dev/null | awk -v skip="$work/skip" '
  BEGIN { while ((getline line < skip) > 0) out[line] = 1 }
  { n = split($0, part, "/"); at = part[1]; for (i = 2; i <= n; i++) { if (at in out) next; at = at "/" part[i] } print }' | sort > "$work/now"
find . ! -type d -newer "$2" 2>/dev/null | sort | comm -12 - "$work/was" > "$work/changed"
comm -13 "$work/was" "$work/now" | listed newer
tar -xpzf "$2" 2>"$work/err"
code=$?
grep -qi 'no space left\\|quota exceeded' "$work/err" && problem disk_full
[ "$code" = 0 ] || problem failed
say put "$(($(wc -l < "$work/gone") + $(wc -l < "$work/changed")))"`;

/** Session, copy, file. Says what it put back only after looking. */
const PUT_BACK_FILE = `${COMMON}
begin
tar $gnu -tzf "$2" > "$work/list" 2>/dev/null && [ -s "$work/list" ] || problem gone
cd / || problem failed
if grep -q '/$' "$work/list"; then
  # A whole folder goes back in one piece.
  if $root test -e "$3" && ! $root test -d "$3"; then problem moved; fi
  $root tar -xpzf - < "$2" 2>"$work/err" || problem failed
  say put "$(grep -vc '/$' "$work/list")"
  exit 0
fi
mkdir "$work/was"
tar -C "$work/was" -xpzf "$2" 2>/dev/null || problem gone
# Is the file there what the copy holds?
same() {
  if [ -L "$work/was/$1" ]; then
    $root test -L "$1" && [ "$($root readlink "$1")" = "$(readlink "$work/was/$1")" ]
  else
    ! $root test -L "$1" && $root test -f "$1" && $root cat "$1" | cmp -s - "$work/was/$1" && [ "$($root ls -ln "$1" | cut -c1-10)" = "$(ls -ln "$work/was/$1" | cut -c1-10)" ]
  fi
}
put=0
while IFS= read -r f; do
  same "$f" && continue
  to=\${f#.}
  $root mkdir -p "\${to%/*}/"
  # The folder can lead somewhere else by now, or a folder can have the name.
  if [ "$(really "\${to%/*}/")" = "\${to%/*}" ] || [ -z "\${to%/*}" ]; then
    if ! $root test -d "$f" || $root test -L "$f"; then
      printf '%s\\n' "$f" > "$work/one"
      $root tar -xpzf - $unquoted -T "$work/one" < "$2" 2>/dev/null
    fi
  fi
  if same "$f"; then put=$((put + 1)); else printf '%s\\n' "$to" | listed left; fi
done < "$work/list"
say put "$put"`;

const CLEAN = `${COMMON}
rm -rf "$dir"/work.*`;

/** Minutes. A session goes once its last copy is older. */
const PRUNE = `cd "$HOME/.majarra/god" 2>/dev/null || exit 0
for s in *; do
  [ -d "$s" ] || continue
  [ -n "$(find "$s" -type f -name '*.tgz' -mmin "-$1")" ] || rm -rf "./$s"
done`;

export class MachineCopies {
  readonly #o: MachineCopiesOptions;
  readonly #last = new Map<string, Promise<unknown>>();

  constructor(options: MachineCopiesOptions) {
    this.#o = options;
  }

  /** The job folder; null when it is not there. */
  folder(machineId: string, sessionId: string, folder: string, signal?: AbortSignal): Promise<MachineCopy | { problem: CopyProblem } | null> {
    return this.#inTurn(machineId, () => this.#folder(machineId, sessionId, folder, signal));
  }

  /** One file outside the job folder; null when it is not there yet. */
  file(machineId: string, sessionId: string, file: string, signal?: AbortSignal): Promise<MachineCopy | { problem: CopyProblem } | null> {
    return this.#inTurn(machineId, () => this.#file(machineId, sessionId, file, signal));
  }

  /** The record of the system, made once for a session. */
  system(machineId: string, sessionId: string, signal?: AbortSignal): Promise<MachineCopy | { problem: CopyProblem } | null> {
    return this.#inTurn(machineId, () => this.#copy('system', machineId, SYSTEM, [sessionId, this.#o.etc ?? '/etc', this.#spare()], signal));
  }

  /** Puts a folder or a file back, after a copy of the moment before. A system record is there to be read. */
  restore(machineId: string, sessionId: string, copy: Pick<MachineCopy, 'of' | 'path' | 'kept'>, signal?: AbortSignal): Promise<MachineRestored | { problem: CopyProblem | 'gone' | 'moved' }> {
    return this.#inTurn(machineId, async () => {
      checked(sessionId, copy.path);
      if (copy.of === 'system' || !new RegExp(`^/([^\\n]*/)?\\.majarra/god/${sessionId}/\\d+\\.tgz$`).test(copy.kept) || copy.kept.includes('/../')) return { problem: 'gone' };
      const ready = await this.#answers(machineId, CHECK, [sessionId, copy.kept, copy.path, copy.of], signal);
      if ('problem' in ready) return ready;
      const undo = await (copy.of === 'folder' ? this.#folder(machineId, sessionId, copy.path, signal) : this.#file(machineId, sessionId, copy.path, signal, copy.kept));
      if (undo !== null && 'problem' in undo) return undo;
      const said = await this.#answers(machineId, copy.of === 'folder' ? PUT_BACK_FOLDER : PUT_BACK_FILE, [sessionId, copy.kept, copy.path], signal);
      if ('problem' in said) return said;
      return { putBack: Number(said.one('put')), keptNewer: said.all('newer'), notPutBack: said.all('left'), undo };
    });
  }

  /** Deletes the copies of sessions whose last one is older than this. */
  async prune(machineId: string, olderThanMs: number): Promise<void> {
    await this.#inTurn(machineId, () => this.#o.exec.run(machineId, ['sh', '-c', PRUNE, 'majarra', String(Math.ceil(olderThanMs / 60_000))]));
  }

  #inTurn<T>(machineId: string, work: () => Promise<T>): Promise<T> {
    const next = (this.#last.get(machineId) ?? Promise.resolve()).then(work);
    this.#last.set(machineId, next.catch(() => undefined));
    return next;
  }

  #spare(): string {
    return String(Math.ceil((this.#o.spareBytes ?? 200 * 1024 ** 2) / 1024));
  }

  #most(): string {
    return String(Math.floor((this.#o.maxBytes ?? 2 * 1024 ** 3) / 1024));
  }

  #folder(machineId: string, sessionId: string, folder: string, signal: AbortSignal | undefined): Promise<MachineCopy | { problem: CopyProblem } | null> {
    checked(sessionId, folder);
    return this.#copy('folder', machineId, FOLDER, [sessionId, folder, this.#most(), String(this.#o.maxFiles ?? 200_000), this.#spare()], signal);
  }

  /** `also`: a copy whose files are kept whether or not a link leads to them now. */
  #file(machineId: string, sessionId: string, file: string, signal: AbortSignal | undefined, also = ''): Promise<MachineCopy | { problem: CopyProblem } | null> {
    checked(sessionId, file);
    return this.#copy('file', machineId, FILE, [sessionId, file, this.#most(), this.#spare(), also], signal);
  }

  async #copy(of: MachineCopy['of'], machineId: string, script: string, args: readonly string[], signal: AbortSignal | undefined): Promise<MachineCopy | { problem: CopyProblem } | null> {
    checked(args[0] ?? '', args[1] ?? '');
    const said = await this.#answers(machineId, script, args, signal);
    if ('problem' in said) return said.problem === 'gone' || said.problem === 'moved' ? { problem: 'failed' } : { problem: said.problem };
    if (said.has('absent')) return null;
    return { of, path: said.one('path'), kept: said.one('kept'), files: Number(said.one('files')), bytes: Number(said.one('bytes')), skipped: said.all('skipped'), missed: said.all('missed') };
  }

  async #answers(machineId: string, script: string, args: readonly string[], signal: AbortSignal | undefined): Promise<Answers | { problem: CopyProblem | 'gone' | 'moved' }> {
    const { ended, code, stdout } = await this.#o.exec.run(machineId, ['sh', '-c', script, 'majarra', ...args], { timeoutMs: this.#o.maxMs ?? 60_000, ...(signal && { signal }) });
    if (ended === 'timeout' || ended === 'cancelled') {
      // It was killed in the middle, so what it had begun is still there.
      await this.#o.exec.run(machineId, ['sh', '-c', CLEAN, 'majarra', args[0] ?? '']);
      return { problem: ended };
    }
    const answers = new Answers(stdout);
    const problem = answers.one('problem');
    if (/^(too_big|disk_full|gone|moved)$/.test(problem)) return { problem: problem as 'too_big' };
    return problem !== '' || ended !== 'exit' || code !== 0 || !answers.any ? { problem: 'failed' } : answers;
  }
}

class Answers {
  readonly #lines: readonly string[];
  constructor(stdout: string) {
    this.#lines = stdout.split('\n').flatMap((l) => (l.startsWith('@majarra ') ? [l.slice(9)] : []));
  }
  get any(): boolean {
    return this.#lines.length > 0;
  }
  has(name: string): boolean {
    return this.#lines.includes(name);
  }
  all(name: string): string[] {
    return this.#lines.flatMap((l) => (l.startsWith(`${name} `) ? [l.slice(name.length + 1)] : []));
  }
  one(name: string): string {
    return this.all(name)[0] ?? '';
  }
}

function checked(sessionId: string, at: string): void {
  if (!SESSION.test(sessionId)) throw new Error('Not the id of a session');
  if (!at.startsWith('/') || /[\n\0]/.test(at)) throw new Error('Not a path from the root of the machine');
}

// ---------------------------------------------------------------- this PC

/** Runs a program of this PC to its end and gives its code. */
export type RunHere = (program: string, args: readonly string[]) => Promise<number | null>;

const runHere: RunHere = (program, args) =>
  new Promise((resolve) => {
    const child = spawn(program, [...args], { stdio: 'ignore', windowsHide: true, timeout: 20_000 });
    child.on('error', () => resolve(null));
    child.on('exit', resolve);
  });

/**
 * The settings a command is about to change on this PC, as `.reg` files that put them back when
 * opened. Only the named keys of the person's own part: a whole copy would hold other programs'
 * secrets. A key that is not there yet has nothing to keep.
 */
export async function exportRegistryKeys(keys: readonly string[], folder: string, run: RunHere = runHere): Promise<{ readonly key: string; readonly kept: string }[]> {
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const out: { key: string; kept: string }[] = [];
  for (const [i, key] of keys.entries()) {
    if (!/^hkcu\\./i.test(key)) continue;
    const kept = path.join(folder, `${String(i + 1)}.reg`);
    if ((await run('reg.exe', ['export', key, kept, '/y'])) === 0) out.push({ key, kept });
  }
  return out;
}

/** Deletes the settings kept longer ago than this: `root` holds a folder for each session, and that one for each step. */
export async function pruneRegistryKeys(root: string, olderThanMs: number, now: number = Date.now()): Promise<void> {
  const foldersOf = async (dir: string): Promise<string[]> =>
    (await readdir(dir, { withFileTypes: true }).catch(() => [])).filter((e) => e.isDirectory()).map((e) => path.join(dir, e.name));
  for (const session of await foldersOf(root)) {
    for (const step of await foldersOf(session)) if ((await lstat(step)).mtimeMs < now - olderThanMs) await rm(step, { recursive: true, force: true });
    // Goes only when it is empty.
    await rmdir(session).catch(() => undefined);
  }
}
