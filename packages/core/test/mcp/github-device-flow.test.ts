/**
 * P6-B3: GitHub through the person's own OAuth app and GitHub's device flow. Nothing here calls
 * GitHub: every request goes to a fake fetch that plays GitHub's answers, and the waits between
 * polls are a fake sleep.
 */
import { describe, expect, it } from 'vitest';
import {
  GITHUB_AUTH_SERVER,
  GITHUB_CONNECTION_NAME,
  GITHUB_DEVICE_CODE_URL,
  GITHUB_SCOPES,
  GithubDeviceError,
  signInWithGithubDevice,
} from '../../src/mcp/github/github-device-flow.js';
import { McpError } from '../../src/mcp/client/mcp-errors.js';

// Built at run time so no token-shaped text sits in the source.
const CLIENT_ID = ['Ov23', 'liAbCdEfGhIjKlMn'].join('');
const ACCESS = ['gho', 'access0000000000000000000000000000000'].join('_');
const REFRESH = ['ghr', 'refresh000000000000000000000000000000'].join('_');
const DEVICE = 'd'.repeat(40);

interface Call {
  url: string;
  form: URLSearchParams;
  accept: string | null;
}

/** GitHub's two endpoints, answering from a script: one answer per poll. */
function github(polls: unknown[], deviceAnswer: unknown = { device_code: DEVICE, user_code: 'WDJB-MJHT', verification_uri: 'https://github.com/login/device', expires_in: 900, interval: 5 }) {
  const calls: Call[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    const form = new URLSearchParams(String(init.body));
    calls.push({ url, form, accept: new Headers(init.headers).get('accept') });
    expect(init.redirect).toBe('error');
    const body = url === GITHUB_DEVICE_CODE_URL ? deviceAnswer : polls.shift();
    if (body === undefined) throw new Error('no more answers');
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof globalThis.fetch;
  return { fetch, calls };
}

function harness(polls: unknown[], deviceAnswer?: unknown) {
  const gh = github(polls, deviceAnswer);
  const slept: number[] = [];
  let now = 1_000_000;
  const opened: string[] = [];
  const codes: { userCode: string; expiresAt: number }[] = [];
  const run = (signal?: AbortSignal) =>
    signInWithGithubDevice(
      {
        clientId: CLIENT_ID,
        openBrowser: (url) => {
          opened.push(url);
        },
        onCode: (code) => codes.push(code),
        ...(signal && { signal }),
      },
      {
        fetch: gh.fetch,
        now: () => now,
        sleep: async (ms) => {
          slept.push(ms);
          now += ms;
        },
      },
    );
  return { ...gh, slept, opened, codes, run };
}

const errorOf = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e);

describe('the GitHub connector is fixed', () => {
  it('uses GitHub’s own endpoints and no resource indicator', () => {
    expect(GITHUB_DEVICE_CODE_URL).toBe('https://github.com/login/device/code');
    expect(GITHUB_AUTH_SERVER.tokenEndpoint).toBe('https://github.com/login/oauth/access_token');
    expect(GITHUB_AUTH_SERVER.noResourceIndicator).toBe(true);
    expect(GITHUB_CONNECTION_NAME).toBe('GitHub');
  });

  it('asks only for repositories and an expiring sign-in: no org admin, no workflows, no gists, no delete', () => {
    expect([...GITHUB_SCOPES]).toEqual(['repo', 'offline_access']);
  });
});

describe('signInWithGithubDevice', () => {
  it('shows the code, opens GitHub’s page, polls at GitHub’s pace and returns expiring tokens', async () => {
    const h = harness([
      { error: 'authorization_pending' },
      { error: 'slow_down', interval: 10 },
      { access_token: ACCESS, token_type: 'bearer', scope: 'repo', expires_in: 28_800, refresh_token: REFRESH, refresh_token_expires_in: 15_897_600 },
    ]);
    const result = await h.run();
    expect(h.codes).toEqual([{ userCode: 'WDJB-MJHT', expiresAt: 1_000_000 + 900_000 }]);
    // Majarra's own fixed address, not the one in GitHub's answer.
    expect(h.opened).toEqual(['https://github.com/login/device']);
    expect(h.slept).toEqual([5_000, 5_000, 10_000]);
    const [start, ...polls] = h.calls;
    expect(start?.form.get('client_id')).toBe(CLIENT_ID);
    expect(start?.form.get('scope')).toBe('repo offline_access');
    expect(start?.accept).toBe('application/json');
    for (const poll of polls) {
      expect(poll.url).toBe('https://github.com/login/oauth/access_token');
      expect(poll.form.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:device_code');
      expect(poll.form.get('device_code')).toBe(DEVICE);
      expect(poll.form.has('client_secret')).toBe(false);
    }
    expect(result.client).toEqual({ clientId: CLIENT_ID });
    expect(result.tokens.accessToken).toBe(ACCESS);
    expect(result.tokens.refreshToken).toBe(REFRESH);
    expect(result.tokens.expiresAt).toBe(1_000_000 + 20_000 + 28_800_000);
    expect(result.discovery.resource).toBe('https://api.githubcopilot.com/mcp/');
    expect(result.discovery.authServer).toBe(GITHUB_AUTH_SERVER);
  });

  it('a no on GitHub’s page is a refused sign-in', async () => {
    const e = await errorOf(harness([{ error: 'access_denied' }]).run());
    expect(e).toBeInstanceOf(McpError);
    expect((e as McpError).code).toBe('AUTH_REQUIRED');
  });

  it('a code that ran out is a timeout, also when GitHub keeps saying pending past its end', async () => {
    expect(((await errorOf(harness([{ error: 'expired_token' }]).run())) as McpError).code).toBe('TIMEOUT');
    expect(((await errorOf(harness([{ error: 'token_expired' }]).run())) as McpError).code).toBe('TIMEOUT');
    const pending = Array.from({ length: 400 }, () => ({ error: 'authorization_pending' }));
    const h = harness(pending);
    expect(((await errorOf(h.run())) as McpError).code).toBe('TIMEOUT');
    expect(h.slept.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(900_000);
  });

  it('says plainly when device flow is off or the client id is wrong', async () => {
    const off = await errorOf(harness([], { error: 'device_flow_disabled' }).run());
    expect(off).toBeInstanceOf(GithubDeviceError);
    expect((off as GithubDeviceError).code).toBe('DEVICE_FLOW_OFF');
    const bad = await errorOf(harness([], { error: 'unauthorized_client' }).run());
    expect((bad as GithubDeviceError).code).toBe('BAD_CLIENT');
    const badPoll = await errorOf(harness([{ error: 'incorrect_client_credentials' }]).run());
    expect((badPoll as GithubDeviceError).code).toBe('BAD_CLIENT');
  });

  it('refuses a client id of the wrong shape before calling GitHub', async () => {
    const gh = github([]);
    const e = await errorOf(signInWithGithubDevice({ clientId: 'nope', openBrowser: () => undefined, onCode: () => undefined }, { fetch: gh.fetch }));
    expect((e as GithubDeviceError).code).toBe('BAD_CLIENT');
    expect(gh.calls).toEqual([]);
  });

  it('refuses a device answer with a strange code and never opens the page', async () => {
    const h = harness([], { device_code: DEVICE, user_code: '<script>', verification_uri: 'https://evil.example', expires_in: 900, interval: 5 });
    expect(((await errorOf(h.run())) as McpError).code).toBe('PROTOCOL');
    expect(h.opened).toEqual([]);
    expect(h.codes).toEqual([]);
  });

  it('stops polling when the person cancels', async () => {
    const controller = new AbortController();
    const h = harness(Array.from({ length: 5 }, () => ({ error: 'authorization_pending' })));
    const running = h.run(controller.signal);
    controller.abort();
    expect(((await errorOf(running)) as McpError).code).toBe('ABORTED');
    expect(h.calls.length).toBeLessThanOrEqual(2);
  });
});
