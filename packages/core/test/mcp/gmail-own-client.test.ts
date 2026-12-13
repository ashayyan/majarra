/**
 * P6-B5: Gmail through the person's own Google Cloud client. The sign-in goes to Google's fixed
 * endpoints with PKCE and a loopback redirect (RFC 8252), asks only for reading and drafting
 * mail, and sends the client secret to Google's token endpoint and nowhere else. Nothing here
 * calls Google: the token endpoint is a fake fetch, and the "browser" calls the loopback listener.
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  GMAIL_MCP_URL,
  GMAIL_SCOPES,
  GOOGLE_AUTH_SERVER,
  GOOGLE_REVOKE_URL,
  buildGoogleAuthorizationUrl,
  isGoogleClientId,
  isGoogleClientSecret,
  signInWithOwnGoogleClient,
} from '../../src/mcp/google/gmail-own-client.js';
import { McpError } from '../../src/mcp/client/mcp-errors.js';

// Built at run time so no secret-shaped text sits in the source (secret scanners).
const CLIENT_ID = ['123456789012', 'abcdefghijklmnopqrstuvwxyz012345.apps.googleusercontent.com'].join('-');
const CLIENT_SECRET = ['GOCSPX', 'NotARealSecretAtAll0123456'].join('-');
const ACCESS = 'ya29-test-access-0000';
const REFRESH = 'refresh-test-0000';
const READ = 'https://www.googleapis.com/auth/gmail.readonly';
const COMPOSE = 'https://www.googleapis.com/auth/gmail.compose';

describe('Google client shapes', () => {
  it('takes a Desktop client id and a GOCSPX secret, and nothing else', () => {
    expect(isGoogleClientId(CLIENT_ID)).toBe(true);
    for (const bad of ['', 'abc', `${CLIENT_ID} `, `https://x/${CLIENT_ID}`, CLIENT_ID.replace('.apps.', '.evil.'), CLIENT_SECRET]) {
      expect(isGoogleClientId(bad), bad).toBe(false);
    }
    expect(isGoogleClientSecret(CLIENT_SECRET)).toBe(true);
    for (const bad of ['', 'GOCSPX-', 'GOCSPX-short', `${CLIENT_SECRET}\nmore`, CLIENT_ID, 'sk-ant-0000000000000000000000']) {
      expect(isGoogleClientSecret(bad), bad).toBe(false);
    }
  });
});

describe('the Gmail connector is fixed', () => {
  it('uses Google’s own endpoints and the endpoint for apps without form questions', () => {
    expect(GMAIL_MCP_URL).toBe('https://gmailmcp.googleapis.com/mcp/v1self');
    expect(GOOGLE_AUTH_SERVER.authorizationEndpoint).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(GOOGLE_AUTH_SERVER.tokenEndpoint).toBe('https://oauth2.googleapis.com/token');
    expect(GOOGLE_REVOKE_URL).toBe('https://oauth2.googleapis.com/revoke');
  });

  it('asks only to read mail and to write drafts: no modify, no settings, no full access', () => {
    expect([...GMAIL_SCOPES]).toEqual([READ, COMPOSE]);
  });
});

describe('buildGoogleAuthorizationUrl', () => {
  it('carries the client id, the loopback address, the S256 challenge, the state and the two scopes, never the secret', () => {
    const url = new URL(
      buildGoogleAuthorizationUrl({ clientId: CLIENT_ID, redirectUri: 'http://127.0.0.1:5555/callback', challenge: 'chal', state: 'st' }),
    );
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    const q = url.searchParams;
    expect(q.get('response_type')).toBe('code');
    expect(q.get('client_id')).toBe(CLIENT_ID);
    expect(q.get('redirect_uri')).toBe('http://127.0.0.1:5555/callback');
    expect(q.get('code_challenge')).toBe('chal');
    expect(q.get('code_challenge_method')).toBe('S256');
    expect(q.get('state')).toBe('st');
    expect(q.get('scope')).toBe(`${READ} ${COMPOSE}`);
    // A refresh token, so the person is not asked again every hour.
    expect(q.get('access_type')).toBe('offline');
    expect(q.get('prompt')).toBe('consent');
    expect(url.toString()).not.toContain('GOCSPX');
    expect(q.has('resource')).toBe(false);
  });
});

interface TokenCall {
  url: string;
  form: URLSearchParams;
  authorization: string | null;
}

/** A fake token endpoint. */
function tokenEndpoint(answer: { status: number; body: Record<string, unknown> }) {
  const calls: TokenCall[] = [];
  const fetchFake = (async (url: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    calls.push({ url: String(url), form: new URLSearchParams(String(init.body)), authorization: headers.get('authorization') });
    return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
  return { calls, fetchFake };
}

/** The person's browser: Google sends it back to the loopback address with these answers, in order. */
function browser(answers: (query: URLSearchParams) => Record<string, string>[]) {
  const opened: string[] = [];
  const open = async (raw: string) => {
    opened.push(raw);
    const url = new URL(raw);
    const redirect = url.searchParams.get('redirect_uri') as string;
    for (const params of answers(url.searchParams)) {
      const back = new URL(redirect);
      for (const [k, v] of Object.entries(params)) back.searchParams.set(k, v);
      await fetch(back);
    }
  };
  return { opened, open };
}

const ok = { status: 200, body: { access_token: ACCESS, token_type: 'Bearer', expires_in: 3599, refresh_token: REFRESH, scope: `${READ} ${COMPOSE}` } };

describe('signInWithOwnGoogleClient', () => {
  it('signs in in the browser with PKCE and a loopback redirect, and exchanges the code at Google with the secret', async () => {
    const token = tokenEndpoint(ok);
    const b = browser((q) => [
      // Someone else's answer first: ignored, the wait goes on.
      { state: 'not-ours', code: 'evil' },
      { state: q.get('state') as string, code: 'the-code' },
    ]);
    const result = await signInWithOwnGoogleClient({ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, openBrowser: b.open }, { fetch: token.fetchFake, now: () => 1_000 });

    expect(b.opened).toHaveLength(1);
    const asked = new URL(b.opened[0] as string);
    expect(asked.host).toBe('accounts.google.com');
    expect(asked.searchParams.get('redirect_uri')).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);

    expect(token.calls).toHaveLength(1);
    const call = token.calls[0] as TokenCall;
    expect(call.url).toBe('https://oauth2.googleapis.com/token');
    expect(call.form.get('grant_type')).toBe('authorization_code');
    expect(call.form.get('code')).toBe('the-code');
    expect(call.form.get('redirect_uri')).toBe(asked.searchParams.get('redirect_uri'));
    const verifier = call.form.get('code_verifier') as string;
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(createHash('sha256').update(verifier).digest('base64url')).toBe(asked.searchParams.get('code_challenge'));
    expect(call.form.has('resource')).toBe(false);
    expect(call.authorization).toBe(`Basic ${Buffer.from(`${encodeURIComponent(CLIENT_ID)}:${encodeURIComponent(CLIENT_SECRET)}`).toString('base64')}`);

    expect(result.tokens).toEqual({ accessToken: ACCESS, tokenType: 'Bearer', expiresAt: 1_000 + 3_599_000, refreshToken: REFRESH, scope: `${READ} ${COMPOSE}` });
    expect(result.client).toEqual({ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET });
    // Google takes no resource indicator: kept on the server's details, so a refresh sends none either.
    expect(result.discovery).toEqual({ resource: GMAIL_MCP_URL, authServer: GOOGLE_AUTH_SERVER, scopes: GMAIL_SCOPES });
    expect(GOOGLE_AUTH_SERVER.noResourceIndicator).toBe(true);
  });

  it('keeps a sign-in where the person left out drafts, but not one without reading', async () => {
    const readOnly = tokenEndpoint({ status: 200, body: { ...ok.body, scope: READ } });
    const pass = browser((q) => [{ state: q.get('state') as string, code: 'c' }]);
    await expect(signInWithOwnGoogleClient({ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, openBrowser: pass.open }, { fetch: readOnly.fetchFake })).resolves.toBeTruthy();

    const composeOnly = tokenEndpoint({ status: 200, body: { ...ok.body, scope: COMPOSE } });
    const again = browser((q) => [{ state: q.get('state') as string, code: 'c' }]);
    const failed = await signInWithOwnGoogleClient({ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, openBrowser: again.open }, { fetch: composeOnly.fetchFake }).catch((e: unknown) => e);
    expect(failed).toBeInstanceOf(McpError);
    expect((failed as McpError).code).toBe('AUTH_REQUIRED');
    expect(String((failed as McpError).message)).not.toContain(ACCESS);
  });

  it('reports a refused consent and a refused code without calling the token endpoint twice', async () => {
    const token = tokenEndpoint(ok);
    const denied = browser((q) => [{ state: q.get('state') as string, error: 'access_denied' }]);
    const e1 = await signInWithOwnGoogleClient({ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, openBrowser: denied.open }, { fetch: token.fetchFake }).catch((e: unknown) => e);
    expect((e1 as McpError).code).toBe('AUTH_REQUIRED');
    expect(token.calls).toHaveLength(0);

    const refused = tokenEndpoint({ status: 400, body: { error: 'invalid_grant' } });
    const b = browser((q) => [{ state: q.get('state') as string, code: 'c' }]);
    const e2 = await signInWithOwnGoogleClient({ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, openBrowser: b.open }, { fetch: refused.fetchFake }).catch((e: unknown) => e);
    expect((e2 as McpError).code).toBe('AUTH_REQUIRED');
    expect(refused.calls).toHaveLength(1);
  });

  it('stops when asked, and refuses a client id or secret of the wrong shape before anything opens', async () => {
    const token = tokenEndpoint(ok);
    const controller = new AbortController();
    const never = async () => {
      controller.abort();
    };
    const stopped = await signInWithOwnGoogleClient(
      { clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, openBrowser: never, signal: controller.signal },
      { fetch: token.fetchFake },
    ).catch((e: unknown) => e);
    expect((stopped as McpError).code).toBe('ABORTED');

    const opened: string[] = [];
    const bad = await signInWithOwnGoogleClient({ clientId: 'nope', clientSecret: CLIENT_SECRET, openBrowser: (u) => void opened.push(u) }, { fetch: token.fetchFake }).catch(
      (e: unknown) => e,
    );
    expect((bad as McpError).code).toBe('BAD_URL');
    const badSecret = await signInWithOwnGoogleClient({ clientId: CLIENT_ID, clientSecret: 'x', openBrowser: (u) => void opened.push(u) }, { fetch: token.fetchFake }).catch(
      (e: unknown) => e,
    );
    expect((badSecret as McpError).code).toBe('BAD_URL');
    expect(opened).toHaveLength(0);
    expect(token.calls).toHaveLength(0);
  });
});
