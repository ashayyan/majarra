import { randomUUID } from 'node:crypto';

/**
 * Stopping what a command started, on this PC and on another machine. A signal to a program does
 * not reach what it put in a session of its own, and killing the local `ssh`, `docker` or `wsl`
 * ends the line to a program, not the program. So it is started under this small `sh` script,
 * which holds it on a leash: when the script's stdin closes (the caller let go, the app quit, the
 * network dropped), it kills the program and what the program started. When the program ends by
 * itself, what it left running ends too, and the script gives back the program's code.
 *
 * The caller must keep stdin open for as long as the program may run. Text for the program goes
 * first on that same line: write exactly `stdinBytes` bytes of it (text only, no NUL) and leave
 * stdin open. It never travels in the arguments, where every user of the machine could read it. If
 * the line closes before all of it came, the program does not start and the code is 125.
 *
 * What the program started is found by a mark every child inherits in its environment, by parent,
 * by process group and by session, over and over until nothing is left. The mark is read from
 * /proc on Linux and from `ps -E` on macOS, which hides it for the system's own programs. Out of
 * reach: a process that ran as another account, one that a service of the machine started (docker,
 * cron, systemd), and one that dropped the mark, left for its own session and lost its parent.
 *
 * `setsid` gives the program a group of its own. A machine without it (macOS) falls back to the
 * script's own group, which `ssh`, `docker exec` and `wsl --exec` start fresh for each command.
 */

/** Carries the leash's mark. Whatever cleans the environment for a command under the leash must leave it. */
export const LEASH_MARK = 'MAJARRA_LEASH';

/** From lines of `/proc/<pid>/environ` (marked) and `pid parent group [session]`: the pids to end. */
const OURS = `
/^\\/proc\\// { split($0, at, "/"); mine[at[3]] = 1; next }
{ up[$1] = $2; group[$1] = $3; session[$1] = $4 }
END {
  if (ended == 0) mine[cmd] = 1
  if (own != "") { groups[cmd] = 1; if (session[self] != "") sessions[cmd] = 1 }
  do {
    more = 0
    for (pid in up) {
      if (pid in mine && pid in seen) continue
      left = own == "" && ended && up[pid] == 1 && group[pid] == group[self]
      if (!(pid in mine || up[pid] in mine || group[pid] in groups || session[pid] in sessions || left)) continue
      if (pid == self || pid + 0 <= 1) continue
      mine[pid] = 1; seen[pid] = 1; more = 1
      if (group[pid] != group[self]) groups[group[pid]] = 1
      if (session[pid] != session[self]) sessions[session[pid]] = 1
    }
  } while (more)
  for (pid in seen) if (pid ~ /^[0-9]+$/) printf "%s ", pid
}`;

const LEASH = `id=$1
n=$2
shift 2
exec 3<&0 </dev/null
if [ "$n" -gt 0 ]; then
  text=$(head -c "$n" <&3; echo x)
  text=\${text%x}
  [ "$(printf %s "$text" | wc -c)" -eq "$n" ] || exit 125
fi
own=
command -v setsid >/dev/null 2>&1 && own=setsid
if [ "$n" -gt 0 ]; then
  printf %s "$text" | ${LEASH_MARK}=$id $own "$@" 3<&- &
else
  ${LEASH_MARK}=$id $own "$@" </dev/null 3<&- &
fi
cmd=$!
text=
running() {
  if [ -r /proc/self/environ ]; then
    grep -ls "${LEASH_MARK}=$id" /proc/[0-9]*/environ
    cat /proc/[0-9]*/stat | sed -n 's/^\\([0-9]*\\) (.*) [^ZX] \\([0-9]*\\) \\([0-9]*\\) \\([0-9]*\\) .*/\\1 \\2 \\3 \\4/p'
  else
    ps -A -E -ww -o pid= -o command= | awk -v id="$id" 'index($0, "${LEASH_MARK}=" id) { print "/proc/" $1 "/environ" }'
    ps -A -o pid= -o ppid= -o pgid= -o stat= | awk '$4 !~ /^Z/ { print $1, $2, $3 }'
  fi
}
end() {
  for _ in 1 2 3 4 5 6 7 8; do
    left=$(running | awk -v self="$$" -v cmd="$cmd" -v own="$own" -v ended="$1" '${OURS}')
    also=
    [ -z "$own" ] || also="-$cmd"
    [ "$1" -eq 1 ] || also="$also $cmd"
    eval "kill -s KILL -- $also $left"
    [ -n "$left" ] || break
  done
  [ "$1" -eq 1 ] || [ -n "$own" ] || kill -s KILL 0
} 2>/dev/null
trap 'end 0; exit 143' HUP INT TERM
(
  trap - HUP INT TERM
  while read -r _; do :; done
  end 0
) <&3 >/dev/null 2>&1 &
watch=$!
exec 3<&-
{ wait "$cmd"; code=$?; } 2>/dev/null
exec 2>/dev/null
kill "$watch"
end 1
exit "$code"`;

/** The program and arguments to start in place of `program args…`, on this PC or on a machine. */
export function leashed(program: string, args: readonly string[], stdinBytes = 0): { readonly program: string; readonly args: readonly string[] } {
  return { program: 'sh', args: ['-c', LEASH, 'majarra', randomUUID(), String(stdinBytes), program, ...args] };
}
