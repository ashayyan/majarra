import { spawn } from 'node:child_process';

/**
 * Stands in for `ssh`, `docker exec` and `wsl`: runs on this computer what each would start on its
 * machine. ssh gives one text to the login shell there; the others pass a list of arguments on.
 */
export function onThisComputer(env: NodeJS.ProcessEnv = process.env): typeof spawn {
  const there = (command: string, args: readonly string[]): readonly [string, readonly string[]] => {
    if (command === 'ssh') return ['sh', ['-c', args.at(-1) ?? '']];
    const from = command === 'docker' ? args.indexOf('-i') + 2 : args.indexOf('--exec') + 1;
    return [args[from] ?? '', args.slice(from + 1)];
  };
  return ((command: string, args: readonly string[], options: object) => {
    const [program, rest] = there(command, args);
    return spawn(program, [...rest], { ...options, env });
  }) as typeof spawn;
}
