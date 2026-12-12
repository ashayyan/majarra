import type { JSONRPCMessage, Transport } from '@modelcontextprotocol/client';
import { McpError } from './mcp-errors.js';

/**
 * One connection to an MCP server, whatever carries it (P6-B1): a child process over stdio or a
 * Streamable HTTP endpoint. It is an MCP SDK transport, so the SDK's Client speaks MCP on top;
 * Majarra adds a few things every channel keeps for itself: whether it is closed, a way to hear
 * the server's notifications, and the fault that closed it, if one did.
 */
export interface McpChannel extends Transport {
  readonly closed: boolean;
  /** Server-to-client notifications (tools/list_changed and the like). Untrusted data. */
  onNotification(listener: (method: string, params: unknown) => void): () => void;
  /** Why the channel closed itself (an answer past its size cap, for example), when it did. */
  readonly fault?: McpError | undefined;
}

/** Notification listeners for a channel: each server notification goes to every one of them. */
export class NotificationHub {
  readonly #listeners = new Set<(method: string, params: unknown) => void>();

  add(listener: (method: string, params: unknown) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Pass a message on when it is a notification; a listener that throws stops nobody else. */
  hear(message: JSONRPCMessage): void {
    if (!('method' in message) || 'id' in message) return;
    for (const listener of this.#listeners) {
      try {
        listener(message.method, message.params);
      } catch {
        // A listener's own bug is not the server's.
      }
    }
  }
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
