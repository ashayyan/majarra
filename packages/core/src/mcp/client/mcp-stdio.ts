import { spawn, type ChildProcess } from 'node:child_process';
import { JsonRpcClosedError, JsonRpcError, JsonRpcPeer, JSON_RPC_METHOD_NOT_FOUND } from '../../engines/acp/json-rpc.js';
import { hasExited, killTree, waitForExit } from '../../engines/process-tree.js';
import type { McpChannel } from './mcp-channel.js';
import { McpError } from './mcp-errors.js';

/**
 * The stdio transport (MCP 2025-06-18, transports): the client starts the server as a child
 * process and they trade newline-delimited JSON-RPC on stdin and stdout. stderr is the server's
 * log; the client keeps its tail for a person to read, never for a log line.
 */

export interface McpStdioOptions {
  /** The program, run directly: never through a shell, so no argument is ever a command line. */
  readonly command: string;
  readonly args?: readonly string[];
  readonly cwd?: string;
  /**
   * Extra variables for this server (its API key, its settings). The process gets only these
   * and the plain system ones (MCP_BASE_ENV), never the app's whole environment.
   */
  readonly env?: Readonly<Record<string, string>>;
  /** For tests: the environment the base variables are read from (default process.env). */
  readonly sourceEnv?: NodeJS.ProcessEnv;
  /** How long close() waits for the server to leave once stdin ends, before it kills the tree. */
  readonly closeGraceMs?: number;
}

/** The system variables a server needs to run at all; nothing of the app's own leaks through. */
export const MCP_BASE_ENV: readonly string[] = Object.freeze([
  'PATH',
  'PATHEXT',
  'HOME',
  'USERPROFILE',
  'HOMEDRIVE',
  'HOMEPATH',
  'APPDATA',
  'LOCALAPPDATA',
  'PROGRAMDATA',
  'PROGRAMFILES',
  'PROGRAMFILES(X86)',
  'SYSTEMDRIVE',
  'SYSTEMROOT',
  'WINDIR',
  'COMSPEC',
  'TEMP',
  'TMP',
  'TMPDIR',
  'LANG',
  'LC_ALL',
  'TERM',
  'USER',
  'USERNAME',
  'LOGNAME',
  'SHELL',
]);

const STDERR_TAIL = 4000;

/** The base variables from `source` (names matched without case, as Windows does) plus `extra`. */
export function mcpServerEnv(source: NodeJS.ProcessEnv, extra: Readonly<Record<string, string>> = {}): Record<string, string> {
  const wanted = new Set(MCP_BASE_ENV.map((k) => k.toUpperCase()));
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) {
    if (value !== undefined && wanted.has(key.toUpperCase())) env[key] = value;
  }
  return { ...env, ...extra };
}

/** A channel to a server running as a child process; resolves once the process has started. */
export function openStdioChannel(options: McpStdioOptions): Promise<McpChannel & { stderrTail(): string }> {
  let child: ChildProcess;
  try {
    child = spawn(options.command, [...(options.args ?? [])], {
      ...(options.cwd !== undefined && { cwd: options.cwd }),
      env: mcpServerEnv(options.sourceEnv ?? process.env, options.env),
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: false,
      windowsHide: true,
      // Its own process group on POSIX, so close() can end whatever the server started.
      detached: process.platform !== 'win32',
    });
  } catch {
    return Promise.reject(new McpError('SPAWN_FAILED', 'The server could not be started'));
  }

  return new Promise((resolve, reject) => {
    let stderr = '';
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(-STDERR_TAIL);
    });
    child.once('error', () => {
      peer.close();
      reject(new McpError('SPAWN_FAILED', 'The server could not be started'));
    });

    const listeners = new Set<(method: string, params: unknown) => void>();
    const peer = new JsonRpcPeer({
      input: child.stdout as NonNullable<ChildProcess['stdout']>,
      output: child.stdin as NonNullable<ChildProcess['stdin']>,
      onRequest: (method) => {
        // The client offers no sampling, roots or elicitation; ping is the one request it answers.
        if (method === 'ping') return {};
        throw new JsonRpcError(JSON_RPC_METHOD_NOT_FOUND, 'Method not found');
      },
      onNotification: (method, params) => {
        for (const listener of listeners) listener(method, params);
      },
    });
    child.once('exit', () => peer.close());

    const toMcpError = (error: unknown): McpError => {
      if (error instanceof McpError) return error;
      if (error instanceof JsonRpcError) return new McpError('RPC', 'The server answered with an error', { rpcCode: error.code, detail: error.message });
      if (error instanceof JsonRpcClosedError) return new McpError('CLOSED', 'The server stopped');
      return new McpError('PROTOCOL', 'The server sent something unexpected');
    };

    const channel: McpChannel & { stderrTail(): string } = {
      get closed() {
        return peer.closed;
      },
      request(method, params, signal) {
        if (signal?.aborted) return Promise.reject(new McpError('ABORTED', 'The call was stopped'));
        return new Promise((res, rej) => {
          const onAbort = () => rej(new McpError('ABORTED', 'The call was stopped'));
          signal?.addEventListener('abort', onAbort, { once: true });
          peer.request(method, params).then(
            (value) => {
              signal?.removeEventListener('abort', onAbort);
              res(value);
            },
            (error: unknown) => {
              signal?.removeEventListener('abort', onAbort);
              rej(toMcpError(error));
            },
          );
        });
      },
      notify(method, params) {
        peer.notify(method, params);
        return Promise.resolve();
      },
      onNotification(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      setProtocolVersion() {
        // stdio carries no version header.
      },
      async close() {
        peer.close();
        child.stdin?.end();
        if (!hasExited(child)) await waitForExit(child, options.closeGraceMs ?? 2000);
        // Also after the server left: what it started can outlive it.
        killTree(child);
        if (!hasExited(child)) await waitForExit(child, 2000);
      },
      stderrTail: () => stderr,
    };
    child.once('spawn', () => resolve(channel));
  });
}
