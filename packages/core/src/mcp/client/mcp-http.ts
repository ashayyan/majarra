import { StreamableHTTPClientTransport, type JSONRPCMessage, type TransportSendOptions } from '@modelcontextprotocol/client';
import { NotificationHub, type McpChannel } from './mcp-channel.js';
import { McpError } from './mcp-errors.js';

/**
 * The Streamable HTTP transport (MCP transports), carried by the MCP SDK's
 * StreamableHTTPClientTransport: every message is one POST to the server's endpoint; the answer is
 * either one JSON body or a text/event-stream that carries it, maybe after the server's own
 * requests and notifications. The server may hand out a session id on initialize, which every
 * later request carries, and the client ends it with DELETE.
 *
 * Every request goes through Majarra's own fetch guard, so the SDK never decides these: the
 * Authorization value is asked for on each request and never stored; a redirect is never followed
 * (it could carry that header to another host); an answer is read only up to its size cap; and the
 * client keeps no standing GET stream open, as before: a server's messages come in its answers.
 */

export interface McpHttpOptions {
  /** The server's MCP endpoint. https, or http only to this machine. */
  readonly url: string;
  /**
   * The Authorization header value for each request ("Bearer …"), or null for none. Asked again
   * on every request, so a refreshed token is used at once; the client never stores it.
   */
  readonly authorization?: () => Promise<string | null> | string | null;
  /** Default globalThis.fetch. */
  readonly fetch?: typeof fetch;
  /** Largest answer the client reads, in bytes (default MCP_HTTP_MAX_BYTES). */
  readonly maxBytes?: number;
}

export const MCP_HTTP_MAX_BYTES = 8 * 1024 * 1024;

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

/** The endpoint as a URL, or BAD_URL: no credentials in it, https, or http to this machine only. */
export function checkMcpUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new McpError('BAD_URL', 'Not a web address');
  }
  if (url.username !== '' || url.password !== '') throw new McpError('BAD_URL', 'The address carries a user name or password');
  if (url.protocol === 'https:') return url;
  if (url.protocol === 'http:' && LOOPBACK.has(url.hostname)) return url;
  throw new McpError('BAD_URL', 'Only https addresses, or http on this machine, are allowed');
}

/** The resource_metadata URL in a WWW-Authenticate: Bearer challenge (RFC 9728 section 5.1). */
export function resourceMetadataFrom(header: string | null): string | undefined {
  if (!header) return undefined;
  const match = /resource_metadata\s*=\s*"([^"]+)"/i.exec(header) ?? /resource_metadata\s*=\s*([^\s,]+)/i.exec(header);
  return match?.[1];
}

/** The session ids the client keeps: visible ASCII only (the spec's rule). */
const SESSION_ID = /^[\x21-\x7e]{1,512}$/;

/** A channel to a Streamable HTTP endpoint. Nothing is sent until the first request. */
export function openHttpChannel(options: McpHttpOptions): McpHttpChannel {
  return new McpHttpChannel(options);
}

interface InFlight {
  ids: readonly (string | number)[];
  cancelled: Set<string | number>;
  controller: AbortController;
}

/** The MCP SDK's Streamable HTTP transport behind Majarra's fetch guard. */
export class McpHttpChannel implements McpChannel {
  onclose?: (() => void) | undefined;
  onerror?: ((error: Error) => void) | undefined;
  onmessage?: ((message: JSONRPCMessage) => void) | undefined;
  readonly hasPerRequestStream = true;

  readonly #url: URL;
  readonly #options: McpHttpOptions;
  readonly #fetch: typeof fetch;
  readonly #maxBytes: number;
  readonly #inner: StreamableHTTPClientTransport;
  readonly #hub = new NotificationHub();
  /** Event-stream answers still being read, by the request they answer: let go once answered. */
  readonly #streams = new Map<string | number, () => void>();
  /** POSTs whose answer has not started yet, by the requests they carry: stopped calls abort them. */
  readonly #inflight = new Map<string | number, InFlight>();
  #closed = false;
  #closing: Promise<void> | null = null;
  #fault: McpError | undefined;

  constructor(options: McpHttpOptions) {
    this.#url = checkMcpUrl(options.url);
    this.#options = options;
    this.#fetch = options.fetch ?? globalThis.fetch.bind(globalThis);
    this.#maxBytes = options.maxBytes ?? MCP_HTTP_MAX_BYTES;
    this.#inner = new StreamableHTTPClientTransport(this.#url, {
      fetch: (_input, init) => this.#guardedFetch(init),
      // A stream that ends without its answer is not dialled again with GET: the call fails instead.
      reconnectionOptions: { initialReconnectionDelay: 1000, maxReconnectionDelay: 1000, reconnectionDelayGrowFactor: 1, maxRetries: 0 },
    });
    this.#inner.onmessage = (message) => {
      this.#hub.hear(message);
      this.onmessage?.(message);
      // The answer is in: stop reading its stream, even if the server keeps it open.
      if ('id' in message && !('method' in message) && message.id !== undefined) this.#release(message.id);
    };
    this.#inner.onerror = (error) => this.onerror?.(error);
    this.#inner.onclose = () => this.#end();
  }

  get closed(): boolean {
    return this.#closed;
  }

  get fault(): McpError | undefined {
    return this.#fault;
  }

  get sessionId(): string | undefined {
    return this.#inner.sessionId;
  }

  onNotification(listener: (method: string, params: unknown) => void): () => void {
    return this.#hub.add(listener);
  }

  setProtocolVersion(version: string): void {
    this.#inner.setProtocolVersion(version);
  }

  start(): Promise<void> {
    return this.#inner.start();
  }

  send(message: JSONRPCMessage, options?: TransportSendOptions): Promise<void> {
    if (this.#closed) return Promise.reject(new McpError('CLOSED', 'The connection is closed'));
    // A call that timed out or was stopped: its stream is not needed any more.
    if ('method' in message && message.method === 'notifications/cancelled' && !('id' in message)) {
      const params = message.params as { requestId?: unknown } | undefined;
      if (typeof params?.requestId === 'string' || typeof params?.requestId === 'number') this.#cancel(params.requestId);
    }
    return this.#inner.send(message, options as Parameters<StreamableHTTPClientTransport['send']>[1]);
  }

  close(): Promise<void> {
    this.#closing ??= this.#shutDown();
    return this.#closing;
  }

  async #shutDown(): Promise<void> {
    if (this.#closed) return;
    // End the session on the server; a server that does not allow it answers 405, which is fine.
    await this.#inner.terminateSession().catch(() => undefined);
    await this.#inner.close();
    this.#end();
  }

  #end(): void {
    if (this.#closed) return;
    this.#closed = true;
    for (const id of [...this.#streams.keys()]) this.#release(id);
    this.onclose?.();
  }

  /** A call was stopped: abort its POST if no answer has started, else let go of its stream. */
  #cancel(id: string | number): void {
    const post = this.#inflight.get(id);
    if (!post) {
      this.#release(id);
      return;
    }
    post.cancelled.add(id);
    if (post.ids.every((i) => post.cancelled.has(i))) post.controller.abort();
  }

  #release(id: string | number): void {
    const stop = this.#streams.get(id);
    if (!stop) return;
    this.#streams.delete(id);
    stop();
  }

  /** The ids of the requests in a POST body (one message or a batch). */
  static #requestIds(body: unknown): (string | number)[] {
    if (typeof body !== 'string') return [];
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      return [];
    }
    const ids: (string | number)[] = [];
    for (const m of Array.isArray(parsed) ? parsed : [parsed]) {
      if (typeof m !== 'object' || m === null || !('method' in m) || !('id' in m)) continue;
      const id = (m as { id: unknown }).id;
      if (typeof id === 'string' || typeof id === 'number') ids.push(id);
    }
    return ids;
  }

  /** Every request the SDK makes, checked: see the file comment. */
  async #guardedFetch(init: RequestInit | undefined): Promise<Response> {
    const method = (init?.method ?? 'GET').toUpperCase();
    if (method === 'GET') return new Response(null, { status: 405, statusText: 'Method Not Allowed' });
    const headers = new Headers(init?.headers);
    headers.delete('authorization');
    const auth = await this.#options.authorization?.();
    if (auth) headers.set('authorization', auth);
    const hadSession = headers.has('mcp-session-id');
    // The DELETE that ends a session gets its own short deadline: the server may be gone.
    const deadline = method === 'DELETE' ? AbortSignal.timeout(5000) : undefined;
    const requestIds = method === 'POST' ? McpHttpChannel.#requestIds(init?.body) : [];
    const post: InFlight | undefined = requestIds.length > 0 ? { ids: requestIds, cancelled: new Set(), controller: new AbortController() } : undefined;
    const signals = [deadline, init?.signal ?? undefined, post?.controller.signal].filter((s): s is AbortSignal => s !== undefined);
    const signal = signals.length > 1 ? AbortSignal.any(signals) : (signals[0] ?? null);
    for (const id of requestIds) if (post) this.#inflight.set(id, post);
    let response: Response;
    try {
      response = await this.#fetch(this.#url, { ...init, method, headers, signal, redirect: 'error' });
    } catch (error) {
      if (init?.signal?.aborted) throw error;
      if (post?.controller.signal.aborted) throw new DOMException('The call was stopped', 'AbortError');
      throw new McpError('CLOSED', 'The server could not be reached');
    } finally {
      for (const id of requestIds) if (this.#inflight.get(id) === post) this.#inflight.delete(id);
    }
    if (post?.controller.signal.aborted) {
      // Stopped while the answer was starting: nobody waits for it.
      await response.body?.cancel().catch(() => undefined);
      return new Response(null, { status: response.status, statusText: response.statusText });
    }
    if (method === 'DELETE') {
      // Only the status matters: the body is never read, so a server cannot make it large.
      await response.body?.cancel().catch(() => undefined);
      return new Response(null, { status: response.status, statusText: response.statusText });
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw this.#statusError(response, hadSession);
    }
    return this.#capped(response, requestIds);
  }

  #statusError(response: Response, hadSession: boolean): McpError {
    const status = response.status;
    if (status === 401) {
      const resourceMetadata = resourceMetadataFrom(response.headers.get('www-authenticate'));
      return new McpError('AUTH_REQUIRED', 'The server wants a sign-in', { status, ...(resourceMetadata && { resourceMetadata }) });
    }
    if (status === 403) return new McpError('FORBIDDEN', 'The server refused this', { status });
    if (status === 404 && hadSession) return new McpError('SESSION_EXPIRED', 'The server ended the session', { status });
    return new McpError('HTTP', `The server answered HTTP ${status}`, { status });
  }

  /**
   * The same answer, read only up to the size cap. A JSON answer past it fails its own call; an
   * event stream past it closes the channel, since the stream could hold any call's answer.
   */
  async #capped(response: Response, requestIds: readonly (string | number)[]): Promise<Response> {
    const headers = new Headers(response.headers);
    const session = headers.get('mcp-session-id');
    if (session !== null && !SESSION_ID.test(session)) headers.delete('mcp-session-id');
    // A POST that carries no request (a notification, an answer to the server) wants no body back.
    if (!response.body || requestIds.length === 0) {
      await response.body?.cancel().catch(() => undefined);
      return new Response(null, { status: response.status, statusText: response.statusText, headers });
    }
    const stream = (headers.get('content-type') ?? '').toLowerCase().startsWith('text/event-stream');
    const max = this.#maxBytes;
    let size = 0;
    let unregister = (): void => undefined;
    const body = response.body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        start: (controller) => {
          if (!stream) return;
          // Ends the stream cleanly and lets the server's connection go.
          const stop = () => {
            try {
              controller.terminate();
            } catch {
              // Already ended.
            }
          };
          for (const id of requestIds) this.#streams.set(id, stop);
          unregister = () => {
            for (const id of requestIds) if (this.#streams.get(id) === stop) this.#streams.delete(id);
          };
        },
        // The stream ended or failed: nothing left to let go of.
        flush: () => unregister(),
        cancel: () => unregister(),
        transform: (chunk, controller) => {
          size += chunk.byteLength;
          if (size <= max) {
            controller.enqueue(chunk);
            return;
          }
          const error = new McpError('TOO_LARGE', 'The answer is too large');
          unregister();
          controller.error(error);
          if (stream) {
            this.#fault = error;
            void this.close();
          }
        },
      }),
    );
    return new Response(body, { status: response.status, statusText: response.statusText, headers });
  }
}
