import { describe, expect, it } from 'vitest';
import { parseIpcRequest, slackResponseSchemas } from '../src/index.js';

describe('slack IPC (P12-I1)', () => {
  it('takes an owner id, a bot and on or off, never a token', () => {
    expect(parseIpcRequest('slack.set', { enabled: true, ownerId: 'U012ABCDEF', botId: null }).ok).toBe(true);
    expect(parseIpcRequest('slack.set', { enabled: false, ownerId: '', botId: null }).ok).toBe(true);
    expect(parseIpcRequest('slack.set', { enabled: true, ownerId: 'someone', botId: null }).ok).toBe(false);
    expect(parseIpcRequest('slack.set', { enabled: true, ownerId: 'U012ABCDEF', botId: null, token: 'xoxb-1' }).ok).toBe(false);
    expect(parseIpcRequest('slack.pasteToken', { kind: 'bot' }).ok).toBe(true);
    expect(parseIpcRequest('slack.pasteToken', { kind: 'bot', value: 'xoxb-1' }).ok).toBe(false);
    expect(parseIpcRequest('slack.pasteToken', { kind: 'user' }).ok).toBe(false);
  });

  it('answers carry only whether each token is saved', () => {
    const view = { enabled: true, ownerId: 'U012ABCDEF', botId: null, appToken: true, botToken: false, state: 'on', failure: null };
    expect(slackResponseSchemas['slack.get'].safeParse(view).success).toBe(true);
    expect(slackResponseSchemas['slack.get'].safeParse({ ...view, token: 'xoxb-1' }).success).toBe(false);
  });
});
