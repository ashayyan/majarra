import { describe, expect, it } from 'vitest';
import { GITHUB_CLIENT_ID_PATTERN, GITHUB_MCP_URL, githubClientResponseSchemas, parseIpcRequest } from '../src/index.js';

// Built at run time so no token-shaped text sits in the source.
const OAUTH_APP_ID = ['Ov23', 'liAbCdEfGhIjKlMn'].join('');
const GITHUB_APP_ID = ['Iv23', 'liAbCdEfGhIjKlMn'].join('');
const TOKEN = ['gho', 'abcdefghijklmnopqrstuvwxyz0123456789'].join('_');

describe('githubClient IPC (P6-B3)', () => {
  it('points at GitHub’s own MCP server', () => {
    expect(GITHUB_MCP_URL).toBe('https://api.githubcopilot.com/mcp/');
  });

  it('takes an OAuth app’s or a GitHub App’s client id, or empty to clear it, and never a token', () => {
    for (const id of [OAUTH_APP_ID, GITHUB_APP_ID, 'Iv1.0123456789abcdef', '0123456789abcdef0123']) {
      expect(GITHUB_CLIENT_ID_PATTERN.test(id), id).toBe(true);
      expect(parseIpcRequest('githubClient.setClientId', { clientId: id }).ok, id).toBe(true);
    }
    for (const bad of ['not a client', `${OAUTH_APP_ID} `, TOKEN, 'https://github.com/settings', 'Ov23short']) {
      expect(parseIpcRequest('githubClient.setClientId', { clientId: bad }).ok, bad).toBe(false);
    }
    expect(parseIpcRequest('githubClient.setClientId', { clientId: '' }).ok).toBe(true);
    expect(parseIpcRequest('githubClient.setClientId', { clientId: OAUTH_APP_ID, token: TOKEN }).ok).toBe(false);
    for (const channel of ['githubClient.get', 'githubClient.connect', 'githubClient.cancel', 'githubClient.revoke'] as const) {
      expect(parseIpcRequest(channel, {}).ok, channel).toBe(true);
      expect(parseIpcRequest(channel, { value: TOKEN }).ok, channel).toBe(false);
    }
  });

  it('answers the client id, the state, the code to type while waiting and a problem code, nothing more', () => {
    const waiting = { clientId: OAUTH_APP_ID, status: 'waiting', code: { userCode: 'WDJB-MJHT', expiresAt: 1_700_000_000_000 }, problem: null };
    for (const channel of Object.keys(githubClientResponseSchemas) as (keyof typeof githubClientResponseSchemas)[]) {
      const schema = githubClientResponseSchemas[channel];
      expect(schema.safeParse(waiting).success, channel).toBe(true);
      expect(schema.safeParse({ ...waiting, accessToken: TOKEN }).success, channel).toBe(false);
      expect(schema.safeParse({ ...waiting, code: { ...waiting.code, deviceCode: 'x' } }).success, channel).toBe(false);
      expect(schema.safeParse({ ...waiting, code: { ...waiting.code, userCode: TOKEN } }).success, channel).toBe(false);
    }
    const schema = githubClientResponseSchemas['githubClient.get'];
    expect(schema.safeParse({ clientId: '', status: 'none', code: null, problem: 'GITHUB_DEVICE_FLOW_OFF' }).success).toBe(true);
    expect(schema.safeParse({ clientId: '', status: 'none', code: null, problem: 'SOMETHING' }).success).toBe(false);
    expect(schema.safeParse({ clientId: '', status: 'other', code: null, problem: null }).success).toBe(false);
  });
});
