import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { checkMcpUrl } from './mcp-http.js';
import { McpError } from './mcp-errors.js';

/**
 * Signing in to an MCP server (P6-B1, MCP 2025-06-18 authorization): OAuth 2.1 with PKCE, found
 * by discovery and finished in the person's own browser.
 *
 * 1. Protected resource metadata (RFC 9728) names the server's authorization server.
 * 2. Authorization server metadata (RFC 8414, or OpenID discovery) gives its endpoints. PKCE with
 *    S256 is required; a server that does not say it supports S256 is refused.
 * 3. Dynamic client registration (RFC 7591) when there is no saved client and the server offers it.
 * 4. The person signs in in their default browser (RFC 8252: never an embedded web view); the
 *    answer comes back to a one-time listener on 127.0.0.1, checked against a random state.
 * 5. The code is exchanged with the PKCE verifier and the resource indicator (RFC 8707), so the
 *    token is only good for this server.
 *
 * Tokens come back to the caller and nowhere else: this module never logs or stores one. Keeping
 * them (the vault) is the connection store's job (P6-B2).
 */

/** Largest metadata or token answer read, in bytes. */
export const OAUTH_MAX_BYTES = 64 * 1024;
/** How long the browser sign-in may take before the listener gives up. */
export const OAUTH_SIGN_IN_TIMEOUT_MS = 5 * 60_000;

export interface AuthServerMetadata {
  readonly issuer: string;
  readonly authorizationEndpoint: string;
  readonly tokenEndpoint: string;
  readonly registrationEndpoint?: string;
  readonly scopesSupported?: readonly string[];
  /**
   * Set only for a fixed, known server that takes no RFC 8707 resource indicator (Google, P6-B5):
   * the token requests then leave it out. Discovery never sets it.
   */
  readonly noResourceIndicator?: true;
}

export interface McpAuthDiscovery {
  /** The canonical address of the MCP server, sent as the RFC 8707 resource. */
  readonly resource: string;
  readonly authServer: AuthServerMetadata;
  /** Scopes the server says it uses (RFC 9728 scopes_supported), when it says. */
  readonly scopes?: readonly string[];
}

/** A registered (or pre-configured) OAuth client for one authorization server. */
export interface OAuthClient {
  readonly clientId: string;
  /** Only when the server issued one; a public client (the usual case) has none. */
  readonly clientSecret?: string;
}

export interface OAuthTokens {
  readonly accessToken: string;
  readonly tokenType: 'Bearer';
  /** When the access token stops working, ms since the epoch; undefined when the server did not say. */
  readonly expiresAt?: number;
  readonly refreshToken?: string;
  readonly scope?: string;
}

export interface OAuthDeps {
  /** Default globalThis.fetch. */
  readonly fetch?: typeof fetch;
  /** Now, for expiry; default Date.now. */
  readonly now?: () => number;
}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const strings = (v: unknown): string[] | undefined => (Array.isArray(v) && v.every((s) => typeof s === 'string') ? (v as string[]) : undefined);

/** An endpoint the client may call: https, or http on this machine (checkMcpUrl's rule). */
function endpoint(raw: unknown, what: string): string {
  if (typeof raw !== 'string') throw new McpError('PROTOCOL', `The ${what} is missing`);
  try {
    return checkMcpUrl(raw).toString();
  } catch {
    throw new McpError('BAD_URL', `The ${what} is not an https address`);
  }
}

export async function readJson(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) return null;
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > OAUTH_MAX_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw new McpError('TOO_LARGE', 'The answer is too large');
    }
    parts.push(value);
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString('utf8'));
  } catch {
    throw new McpError('PROTOCOL', 'The answer is not JSON');
  }
}

/** GET a JSON document; null for a 404 (so discovery can try the next address). */
async function getJson(doFetch: typeof fetch, url: string): Promise<unknown> {
  const response = await doFetch(url, { headers: { accept: 'application/json' }, redirect: 'error' }).catch(() => {
    throw new McpError('CLOSED', 'The server could not be reached');
  });
  if (response.status === 404) {
    await response.body?.cancel().catch(() => undefined);
    return null;
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new McpError('HTTP', `The server answered HTTP ${response.status}`, { status: response.status });
  }
  return readJson(response);
}

/** The server address without query or fragment: what RFC 8707 and RFC 9728 compare. */
export function canonicalResource(serverUrl: string): string {
  const url = checkMcpUrl(serverUrl);
  url.hash = '';
  url.search = '';
  const text = url.toString();
  return url.pathname === '/' ? text.slice(0, -1) : text;
}

/** RFC 9728 section 3: /.well-known/oauth-protected-resource, with the resource's path after it. */
export function protectedResourceMetadataUrls(serverUrl: string): string[] {
  const url = checkMcpUrl(serverUrl);
  const path = url.pathname === '/' ? '' : url.pathname.replace(/\/$/, '');
  const urls = [`${url.origin}/.well-known/oauth-protected-resource${path}`];
  if (path) urls.push(`${url.origin}/.well-known/oauth-protected-resource`);
  return urls;
}

/** RFC 8414 section 3 and OpenID discovery, in the order the MCP spec gives. */
export function authServerMetadataUrls(issuer: string): string[] {
  const url = checkMcpUrl(issuer);
  const path = url.pathname === '/' ? '' : url.pathname.replace(/\/$/, '');
  if (!path) return [`${url.origin}/.well-known/oauth-authorization-server`, `${url.origin}/.well-known/openid-configuration`];
  return [
    `${url.origin}/.well-known/oauth-authorization-server${path}`,
    `${url.origin}/.well-known/openid-configuration${path}`,
    `${url.origin}${path}/.well-known/openid-configuration`,
  ];
}

const sameIssuer = (a: string, b: string) => a.replace(/\/$/, '') === b.replace(/\/$/, '');

/** Read and check authorization server metadata for `issuer`. */
export function readAuthServerMetadata(raw: unknown, issuer: string): AuthServerMetadata {
  if (!isObject(raw)) throw new McpError('PROTOCOL', 'The authorization server metadata is not an object');
  // RFC 8414 section 3.3: the document must name the issuer it was fetched for.
  if (typeof raw['issuer'] !== 'string' || !sameIssuer(raw['issuer'], issuer)) {
    throw new McpError('PROTOCOL', 'The authorization server metadata names another issuer');
  }
  const methods = strings(raw['code_challenge_methods_supported']);
  if (!methods?.includes('S256')) throw new McpError('PROTOCOL', 'The authorization server does not support PKCE with S256');
  const scopes = strings(raw['scopes_supported']);
  return {
    issuer: raw['issuer'],
    authorizationEndpoint: endpoint(raw['authorization_endpoint'], 'authorization endpoint'),
    tokenEndpoint: endpoint(raw['token_endpoint'], 'token endpoint'),
    ...(raw['registration_endpoint'] !== undefined && { registrationEndpoint: endpoint(raw['registration_endpoint'], 'registration endpoint') }),
    ...(scopes && { scopesSupported: scopes }),
  };
}

/**
 * Find how to sign in to an MCP server: its protected resource metadata (from the 401's
 * resource_metadata address when there was one), then its authorization server's metadata.
 */
export async function discoverMcpAuth(serverUrl: string, options: OAuthDeps & { resourceMetadataUrl?: string } = {}): Promise<McpAuthDiscovery> {
  const doFetch = options.fetch ?? globalThis.fetch.bind(globalThis);
  const resource = canonicalResource(serverUrl);
  const candidates = options.resourceMetadataUrl ? [endpoint(options.resourceMetadataUrl, 'resource metadata address')] : protectedResourceMetadataUrls(serverUrl);
  let prm: unknown = null;
  for (const url of candidates) {
    prm = await getJson(doFetch, url);
    if (prm !== null) break;
  }
  if (!isObject(prm)) throw new McpError('PROTOCOL', 'The server publishes no protected resource metadata');
  // RFC 9728 section 3.3: the metadata must be about this very server.
  if (typeof prm['resource'] !== 'string' || canonicalResource(prm['resource']) !== resource) {
    throw new McpError('PROTOCOL', 'The protected resource metadata is about another server');
  }
  const servers = strings(prm['authorization_servers']);
  const issuer = servers?.[0];
  if (!issuer) throw new McpError('PROTOCOL', 'The server names no authorization server');
  endpoint(issuer, 'authorization server');
  let asm: unknown = null;
  for (const url of authServerMetadataUrls(issuer)) {
    asm = await getJson(doFetch, url);
    if (asm !== null) break;
  }
  if (asm === null) throw new McpError('PROTOCOL', 'The authorization server publishes no metadata');
  const scopes = strings(prm['scopes_supported']);
  return { resource, authServer: readAuthServerMetadata(asm, issuer), ...(scopes && { scopes }) };
}

/** RFC 7591: register Majarra as a public client for this redirect address. */
export async function registerClient(
  authServer: AuthServerMetadata,
  options: OAuthDeps & { redirectUri: string; clientName?: string },
): Promise<OAuthClient> {
  if (!authServer.registrationEndpoint) throw new McpError('PROTOCOL', 'The authorization server does not offer registration');
  const doFetch = options.fetch ?? globalThis.fetch.bind(globalThis);
  const response = await doFetch(authServer.registrationEndpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      client_name: options.clientName ?? 'Majarra',
      redirect_uris: [options.redirectUri],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    }),
    redirect: 'error',
  }).catch(() => {
    throw new McpError('CLOSED', 'The authorization server could not be reached');
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new McpError('HTTP', `Registration answered HTTP ${response.status}`, { status: response.status });
  }
  const raw = await readJson(response);
  if (!isObject(raw) || typeof raw['client_id'] !== 'string' || raw['client_id'] === '') throw new McpError('PROTOCOL', 'Registration gave no client id');
  return { clientId: raw['client_id'], ...(typeof raw['client_secret'] === 'string' && { clientSecret: raw['client_secret'] }) };
}

export interface Pkce {
  readonly verifier: string;
  readonly challenge: string;
}

/** RFC 7636: a 43-character verifier from 32 random bytes and its S256 challenge. */
export function createPkce(): Pkce {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

export function buildAuthorizationUrl(input: {
  authServer: AuthServerMetadata;
  client: OAuthClient;
  redirectUri: string;
  pkce: Pkce;
  state: string;
  resource: string;
  scopes?: readonly string[];
}): string {
  const url = new URL(input.authServer.authorizationEndpoint);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', input.client.clientId);
  url.searchParams.set('redirect_uri', input.redirectUri);
  url.searchParams.set('code_challenge', input.pkce.challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('state', input.state);
  url.searchParams.set('resource', input.resource);
  if (input.scopes && input.scopes.length > 0) url.searchParams.set('scope', input.scopes.join(' '));
  return url.toString();
}

export function readTokens(raw: unknown, now: number, previousRefresh?: string): OAuthTokens {
  if (!isObject(raw) || typeof raw['access_token'] !== 'string' || raw['access_token'] === '') throw new McpError('PROTOCOL', 'The token answer has no access token');
  // Slack names its user tokens' type "user"; they are sent as bearer tokens all the same.
  const type = typeof raw['token_type'] === 'string' ? raw['token_type'].toLowerCase() : '';
  if (type !== 'bearer' && type !== 'user') throw new McpError('PROTOCOL', 'The token is not a bearer token');
  const expiresIn = raw['expires_in'];
  const refresh = typeof raw['refresh_token'] === 'string' && raw['refresh_token'] !== '' ? raw['refresh_token'] : previousRefresh;
  return {
    accessToken: raw['access_token'],
    tokenType: 'Bearer',
    ...(typeof expiresIn === 'number' && expiresIn > 0 && { expiresAt: now + expiresIn * 1000 }),
    ...(refresh !== undefined && { refreshToken: refresh }),
    ...(typeof raw['scope'] === 'string' && { scope: raw['scope'] }),
  };
}

/** invalid_grant (RFC 6749), GitHub's bad_refresh_token or Slack's invalid_refresh_token: the code or refresh token is dead, sign in again. */
const DEAD_GRANT = new Set(['invalid_grant', 'bad_refresh_token', 'invalid_refresh_token']);

async function tokenRequest(authServer: AuthServerMetadata, client: OAuthClient, form: Record<string, string>, deps: OAuthDeps, previousRefresh?: string): Promise<OAuthTokens> {
  const doFetch = deps.fetch ?? globalThis.fetch.bind(globalThis);
  const body = new URLSearchParams({ ...form, client_id: client.clientId });
  // An authorization server that takes no resource indicator (Google, P6-B5) is not sent one.
  if (authServer.noResourceIndicator === true) body.delete('resource');
  const headers: Record<string, string> = { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' };
  if (client.clientSecret !== undefined) {
    // client_secret_basic (RFC 6749 section 2.3.1): both parts form-encoded first.
    const enc = (s: string) => encodeURIComponent(s).replace(/%20/g, '+');
    headers['authorization'] = `Basic ${Buffer.from(`${enc(client.clientId)}:${enc(client.clientSecret)}`).toString('base64')}`;
  }
  const response = await doFetch(authServer.tokenEndpoint, { method: 'POST', headers, body: body.toString(), redirect: 'error' }).catch(() => {
    throw new McpError('CLOSED', 'The authorization server could not be reached');
  });
  if (!response.ok) {
    const raw = await readJson(response).catch(() => null);
    const code = isObject(raw) && typeof raw['error'] === 'string' ? raw['error'] : '';
    // invalid_grant: the code or the refresh token is no longer good; sign in again.
    throw new McpError(DEAD_GRANT.has(code) ? 'AUTH_REQUIRED' : 'HTTP', `The token request answered HTTP ${response.status}`, { status: response.status, detail: code });
  }
  const raw = await readJson(response);
  // GitHub answers a refused token request with HTTP 200 and an error field (P6-B3).
  if (isObject(raw) && typeof raw['error'] === 'string' && raw['access_token'] === undefined) {
    const code = raw['error'];
    throw new McpError(DEAD_GRANT.has(code) ? 'AUTH_REQUIRED' : 'HTTP', 'The token request was refused', { status: response.status, detail: code });
  }
  return readTokens(raw, (deps.now ?? Date.now)(), previousRefresh);
}

export function exchangeCode(
  input: { authServer: AuthServerMetadata; client: OAuthClient; code: string; pkce: Pkce; redirectUri: string; resource: string },
  deps: OAuthDeps = {},
): Promise<OAuthTokens> {
  return tokenRequest(
    input.authServer,
    input.client,
    { grant_type: 'authorization_code', code: input.code, code_verifier: input.pkce.verifier, redirect_uri: input.redirectUri, resource: input.resource },
    deps,
  );
}

/** A new access token from the refresh token; a server that rotates refresh tokens gives a new one too. */
export function refreshTokens(
  input: { authServer: AuthServerMetadata; client: OAuthClient; refreshToken: string; resource: string },
  deps: OAuthDeps = {},
): Promise<OAuthTokens> {
  return tokenRequest(input.authServer, input.client, { grant_type: 'refresh_token', refresh_token: input.refreshToken, resource: input.resource }, deps, input.refreshToken);
}

/** True when the token is gone or ends within `marginMs` (default one minute). */
export function tokenExpired(tokens: OAuthTokens, now: number, marginMs = 60_000): boolean {
  return tokens.expiresAt !== undefined && tokens.expiresAt - marginMs <= now;
}

/** The page the browser shows once the answer has arrived; no script, nothing from the request. */
const DONE_PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Majarra</title></head><body style="font-family:system-ui,sans-serif;text-align:center;padding:48px">
<p>You're signed in. You can close this tab and go back to Majarra.</p><p dir="rtl" lang="ar">تم تسجيل الدخول. يمكنك إغلاق هذا التبويب والعودة إلى مجرة.</p></body></html>`;
const FAIL_PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Majarra</title></head><body style="font-family:system-ui,sans-serif;text-align:center;padding:48px">
<p>The sign-in didn't finish. Go back to Majarra to try again.</p><p dir="rtl" lang="ar">لم يكتمل تسجيل الدخول. عد إلى مجرة لتحاول مرة أخرى.</p></body></html>`;

export interface LoopbackRedirect {
  /** http://127.0.0.1:<port>/callback, or http://localhost:<port>/callback when asked for. */
  readonly redirectUri: string;
  /** The code from the one answer whose state matches; rejects on an error answer, timeout or abort. */
  waitForCode(state: string, options?: { timeoutMs?: number; signal?: AbortSignal }): Promise<string>;
  close(): Promise<void>;
}

const sameText = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/**
 * RFC 8252 section 7.3: a listener on 127.0.0.1 for the one redirect that ends the sign-in. Only
 * GET /callback on this host and port is heard; anything else is a 404. A provider that matches
 * the redirect exactly (Slack) gets a fixed port and the name localhost; it still listens only on
 * 127.0.0.1. A fixed port another program holds rejects with CLOSED, detail EADDRINUSE.
 */
export async function startLoopbackRedirect(options: { port?: number; host?: '127.0.0.1' | 'localhost' } = {}): Promise<LoopbackRedirect> {
  const hostName = options.host ?? '127.0.0.1';
  let port = 0;
  let deliver: ((query: URLSearchParams) => void) | null = null;
  let cancel: (() => void) | null = null;
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (req.method !== 'GET' || req.headers.host !== `${hostName}:${port}` || url.pathname !== '/callback' || !deliver) {
      res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
      return;
    }
    const ok = url.searchParams.has('code') && !url.searchParams.has('error');
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }).end(ok ? DONE_PAGE : FAIL_PAGE);
    deliver(url.searchParams);
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', (error: NodeJS.ErrnoException) =>
      reject(error.code === 'EADDRINUSE' ? new McpError('CLOSED', 'The sign-in port is in use', { detail: 'EADDRINUSE' }) : error),
    );
    server.listen(options.port ?? 0, '127.0.0.1', () => resolve());
  });
  port = (server.address() as AddressInfo).port;
  const close = () =>
    new Promise<void>((resolve) => {
      deliver = null;
      cancel?.();
      server.closeAllConnections();
      server.close(() => resolve());
    });
  return {
    redirectUri: `http://${hostName}:${port}/callback`,
    waitForCode(state, options = {}) {
      return new Promise((resolve, reject) => {
        const finish = (fn: () => void) => {
          clearTimeout(timer);
          options.signal?.removeEventListener('abort', onAbort);
          deliver = null;
          cancel = null;
          fn();
        };
        cancel = () => finish(() => reject(new McpError('CLOSED', 'The sign-in listener closed')));
        const timer = setTimeout(() => finish(() => reject(new McpError('TIMEOUT', 'The sign-in took too long'))), options.timeoutMs ?? OAUTH_SIGN_IN_TIMEOUT_MS);
        const onAbort = () => finish(() => reject(new McpError('ABORTED', 'The sign-in was stopped')));
        if (options.signal?.aborted) return onAbort();
        options.signal?.addEventListener('abort', onAbort, { once: true });
        deliver = (query) => {
          // A request without our state is someone else's: ignore it and keep waiting.
          const given = query.get('state');
          if (given === null || !sameText(given, state)) return;
          const error = query.get('error');
          if (error !== null) {
            finish(() => reject(new McpError('AUTH_REQUIRED', 'The sign-in was refused', { detail: error })));
            return;
          }
          const code = query.get('code');
          if (!code) {
            finish(() => reject(new McpError('PROTOCOL', 'The sign-in answer has no code')));
            return;
          }
          finish(() => resolve(code));
        };
      });
    },
    close,
  };
}

export interface SignInResult {
  readonly discovery: McpAuthDiscovery;
  readonly client: OAuthClient;
  readonly tokens: OAuthTokens;
}

/**
 * The whole sign-in for one MCP server. `openBrowser` opens the address in the person's default
 * browser (Electron's shell.openExternal); nothing here shows a web page itself.
 */
export async function signInToMcpServer(
  input: {
    serverUrl: string;
    /** From the 401's WWW-Authenticate, when there was one. */
    resourceMetadataUrl?: string;
    /** A client registered earlier with this authorization server; otherwise one is registered now. */
    client?: OAuthClient;
    scopes?: readonly string[];
    openBrowser: (url: string) => Promise<void> | void;
    clientName?: string;
    signal?: AbortSignal;
    timeoutMs?: number;
  },
  deps: OAuthDeps = {},
): Promise<SignInResult> {
  const discovery = await discoverMcpAuth(input.serverUrl, { ...deps, ...(input.resourceMetadataUrl !== undefined && { resourceMetadataUrl: input.resourceMetadataUrl }) });
  const loopback = await startLoopbackRedirect();
  try {
    const client =
      input.client ??
      (await registerClient(discovery.authServer, { ...deps, redirectUri: loopback.redirectUri, ...(input.clientName !== undefined && { clientName: input.clientName }) }));
    const pkce = createPkce();
    const state = randomBytes(32).toString('base64url');
    const scopes = input.scopes ?? discovery.scopes;
    const url = buildAuthorizationUrl({
      authServer: discovery.authServer,
      client,
      redirectUri: loopback.redirectUri,
      pkce,
      state,
      resource: discovery.resource,
      ...(scopes !== undefined && { scopes }),
    });
    const code = loopback.waitForCode(state, {
      ...(input.timeoutMs !== undefined && { timeoutMs: input.timeoutMs }),
      ...(input.signal !== undefined && { signal: input.signal }),
    });
    // Handled here too: if the browser cannot open, the wait is closed below and must not go unheard.
    code.catch(() => undefined);
    // Listening before the browser opens, so a fast answer is not lost.
    await input.openBrowser(url);
    const tokens = await exchangeCode({ authServer: discovery.authServer, client, code: await code, pkce, redirectUri: loopback.redirectUri, resource: discovery.resource }, deps);
    return { discovery, client, tokens };
  } finally {
    await loopback.close();
  }
}
