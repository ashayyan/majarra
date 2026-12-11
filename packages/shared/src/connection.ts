import { z } from 'zod';

/**
 * Connector sign-ins over IPC (P6-B2). The renderer can list connections, start a sign-in to an
 * MCP server, and revoke one or all. No request or response has a field that could carry a token
 * or a secret: every schema is strict, and the only strings are an id, a name, an address, a
 * scope and a time (see connection-ipc.test.ts). The sign-in itself happens in the person's own
 * browser; tokens go from there to main and into the encrypted store, and never come back here.
 */

export const CONNECTION_NAME_MAX = 100;
export const CONNECTION_URL_MAX = 2000;

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** An MCP server address: https, or http to this machine only. No user name or password in it. */
export function isConnectionUrl(value: string): boolean {
  if (value.length === 0 || value.length > CONNECTION_URL_MAX) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.username !== '' || url.password !== '' || url.hash !== '') return false;
  if (url.protocol === 'https:') return true;
  return url.protocol === 'http:' && LOOPBACK.has(url.hostname);
}

export const connectionUrlSchema = z.string().max(CONNECTION_URL_MAX).refine(isConnectionUrl, { message: 'Not an MCP server address' });
export const connectionNameSchema = z.string().trim().min(1).max(CONNECTION_NAME_MAX);
const connectionIdSchema = z.string().min(1).max(64);

export const CONNECTION_STATUSES = Object.freeze(['connected', 'needs_sign_in'] as const);

/** One connection as the renderer sees it. */
export const connectionViewSchema = z.strictObject({
  id: connectionIdSchema,
  name: z.string().min(1).max(CONNECTION_NAME_MAX),
  serverUrl: connectionUrlSchema,
  status: z.enum(CONNECTION_STATUSES),
  scope: z.string().max(2000).nullable(),
  expiresAt: z.number().int().nonnegative().nullable(),
  connectedAt: z.string().min(1).max(40),
});
export type ConnectionView = z.output<typeof connectionViewSchema>;

export const connectionRequestSchemas = {
  'connection.list': z.strictObject({}),
  /** Opens the server's sign-in page in the person's browser; answers once they finish there. */
  'connection.connect': z.strictObject({ serverUrl: connectionUrlSchema, name: connectionNameSchema }),
  'connection.revoke': z.strictObject({ id: connectionIdSchema }),
  'connection.revokeAll': z.strictObject({}),
} as const;

export const connectionResponseSchemas = {
  'connection.list': z.strictObject({ connections: z.array(connectionViewSchema) }),
  'connection.connect': connectionViewSchema,
  'connection.revoke': z.strictObject({ revoked: z.boolean() }),
  'connection.revokeAll': z.strictObject({ revoked: z.number().int().nonnegative() }),
} as const;

export type ConnectionChannel = keyof typeof connectionRequestSchemas;
export type ConnectionListResponse = z.output<(typeof connectionResponseSchemas)['connection.list']>;
export type ConnectionRevokeResponse = z.output<(typeof connectionResponseSchemas)['connection.revoke']>;
export type ConnectionRevokeAllResponse = z.output<(typeof connectionResponseSchemas)['connection.revokeAll']>;

/**
 * Why connection.connect did not finish: the person said no or closed the page (DENIED), the
 * sign-in took too long (TIMEOUT), another sign-in is still open (BUSY), the server does not offer
 * a sign-in this app can use (UNSUPPORTED), or it could not be reached or answered wrongly (FAILED).
 */
export const CONNECTION_ERROR_CODES = Object.freeze([
  'CONNECT_DENIED',
  'CONNECT_TIMEOUT',
  'CONNECT_BUSY',
  'CONNECT_UNSUPPORTED',
  'CONNECT_FAILED',
] as const);
export type ConnectionErrorCode = (typeof CONNECTION_ERROR_CODES)[number];
