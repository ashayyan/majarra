/**
 * P6-B3: Slack's MCP server through the person's own Slack app. The sign-in goes to Slack's fixed
 * endpoints with PKCE and no client secret, comes back to a fixed localhost address, and asks only
 * for user scopes. Nothing here calls Slack: the token endpoint is a fake fetch, and the "browser"
 * calls the loopback listener.
 */
import { createHash } from 'node:crypto';
import { request, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { SLACK_MCP_URL, SLACK_REDIRECT_URI } from '@majarra/shared';
import { SLACK_AUTH_SERVER, SLACK_SCOPES, buildSlackAuthorizationUrl, isSlackClientId, signInWithOwnSlackApp } from '../../src/mcp/slack/slack-own-app.js';
import { McpError } from '../../src/mcp/client/mcp-errors.js';

const CLIENT_ID = '2141029472.691202649728';
// Built at run time so no token-shaped text sits in the source.
const ACCESS = ['xoxe', 'xoxp', '1', 'test0000'].join('-');
const REFRESH = ['xoxe', '1', 'refresh0000'].join('-');

/** The browser coming back to the listener, with the Host header a browser sends for localhost. */
function visit(url: string): Promise<number> {
  const u = new URL(url);
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: u.port, path: u.pathname + u.search, headers: { host: u.host } }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on('error', reject);
    req.end();
  });
}

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as AddressInfo;
      s.close(() => resolve(port));
    });
  });

interface TokenCall {
  url: string;
  form: URLSearchParams;
  authorization: string | null;
}

function fakeSlack(answer: (form: URLSearchParams) => unknown) {
  const calls: TokenCall[] = [];
  const fetch = (async (url: string, init?: RequestInit) => {
    const form = new URLSearchParams(String(init?.body));
    calls.push({ url, form, authorization: new Headers(init?.headers).get('authorization') });
    return new Response(JSON.stringify(answer(form)), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof globalThis.fetch;
  return { fetch, calls };
}

const yes = { ok: true, access_token: ACCESS, token_type: 'Bearer', scope: SLACK_SCOPES.join(','), refresh_token: REFRESH, expires_in: 43_200 };

/** Plays the browser: reads Slack's page address, then comes back with a code and Slack's state. */
const browser = (seen: string[], query: (state: string) => string) => async (url: string) => {
  seen.push(url);
  const u = new URL(url);
  void visit(`${u.searchParams.get('redirect_uri') ?? ''}?${query(u.searchParams.get('state') ?? '')}`);
};

describe('the Slack connector is fixed', () => {
  it('uses Slack’s own MCP server and its user-token endpoints, and a fixed localhost redirect', () => {
    expect(SLACK_MCP_URL).toBe('https://mcp.slack.com/mcp');
    expect(SLACK_AUTH_SERVER.authorizationEndpoint).toBe('https://slack.com/oauth/v2_user/authorize');
    expect(SLACK_AUTH_SERVER.tokenEndpoint).toBe('https://slack.com/api/oauth.v2.user.access');
    expect(SLACK_REDIRECT_URI).toBe('http://localhost:47719/callback');
  });

  it('asks for user scopes to search, read and post only: no admin, no files, no writes beyond chat', () => {
    expect(SLACK_SCOPES).toContain('search:read.public');
    expect(SLACK_SCOPES).toContain('chat:write');
    for (const scope of SLACK_SCOPES) expect(scope, scope).toMatch(/^(search:read\.|channels:history|groups:history|mpim:history|im:history|users:read|chat:write)/);
    expect(SLACK_SCOPES.some((s) => /admin|files|write$/.test(s) && s !== 'chat:write')).toBe(false);
  });

  it('takes only a Slack client id', () => {
    expect(isSlackClientId(CLIENT_ID)).toBe(true);
    for (const bad of ['', '123.456', `${CLIENT_ID} `, 'abc.def', ACCESS, 'https://slack.com']) expect(isSlackClientId(bad), bad).toBe(false);
  });
});

describe('buildSlackAuthorizationUrl', () => {
  it('carries the client id, the redirect, the S256 challenge, the state and the user scopes', () => {
    const url = new URL(buildSlackAuthorizationUrl({ clientId: CLIENT_ID, redirectUri: SLACK_REDIRECT_URI, challenge: 'chal', state: 'st' }));
    expect(url.origin + url.pathname).toBe('https://slack.com/oauth/v2_user/authorize');
    const q = url.searchParams;
    expect(q.get('client_id')).toBe(CLIENT_ID);
    expect(q.get('redirect_uri')).toBe(SLACK_REDIRECT_URI);
    expect(q.get('code_challenge')).toBe('chal');
    expect(q.get('code_challenge_method')).toBe('S256');
    expect(q.get('state')).toBe('st');
    expect(q.get('scope')).toBe(SLACK_SCOPES.join(','));
    expect(q.has('user_scope')).toBe(false);
    expect(q.has('client_secret')).toBe(false);
  });
});

describe('signInWithOwnSlackApp', () => {
  it('opens Slack’s page, takes the code on localhost, and trades it with the verifier and no secret', async () => {
    const port = await freePort();
    const slack = fakeSlack(() => yes);
    const seen: string[] = [];
    const result = await signInWithOwnSlackApp(
      { clientId: CLIENT_ID, port, timeoutMs: 5000, openBrowser: browser(seen, (state) => `code=the-code&state=${state}`) },
      { fetch: slack.fetch },
    );
    const page = new URL(seen[0] ?? '');
    expect(page.searchParams.get('redirect_uri')).toBe(`http://localhost:${port}/callback`);
    expect(slack.calls).toHaveLength(1);
    const call = slack.calls[0] as TokenCall;
    expect(call.url).toBe('https://slack.com/api/oauth.v2.user.access');
    expect(call.authorization).toBeNull();
    expect(call.form.get('grant_type')).toBe('authorization_code');
    expect(call.form.get('code')).toBe('the-code');
    expect(call.form.get('client_id')).toBe(CLIENT_ID);
    expect(call.form.get('redirect_uri')).toBe(`http://localhost:${port}/callback`);
    expect(call.form.has('client_secret')).toBe(false);
    expect(call.form.has('resource')).toBe(false);
    const verifier = call.form.get('code_verifier') ?? '';
    expect(createHash('sha256').update(verifier).digest('base64url')).toBe(page.searchParams.get('code_challenge'));
    expect(result.client).toEqual({ clientId: CLIENT_ID });
    expect(result.discovery).toMatchObject({ resource: SLACK_MCP_URL, authServer: SLACK_AUTH_SERVER });
    expect(result.tokens).toMatchObject({ accessToken: ACCESS, refreshToken: REFRESH, tokenType: 'Bearer' });
  });

  it('refuses a sign-in that can neither search nor read', async () => {
    const port = await freePort();
    const slack = fakeSlack(() => ({ ...yes, scope: 'users:read' }));
    await expect(
      signInWithOwnSlackApp({ clientId: CLIENT_ID, port, timeoutMs: 5000, openBrowser: browser([], (s) => `code=c&state=${s}`) }, { fetch: slack.fetch }),
    ).rejects.toMatchObject({ code: 'AUTH_REQUIRED', extra: { detail: 'scope' } });
  });

  it('a no on Slack’s page, or Slack’s ok:false answer, is a refusal', async () => {
    const port = await freePort();
    const slack = fakeSlack(() => yes);
    await expect(
      signInWithOwnSlackApp({ clientId: CLIENT_ID, port, timeoutMs: 5000, openBrowser: browser([], (s) => `error=access_denied&state=${s}`) }, { fetch: slack.fetch }),
    ).rejects.toMatchObject({ code: 'AUTH_REQUIRED' });
    expect(slack.calls).toEqual([]);
    const refused = fakeSlack(() => ({ ok: false, error: 'invalid_client_id' }));
    await expect(
      signInWithOwnSlackApp({ clientId: CLIENT_ID, port, timeoutMs: 5000, openBrowser: browser([], (s) => `code=c&state=${s}`) }, { fetch: refused.fetch }),
    ).rejects.toBeInstanceOf(McpError);
  });

  it('says the port is in use when another program holds it', async () => {
    const holder = createServer();
    await new Promise<void>((r) => holder.listen(0, '127.0.0.1', () => r()));
    const { port } = holder.address() as AddressInfo;
    try {
      await expect(signInWithOwnSlackApp({ clientId: CLIENT_ID, port, openBrowser: () => undefined })).rejects.toMatchObject({
        code: 'CLOSED',
        extra: { detail: 'EADDRINUSE' },
      });
    } finally {
      await new Promise<void>((r) => holder.close(() => r()));
    }
  });

  it('hears only its own host name on the loopback', async () => {
    const port = await freePort();
    const slack = fakeSlack(() => yes);
    let wrongHost = 0;
    await signInWithOwnSlackApp(
      {
        clientId: CLIENT_ID,
        port,
        timeoutMs: 5000,
        openBrowser: async (url) => {
          const state = new URL(url).searchParams.get('state') ?? '';
          wrongHost = await new Promise<number>((resolve, reject) => {
            const req = request({ host: '127.0.0.1', port, path: `/callback?code=c&state=${state}`, headers: { host: `127.0.0.1:${port}` } }, (res) => {
              res.resume();
              resolve(res.statusCode ?? 0);
            });
            req.on('error', reject);
            req.end();
          });
          void visit(`http://localhost:${port}/callback?code=c&state=${state}`);
        },
      },
      { fetch: slack.fetch },
    );
    expect(wrongHost).toBe(404);
  });
});
