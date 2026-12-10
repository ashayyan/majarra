import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/** Name of our server inside the `--mcp-config` JSON. Claude shows its tools as mcp__majarra__*. */
export const MCP_SERVER_NAME = 'majarra';

const MAX_BODY_BYTES = 1_000_000;
const SUPPORTED_PROTOCOLS = new Set(['2025-06-18', '2025-03-26', '2024-11-05']);
const DEFAULT_PROTOCOL = '2025-06-18';

export interface McpBridgeOptions {
  /** Reported as serverInfo.version on initialize. */
  readonly version?: string;
}

export interface McpBridge {
  readonly port: number;
  /** `--mcp-config` JSON pointing Claude at this bridge, with this launch's token. */
  mcpConfig(): string;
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
 * - Every request needs this launch's random bearer token, else 401.
 * - Host must be 127.0.0.1:<port> and browsers (any Origin header) are refused, so a web page
 *   cannot reach it through DNS rebinding.
 * - Phase 1 lists no tools; tools arrive with their own tasks.
 */
export async function startMcpBridge(options: McpBridgeOptions = {}): Promise<McpBridge> {
  const token = randomBytes(32).toString('base64url');
  const expected = Buffer.from(`Bearer ${token}`, 'utf8');
  const version = options.version ?? '0.0.0';
  let port = 0;

  const handleRpc = (msg: unknown): Json | null => {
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
      case 'tools/list':
        return { jsonrpc: '2.0', id: rpcId, result: { tools: [] } };
      case 'tools/call':
        return rpcError(rpcId, -32602, 'Unknown tool');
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
      if (!tokenMatches(req.headers.authorization, expected)) {
        sendStatus(res, 401, { 'www-authenticate': 'Bearer' });
        return;
      }
      if ((req.url ?? '').split('?')[0] !== '/mcp') {
        sendStatus(res, 404);
        return;
      }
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
      if (Array.isArray(parsed)) {
        sendJson(res, 400, rpcError(null, -32600, 'Batches are not supported'));
        return;
      }
      const reply = handleRpc(parsed);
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

  return {
    port,
    mcpConfig: () =>
      JSON.stringify({
        mcpServers: {
          [MCP_SERVER_NAME]: {
            type: 'http',
            url: `http://127.0.0.1:${port}/mcp`,
            headers: { Authorization: `Bearer ${token}` },
          },
        },
      }),
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
