import { execFile } from 'node:child_process';

/**
 * P7-B4: one git command, started directly (no shell), with a time limit and no prompts. A
 * non-zero exit is an answer, not an error; only git that cannot start at all throws.
 */

export class GitUnavailableError extends Error {
  constructor() {
    super('git could not be started');
    this.name = 'GitUnavailableError';
  }
}

export interface GitResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
  /** stdout was longer than the limit and was cut there. */
  readonly cut: boolean;
}

export interface GitRunOptions {
  readonly cwd: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly timeoutMs?: number;
  readonly maxBuffer?: number;
}

/** No credential, editor or pager prompt ever waits on a person who cannot see it. */
const QUIET_ENV: Readonly<Record<string, string>> = {
  GIT_TERMINAL_PROMPT: '0',
  GIT_EDITOR: 'true',
  GIT_PAGER: 'cat',
  GIT_OPTIONAL_LOCKS: '0',
  // Messages in English, so a refusal can be told from another.
  LC_ALL: 'C',
};

export function runGit(command: string, args: readonly string[], options: GitRunOptions): Promise<GitResult> {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      ['-c', 'core.quotepath=off', ...args],
      {
        cwd: options.cwd,
        env: { ...process.env, ...QUIET_ENV, ...options.env },
        encoding: 'utf8',
        windowsHide: true,
        shell: false,
        timeout: options.timeoutMs ?? 60_000,
        maxBuffer: options.maxBuffer ?? 16 * 1024 * 1024,
      },
      (error, stdout, stderr) => {
        if (!error) {
          resolve({ code: 0, stdout, stderr, cut: false });
          return;
        }
        const failure = error as NodeJS.ErrnoException & { code?: unknown };
        if (failure.code === 'ENOENT' || failure.code === 'EACCES') {
          reject(new GitUnavailableError());
          return;
        }
        const cut = failure.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER';
        resolve({ code: typeof failure.code === 'number' ? failure.code : 1, stdout, stderr, cut });
      },
    );
  });
}
