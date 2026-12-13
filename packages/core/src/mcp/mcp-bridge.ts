import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/** Name of our server inside the `--mcp-config` JSON. Claude shows its tools as mcp__majarra__*. */
export const MCP_SERVER_NAME = 'majarra';

const MAX_BODY_BYTES = 1_000_000;
const SUPPORTED_PROTOCOLS = new Set(['2025-06-18', '2025-03-26', '2024-11-05']);
const DEFAULT_PROTOCOL = '2025-06-18';
/** How long Claude Code waits for a hook answer before it keeps the output as it was. */
const HOOK_TIMEOUT_S = 10;

/**
 * Who is asking, as the bridge knows it from the token (P11-B10). A thread's own token carries
 * its thread id; the launch-wide token carries none. Nothing a request says can set it.
 */
export interface BridgeCallContext {
  readonly threadId?: string;
}

/** The tools the bridge offers (P11-B3: the connected apps', ConnectorTools). */
export interface BridgeTools {
  list(
    context?: BridgeCallContext,
  ): Promise<readonly { readonly name: string; readonly description: string; readonly inputSchema: Readonly<Record<string, unknown>> }[]>;
  call(
    name: string,
    args: Readonly<Record<string, unknown>>,
    signal: AbortSignal,
    context?: BridgeCallContext,
  ): Promise<BridgeToolResult>;
}

/**
 * What a tool gives back: its text, and (P4-B4) at most one picture, which goes to the model
 * run in the result and nowhere else.
 */
export interface BridgeToolResult {
  readonly text: string;
  readonly isError: boolean;
  readonly image?: { readonly data: string; readonly mimeType: 'image/png' };
}

/** A thread id the bridge puts in a path: Majarra's own ids are UUIDs. */
const SCOPE_ID = /^[A-Za-z0-9-]{1,64}$/;

export interface McpBridgeOptions {
  /** Reported as serverInfo.version on initialize. */
  readonly version?: string;
  /** What tools/list and tools/call serve. Absent: no tools. */
  readonly tools?: BridgeTools;
  /**
   * P9-B3: Claude Code's PostToolUse http hook for a thread (`hookSettingsFor`). Gets the hook's
   * JSON input and answers its JSON output; `{}` changes nothing. Absent or failing: `{}`.
   */
  readonly onPostToolUse?: (input: Readonly<Record<string, unknown>>, context: BridgeCallContext) => Promise<Record<string, unknown>>;
}

export interface McpBridge {
  readonly port: number;
  /** `--mcp-config` JSON pointing Claude at this bridge, with this launch's token. */
  mcpConfig(): string;
  /**
   * The same, for one thread (P11-B10): its own path and token, so a tool call knows which
   * thread, and so which bot, is calling. The same thread always gets the same config.
   */
  mcpConfigFor(threadId: string): string;
  /**
   * P9-B3: the `hooks` settings that send one thread's Bash results to `onPostToolUse`, on the
   * thread's own path and token.
   */
  hookSettingsFor(threadId: string): Record<string, unknown>;
  close(): Promise<void>;
}

type Json = Record<string, unknown>;
type JsonRpcId = string | number | null;

const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) });
  res.end(text);
}

function sendStatus(res: ServerResponse, status: number, extra: Record<string, string> = {}): void {
  res.writeHead(status, { 'content-length': '0', ...extra });
  res.end();
}

const rpcError = (id: JsonRpcId, code: number, message: string): Json => ({
  jsonrpc: '2.0',
  id,
  error: { code, message },
});

function tokenMatches(header: string | undefined, expected: Buffer): boolean {
  if (header === undefined) return false;
  const given = Buffer.from(header, 'utf8');
  // Equal lengths first: timingSafeEqual throws otherwise. The length itself is not secret.
  return given.length === expected.length && timingSafeEqual(given, expected);
}

function readBody(req: IncomingMessage): Promise<Buffer | 'too_large'> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let over = false;
    req.on('data', (chunk: Buffer) => {
      if (over) return;
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        over = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(over ? 'too_large' : Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/**
 * Localhost MCP bridge (P1-B6b). Majarra's own tools reach Claude Code through this one
 * Streamable HTTP endpoint, never through the user's MCP config (`--strict-mcp-config`).
 *
 * - Binds 127.0.0.1 on a random port; nothing off the machine can reach it.
 * - Every request needs this launch's random bearer token, else 401. A thread's own path
 *   (`/mcp/t/<id>`) needs that thread's token instead, and its calls carry the thread id.
 * - Host must be 127.0.0.1:<port> and browsers (any Origin header) are refused, so a web page
 *   cannot reach it through DNS rebinding.
 * - Tools come from `options.tools` (the connected apps', P11-B3); without it none are listed.
 *   A call's result is the app's text, already marked as untrusted by the tool source.
 */
export async function startMcpBridge(options: McpBridgeOptions = {}): Promise<McpBridge> {
  const token = randomBytes(32).toString('base64url');
  const expected = Buffer.from(`Bearer ${token}`, 'utf8');
  // A thread's token is a keyed hash of its id under this launch's own secret: the bridge can
  // check it without keeping a list, and no other thread's token can be worked out from one.
  const scopeKey = randomBytes(32);
  const threadToken = (threadId: string): string =>
    createHmac('sha256', scopeKey).update(`thread:${threadId}`, 'utf8').digest('base64url');
  const version = options.version ?? '0.0.0';
  let port = 0;

  const handleRpc = async (msg: unknown, signal: AbortSignal, context: BridgeCallContext): Promise<Json | null> => {
    if (!isObject(msg) || msg['jsonrpc'] !== '2.0' || typeof msg['method'] !== 'string') {
      return rpcError(null, -32600, 'Invalid request');
    }
    const hasId = 'id' in msg;
    const id = msg['id'];
    if (hasId && !(typeof id === 'string' || typeof id === 'number' || id === null)) {
      return rpcError(null, -32600, 'Invalid request');
    }
    if (!hasId) return null; // Notification: nothing to answer.
    const rpcId = id as JsonRpcId;
    const params = isObject(msg['params']) ? msg['params'] : {};
    switch (msg['method']) {
      case 'initialize': {
        const asked = params['protocolVersion'];
        const protocolVersion = typeof asked === 'string' && SUPPORTED_PROTOCOLS.has(asked) ? asked : DEFAULT_PROTOCOL;
        return {
          jsonrpc: '2.0',
          id: rpcId,
          result: {
            protocolVersion,
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: MCP_SERVER_NAME, version },
          },
        };
      }
      case 'ping':
        return { jsonrpc: '2.0', id: rpcId, result: {} };
      case 'tools/list': {
        let tools: Awaited<ReturnType<BridgeTools['list']>> = [];
        try {
          tools = (await options.tools?.list(context)) ?? [];
        } catch {
          // A failing source lists nothing rather than failing the engine's start.
        }
        return {
          jsonrpc: '2.0',
          id: rpcId,
          result: { tools: tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })) },
        };
      }
      case 'tools/call': {
        const name = params['name'];
        const args = params['arguments'] ?? {};
        if (typeof name !== 'string' || !isObject(args) || !options.tools) return rpcError(rpcId, -32602, 'Unknown tool');
        try {
          const out = await options.tools.call(name, args, signal, context);
          const content: Json[] = [{ type: 'text', text: out.text }];
          if (out.image) content.push({ type: 'image', data: out.image.data, mimeType: out.image.mimeType });
          return { jsonrpc: '2.0', id: rpcId, result: { content, isError: out.isError } };
        } catch {
          return { jsonrpc: '2.0', id: rpcId, result: { content: [{ type: 'text', text: 'The tool failed inside Majarra.' }], isError: true } };
        }
      }
      default:
        return rpcError(rpcId, -32601, 'Method not found');
    }
  };

  const server = createServer((req, res) => {
    void (async () => {
      if (req.headers.host !== `127.0.0.1:${port}` || req.headers.origin !== undefined) {
        sendStatus(res, 403);
        return;
      }
      const path = (req.url ?? '').split('?')[0] ?? '';
      const scoped = /^\/mcp\/t\/([A-Za-z0-9-]{1,64})$/.exec(path);
      const hook = /^\/hooks\/t\/([A-Za-z0-9-]{1,64})\/post-tool-use$/.exec(path);
      const threadId = scoped?.[1] ?? hook?.[1];
      const want = threadId === undefined ? expected : Buffer.from(`Bearer ${threadToken(threadId)}`, 'utf8');
      if (!tokenMatches(req.headers.authorization, want)) {
        sendStatus(res, 401, { 'www-authenticate': 'Bearer' });
        return;
      }
      if (path !== '/mcp' && threadId === undefined) {
        sendStatus(res, 404);
        return;
      }
      const context: BridgeCallContext = threadId === undefined ? {} : { threadId };
      if (req.method !== 'POST') {
        sendStatus(res, 405, { allow: 'POST' });
        return;
      }
      const body = await readBody(req);
      if (body === 'too_large') {
        sendStatus(res, 413, { connection: 'close' });
        return;
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(body.toString('utf8'));
      } catch {
        sendJson(res, 400, rpcError(null, -32700, 'Parse error'));
        return;
      }
      if (hook) {
        let answer: Record<string, unknown> = {};
        if (isObject(parsed) && options.onPostToolUse) {
          try {
            const out = await options.onPostToolUse(parsed, context);
            if (isObject(out)) answer = out;
          } catch {
            // A failing hook leaves the tool's output as it was.
          }
        }
        sendJson(res, 200, answer);
        return;
      }
      if (Array.isArray(parsed)) {
        sendJson(res, 400, rpcError(null, -32600, 'Batches are not supported'));
        return;
      }
      const gone = new AbortController();
      res.once('close', () => gone.abort());
      const reply = await handleRpc(parsed, gone.signal, context);
      if (reply === null) {
        sendStatus(res, 202);
        return;
      }
      sendJson(res, isObject(reply['error']) && reply['id'] === null ? 400 : 200, reply);
    })().catch(() => {
      if (!res.headersSent) sendStatus(res, 500);
      else res.destroy();
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  port = (server.address() as AddressInfo).port;

  const config = (path: string, bearer: string): string =>
    JSON.stringify({
      mcpServers: {
        [MCP_SERVER_NAME]: {
          type: 'http',
          url: `http://127.0.0.1:${port}${path}`,
          headers: { Authorization: `Bearer ${bearer}` },
        },
      },
    });

  return {
    port,
    mcpConfig: () => config('/mcp', token),
    mcpConfigFor: (threadId) => {
      if (!SCOPE_ID.test(threadId)) throw new TypeError('A thread id the bridge can scope to');
      return config(`/mcp/t/${threadId}`, threadToken(threadId));
    },
    hookSettingsFor: (threadId) => {
      if (!SCOPE_ID.test(threadId)) throw new TypeError('A thread id the bridge can scope to');
      return {
        PostToolUse: [
          {
            matcher: 'Bash',
            hooks: [
              {
                type: 'http',
                url: `http://127.0.0.1:${port}/hooks/t/${threadId}/post-tool-use`,
                timeout: HOOK_TIMEOUT_S,
                headers: { Authorization: `Bearer ${threadToken(threadId)}` },
              },
            ],
          },
        ],
      };
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
