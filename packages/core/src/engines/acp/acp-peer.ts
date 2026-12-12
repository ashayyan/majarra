import { Readable, Writable } from 'node:stream';
import { client, ndJsonStream, RequestError, type ClientConnection } from '@agentclientprotocol/sdk';
import { JSON_RPC_INTERNAL_ERROR, JsonRpcClosedError, JsonRpcError, type AcpLogEntry } from './json-rpc.js';

/**
 * The ACP connection to one agent process, on the official ACP TypeScript SDK
 * (@agentclientprotocol/sdk, Apache-2.0). The SDK owns framing, request ids, line limits and
 * write order; this class keeps the small surface the engine was built on (request, notify,
 * close) and our error types, so the engine's own rules (approvals, fs checks, cancel) stay as
 * they were.
 *
 * Every incoming request and notification goes to the raw `*` handlers, so the engine still
 * reads params leniently (an agent that sends an extra or odd field is not refused).
 */
export interface AcpPeerOptions {
  readonly input: Readable;
  readonly output: Writable;
  /** Answer a request from the agent: return the result, or throw a JsonRpcError. */
  onRequest(method: string, params: unknown): unknown;
  onNotification(method: string, params: unknown): void;
  /** The connection ended (agent output closed, or close() was called). Called once. */
  onClose?(): void;
  log?(entry: AcpLogEntry): void;
  /**
   * Longest message accepted, in bytes. Default the SDK's 32 MiB. A longer message ends the
   * connection (the SDK does not skip it), so the turn fails as a crash and the agent restarts.
   */
  readonly maxMessageBytes?: number;
}

const shortMethod = (method: string): string => method.slice(0, 64);

export class AcpPeer {
  readonly #options: AcpPeerOptions;
  readonly #connection: ClientConnection;
  #closed = false;

  constructor(options: AcpPeerOptions) {
    this.#options = options;
    const app = client({ name: 'majarra' })
      .onRequest('*', async (cx) => {
        try {
          return (await options.onRequest(cx.method, cx.params)) ?? null;
        } catch (error) {
          if (error instanceof JsonRpcError) throw new RequestError(error.code, error.message);
          this.#log({ event: 'handler_failed', method: shortMethod(cx.method) });
          throw new RequestError(JSON_RPC_INTERNAL_ERROR, 'Internal error');
        }
      })
      .onNotification('*', (cx) => {
        options.onNotification(cx.method, cx.params);
      });
    options.input.on('error', () => undefined);
    options.output.on('error', () => this.close());
    const stream = ndJsonStream(
      Writable.toWeb(options.output) as WritableStream<Uint8Array>,
      Readable.toWeb(options.input) as ReadableStream<Uint8Array>,
      options.maxMessageBytes === undefined ? {} : { maxMessageBytes: options.maxMessageBytes },
    );
    this.#connection = app.connect(stream);
    void this.#connection.closed.then(
      () => this.close(),
      () => this.close(),
    );
  }

  get closed(): boolean {
    return this.#closed;
  }

  request(method: string, params: unknown): Promise<unknown> {
    if (this.#closed) return Promise.reject(new JsonRpcClosedError());
    return this.#connection.agent.request(method, params).then(
      (result) => result,
      (error: unknown) => {
        if (error instanceof RequestError && !this.#closed) throw new JsonRpcError(error.code, error.message, error.data);
        // The connection is gone: mark it closed first, so the engine forgets the process before
        // the turn that sent this request ends.
        this.close();
        throw new JsonRpcClosedError();
      },
    );
  }

  notify(method: string, params: unknown): void {
    if (this.#closed) return;
    this.#connection.agent.notify(method, params).catch(() => undefined);
  }

  /** Every unanswered request fails; nothing more is sent. */
  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#connection.close(new JsonRpcClosedError());
    this.#options.onClose?.();
  }

  #log(entry: AcpLogEntry): void {
    this.#options.log?.(entry);
  }
}
