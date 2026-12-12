import { spawn, type ChildProcess } from 'node:child_process';
import { ReadBuffer, serializeMessage, type JSONRPCMessage } from '@modelcontextprotocol/client';
import { hasExited, killTree, waitForExit } from '../../engines/process-tree.js';
import { NotificationHub, type McpChannel } from './mcp-channel.js';
import { McpError } from './mcp-errors.js';

/**
 * The stdio transport (MCP transports): the client starts the server as a child process and they
 * trade newline-delimited JSON-RPC on stdin and stdout. stderr is the server's log; the client
 * keeps its tail for a person to read, never for a log line.
 *
 * The framing is the MCP SDK's (ReadBuffer, serializeMessage); starting and stopping the process
 * stays Majarra's own, because the SDK's StdioClientTransport passes its own default environment
 * and does not end the process tree: here a server gets only MCP_BASE_ENV and its own variables,
 * runs with no shell, and close() ends everything it started.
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
  /** Largest single message the client reads from the server, in bytes (default MCP_STDIO_MAX_BYTES). */
  readonly maxBytes?: number;
}

export const MCP_STDIO_MAX_BYTES = 8 * 1024 * 1024;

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
export function openStdioChannel(options: McpStdioOptions): Promise<McpStdioChannel> {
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
  const channel = new McpStdioChannel(child, options);
  return new Promise((resolve, reject) => {
    child.once('error', () => {
      void channel.close();
      reject(new McpError('SPAWN_FAILED', 'The server could not be started'));
    });
    child.once('spawn', () => resolve(channel));
  });
}

/** An MCP SDK transport over a child process's stdin and stdout. */
export class McpStdioChannel implements McpChannel {
  onclose?: (() => void) | undefined;
  onerror?: ((error: Error) => void) | undefined;
  onmessage?: ((message: JSONRPCMessage) => void) | undefined;

  readonly #child: ChildProcess;
  readonly #options: McpStdioOptions;
  readonly #buffer: ReadBuffer;
  readonly #hub = new NotificationHub();
  /** Messages that came before start(): handed over once the client listens. */
  #early: JSONRPCMessage[] | null = [];
  #stderr = '';
  #closed = false;
  #closing: Promise<void> | null = null;
  #fault: McpError | undefined;

  constructor(child: ChildProcess, options: McpStdioOptions) {
    this.#child = child;
    this.#options = options;
    this.#buffer = new ReadBuffer({ maxBufferSize: options.maxBytes ?? MCP_STDIO_MAX_BYTES });
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk: string) => {
      this.#stderr = (this.#stderr + chunk).slice(-STDERR_TAIL);
    });
    child.stdout?.on('data', (chunk: Buffer) => this.#read(chunk));
    // A broken pipe on a server that left is not a crash of the app.
    child.stdin?.on('error', () => undefined);
    child.once('exit', () => this.#end());
  }

  get closed(): boolean {
    return this.#closed;
  }

  get fault(): McpError | undefined {
    return this.#fault;
  }

  stderrTail(): string {
    return this.#stderr;
  }

  onNotification(listener: (method: string, params: unknown) => void): () => void {
    return this.#hub.add(listener);
  }

  start(): Promise<void> {
    const early = this.#early ?? [];
    this.#early = null;
    for (const message of early) this.#deliver(message);
    return Promise.resolve();
  }

  send(message: JSONRPCMessage): Promise<void> {
    const stdin = this.#child.stdin;
    if (this.#closed || !stdin || stdin.destroyed || stdin.writableEnded) return Promise.reject(new McpError('CLOSED', 'The server stopped'));
    return new Promise((resolve, reject) => {
      stdin.write(serializeMessage(message), (error) => (error ? reject(new McpError('CLOSED', 'The server stopped')) : resolve()));
    });
  }

  close(): Promise<void> {
    this.#closing ??= this.#shutDown();
    return this.#closing;
  }

  async #shutDown(): Promise<void> {
    this.#end();
    const child = this.#child;
    child.stdin?.end();
    if (!hasExited(child)) await waitForExit(child, this.#options.closeGraceMs ?? 2000);
    // Also after the server left: what it started can outlive it.
    killTree(child);
    if (!hasExited(child)) await waitForExit(child, 2000);
  }

  #read(chunk: Buffer): void {
    if (this.#closed) return;
    try {
      this.#buffer.append(chunk);
    } catch {
      // One message past the cap: the server is broken or hostile; stop listening to it.
      this.#fault = new McpError('TOO_LARGE', 'The answer is too large');
      void this.close();
      return;
    }
    for (;;) {
      let message: JSONRPCMessage | null;
      try {
        message = this.#buffer.readMessage();
      } catch {
        // A line that is JSON but not JSON-RPC: left out, as a line that is not JSON is.
        this.onerror?.(new McpError('PROTOCOL', 'The server sent something that is not JSON-RPC'));
        continue;
      }
      if (message === null) return;
      if (this.#early) this.#early.push(message);
      else this.#deliver(message);
    }
  }

  #deliver(message: JSONRPCMessage): void {
    this.#hub.hear(message);
    this.onmessage?.(message);
  }

  #end(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#buffer.clear();
    this.onclose?.();
  }
}
