import { McpError } from './mcp-errors.js';

/**
 * One connection to an MCP server, whatever carries it (P6-B1): a child process over stdio or a
 * Streamable HTTP endpoint. The client speaks MCP on top; a channel only moves JSON-RPC.
 */
export interface McpChannel {
  /** Send a request and wait for its answer's `result`; a JSON-RPC error rejects with McpError RPC. */
  request(method: string, params: unknown, signal?: AbortSignal): Promise<unknown>;
  notify(method: string, params: unknown): Promise<void>;
  /** Server-to-client notifications (tools/list_changed and the like). */
  onNotification(listener: (method: string, params: unknown) => void): () => void;
  /** After initialize: the version every later HTTP request names (MCP-Protocol-Version). */
  setProtocolVersion(version: string): void;
  close(): Promise<void>;
  readonly closed: boolean;
}

/** Reject when `signal` aborts or `ms` passes, whichever comes first; settle with `work` otherwise. */
export function withDeadline<T>(work: (signal: AbortSignal) => Promise<T>, ms: number, outer?: AbortSignal): Promise<T> {
  const controller = new AbortController();
  if (outer?.aborted) return Promise.reject(new McpError('ABORTED', 'The call was stopped'));
  return new Promise<T>((resolve, reject) => {
    const finish = (fn: () => void) => {
      clearTimeout(timer);
      outer?.removeEventListener('abort', onAbort);
      fn();
    };
    const timer = setTimeout(() => {
      controller.abort();
      finish(() => reject(new McpError('TIMEOUT', `No answer within ${ms} ms`)));
    }, ms);
    const onAbort = () => {
      controller.abort();
      finish(() => reject(new McpError('ABORTED', 'The call was stopped')));
    };
    outer?.addEventListener('abort', onAbort, { once: true });
    work(controller.signal).then(
      (value) => finish(() => resolve(value)),
      (error: unknown) => finish(() => reject(error)),
    );
  });
}
