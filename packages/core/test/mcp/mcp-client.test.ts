import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  checkMcpUrl,
  McpClient,
  McpError,
  mcpServerEnv,
  MCP_RESULT_TEXT_MAX,
  openHttpChannel,
  openStdioChannel,
  readTool,
  readToolResult,
  resourceMetadataFrom,
  startMcpBridge,
  type McpChannel,
} from '../../src/index.js';

const SERVER = fileURLToPath(new URL('../fixtures/mcp/stdio-server.mjs', import.meta.url));
const closers: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  while (closers.length > 0) await closers.pop()?.();
});

async function stdio(mode = 'normal', env: Record<string, string> = {}) {
  const channel = await openStdioChannel({
    command: process.execPath,
    args: [SERVER],
    env: { MCP_TEST_MODE: mode, ...env },
    sourceEnv: { ...process.env, SECRET_FROM_APP: 'app-only-value' },
    closeGraceMs: 500,
  });
  closers.push(() => channel.close());
  return channel;
}

const codeOf = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return 'resolved';
  } catch (error) {
    return error instanceof McpError ? error.code : `other: ${String(error)}`;
  }
};

describe('MCP client over stdio (P6-B1)', () => {
  it('initializes, lists every page of checked tools and calls one', async () => {
    const client = await McpClient.connect(await stdio());
    expect(client.server).toMatchObject({ name: 'test-stdio', version: '1.2.3', protocolVersion: '2025-11-25', tools: true, instructions: 'Use echo for tests.' });
    const tools = await client.listTools();
    // The bad name, the tool without a schema and the second "echo" are left out.
    expect(tools.map((t) => t.name)).toEqual(['echo', 'send_mail']);
    expect(tools[0]?.hints).toEqual({ readOnly: true });
    expect(tools[1]?.hints).toEqual({ destructive: true, openWorld: true });
    const result = await client.callTool('echo', { text: 'café ☕' });
    expect(result).toMatchObject({ isError: false, text: 'echo: café ☕', truncated: false });
    expect(result.content).toEqual([
      { type: 'text', text: 'echo: café ☕' },
      { type: 'image', mimeType: 'image/png', bytes: 3 },
    ]);
  });

  it('gives the server only the base system variables and its own, never the app environment', async () => {
    const client = await McpClient.connect(await stdio('normal', { SERVER_KEY: 'k-123' }));
    const result = await client.callTool('env');
    expect(JSON.parse(result.text)).toEqual({ app: null, key: 'k-123' });
    expect(mcpServerEnv({ Path: '/bin', SECRET: 'x', temp: '/t' }, { A: '1' })).toEqual({ Path: '/bin', temp: '/t', A: '1' });
  });

  it('keeps a failing tool a result, and turns a JSON-RPC error into RPC with the server text kept aside', async () => {
    const client = await McpClient.connect(await stdio());
    expect(await client.callTool('fails')).toMatchObject({ isError: true, text: 'it broke' });
    const error = await client.callTool('nope').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(McpError);
    expect(error).toMatchObject({ code: 'RPC', extra: { rpcCode: -32602, detail: 'Unknown tool nope' } });
    expect((error as Error).message).not.toContain('nope');
  });

  it('times out, can be stopped, and reports a server that exits', async () => {
    // Connect with the default deadline: starting a child process can take longer than 200 ms on a
    // busy Windows runner. The short deadline goes on the call that is meant to time out.
    const client = await McpClient.connect(await stdio());
    expect(await codeOf(client.callTool('slow', {}, { timeoutMs: 200 }))).toBe('TIMEOUT');
    const controller = new AbortController();
    const stopped = client.callTool('slow', {}, { signal: controller.signal, timeoutMs: 5000 });
    controller.abort();
    expect(await codeOf(stopped)).toBe('ABORTED');
    expect(await codeOf(client.callTool('exit', {}, { timeoutMs: 5000 }))).toBe('CLOSED');
    expect(client.closed).toBe(true);
    expect(await codeOf(client.listTools())).toBe('CLOSED');
  });

  it('stops listening to a server that sends a message past the size cap', async () => {
    const channel = await openStdioChannel({ command: process.execPath, args: [SERVER], maxBytes: 1000, closeGraceMs: 500 });
    closers.push(() => channel.close());
    const client = await McpClient.connect(channel);
    expect(await codeOf(client.callTool('big', {}, { timeoutMs: 5000 }))).toBe('TOO_LARGE');
    expect(channel.closed).toBe(true);
  });

  it('refuses a server that speaks an unknown protocol version, and closes it', async () => {
    const channel = await stdio('old-version');
    expect(await codeOf(McpClient.connect(channel))).toBe('PROTOCOL');
    expect(channel.closed).toBe(true);
  });

  it('hears tools/list_changed, keeps the stderr tail, and fails a missing program as SPAWN_FAILED', async () => {
    const channel = await stdio('notify');
    let changed = 0;
    const off = channel.onNotification((m) => {
      if (m === 'notifications/tools/list_changed') changed += 1;
    });
    const client = await McpClient.connect(channel);
    await client.ping();
    expect(changed).toBe(1);
    off();
    expect(channel.stderrTail()).toContain('server log line');
    expect(await codeOf(openStdioChannel({ command: 'majarra-no-such-program-xyz' }))).toBe('SPAWN_FAILED');
  });
});

/** A Streamable HTTP test server: JSON or SSE answers, a session id, bearer auth, a server request in the stream. */
interface HttpServer {
  url: string;
  seen: { method: string; headers: IncomingMessage['headers']; body: unknown }[];
  set: (o: Partial<HttpBehaviour>) => void;
  /** Event-stream answers the server still holds open. */
  openStreams: () => number;
  /** Calls whose request was dropped before the server answered. */
  stoppedEarly: () => number;
}
interface HttpBehaviour {
  sse: boolean;
  token: string | null;
  session: string | null;
  forgetSession: boolean;
  status: number | null;
  redirect: boolean;
  bigAnswer: boolean;
  /** tools/call opens its event stream and never answers. */
  hold: boolean;
  /** tools/call waits this long before its answer starts (ms). */
  slowStart: number;
}

async function httpServer(): Promise<HttpServer> {
  const behaviour: HttpBehaviour = { sse: false, token: null, session: 'sess-1', forgetSession: false, status: null, redirect: false, bigAnswer: false, hold: false, slowStart: 0 };
  const seen: HttpServer['seen'] = [];
  let openStreams = 0;
  let stoppedEarly = 0;
  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      const body: unknown = text ? JSON.parse(text) : null;
      seen.push({ method: req.method ?? '', headers: req.headers, body });
      if (behaviour.redirect) {
        res.writeHead(307, { location: 'http://127.0.0.1:1/elsewhere' }).end();
        return;
      }
      if (behaviour.token !== null && req.headers.authorization !== `Bearer ${behaviour.token}`) {
        res.writeHead(401, { 'www-authenticate': 'Bearer resource_metadata="https://mcp.example.com/.well-known/oauth-protected-resource"' }).end();
        return;
      }
      if (behaviour.status !== null) {
        res.writeHead(behaviour.status).end();
        return;
      }
      if (req.method === 'DELETE') {
        res.writeHead(204).end();
        return;
      }
      const msg = body as { id?: number; method: string; params?: Record<string, unknown> };
      if (msg.method !== 'initialize' && behaviour.session !== null && req.headers['mcp-session-id'] !== behaviour.session) {
        res.writeHead(behaviour.forgetSession ? 404 : 400).end();
        return;
      }
      if (msg.id === undefined) {
        res.writeHead(202).end();
        return;
      }
      if (behaviour.slowStart > 0 && msg.method === 'tools/call') {
        res.on('close', () => {
          if (!res.headersSent) stoppedEarly += 1;
        });
        setTimeout(() => {
          if (!res.destroyed) respond(msg);
        }, behaviour.slowStart);
        return;
      }
      respond(msg);
    });
    function respond(msg: { id?: number; method: string; params?: Record<string, unknown> }): void {
      let result: unknown;
      switch (msg.method) {
        case 'initialize':
          result = { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'test-http', version: '9' } };
          break;
        case 'tools/list':
          result = { tools: [{ name: 'search', description: 'Search', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } }] };
          break;
        case 'tools/call':
          result = { content: [{ type: 'text', text: behaviour.bigAnswer ? 'x'.repeat(2000) : `found ${String((msg.params?.['arguments'] as Record<string, unknown>)?.['q'])}` }] };
          break;
        default:
          result = {};
      }
      const answer = { jsonrpc: '2.0', id: msg.id, result };
      const headers: Record<string, string> = {};
      if (msg.method === 'initialize' && behaviour.session !== null) headers['mcp-session-id'] = behaviour.session;
      if (behaviour.sse) {
        res.writeHead(200, { ...headers, 'content-type': 'text/event-stream' });
        openStreams += 1;
        res.on('close', () => (openStreams -= 1));
        // A notification and a server request first, in pieces, then the answer split across writes.
        res.write(': keep-alive\n\n');
        res.write(`data: ${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/message', params: { level: 'info' } })}\n\n`);
        res.write(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: 'srv-1', method: 'ping' })}\r\n\r\n`);
        // A request the client does not take: it must say so, never act on it.
        res.write(`data: ${JSON.stringify({ jsonrpc: '2.0', id: 'srv-2', method: 'roots/list' })}\n\n`);
        if (behaviour.hold && msg.method === 'tools/call') return;
        const text = JSON.stringify(answer);
        res.write(`id: 7\ndata: ${text.slice(0, 10)}`);
        res.write(`${text.slice(10)}\n\n`);
        // Keep the stream open: the client must stop reading once it has its answer.
        return;
      }
      res.writeHead(200, { ...headers, 'content-type': 'application/json' }).end(JSON.stringify(answer));
    }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  closers.push(
    () =>
      new Promise<void>((r) => {
        server.closeAllConnections();
        server.close(() => r());
      }),
  );
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}/mcp`, seen, set: (o) => Object.assign(behaviour, o), openStreams: () => openStreams, stoppedEarly: () => stoppedEarly };
}

async function httpClient(server: HttpServer, extra: Partial<Parameters<typeof openHttpChannel>[0]> = {}) {
  const channel = openHttpChannel({ url: server.url, ...extra });
  closers.push(() => channel.close());
  return { channel, client: await McpClient.connect(channel, { timeoutMs: 3000 }) };
}

/**
 * Waits until `read` gives `want`, or `ms` pass, and returns the last value. The server hears a
 * stream close only when the socket's close reaches it, which a busy runner can delay well past a
 * fixed sleep (a 50 ms wait failed on windows-latest), so the tests wait for the event itself.
 */
async function settled<T>(read: () => T, want: T, ms = 2000): Promise<T> {
  const until = Date.now() + ms;
  for (;;) {
    const value = read();
    if (value === want || Date.now() >= until) return value;
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe('MCP client over Streamable HTTP (P6-B1)', () => {
  it('keeps the session id and protocol version on every request, and ends the session with DELETE', async () => {
    const server = await httpServer();
    const { client } = await httpClient(server);
    expect(client.server).toMatchObject({ name: 'test-http', tools: true });
    expect((await client.listTools()).map((t) => t.name)).toEqual(['search']);
    expect((await client.callTool('search', { q: 'domaine' })).text).toBe('found domaine');
    await client.close();
    const [init, initialized, list] = server.seen;
    expect(init?.headers['mcp-session-id']).toBeUndefined();
    expect(init?.headers.accept).toBe('application/json, text/event-stream');
    // The client offers no sampling, roots or elicitation, and asks for the newest version first.
    expect(init?.body).toMatchObject({ method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'majarra' } } });
    expect(initialized?.body).toMatchObject({ jsonrpc: '2.0', method: 'notifications/initialized' });
    // No standing GET stream: the server's messages come in its answers.
    expect(server.seen.filter((s) => s.method === 'GET')).toHaveLength(0);
    expect(list?.headers['mcp-session-id']).toBe('sess-1');
    expect(list?.headers['mcp-protocol-version']).toBe('2025-06-18');
    expect(server.seen.at(-1)).toMatchObject({ method: 'DELETE', headers: { 'mcp-session-id': 'sess-1' } });
  });

  it('reads an answer from an event stream after notifications and a server ping, which it answers', async () => {
    const server = await httpServer();
    server.set({ sse: true });
    const { client, channel } = await httpClient(server);
    const notes: string[] = [];
    channel.onNotification((m) => notes.push(m));
    expect((await client.callTool('search', { q: 'a' })).text).toBe('found a');
    expect(notes).toContain('notifications/message');
    // Each answer's stream is let go once its answer is in, though the server keeps it open.
    expect(await settled(() => server.openStreams(), 0)).toBe(0);
    expect(channel.closed).toBe(false);
    expect(server.seen.some((s) => (s.body as { id?: string; result?: unknown })?.id === 'srv-1' && 'result' in (s.body as object))).toBe(true);
  });

  it('lets go of a stream whose call timed out', async () => {
    const server = await httpServer();
    server.set({ sse: true });
    const { client, channel } = await httpClient(server);
    server.set({ hold: true });
    expect(await codeOf(client.callTool('search', {}, { timeoutMs: 200 }))).toBe('TIMEOUT');
    expect(await settled(() => server.openStreams(), 0)).toBe(0);
    // The stream is aborted at once; the cancel notice is its own POST and can land a little later.
    expect(await settled(() => server.seen.some((s) => (s.body as { method?: string })?.method === 'notifications/cancelled'), true)).toBe(true);
    expect(channel.closed).toBe(false);
  });

  it('drops the request of a call stopped before its answer starts, and keeps the connection', async () => {
    const server = await httpServer();
    server.set({ sse: true });
    const { client, channel } = await httpClient(server);
    server.set({ slowStart: 150 });
    const stop = new AbortController();
    const call = codeOf(client.callTool('search', {}, { signal: stop.signal }));
    await new Promise((r) => setTimeout(r, 50));
    stop.abort();
    expect(await call).toBe('ABORTED');
    expect(await settled(() => server.stoppedEarly(), 1)).toBe(1);
    expect(await settled(() => server.openStreams(), 0)).toBe(0);
    expect(channel.closed).toBe(false);
    server.set({ slowStart: 0 });
    expect((await client.callTool('search', { q: 'b' })).text).toBe('found b');
  });

  it('refuses a server request other than ping, and closes a stream that runs past its size cap', async () => {
    const server = await httpServer();
    server.set({ sse: true });
    const { client, channel } = await httpClient(server, { maxBytes: 1000 });
    expect((await client.callTool('search', { q: 'a' })).text).toBe('found a');
    await new Promise((r) => setTimeout(r, 50));
    const refused = server.seen.find((s) => (s.body as { id?: string })?.id === 'srv-2')?.body as { error?: { code: number } } | undefined;
    expect(refused?.error?.code).toBe(-32601);
    server.set({ bigAnswer: true });
    expect(await codeOf(client.callTool('search'))).toBe('TOO_LARGE');
    expect(channel.closed).toBe(true);
    expect(await codeOf(client.listTools())).toBe('TOO_LARGE');
  });

  it('asks for the token on every request and reports a sign-in with its RFC 9728 metadata address', async () => {
    const server = await httpServer();
    server.set({ token: 'tok-1' });
    let token = 'wrong';
    const channel = openHttpChannel({ url: server.url, authorization: () => `Bearer ${token}` });
    closers.push(() => channel.close());
    const error = await McpClient.connect(channel).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'AUTH_REQUIRED', extra: { status: 401, resourceMetadata: 'https://mcp.example.com/.well-known/oauth-protected-resource' } });
    token = 'tok-1';
    const channel2 = openHttpChannel({ url: server.url, authorization: () => `Bearer ${token}` });
    closers.push(() => channel2.close());
    await McpClient.connect(channel2);
    expect(server.seen.at(-1)?.headers.authorization).toBe('Bearer tok-1');
  });

  it('says when the server forgot the session, and maps other statuses', async () => {
    const server = await httpServer();
    const { client } = await httpClient(server);
    server.set({ session: 'sess-2', forgetSession: true });
    expect(await codeOf(client.listTools())).toBe('SESSION_EXPIRED');
    server.set({ status: 403 });
    expect(await codeOf(client.listTools())).toBe('FORBIDDEN');
    server.set({ status: 500 });
    expect(await codeOf(client.listTools())).toBe('HTTP');
  });

  it('never follows a redirect and refuses an answer past its size cap', async () => {
    const server = await httpServer();
    const { client } = await httpClient(server, { maxBytes: 1000 });
    server.set({ bigAnswer: true });
    expect(await codeOf(client.callTool('search'))).toBe('TOO_LARGE');
    server.set({ bigAnswer: false, redirect: true });
    expect(await codeOf(client.callTool('search'))).toBe('CLOSED');
    expect(server.seen.filter((s) => s.method === 'GET')).toHaveLength(0);
  });

  it('only reaches https, or http on this machine, and never an address with a password in it', () => {
    expect(checkMcpUrl('https://mcp.notion.com/mcp').host).toBe('mcp.notion.com');
    expect(checkMcpUrl('http://127.0.0.1:3000/mcp').port).toBe('3000');
    expect(checkMcpUrl('http://localhost:8080/').hostname).toBe('localhost');
    for (const bad of ['http://example.com/mcp', 'ftp://x/', 'file:///etc/passwd', 'https://user:pw@x.com/', 'not a url']) {
      expect(() => checkMcpUrl(bad)).toThrow(McpError);
    }
  });

  it('works against Majarra own MCP bridge, with its launch token', async () => {
    const bridge = await startMcpBridge({ version: '1.0.0' });
    closers.push(() => bridge.close());
    const config = JSON.parse(bridge.mcpConfig()) as { mcpServers: Record<string, { url: string; headers: Record<string, string> }> };
    const entry = Object.values(config.mcpServers)[0] as { url: string; headers: Record<string, string> };
    const auth = entry.headers['Authorization'] ?? entry.headers['authorization'] ?? null;
    const channel: McpChannel = openHttpChannel({ url: entry.url, authorization: () => auth });
    closers.push(() => channel.close());
    const client = await McpClient.connect(channel);
    expect(client.server).toMatchObject({ name: 'majarra', version: '1.0.0' });
    expect(await client.listTools()).toEqual([]);
  });
});

describe('MCP helpers', () => {
  it('reads resource_metadata from a Bearer challenge', () => {
    expect(resourceMetadataFrom('Bearer realm="x", resource_metadata="https://a.b/m"')).toBe('https://a.b/m');
    expect(resourceMetadataFrom('Bearer resource_metadata=https://a.b/m, scope="x"')).toBe('https://a.b/m');
    expect(resourceMetadataFrom(null)).toBeUndefined();
  });

  it('caps tool descriptions and result text, and keeps structured content', () => {
    const tool = readTool({ name: 'a', description: 'd'.repeat(10_000), inputSchema: { type: 'object' } });
    expect(tool?.description).toHaveLength(4000);
    expect(readTool({ name: 'a', inputSchema: { type: 'string' } })).toBeNull();
    const result = readToolResult({ content: [{ type: 'text', text: 'x'.repeat(MCP_RESULT_TEXT_MAX + 5) }], structuredContent: { n: 1 } });
    expect(result.truncated).toBe(true);
    expect(result.text.endsWith('[cut: 5 more characters]')).toBe(true);
    expect(result.structured).toEqual({ n: 1 });
    expect(() => readToolResult('nope')).toThrow(McpError);
  });
});
