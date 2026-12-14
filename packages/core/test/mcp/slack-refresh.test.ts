/** P6-B3: Slack's token rotation through the generic refresh: its "user" token type and its dead-grant word. */
import { describe, expect, it } from 'vitest';
import { SLACK_MCP_URL } from '@majarra/shared';
import { SLACK_AUTH_SERVER } from '../../src/mcp/slack/slack-own-app.js';
import { refreshTokens } from '../../src/mcp/client/mcp-oauth.js';

const CLIENT_ID = '2141029472.691202649728';
// Built at run time so no token-shaped text sits in the source.
const ACCESS = ['xoxe', 'xoxp', '1', 'test0000'].join('-');
const REFRESH = ['xoxe', '1', 'refresh0000'].join('-');

function fakeSlack(answer: unknown) {
  const forms: URLSearchParams[] = [];
  const fetch = (async (_url: string, init?: RequestInit) => {
    forms.push(new URLSearchParams(String(init?.body)));
    return new Response(JSON.stringify(answer), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof globalThis.fetch;
  return { fetch, forms };
}

const input = { authServer: SLACK_AUTH_SERVER, client: { clientId: CLIENT_ID }, refreshToken: REFRESH, resource: SLACK_MCP_URL };

describe('Slack’s refresh', () => {
  it('takes Slack’s "user" token type and keeps the rotated refresh token', async () => {
    const slack = fakeSlack({ ok: true, access_token: ACCESS, token_type: 'user', refresh_token: `${REFRESH}-2`, expires_in: 43_200 });
    const tokens = await refreshTokens(input, { fetch: slack.fetch });
    expect(tokens).toMatchObject({ accessToken: ACCESS, tokenType: 'Bearer', refreshToken: `${REFRESH}-2` });
    expect(slack.forms[0]?.get('grant_type')).toBe('refresh_token');
    expect(slack.forms[0]?.get('client_id')).toBe(CLIENT_ID);
    expect(slack.forms[0]?.has('resource')).toBe(false);
    expect(slack.forms[0]?.has('client_secret')).toBe(false);
  });

  it('treats invalid_refresh_token as a dead grant: sign in again', async () => {
    const slack = fakeSlack({ ok: false, error: 'invalid_refresh_token' });
    await expect(refreshTokens(input, { fetch: slack.fetch })).rejects.toMatchObject({ code: 'AUTH_REQUIRED' });
  });

  it('still refuses a token type that is not a bearer one', async () => {
    const slack = fakeSlack({ ok: true, access_token: ACCESS, token_type: 'mac' });
    await expect(refreshTokens(input, { fetch: slack.fetch })).rejects.toMatchObject({ code: 'PROTOCOL' });
  });
});
