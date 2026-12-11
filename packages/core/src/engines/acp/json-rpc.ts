import { StringDecoder } from 'node:string_decoder';
import type { Readable, Writable } from 'node:stream';

/**
 * JSON-RPC 2.0 over newline-delimited JSON, the ACP stdio transport (P3-B8). One message per line,
 * UTF-8, no embedded newlines (agentclientprotocol.com, transports).
 */

/** A longer line (in UTF-16 units) is dropped and logged instead of growing the buffer without bound. */
export const MAX_LINE_CHARS = 8 * 1024 * 1024;

/**
 * What the transport reports. Kinds and numbers only: a line's text can carry file contents or
 * account details, so it never reaches a log.
 */
export interface AcpLogEntry {
  readonly event:
    | 'malformed_line'
    | 'line_too_long'
    | 'unknown_response'
    | 'unhandled_method'
    | 'handler_failed'
    | 'agent_exit'
    | 'spawn_failed'
    | 'protocol_mismatch'
    | 'session_load_failed'
    | 'permission_no_allow_once';
  readonly method?: string;
  readonly code?: number | null;
}

/** Splits a byte stream into lines; a partial multi-byte character waits for its next chunk. */
export class LineSplitter {
  readonly #decoder = new StringDecoder('utf8');
  readonly #onLine: (line: string) => void;
  readonly #onOverflow: () => void;
  readonly #maxChars: number;
  #parts: string[] = [];
  #size = 0;
  /** Inside an over-long line: drop everything up to its newline. */
  #skipping = false;

  constructor(onLine: (line: string) => void, onOverflow: () => void, maxChars = MAX_LINE_CHARS) {
    this.#onLine = onLine;
    this.#onOverflow = onOverflow;
    this.#maxChars = maxChars;
  }

  push(chunk: Buffer | string): void {
    let text = typeof chunk === 'string' ? chunk : this.#decoder.write(chunk);
    for (;;) {
      const nl = text.indexOf('\n');
      if (nl < 0) break;
      const head = text.slice(0, nl);
      text = text.slice(nl + 1);
      if (this.#skipping) {
        this.#skipping = false;
        continue;
      }
      if (this.#size + head.length > this.#maxChars) {
        this.#reset();
        this.#onOverflow();
        continue;
      }
      this.#parts.push(head);
      const line = this.#parts.join('');
      this.#reset();
      this.#onLine(line.endsWith('\r') ? line.slice(0, -1) : line);
    }
    if (this.#skipping || text.length === 0) return;
    if (this.#size + text.length > this.#maxChars) {
      this.#reset();
      this.#skipping = true;
      this.#onOverflow();
      return;
    }
    this.#parts.push(text);
    this.#size += text.length;
  }

  /** End of stream: a last line without a newline still counts. */
  end(): void {
    const rest = this.#decoder.end();
    if (rest) this.push(rest);
    if (!this.#skipping && this.#parts.length > 0) {
      const line = this.#parts.join('');
      this.#reset();
      this.#onLine(line.endsWith('\r') ? line.slice(0, -1) : line);
    }
    this.#skipping = false;
  }

  #reset(): void {
    this.#parts = [];
    this.#size = 0;
  }
}

/** An error answer to a JSON-RPC request (either side). */
export class JsonRpcError extends Error {
  override readonly name = 'JsonRpcError';
  constructor(
    readonly code: number,
    message: string,
    readonly data?: unknown,
  ) {
    super(message);
  }
}

/** The connection ended (process exit, kill) before the request was answered. */
export class JsonRpcClosedError extends Error {
  override readonly name = 'JsonRpcClosedError';
  constructor() {
    super('The connection closed');
  }
}

export const JSON_RPC_METHOD_NOT_FOUND = -32601;
export const JSON_RPC_INTERNAL_ERROR = -32603;

type RequestId = string | number;

export interface JsonRpcPeerOptions {
  readonly input: Readable;
  readonly output: Writable;
  /** Answer a request from the other side: return the result, or throw a JsonRpcError. */
  onRequest(method: string, params: unknown, id: RequestId): unknown;
  onNotification(method: string, params: unknown): void;
  log?(entry: AcpLogEntry): void;
  /** Default MAX_LINE_CHARS. */
  readonly maxLineChars?: number;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isId = (v: unknown): v is RequestId => typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v));

/**
 * Both directions of one JSON-RPC connection. Writes go out one at a time: once the output asks
 * for a drain, later messages wait in order instead of piling into the pipe's buffer.
 */
export class JsonRpcPeer {
  readonly #options: JsonRpcPeerOptions;
  readonly #pending = new Map<RequestId, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  readonly #queue: string[] = [];
  #nextId = 1;
  #closed = false;
  #waitingDrain = false;

  constructor(options: JsonRpcPeerOptions) {
    this.#options = options;
    const splitter = new LineSplitter(
      (line) => this.#onLine(line),
      () => this.#log({ event: 'line_too_long' }),
      options.maxLineChars,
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
      this.#send({ jsonrpc: '2.0', id, method, params });
    });
  }

  notify(method: string, params: unknown): void {
    if (this.#closed) return;
    this.#send({ jsonrpc: '2.0', method, params });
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

  #log(entry: AcpLogEntry): void {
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
      this.#log({ event: 'malformed_line' });
      return;
    }
    if (!isObject(msg) || msg['jsonrpc'] !== '2.0') {
      this.#log({ event: 'malformed_line' });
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
        this.#log({ event: 'malformed_line', method });
        return;
      }
      void this.#answer(id, method, msg['params']);
      return;
    }
    if (isId(id) && ('result' in msg || 'error' in msg)) {
      const pending = this.#pending.get(id);
      if (!pending) {
        this.#log({ event: 'unknown_response' });
        return;
      }
      this.#pending.delete(id);
      const error = msg['error'];
      if (error !== undefined) {
        const code = isObject(error) && typeof error['code'] === 'number' ? error['code'] : JSON_RPC_INTERNAL_ERROR;
        const message = isObject(error) && typeof error['message'] === 'string' ? error['message'] : 'Error';
        pending.reject(new JsonRpcError(code, message, isObject(error) ? error['data'] : undefined));
      } else {
        pending.resolve(msg['result']);
      }
      return;
    }
    this.#log({ event: 'malformed_line' });
  }

  async #answer(id: RequestId, method: string, params: unknown): Promise<void> {
    try {
      const result = await this.#options.onRequest(method, params, id);
      this.#send({ jsonrpc: '2.0', id, result: result ?? null });
    } catch (error) {
      if (error instanceof JsonRpcError) {
        this.#send({ jsonrpc: '2.0', id, error: { code: error.code, message: error.message } });
        return;
      }
      this.#log({ event: 'handler_failed', method });
      this.#send({ jsonrpc: '2.0', id, error: { code: JSON_RPC_INTERNAL_ERROR, message: 'Internal error' } });
    }
  }
}
