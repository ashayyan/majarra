import { describe, expect, it } from 'vitest';
import { SLACK_CLIENT_ID_PATTERN, SLACK_MCP_URL, SLACK_REDIRECT_URI, parseIpcRequest, slackClientResponseSchemas } from '../src/index.js';

const CLIENT_ID = '2141029472.691202649728';
// Built at run time so no token-shaped text sits in the source.
const TOKEN = ['xoxp', '1234', '5678', 'abcdefabcdef'].join('-');

describe('slackClient IPC (P6-B3)', () => {
  it('points at Slack’s own MCP server and one fixed localhost redirect', () => {
    expect(SLACK_MCP_URL).toBe('https://mcp.slack.com/mcp');
    expect(SLACK_REDIRECT_URI).toBe('http://localhost:47719/callback');
  });

  it('takes a Slack client id, or empty to clear it, and never a token', () => {
    expect(SLACK_CLIENT_ID_PATTERN.test(CLIENT_ID)).toBe(true);
    expect(parseIpcRequest('slackClient.setClientId', { clientId: CLIENT_ID }).ok).toBe(true);
    expect(parseIpcRequest('slackClient.setClientId', { clientId: '' }).ok).toBe(true);
    for (const bad of ['not a client', `${CLIENT_ID} `, TOKEN, 'https://api.slack.com/apps', '12.34', `${CLIENT_ID}.5`]) {
      expect(parseIpcRequest('slackClient.setClientId', { clientId: bad }).ok, bad).toBe(false);
    }
    expect(parseIpcRequest('slackClient.setClientId', { clientId: CLIENT_ID, token: TOKEN }).ok).toBe(false);
    for (const channel of ['slackClient.get', 'slackClient.connect', 'slackClient.revoke'] as const) {
      expect(parseIpcRequest(channel, {}).ok, channel).toBe(true);
      expect(parseIpcRequest(channel, { value: TOKEN }).ok, channel).toBe(false);
    }
  });

  it('answers the client id and the state, nothing more', () => {
    const view = { clientId: CLIENT_ID, status: 'connected' };
    for (const channel of Object.keys(slackClientResponseSchemas) as (keyof typeof slackClientResponseSchemas)[]) {
      const schema = slackClientResponseSchemas[channel];
      expect(schema.safeParse(view).success, channel).toBe(true);
      expect(schema.safeParse({ ...view, accessToken: TOKEN }).success, channel).toBe(false);
      expect(schema.safeParse({ ...view, status: 'waiting' }).success, channel).toBe(false);
      expect(schema.safeParse({ ...view, clientId: TOKEN }).success, channel).toBe(false);
    }
  });
});
