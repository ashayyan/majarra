/**
 * P6-B2 acceptance: no connection.* request or response can carry a token or a secret.
 */
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { connectionRequestSchemas, connectionResponseSchemas, connectionViewSchema, isConnectionUrl } from '../src/connection.js';
import { parseIpcRequest } from '../src/ipc.js';

const VIEW = {
  id: 'c1',
  name: 'Notion',
  serverUrl: 'https://mcp.notion.com/mcp',
  status: 'connected',
  scope: 'read',
  expiresAt: 1_800_000_000_000,
  connectedAt: '2026-12-11T18:00:00.000Z',
} as const;
const TOKEN_FIELDS = ['token', 'accessToken', 'access_token', 'refreshToken', 'refresh_token', 'clientSecret', 'client_secret', 'authorization', 'code', 'password'];

/** Every object key any of these schemas accepts, all the way down. */
function keys(schema: z.ZodType): string[] {
  const def = (schema as unknown as { def: { type: string; shape?: Record<string, z.ZodType>; element?: z.ZodType; innerType?: z.ZodType; in?: z.ZodType } }).def;
  if (def.type === 'object' && def.shape) return Object.entries(def.shape).flatMap(([k, v]) => [k, ...keys(v)]);
  if (def.type === 'array' && def.element) return keys(def.element);
  if (def.innerType) return keys(def.innerType);
  if (def.in) return keys(def.in);
  return [];
}

describe('connection IPC carries no token (P6-B2)', () => {
  it('no request or response schema has a field for a token or a secret', () => {
    const all = [...Object.values(connectionRequestSchemas), ...Object.values(connectionResponseSchemas)].flatMap((s) => keys(s));
    expect(all.length).toBeGreaterThan(0);
    for (const key of all) expect(TOKEN_FIELDS.map((f) => f.toLowerCase())).not.toContain(key.toLowerCase());
    expect(new Set(all)).toEqual(new Set(['serverUrl', 'name', 'id', 'connections', 'status', 'scope', 'expiresAt', 'connectedAt', 'revoked']));
  });

  it('refuses a request or a view that tries to carry one', () => {
    for (const field of TOKEN_FIELDS) {
      expect(parseIpcRequest('connection.connect', { serverUrl: 'https://mcp.example.test/mcp', name: 'X', [field]: 'secret-value' }).ok).toBe(false);
      expect(parseIpcRequest('connection.revoke', { id: 'c1', [field]: 'secret-value' }).ok).toBe(false);
      expect(connectionViewSchema.safeParse({ ...VIEW, [field]: 'secret-value' }).success).toBe(false);
      expect(connectionResponseSchemas['connection.list'].safeParse({ connections: [], [field]: 'x' }).success).toBe(false);
    }
    expect(connectionViewSchema.safeParse(VIEW).success).toBe(true);
    expect(parseIpcRequest('connection.connect', { serverUrl: 'https://mcp.example.test/mcp', name: ' Notion ' })).toMatchObject({
      ok: true,
      payload: { name: 'Notion' },
    });
  });

  it('takes an https server, or http on this machine, with no user name or password in the address', () => {
    for (const ok of ['https://mcp.notion.com/mcp', 'http://127.0.0.1:8123/mcp', 'http://localhost:3000/mcp', 'http://[::1]:9/mcp']) {
      expect(isConnectionUrl(ok), ok).toBe(true);
    }
    for (const bad of ['http://mcp.example.test/mcp', 'https://user:pass@mcp.example.test/', 'https://mcp.example.test/#x', 'file:///etc/passwd', 'javascript:alert(1)', 'mcp.example.test', '', `https://x.test/${'a'.repeat(2000)}`]) {
      expect(isConnectionUrl(bad), bad).toBe(false);
    }
  });
});
