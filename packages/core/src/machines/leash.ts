/**
 * Stopping what runs on another machine. Killing the local `ssh`, `docker` or `wsl` ends the line
 * to a program, not the program. So it is started under this small `sh` script, which holds it on
 * a leash: when the script's stdin closes (the caller let go, the app quit, the network dropped),
 * it kills the program and everything the program started. When the program ends by itself, what it
 * left running ends too, and the script gives back the program's code.
 *
 * The caller must keep stdin open for as long as the program may run. Text for the program goes
 * first on that same line: write exactly `stdinBytes` bytes of it (text only, no NUL) and leave
 * stdin open. It never travels in the arguments, where every user of the machine could read it. If
 * the line closes before all of it came, the program does not start and the code is 125.
 *
 * `setsid` gives the program a group of its own. A machine without it (macOS) falls back to the
 * script's own group, which `ssh`, `docker exec` and `wsl --exec` start fresh for each command:
 * stopping works the same there, but what a program leaves running after its own end stays.
 */

const LEASH = `n=$1
shift
exec 3<&0 </dev/null
if [ "$n" -gt 0 ]; then
  text=$(head -c "$n" <&3; echo x)
  text=\${text%x}
  [ "$(printf %s "$text" | wc -c)" -eq "$n" ] || exit 125
fi
own=
command -v setsid >/dev/null 2>&1 && own=setsid
if [ "$n" -gt 0 ]; then
  printf %s "$text" | $own "$@" 3<&- &
else
  $own "$@" </dev/null 3<&- &
fi
cmd=$!
text=
end() {
  if [ -n "$own" ]; then kill -s KILL -- "-$cmd" "$cmd"; else kill -s KILL 0; fi
}
trap 'end; exit 143' HUP INT TERM
(
  trap - HUP INT TERM
  while read -r _; do :; done
  end
) <&3 >/dev/null 2>&1 &
watch=$!
exec 3<&-
{ wait "$cmd"; code=$?; } 2>/dev/null
exec 2>/dev/null
kill "$watch"
[ -z "$own" ] || end
exit "$code"`;

/** The program and arguments to start on the machine, in place of `program args…`. */
export function leashed(program: string, args: readonly string[], stdinBytes = 0): { readonly program: string; readonly args: readonly string[] } {
  return { program: 'sh', args: ['-c', LEASH, 'majarra', String(stdinBytes), program, ...args] };
}
