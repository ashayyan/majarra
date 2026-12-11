import type { McpChannel } from './mcp-channel.js';
import { McpError } from './mcp-errors.js';

/**
 * The Streamable HTTP transport (MCP 2025-06-18, transports): every message is one POST to the
 * server's endpoint; the answer is either one JSON body or a text/event-stream that carries it,
 * maybe after the server's own requests and notifications. The server may hand out a session id
 * on initialize, which every later request carries, and the client ends it with DELETE.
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

/** One parsed event of a text/event-stream (the WHATWG rules: data lines joined with \n). */
export interface SseEvent {
  readonly event: string;
  readonly data: string;
  readonly id?: string;
}

/** Splits a text/event-stream into events as chunks arrive. */
export class SseParser {
  #buffer = '';
  #data: string[] = [];
  #event = '';
  #id: string | undefined;
  readonly #onEvent: (event: SseEvent) => void;

  constructor(onEvent: (event: SseEvent) => void) {
    this.#onEvent = onEvent;
  }

  push(text: string): void {
    this.#buffer += text;
    for (;;) {
      const match = /\r\n|\r|\n/.exec(this.#buffer);
      if (!match) return;
      // A lone \r at the end may be the first half of \r\n: wait for the next chunk.
      if (match[0] === '\r' && match.index === this.#buffer.length - 1) return;
      const line = this.#buffer.slice(0, match.index);
      this.#buffer = this.#buffer.slice(match.index + match[0].length);
      this.#line(line);
    }
  }

  end(): void {
    if (this.#buffer.length > 0) this.#line(this.#buffer);
    this.#buffer = '';
    this.#line('');
  }

  #line(line: string): void {
    if (line === '') {
      if (this.#data.length > 0) {
        this.#onEvent({ event: this.#event || 'message', data: this.#data.join('\n'), ...(this.#id !== undefined && { id: this.#id }) });
      }
      this.#data = [];
      this.#event = '';
      return;
    }
    if (line.startsWith(':')) return;
    const colon = line.indexOf(':');
    const field = colon < 0 ? line : line.slice(0, colon);
    let value = colon < 0 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'data') this.#data.push(value);
    else if (field === 'event') this.#event = value;
    else if (field === 'id' && !value.includes('\0')) this.#id = value;
  }
}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Read a body as text, refusing past `max` bytes. */
async function readCapped(response: Response, max: number, onText?: (text: string) => void): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      throw new McpError('TOO_LARGE', 'The answer is too large');
    }
    const chunk = decoder.decode(value, { stream: true });
    if (onText) onText(chunk);
    else text += chunk;
  }
  const rest = decoder.decode();
  if (onText) {
    if (rest) onText(rest);
  } else text += rest;
  return text;
}

/** A channel to a Streamable HTTP endpoint. Nothing is sent until the first request. */
export function openHttpChannel(options: McpHttpOptions): McpChannel {
  const url = checkMcpUrl(options.url);
  const doFetch = options.fetch ?? globalThis.fetch.bind(globalThis);
  const maxBytes = options.maxBytes ?? MCP_HTTP_MAX_BYTES;
  const listeners = new Set<(method: string, params: unknown) => void>();
  let sessionId: string | null = null;
  let protocolVersion: string | null = null;
  let nextId = 1;
  let closed = false;
  const live = new Set<AbortController>();

  async function headers(extra: Record<string, string> = {}): Promise<Record<string, string>> {
    const h: Record<string, string> = { ...extra };
    if (sessionId !== null) h['mcp-session-id'] = sessionId;
    if (protocolVersion !== null) h['mcp-protocol-version'] = protocolVersion;
    const auth = await options.authorization?.();
    if (auth) h['authorization'] = auth;
    return h;
  }

  function statusError(response: Response): McpError {
    const status = response.status;
    if (status === 401) {
      const resourceMetadata = resourceMetadataFrom(response.headers.get('www-authenticate'));
      return new McpError('AUTH_REQUIRED', 'The server wants a sign-in', { status, ...(resourceMetadata && { resourceMetadata }) });
    }
    if (status === 403) return new McpError('FORBIDDEN', 'The server refused this', { status });
    if (status === 404 && sessionId !== null) {
      sessionId = null;
      return new McpError('SESSION_EXPIRED', 'The server ended the session', { status });
    }
    return new McpError('HTTP', `The server answered HTTP ${status}`, { status });
  }

  /** POST one message. Returns the response once its status is checked. */
  async function post(message: Json, signal: AbortSignal): Promise<Response> {
    const response = await doFetch(url, {
      method: 'POST',
      headers: await headers({ 'content-type': 'application/json', accept: 'application/json, text/event-stream' }),
      body: JSON.stringify(message),
      // A redirect could carry the Authorization header to another host: never follow one.
      redirect: 'error',
      signal,
    }).catch((error: unknown) => {
      if (signal.aborted) throw new McpError('ABORTED', 'The call was stopped');
      throw error instanceof McpError ? error : new McpError('CLOSED', 'The server could not be reached');
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw statusError(response);
    }
    return response;
  }

  /** Answer a server request that came inside a stream. Only ping is answered; the rest are refused. */
  function answerServer(id: unknown, method: string): void {
    const reply = method === 'ping' ? { jsonrpc: '2.0', id, result: {} } : { jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } };
    // Its own deadline: the request whose stream carried it may already be answered and stopped.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30_000);
    void post(reply, controller.signal)
      .then((r) => r.body?.cancel())
      .catch(() => undefined)
      .finally(() => clearTimeout(timer));
  }

  /** A message from the server: the answer to `id` (returned), or something else (handled here). */
  function handle(msg: unknown, id: number): { done: true; value: unknown } | null {
    if (!isObject(msg) || msg['jsonrpc'] !== '2.0') throw new McpError('PROTOCOL', 'The server sent something that is not JSON-RPC');
    const method = msg['method'];
    if (typeof method === 'string') {
      if ('id' in msg) answerServer(msg['id'], method);
      else for (const listener of listeners) listener(method, msg['params']);
      return null;
    }
    if (msg['id'] !== id) return null;
    const error = msg['error'];
    if (error !== undefined) {
      const rpcCode = isObject(error) && typeof error['code'] === 'number' ? error['code'] : -32603;
      const detail = isObject(error) && typeof error['message'] === 'string' ? error['message'] : '';
      throw new McpError('RPC', 'The server answered with an error', { rpcCode, detail });
    }
    if (!('result' in msg)) throw new McpError('PROTOCOL', 'An answer with neither result nor error');
    return { done: true, value: msg['result'] };
  }

  function parse(text: string): unknown {
    try {
      return JSON.parse(text);
    } catch {
      throw new McpError('PROTOCOL', 'The server sent text that is not JSON');
    }
  }

  async function request(method: string, params: unknown, outer?: AbortSignal): Promise<unknown> {
    if (closed) throw new McpError('CLOSED', 'The connection is closed');
    if (outer?.aborted) throw new McpError('ABORTED', 'The call was stopped');
    const id = nextId++;
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    outer?.addEventListener('abort', onAbort, { once: true });
    live.add(controller);
    try {
      const response = await post({ jsonrpc: '2.0', id, method, params }, controller.signal);
      if (method === 'initialize') {
        const given = response.headers.get('mcp-session-id');
        // Visible ASCII only (the spec's rule); anything else is not a session id.
        if (given !== null && /^[\x21-\x7e]{1,512}$/.test(given)) sessionId = given;
      }
      const type = (response.headers.get('content-type') ?? '').toLowerCase();
      if (type.startsWith('text/event-stream')) {
        let answer: { done: true; value: unknown } | null = null;
        let failure: unknown = null;
        const parser = new SseParser((event) => {
          if (answer || failure || event.event !== 'message') return;
          try {
            answer = handle(parse(event.data), id);
          } catch (error) {
            failure = error;
          }
          // The answer is in: stop reading the stream.
          if (answer || failure) controller.abort();
        });
        try {
          await readCapped(response, maxBytes, (text) => parser.push(text));
          parser.end();
        } catch (error) {
          if (!answer && !failure) {
            if (outer?.aborted) throw new McpError('ABORTED', 'The call was stopped');
            throw error instanceof McpError ? error : new McpError('CLOSED', 'The stream ended early');
          }
        }
        if (failure) throw failure;
        if (answer) return (answer as { value: unknown }).value;
        throw new McpError('CLOSED', 'The stream ended without an answer');
      }
      if (type.startsWith('application/json')) {
        const body = parse(await readCapped(response, maxBytes));
        // A batch is allowed by older versions; take the one that answers this request.
        for (const msg of Array.isArray(body) ? body : [body]) {
          const done = handle(msg, id);
          if (done) return done.value;
        }
        throw new McpError('PROTOCOL', 'The answer did not answer this request');
      }
      await response.body?.cancel().catch(() => undefined);
      throw new McpError('PROTOCOL', 'The server answered with an unexpected content type');
    } catch (error) {
      if (outer?.aborted && !(error instanceof McpError && error.code !== 'ABORTED')) throw new McpError('ABORTED', 'The call was stopped');
      throw error;
    } finally {
      outer?.removeEventListener('abort', onAbort);
      live.delete(controller);
    }
  }

  return {
    get closed() {
      return closed;
    },
    request,
    async notify(method, params) {
      if (closed) return;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 30_000);
      try {
        const response = await post({ jsonrpc: '2.0', method, params }, controller.signal);
        await response.body?.cancel().catch(() => undefined);
      } finally {
        clearTimeout(timer);
      }
    },
    onNotification(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setProtocolVersion(version) {
      protocolVersion = version;
    },
    async close() {
      if (closed) return;
      closed = true;
      for (const controller of live) controller.abort();
      live.clear();
      if (sessionId === null) return;
      // End the session on the server; a server that does not allow it answers 405, which is fine.
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const response = await doFetch(url, { method: 'DELETE', headers: await headers(), redirect: 'error', signal: controller.signal });
        await response.body?.cancel().catch(() => undefined);
      } catch {
        // Gone already.
      } finally {
        clearTimeout(timer);
        sessionId = null;
      }
    },
  };
}
