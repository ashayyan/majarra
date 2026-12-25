import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { shQuote } from '../../src/machines/machine-command.js';

const onWindows = process.platform === 'win32';

/** A folder of this computer as a program of the stand-in machine names it: `D:\a\b` is `/d/a/b` for Git's own sh. */
export const asThere = (folder: string): string => (onWindows ? folder.replace(/^([A-Za-z]):/, (_, drive: string) => `/${drive.toLowerCase()}`).replaceAll('\\', '/') : folder);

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
    return onWindows ? withGitsSh(program, rest, options, env) : spawn(program, [...rest], { ...options, env });
  }) as typeof spawn;
}

/**
 * The same on Windows, with the sh and the tools that come with Git. A server's processes cannot be
 * copied there, so the leash (leash.ts, tested on Linux) is taken off: the program gets its folder,
 * its arguments and its text, and gives its code. The command goes in a file, so that nothing on
 * the way reads its quotes.
 */
export function withGitsSh(program: string, args: readonly string[], options: object, env: NodeJS.ProcessEnv, git = gitFolder()): ReturnType<typeof spawn> {
  // sh -lc <go to the folder> <folder> sh -c <leash> majarra <id> <bytes of text> <program> <arguments>
  const [, , folder = '', shell, , , , , bytes = '', ...real] = args;
  if (program !== 'sh' || shell !== 'sh' || !/^\d+$/.test(bytes) || real.length === 0) throw new Error('The stand-in for a machine does not know this command');
  const run = real.map(shQuote).join(' ');
  const dir = mkdtempSync(path.join(tmpdir(), 'majarra-there-'));
  const file = path.join(dir, 'run.sh');
  writeFileSync(file, `cd ${shQuote(folder)} || exit 1\n${bytes === '0' ? `${run} </dev/null` : `head -c ${bytes} | ${run}`}\n`);
  const others = Object.entries(env).filter(([name]) => name.toLowerCase() !== 'path');
  const paths = [path.join(git, 'usr', 'bin'), path.join(git, 'mingw64', 'bin'), ...Object.entries(env).flatMap(([name, value]) => (name.toLowerCase() === 'path' && value ? [value] : []))];
  const child = spawn(path.join(git, 'usr', 'bin', 'sh'), [file.replaceAll('\\', '/')], { ...options, env: { ...Object.fromEntries(others), PATH: paths.join(path.delimiter) } });
  child.once('close', () => rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  return child;
}

let gits: string | undefined;
/** `C:\Program Files\Git`, from `…\Git\mingw64\libexec\git-core`. */
const gitFolder = (): string => (gits ??= path.resolve(execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(), '..', '..', '..'));
