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

  it('sends a picture a tool returns as an image block after its text (P4-B4)', async () => {
    await withTools(
      source({ call: () => Promise.resolve({ text: 'A picture of the window.', isError: false, image: { data: 'iVBORw0KGgo=', mimeType: 'image/png' } }) }),
    );
    const r = JSON.parse((await authed(rpc('tools/call', { name: 'pc_control__see', arguments: {} }))).body) as unknown;
    expect(r).toEqual({
      jsonrpc: '2.0',
      id: 1,
      result: {
        content: [
          { type: 'text', text: 'A picture of the window.' },
          { type: 'image', data: 'iVBORw0KGgo=', mimeType: 'image/png' },
        ],
        isError: false,
      },
    });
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

describe('a thread’s own token (P11-B10)', () => {
  const T1 = '11111111-1111-4111-8111-111111111111';
  const T2 = '22222222-2222-4222-8222-222222222222';
  const seen: { kind: string; threadId: string | undefined }[] = [];
  const tools: BridgeTools = {
    list: (context) => {
      seen.push({ kind: 'list', threadId: context?.threadId });
      return Promise.resolve([]);
    },
    call: (_name, _args, _signal, context) => {
      seen.push({ kind: 'call', threadId: context?.threadId });
      return Promise.resolve({ text: 'ok', isError: false });
    },
  };
  const scoped = (threadId: string): { path: string; auth: string } => {
    const cfg = JSON.parse(bridge.mcpConfigFor(threadId)) as {
      mcpServers: Record<string, { url: string; headers: { Authorization: string } }>;
    };
    const server = cfg.mcpServers[MCP_SERVER_NAME];
    return { path: new URL(server?.url ?? 'http://x').pathname, auth: server?.headers.Authorization ?? '' };
  };

  beforeEach(async () => {
    await bridge.close();
    seen.length = 0;
    bridge = await startMcpBridge({ tools });
  });

  it('gives each thread its own path and token, the same each time', () => {
    const a = scoped(T1);
    expect(a.path).toBe(`/mcp/t/${T1}`);
    expect(scoped(T1)).toEqual(a);
    expect(scoped(T2).auth).not.toBe(a.auth);
    expect(a.auth).not.toBe(auth);
    expect(() => bridge.mcpConfigFor('../x')).toThrow();
    expect(() => bridge.mcpConfigFor('')).toThrow();
  });

  it('a call on a thread’s path carries that thread, and the launch path carries none', async () => {
    const a = scoped(T1);
    await call({ path: a.path, headers: { authorization: a.auth }, body: rpc('tools/list') });
    await call({ path: a.path, headers: { authorization: a.auth }, body: rpc('tools/call', { name: 'x', arguments: {} }) });
    const cfg = JSON.parse(bridge.mcpConfig()) as { mcpServers: Record<string, { headers: { Authorization: string } }> };
    await call({ headers: { authorization: cfg.mcpServers[MCP_SERVER_NAME]?.headers.Authorization ?? '' }, body: rpc('tools/list') });
    expect(seen).toEqual([
      { kind: 'list', threadId: T1 },
      { kind: 'call', threadId: T1 },
      { kind: 'list', threadId: undefined },
    ]);
  });

  it('one thread’s token does not open another thread’s path, nor the launch path open a thread’s', async () => {
    const a = scoped(T1);
    const b = scoped(T2);
    const cfg = JSON.parse(bridge.mcpConfig()) as { mcpServers: Record<string, { headers: { Authorization: string } }> };
    const launch = cfg.mcpServers[MCP_SERVER_NAME]?.headers.Authorization ?? '';
    expect((await call({ path: b.path, headers: { authorization: a.auth }, body: rpc('ping') })).status).toBe(401);
    expect((await call({ path: a.path, headers: { authorization: launch }, body: rpc('ping') })).status).toBe(401);
    expect((await call({ path: '/mcp', headers: { authorization: a.auth }, body: rpc('ping') })).status).toBe(401);
    expect((await call({ path: `/mcp/t/${T1}/x`, headers: { authorization: a.auth }, body: rpc('ping') })).status).toBe(401);
    expect(seen).toEqual([]);
  });
});

describe('the output-trimming hook route (P9-B3)', () => {
  const T1 = 'b0c1d2e3-0000-4000-8000-000000000001';
  const T2 = 'b0c1d2e3-0000-4000-8000-000000000002';
  type HookSettings = {
    PostToolUse: { matcher: string; hooks: { type: string; url: string; timeout: number; headers: { Authorization: string } }[] }[];
  };
  const hookOf = (b: McpBridge, threadId: string) => (b.hookSettingsFor(threadId) as HookSettings).PostToolUse[0]?.hooks[0];
  const hookPath = (threadId: string) => `/hooks/t/${threadId}/post-tool-use`;

  it('hands Claude an http PostToolUse hook for Bash, on the thread’s own path and token', () => {
    const settings = bridge.hookSettingsFor(T1) as HookSettings;
    expect(settings.PostToolUse).toHaveLength(1);
    expect(settings.PostToolUse[0]?.matcher).toBe('Bash');
    const hook = hookOf(bridge, T1);
    expect(hook).toMatchObject({ type: 'http', url: `http://127.0.0.1:${bridge.port}${hookPath(T1)}`, timeout: 10 });
    const scoped = JSON.parse(bridge.mcpConfigFor(T1)) as { mcpServers: Record<string, { headers: { Authorization: string } }> };
    expect(hook?.headers.Authorization).toBe(scoped.mcpServers[MCP_SERVER_NAME]?.headers.Authorization);
    expect(hookOf(bridge, T2)?.headers.Authorization).not.toBe(hook?.headers.Authorization);
    expect(() => bridge.hookSettingsFor('../x')).toThrow();
  });

  it('answers {} when there is no hook handler', async () => {
    const r = await call({ path: hookPath(T1), headers: { authorization: hookOf(bridge, T1)?.headers.Authorization ?? '' }, body: '{"tool_name":"Bash"}' });
    expect(r.status).toBe(200);
    expect(JSON.parse(r.body)).toEqual({});
  });

  describe('with a handler', () => {
    let hooked: McpBridge;
    const seen: { input: unknown; threadId: string | undefined }[] = [];
    const send = (path: string, authorization: string | undefined, body: string): Promise<Reply> =>
      new Promise((resolve, reject) => {
        const req = request(
          {
            host: '127.0.0.1',
            port: hooked.port,
            method: 'POST',
            path,
            headers: { 'content-type': 'application/json', ...(authorization !== undefined && { authorization }) },
          },
          (res) => {
            let text = '';
            res.setEncoding('utf8');
            res.on('data', (c: string) => (text += c));
            res.on('end', () => resolve({ status: res.statusCode ?? 0, body: text }));
          },
        );
        req.on('error', reject);
        req.end(body);
      });

    beforeEach(async () => {
      seen.length = 0;
      hooked = await startMcpBridge({
        onPostToolUse: async (input, context) => {
          seen.push({ input, threadId: context.threadId });
          if (input['tool_name'] === 'Throw') throw new Error('boom');
          return { hookSpecificOutput: { hookEventName: 'PostToolUse', updatedToolOutput: { stdout: 'short' } } };
        },
      });
    });
    afterEach(async () => {
      await hooked.close();
    });

    it('passes the hook input and the thread from the token, and returns the answer', async () => {
      const r = await send(hookPath(T1), hookOf(hooked, T1)?.headers.Authorization, '{"tool_name":"Bash","tool_response":{"stdout":"x"}}');
      expect(r.status).toBe(200);
      expect(JSON.parse(r.body)).toEqual({ hookSpecificOutput: { hookEventName: 'PostToolUse', updatedToolOutput: { stdout: 'short' } } });
      expect(seen).toEqual([{ input: { tool_name: 'Bash', tool_response: { stdout: 'x' } }, threadId: T1 }]);
    });

    it('refuses no token, the launch token and another thread’s token with 401', async () => {
      const launch = (JSON.parse(hooked.mcpConfig()) as { mcpServers: Record<string, { headers: { Authorization: string } }> }).mcpServers[MCP_SERVER_NAME]
        ?.headers.Authorization;
      for (const authorization of [undefined, launch, hookOf(hooked, T2)?.headers.Authorization]) {
        expect((await send(hookPath(T1), authorization, '{"tool_name":"Bash"}')).status).toBe(401);
      }
      expect(seen).toEqual([]);
    });

    it('answers {} for a body that is not a JSON object, or when the handler fails', async () => {
      const authorization = hookOf(hooked, T1)?.headers.Authorization;
      expect(JSON.parse((await send(hookPath(T1), authorization, '[1,2]')).body)).toEqual({});
      expect(JSON.parse((await send(hookPath(T1), authorization, '"text"')).body)).toEqual({});
      expect(seen).toEqual([]);
      const failed = await send(hookPath(T1), authorization, '{"tool_name":"Throw"}');
      expect(failed.status).toBe(200);
      expect(JSON.parse(failed.body)).toEqual({});
      expect((await send(hookPath(T1), authorization, '{bad')).status).toBe(400);
    });
  });
});
