import { spawn, type ChildProcess } from 'node:child_process';

/**
 * Process-tree helpers shared by the engines that run a CLI (Claude, ACP agents). The child must
 * be spawned `detached` on POSIX so it leads its own process group; Windows uses `taskkill /T`.
 */

export const hasExited = (child: ChildProcess): boolean => child.exitCode !== null || child.signalCode !== null;

/**
 * Kill the CLI and everything it started (shell commands, MCP servers), also after the CLI itself
 * exited: what it started can outlive it and hold its stdout open.
 */
export function killTree(child: ChildProcess): void {
  const pid = child.pid;
  if (pid === undefined) return;
  if (process.platform === 'win32') {
    // taskkill /T walks the tree from this pid. Once the CLI itself has exited Windows may no
    // longer find its children by it (unverified; a Job Object would cover it, see ADR 0001).
    const killer = spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    killer.on('error', () => {
      if (!hasExited(child)) child.kill();
    });
    return;
  }
  // The CLI leads its own process group (spawned detached): the group outlives the leader.
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    if (!hasExited(child)) child.kill('SIGKILL');
  }
}

export function waitForExit(child: ChildProcess, ms: number): Promise<void> {
  if (hasExited(child)) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(done, ms);
    child.once('exit', done);
    function done(): void {
      clearTimeout(timer);
      child.off('exit', done);
      resolve();
    }
  });
}
