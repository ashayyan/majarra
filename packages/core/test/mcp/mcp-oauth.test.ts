import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import {
  authServerMetadataUrls,
  canonicalResource,
  createPkce,
  discoverMcpAuth,
  McpClient,
  McpError,
  openHttpChannel,
  protectedResourceMetadataUrls,
  readAuthServerMetadata,
  refreshTokens,
  signInToMcpServer,
  startLoopbackRedirect,
  tokenExpired,
} from '../../src/index.js';

/**
 * P6-B1 sign-in: an OAuth stub (authorization server and MCP resource server on one local port)
 * checks the PKCE verifier against the challenge, the resource indicator and the redirect address;
 * the "browser" is a fetch that follows the authorization redirect to the loopback listener.
 */

const closers: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  while (closers.length > 0) await closers.pop()?.();
});

interface Stub {
  base: string;
  mcp: string;
  /** What the stub saw, for assertions. */
  log: { path: string; method: string; body: string; headers: IncomingMessage['headers'] }[];
  opts: StubOptions;
}
interface StubOptions {
  s256: boolean;
  registration: boolean;
  wrongIssuer: boolean;
  wrongResource: boolean;
  deny: boolean;
  rotate: boolean;
}

async function oauthStub(): Promise<Stub> {
  const opts: StubOptions = { s256: true, registration: true, wrongIssuer: false, wrongResource: false, deny: false, rotate: true };
  const log: Stub['log'] = [];
  const codes = new Map<string, { challenge: string; redirect: string; resource: string; clientId: string }>();
  const access = new Set<string>();
  let n = 0;
  let base = '';
  const json = (res: ServerResponse, status: number, body: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      const url = new URL(req.url ?? '/', base);
      log.push({ path: url.pathname, method: req.method ?? '', body, headers: req.headers });
      switch (url.pathname) {
        case '/.well-known/oauth-protected-resource/mcp':
          return json(res, 200, { resource: opts.wrongResource ? 'https://other.example/mcp' : `${base}/mcp`, authorization_servers: [`${base}/auth`], scopes_supported: ['read'] });
        case '/.well-known/oauth-authorization-server/auth':
          return json(res, 200, {
            issuer: opts.wrongIssuer ? 'https://evil.example' : `${base}/auth`,
            authorization_endpoint: `${base}/auth/authorize`,
            token_endpoint: `${base}/auth/token`,
            ...(opts.registration && { registration_endpoint: `${base}/auth/register` }),
            code_challenge_methods_supported: opts.s256 ? ['S256'] : ['plain'],
          });
        case '/auth/register': {
          const meta = JSON.parse(body) as { redirect_uris: string[]; token_endpoint_auth_method: string };
          return json(res, 201, { client_id: `client-${meta.redirect_uris.length}-${meta.token_endpoint_auth_method}` });
        }
        case '/auth/authorize': {
          const p = url.searchParams;
          const redirect = new URL(p.get('redirect_uri') ?? '');
          redirect.searchParams.set('state', p.get('state') ?? '');
          if (opts.deny || p.get('code_challenge_method') !== 'S256') redirect.searchParams.set('error', 'access_denied');
          else {
            const code = `code-${(n += 1)}`;
            codes.set(code, { challenge: p.get('code_challenge') ?? '', redirect: p.get('redirect_uri') ?? '', resource: p.get('resource') ?? '', clientId: p.get('client_id') ?? '' });
            redirect.searchParams.set('code', code);
          }
          return res.writeHead(302, { location: redirect.toString() }).end();
        }
        case '/auth/token': {
          const p = new URLSearchParams(body);
          if (p.get('grant_type') === 'refresh_token') {
            if (p.get('refresh_token') !== 'refresh-1') return json(res, 400, { error: 'invalid_grant' });
            const token = `access-${(n += 1)}`;
            access.add(token);
            return json(res, 200, { access_token: token, token_type: 'bearer', expires_in: 3600, ...(opts.rotate && { refresh_token: 'refresh-2' }) });
          }
          const grant = codes.get(p.get('code') ?? '');
          codes.delete(p.get('code') ?? '');
          const verifier = p.get('code_verifier') ?? '';
          const ok =
            grant &&
            createHash('sha256').update(verifier).digest('base64url') === grant.challenge &&
            grant.redirect === p.get('redirect_uri') &&
            grant.resource === p.get('resource') &&
            grant.clientId === p.get('client_id');
          if (!ok) return json(res, 400, { error: 'invalid_grant' });
          const token = `access-${(n += 1)}`;
          access.add(token);
          return json(res, 200, { access_token: token, token_type: 'Bearer', expires_in: 60, refresh_token: 'refresh-1', scope: 'read' });
        }
        case '/mcp': {
          const auth = req.headers.authorization ?? '';
          if (!access.has(auth.replace(/^Bearer /, ''))) {
            return res.writeHead(401, { 'www-authenticate': `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"` }).end();
          }
          const msg = JSON.parse(body) as { id?: number; method: string };
          if (msg.id === undefined) return res.writeHead(202).end();
          const result = msg.method === 'initialize' ? { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'notes', version: '1' } } : { tools: [] };
          return json(res, 200, { jsonrpc: '2.0', id: msg.id, result });
        }
        default:
          return json(res, 404, {});
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  closers.push(
    () =>
      new Promise<void>((r) => {
        server.closeAllConnections();
        server.close(() => r());
      }),
  );
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { base, mcp: `${base}/mcp`, log, opts };
}

/** The person's browser: open the authorization address and follow its redirect to the listener. */
async function browser(url: string): Promise<void> {
  const answer = await fetch(url, { redirect: 'manual' });
  const location = answer.headers.get('location');
  if (location) await fetch(location);
}

const codeOf = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'resolved';
  } catch (e) {
    return e instanceof McpError ? e.code : `other: ${String(e)}`;
  }
};

describe('MCP sign-in (P6-B1)', () => {
  it('follows a 401 to discovery, registers, signs in through the browser with PKCE and connects with the token', async () => {
    const stub = await oauthStub();
    // Unsigned: the server asks for a sign-in and says where its metadata is.
    const first = openHttpChannel({ url: stub.mcp });
    closers.push(() => first.close());
    const refused = await McpClient.connect(first).catch((e: unknown) => e);
    expect(refused).toMatchObject({ code: 'AUTH_REQUIRED' });
    const resourceMetadataUrl = (refused as McpError).extra.resourceMetadata as string;

    let opened = '';
    const result = await signInToMcpServer({
      serverUrl: stub.mcp,
      resourceMetadataUrl,
      openBrowser: async (url) => {
        opened = url;
        await browser(url);
      },
    });
    expect(result.client.clientId).toBe('client-1-none');
    expect(result.tokens).toMatchObject({ tokenType: 'Bearer', refreshToken: 'refresh-1', scope: 'read' });
    expect(result.discovery.resource).toBe(stub.mcp);
    const auth = new URL(opened);
    expect(auth.searchParams.get('code_challenge_method')).toBe('S256');
    expect(auth.searchParams.get('resource')).toBe(stub.mcp);
    expect(auth.searchParams.get('scope')).toBe('read');
    expect(auth.searchParams.get('redirect_uri')).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);
    // The verifier went only to the token endpoint, never in the browser address.
    const tokenCall = stub.log.find((l) => l.path === '/auth/token');
    const verifier = new URLSearchParams(tokenCall?.body).get('code_verifier') ?? '';
    expect(verifier.length).toBeGreaterThanOrEqual(43);
    expect(opened).not.toContain(verifier);

    const channel = openHttpChannel({ url: stub.mcp, authorization: () => `Bearer ${result.tokens.accessToken}` });
    closers.push(() => channel.close());
    const client = await McpClient.connect(channel);
    expect(client.server.name).toBe('notes');
  });

  it('refreshes the token, keeps a rotated refresh token, and says to sign in again when it is dead', async () => {
    const stub = await oauthStub();
    const discovery = await discoverMcpAuth(stub.mcp);
    const client = { clientId: 'c' };
    const fresh = await refreshTokens({ authServer: discovery.authServer, client, refreshToken: 'refresh-1', resource: discovery.resource });
    expect(fresh.refreshToken).toBe('refresh-2');
    stub.opts.rotate = false;
    const kept = await refreshTokens({ authServer: discovery.authServer, client, refreshToken: 'refresh-1', resource: discovery.resource });
    expect(kept.refreshToken).toBe('refresh-1');
    expect(await codeOf(refreshTokens({ authServer: discovery.authServer, client, refreshToken: 'stale', resource: discovery.resource }))).toBe('AUTH_REQUIRED');
    expect(new URLSearchParams(stub.log.at(-1)?.body).get('resource')).toBe(stub.mcp);
  });

  it('refuses metadata about another server, another issuer, or without PKCE S256', async () => {
    const stub = await oauthStub();
    stub.opts.wrongResource = true;
    expect(await codeOf(discoverMcpAuth(stub.mcp))).toBe('PROTOCOL');
    stub.opts.wrongResource = false;
    stub.opts.wrongIssuer = true;
    expect(await codeOf(discoverMcpAuth(stub.mcp))).toBe('PROTOCOL');
    stub.opts.wrongIssuer = false;
    stub.opts.s256 = false;
    expect(await codeOf(discoverMcpAuth(stub.mcp))).toBe('PROTOCOL');
  });

  it('uses a saved client without registering, and reports a refused sign-in', async () => {
    const stub = await oauthStub();
    stub.opts.registration = false;
    const result = await signInToMcpServer({ serverUrl: stub.mcp, client: { clientId: 'saved' }, openBrowser: browser });
    expect(result.client.clientId).toBe('saved');
    expect(stub.log.some((l) => l.path === '/auth/register')).toBe(false);
    stub.opts.deny = true;
    expect(await codeOf(signInToMcpServer({ serverUrl: stub.mcp, client: { clientId: 'saved' }, openBrowser: browser }))).toBe('AUTH_REQUIRED');
    stub.opts.deny = false;
    expect(await codeOf(signInToMcpServer({ serverUrl: stub.mcp, openBrowser: browser }))).toBe('PROTOCOL');
  });

  it('times out or stops a sign-in that never comes back, and survives a browser that cannot open', async () => {
    const stub = await oauthStub();
    expect(await codeOf(signInToMcpServer({ serverUrl: stub.mcp, openBrowser: () => undefined, timeoutMs: 100 }))).toBe('TIMEOUT');
    const controller = new AbortController();
    const stopped = signInToMcpServer({ serverUrl: stub.mcp, openBrowser: () => controller.abort(), signal: controller.signal });
    expect(await codeOf(stopped)).toBe('ABORTED');
    const failing = signInToMcpServer({
      serverUrl: stub.mcp,
      openBrowser: () => {
        throw new Error('no browser');
      },
    });
    expect(await codeOf(failing)).toBe('other: Error: no browser');
  });
});

describe('the loopback listener', () => {
  it('hears only GET /callback with the right state, and ignores everything else', async () => {
    const loopback = await startLoopbackRedirect();
    closers.push(() => loopback.close());
    const code = loopback.waitForCode('s-1', { timeoutMs: 2000 });
    const base = loopback.redirectUri.replace('/callback', '');
    expect((await fetch(`${base}/other?code=x&state=s-1`)).status).toBe(404);
    expect((await fetch(`${loopback.redirectUri}?code=x&state=wrong`)).status).toBe(200);
    expect((await fetch(`${loopback.redirectUri}?code=x&state=s-1`, { method: 'POST' })).status).toBe(404);
    const page = await (await fetch(`${loopback.redirectUri}?code=the-code&state=s-1`)).text();
    expect(await code).toBe('the-code');
    expect(page).toContain('close this tab');
    expect(page).not.toContain('the-code');
  });
});

describe('sign-in helpers', () => {
  it('builds the well-known addresses in the order the specs give', () => {
    expect(protectedResourceMetadataUrls('https://a.example/v1/mcp')).toEqual([
      'https://a.example/.well-known/oauth-protected-resource/v1/mcp',
      'https://a.example/.well-known/oauth-protected-resource',
    ]);
    expect(protectedResourceMetadataUrls('https://a.example/')).toEqual(['https://a.example/.well-known/oauth-protected-resource']);
    expect(authServerMetadataUrls('https://auth.example/tenant')).toEqual([
      'https://auth.example/.well-known/oauth-authorization-server/tenant',
      'https://auth.example/.well-known/openid-configuration/tenant',
      'https://auth.example/tenant/.well-known/openid-configuration',
    ]);
    expect(canonicalResource('https://A.example/mcp?x=1#f')).toBe('https://a.example/mcp');
    expect(canonicalResource('https://a.example/')).toBe('https://a.example');
  });

  it('refuses plain-http endpoints off this machine', () => {
    expect(() =>
      readAuthServerMetadata(
        { issuer: 'https://auth.example', authorization_endpoint: 'http://auth.example/authorize', token_endpoint: 'https://auth.example/token', code_challenge_methods_supported: ['S256'] },
        'https://auth.example',
      ),
    ).toThrow(McpError);
  });

  it('makes a fresh verifier each time with its S256 challenge, and knows when a token runs out', () => {
    const a = createPkce();
    const b = createPkce();
    expect(a.verifier).not.toBe(b.verifier);
    expect(a.challenge).toBe(createHash('sha256').update(a.verifier).digest('base64url'));
    expect(tokenExpired({ accessToken: 'x', tokenType: 'Bearer', expiresAt: 100_000 }, 50_000)).toBe(true);
    expect(tokenExpired({ accessToken: 'x', tokenType: 'Bearer', expiresAt: 200_000 }, 50_000)).toBe(false);
    expect(tokenExpired({ accessToken: 'x', tokenType: 'Bearer' }, 50_000)).toBe(false);
  });
});

describe('token answers that carry an error with HTTP 200 (GitHub)', () => {
  const authServer = { issuer: 'https://github.com', authorizationEndpoint: 'https://github.com/login/oauth/authorize', tokenEndpoint: 'https://github.com/login/oauth/access_token', noResourceIndicator: true as const };
  const answer = (body: unknown) => (async () => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch;
  const codeOf = (p: Promise<unknown>) => p.then(() => 'none', (e: unknown) => (e instanceof McpError ? e.code : 'other'));

  it('takes a dead refresh token as a sign-in to do again, and any other error as a failure', async () => {
    const input = { authServer, client: { clientId: 'Ov23liAbCdEfGhIjKlMn' }, refreshToken: 'r', resource: 'https://api.githubcopilot.com/mcp' };
    expect(await codeOf(refreshTokens(input, { fetch: answer({ error: 'bad_refresh_token' }) }))).toBe('AUTH_REQUIRED');
    expect(await codeOf(refreshTokens(input, { fetch: answer({ error: 'invalid_grant' }) }))).toBe('AUTH_REQUIRED');
    expect(await codeOf(refreshTokens(input, { fetch: answer({ error: 'unsupported_grant_type' }) }))).toBe('HTTP');
  });
});
