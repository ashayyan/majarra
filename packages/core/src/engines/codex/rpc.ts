import type { Readable, Writable } from 'node:stream';
import { JsonRpcClosedError, JsonRpcError, LineSplitter } from '../acp/json-rpc.js';
import type { RequestId } from './protocol.js';

/**
 * The `codex app-server` stdio transport: JSON-RPC 2.0 framing without the `"jsonrpc"` field, one
 * JSON object per line (codex-rs/app-server-protocol/src/rpc.rs). The line reader and the error
 * classes are the ACP transport's (acp/json-rpc.ts); only the envelope differs.
 */

/**
 * What the Codex engine reports. Kinds and numbers only: a line can carry file contents, account
 * details or the user's own text, so neither a line nor a server message ever reaches a log.
 */
export interface CodexLogEntry {
  readonly kind:
    | 'malformed_line'
    | 'line_too_long'
    | 'unknown_response'
    | 'unhandled_method'
    | 'handler_failed'
    | 'codex_exit'
    | 'spawn_failed'
    | 'handshake_failed'
    | 'thread_resume_failed'
    | 'cancel_kill'
    | 'goal_refused';
  readonly method?: string;
  readonly code?: number | null;
}

export const RPC_METHOD_NOT_FOUND = -32601;
const RPC_INTERNAL_ERROR = -32603;
const MAX_LOGGED_METHOD = 64;

export interface CodexRpcOptions {
  readonly input: Readable;
  readonly output: Writable;
  /** Answer a server request: return (or resolve) the result, or throw a JsonRpcError. */
  onRequest(method: string, params: unknown): unknown;
  onNotification(method: string, params: unknown): void;
  log?(entry: CodexLogEntry): void;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isId = (v: unknown): v is RequestId => typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v));

/** Both directions of one app-server connection; writes wait for `drain` and go out in order. */
export class CodexRpc {
  readonly #options: CodexRpcOptions;
  readonly #pending = new Map<RequestId, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  readonly #queue: string[] = [];
  #nextId = 1;
  #closed = false;
  #waitingDrain = false;

  constructor(options: CodexRpcOptions) {
    this.#options = options;
    const splitter = new LineSplitter(
      (line) => this.#onLine(line),
      () => this.#log({ kind: 'line_too_long' }),
    );
    options.input.on('data', (chunk: Buffer | string) => splitter.push(chunk));
    options.input.on('end', () => splitter.end());
    options.input.on('error', () => undefined);
    options.output.on('error', () => this.close());
  }

  get closed(): boolean {
    return this.#closed;
  }

  request(method: string, params: unknown): Promise<unknown> {
    if (this.#closed) return Promise.reject(new JsonRpcClosedError());
    const id = this.#nextId++;
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject });
      this.#send({ id, method, params });
    });
  }

  notify(method: string, params?: unknown): void {
    if (this.#closed) return;
    this.#send(params === undefined ? { method } : { method, params });
  }

  /** Every unanswered request fails; nothing more is sent. */
  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#queue.length = 0;
    const pending = [...this.#pending.values()];
    this.#pending.clear();
    for (const p of pending) p.reject(new JsonRpcClosedError());
  }

  #log(entry: CodexLogEntry): void {
    this.#options.log?.(entry);
  }

  #send(message: unknown): void {
    this.#queue.push(`${JSON.stringify(message)}\n`);
    this.#flush();
  }

  #flush(): void {
    const { output } = this.#options;
    while (!this.#closed && !this.#waitingDrain && this.#queue.length > 0) {
      if (!output.writable) {
        this.#queue.length = 0;
        return;
      }
      const line = this.#queue.shift() as string;
      if (!output.write(line)) {
        this.#waitingDrain = true;
        output.once('drain', () => {
          this.#waitingDrain = false;
          this.#flush();
        });
      }
    }
  }

  #onLine(line: string): void {
    if (line.trim().length === 0) return;
    let msg: unknown;
    try {
      msg = JSON.parse(line);
    } catch {
      this.#log({ kind: 'malformed_line' });
      return;
    }
    if (!isObject(msg)) {
      this.#log({ kind: 'malformed_line' });
      return;
    }
    const method = msg['method'];
    const id = msg['id'];
    if (typeof method === 'string') {
      if (id === undefined) {
        this.#options.onNotification(method, msg['params']);
        return;
      }
      if (!isId(id)) {
        this.#log({ kind: 'malformed_line', method: method.slice(0, MAX_LOGGED_METHOD) });
        return;
      }
      void this.#answer(id, method, msg['params']);
      return;
    }
    if (isId(id) && ('result' in msg || 'error' in msg)) {
      const pending = this.#pending.get(id);
      if (!pending) {
        this.#log({ kind: 'unknown_response' });
        return;
      }
      this.#pending.delete(id);
      const error = msg['error'];
      if (error !== undefined && error !== null) {
        const code = isObject(error) && typeof error['code'] === 'number' ? error['code'] : RPC_INTERNAL_ERROR;
        const message = isObject(error) && typeof error['message'] === 'string' ? error['message'] : 'Error';
        pending.reject(new JsonRpcError(code, message, isObject(error) ? error['data'] : undefined));
      } else {
        pending.resolve(msg['result']);
      }
      return;
    }
    this.#log({ kind: 'malformed_line' });
  }

  async #answer(id: RequestId, method: string, params: unknown): Promise<void> {
    try {
      const result = await this.#options.onRequest(method, params);
      if (!this.#closed) this.#send({ id, result: result ?? null });
    } catch (error) {
      if (this.#closed) return;
      if (error instanceof JsonRpcError) {
        this.#send({ id, error: { code: error.code, message: error.message } });
        return;
      }
      this.#log({ kind: 'handler_failed', method: method.slice(0, MAX_LOGGED_METHOD) });
      this.#send({ id, error: { code: RPC_INTERNAL_ERROR, message: 'Internal error' } });
    }
  }
}
