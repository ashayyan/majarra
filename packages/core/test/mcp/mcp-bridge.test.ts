import { request } from 'node:http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MCP_SERVER_NAME, startMcpBridge, type BridgeTools, type McpBridge } from '../../src/mcp/mcp-bridge.js';

let bridge: McpBridge;
let auth: string;

interface Reply {
  readonly status: number;
  readonly body: string;
}

function call(opts: { body?: string; headers?: Record<string, string>; method?: string; path?: string } = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: '127.0.0.1',
        port: bridge.port,
        method: opts.method ?? 'POST',
        path: opts.path ?? '/mcp',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...opts.headers },
      },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (c: string) => (body += c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
      },
    );
    req.on('error', reject);
    req.end(opts.body);
  });
}

const rpc = (method: string, params: unknown = {}): string => JSON.stringify({ jsonrpc: '2.0', id: 1, method, params });
const authed = (body: string, headers: Record<string, string> = {}): Promise<Reply> =>
  call({ body, headers: { authorization: auth, ...headers } });

beforeEach(async () => {
  bridge = await startMcpBridge({ version: '1.2.3' });
  const cfg = JSON.parse(bridge.mcpConfig()) as {
    mcpServers: Record<string, { type: string; url: string; headers: { Authorization: string } }>;
  };
  auth = cfg.mcpServers[MCP_SERVER_NAME]?.headers.Authorization ?? '';
});
afterEach(async () => {
  await bridge.close();
});

describe('localhost MCP bridge (P1-B6b)', () => {
  it('hands Claude an http config for 127.0.0.1 with a per-launch bearer token', async () => {
    const cfg = JSON.parse(bridge.mcpConfig()) as { mcpServers: Record<string, { type: string; url: string }> };
    expect(Object.keys(cfg.mcpServers)).toEqual(['majarra']);
    expect(cfg.mcpServers['majarra']).toMatchObject({ type: 'http', url: `http://127.0.0.1:${bridge.port}/mcp` });
    expect(auth).toMatch(/^Bearer [A-Za-z0-9_-]{43}$/);
    const other = await startMcpBridge();
    try {
      expect(other.mcpConfig()).not.toContain(auth);
    } finally {
      await other.close();
    }
  });

  it('a request without the token gets 401', async () => {
    const r = await call({ body: rpc('initialize') });
    expect(r.status).toBe(401);
    expect(r.body).toBe('');
  });

  it('a wrong token, or another launch token, gets 401', async () => {
    expect((await authed(rpc('tools/list'), { authorization: 'Bearer nope' })).status).toBe(401);
    expect((await authed(rpc('tools/list'), { authorization: auth.slice(7) })).status).toBe(401);
    const other = await startMcpBridge();
    try {
      const foreign = (JSON.parse(other.mcpConfig()) as { mcpServers: { majarra: { headers: { Authorization: string } } } })
        .mcpServers.majarra.headers.Authorization;
      expect((await authed(rpc('tools/list'), { authorization: foreign })).status).toBe(401);
    } finally {
      await other.close();
    }
  });

  it('refuses a foreign Host or any browser Origin with 403, even with the token (DNS rebinding)', async () => {
    expect((await authed(rpc('tools/list'), { host: `evil.example:${bridge.port}` })).status).toBe(403);
    expect((await authed(rpc('tools/list'), { host: `localhost:${bridge.port}` })).status).toBe(403);
    expect((await authed(rpc('tools/list'), { origin: 'https://evil.example' })).status).toBe(403);
  });

  it('answers initialize with its protocol version, tools capability and server info', async () => {
    const r = await authed(rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } }));
    expect(r.status).toBe(200);
    expect(JSON.parse(r.body)).toEqual({
      jsonrpc: '2.0',
      id: 1,
      result: {
        protocolVersion: '2025-03-26',
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'majarra', version: '1.2.3' },
      },
    });
  });

  it('falls back to its own protocol version for one it does not know', async () => {
    const r = await authed(rpc('initialize', { protocolVersion: '1999-01-01' }));
    expect((JSON.parse(r.body) as { result: { protocolVersion: string } }).result.protocolVersion).toBe('2025-06-18');
  });

  it('lists no tools without a tool source, and refuses every tool call', async () => {
    expect(JSON.parse((await authed(rpc('tools/list'))).body)).toEqual({ jsonrpc: '2.0', id: 1, result: { tools: [] } });
    const r = JSON.parse((await authed(rpc('tools/call', { name: 'shell', arguments: {} }))).body) as { error: { code: number } };
    expect(r.error.code).toBe(-32602);
  });

  it('answers ping, and unknown methods with -32601', async () => {
    expect(JSON.parse((await authed(rpc('ping'))).body)).toEqual({ jsonrpc: '2.0', id: 1, result: {} });
    expect((JSON.parse((await authed(rpc('resources/list'))).body) as { error: { code: number } }).error.code).toBe(-32601);
  });

  it('accepts notifications with 202 and no body', async () => {
    const r = await authed(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }));
    expect(r).toEqual({ status: 202, body: '' });
  });

  it('rejects bad JSON with -32700 and a bad request with -32600', async () => {
    const bad = await authed('{nope');
    expect(bad.status).toBe(400);
    expect((JSON.parse(bad.body) as { error: { code: number } }).error.code).toBe(-32700);
    const invalid = await authed(JSON.stringify({ jsonrpc: '1.0', id: 1, method: 'ping' }));
    expect(invalid.status).toBe(400);
    expect((JSON.parse(invalid.body) as { error: { code: number } }).error.code).toBe(-32600);
  });

  it('serves only POST /mcp', async () => {
    expect((await call({ path: '/other', headers: { authorization: auth }, body: rpc('ping') })).status).toBe(404);
    expect((await call({ method: 'GET', headers: { authorization: auth } })).status).toBe(405);
  });

  it('refuses a body over 1 MB with 413', async () => {
    const r = await authed(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping', params: { pad: 'x'.repeat(1_100_000) } }));
    expect(r.status).toBe(413);
  });

  it('stops listening on close', async () => {
    const port = bridge.port;
    await bridge.close();
    await expect(
      new Promise((resolve, reject) => {
        const req = request({ host: '127.0.0.1', port, method: 'POST', path: '/mcp' }, resolve);
        req.on('error', reject);
        req.end();
      }),
    ).rejects.toThrow();
    bridge = await startMcpBridge();
  });
});

describe('bridge tools from the connected apps (P11-B3)', () => {
  const calls: { name: string; args: unknown }[] = [];
  const source = (overrides: Partial<BridgeTools> = {}): BridgeTools => ({
    list: () =>
      Promise.resolve([{ name: 'notion__search', description: 'Notion: search', inputSchema: { type: 'object' }, hints: { readOnly: true } }]),
    call: (name, args) => {
      calls.push({ name, args });
      return Promise.resolve({ text: 'Result from the connected app "Notion". found 2', isError: false });
    },
    ...overrides,
  });
  async function withTools(tools: BridgeTools): Promise<void> {
    await bridge.close();
    calls.length = 0;
    bridge = await startMcpBridge({ version: '1.2.3', tools });
    const cfg = JSON.parse(bridge.mcpConfig()) as {
      mcpServers: Record<string, { headers: { Authorization: string } }>;
    };
    auth = cfg.mcpServers[MCP_SERVER_NAME]?.headers.Authorization ?? '';
  }

  it('lists the source’s tools with name, description and input schema only', async () => {
    await withTools(source());
    expect(JSON.parse((await authed(rpc('tools/list'))).body)).toEqual({
      jsonrpc: '2.0',
      id: 1,
      result: { tools: [{ name: 'notion__search', description: 'Notion: search', inputSchema: { type: 'object' } }] },
    });
  });

  it('forwards a call and returns its text, with isError', async () => {
    await withTools(source());
    const r = JSON.parse((await authed(rpc('tools/call', { name: 'notion__search', arguments: { query: 'x' } }))).body) as unknown;
    expect(r).toEqual({
      jsonrpc: '2.0',
      id: 1,
      result: { content: [{ type: 'text', text: 'Result from the connected app "Notion". found 2' }], isError: false },
    });
    expect(calls).toEqual([{ name: 'notion__search', args: { query: 'x' } }]);
  });

  it('a call with no arguments sends an empty object; a bad name or arguments is refused', async () => {
    await withTools(source());
    await authed(rpc('tools/call', { name: 'notion__search' }));
    expect(calls).toEqual([{ name: 'notion__search', args: {} }]);
    for (const params of [{ name: 7, arguments: {} }, { name: 'notion__search', arguments: [1] }, {}]) {
      const r = JSON.parse((await authed(rpc('tools/call', params))).body) as { error: { code: number } };
      expect(r.error.code).toBe(-32602);
    }
    expect(calls).toHaveLength(1);
  });

  it('a source that throws lists nothing, and a call that throws is a failed tool, not a crash', async () => {
    await withTools(
      source({
        list: () => Promise.reject(new Error('boom')),
        call: () => Promise.reject(new Error('Bearer leaked-token')),
      }),
    );
    expect(JSON.parse((await authed(rpc('tools/list'))).body)).toEqual({ jsonrpc: '2.0', id: 1, result: { tools: [] } });
    const r = await authed(rpc('tools/call', { name: 'notion__search', arguments: {} }));
    expect(JSON.parse(r.body)).toEqual({
      jsonrpc: '2.0',
      id: 1,
      result: { content: [{ type: 'text', text: 'The tool failed inside Majarra.' }], isError: true },
    });
    expect(r.body).not.toContain('leaked-token');
  });
});
