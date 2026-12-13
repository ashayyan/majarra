import { describe, expect, it } from 'vitest';
import { GOOGLE_CLIENT_ID_PATTERN, gmailClientResponseSchemas, parseIpcRequest } from '../src/index.js';

// Built at run time so no secret-shaped text sits in the source.
const CLIENT_ID = ['123456789012', 'abcdefghijklmnopqrstuvwxyz012345.apps.googleusercontent.com'].join('-');
const SECRET = ['GOCSPX', 'NotARealSecretAtAll0123456'].join('-');

describe('gmailClient IPC (P6-B5)', () => {
  it('takes a client id of Google’s shape, or empty to clear it, and never a secret or a token', () => {
    expect(GOOGLE_CLIENT_ID_PATTERN.test(CLIENT_ID)).toBe(true);
    expect(parseIpcRequest('gmailClient.setClientId', { clientId: CLIENT_ID }).ok).toBe(true);
    expect(parseIpcRequest('gmailClient.setClientId', { clientId: '' }).ok).toBe(true);
    expect(parseIpcRequest('gmailClient.setClientId', { clientId: 'not a client' }).ok).toBe(false);
    expect(parseIpcRequest('gmailClient.setClientId', { clientId: CLIENT_ID, clientSecret: SECRET }).ok).toBe(false);
    for (const channel of ['gmailClient.get', 'gmailClient.pasteSecret', 'gmailClient.connect', 'gmailClient.revoke', 'gmailClient.forget'] as const) {
      expect(parseIpcRequest(channel, {}).ok, channel).toBe(true);
      expect(parseIpcRequest(channel, { value: SECRET }).ok, channel).toBe(false);
    }
  });

  it('answers only whether the secret is saved and how the sign-in stands', () => {
    const view = { clientId: CLIENT_ID, secretSaved: true, status: 'connected', calendar: 'none', drive: 'needs_sign_in' };
    for (const channel of Object.keys(gmailClientResponseSchemas) as (keyof typeof gmailClientResponseSchemas)[]) {
      expect(gmailClientResponseSchemas[channel].safeParse(view).success, channel).toBe(true);
      expect(gmailClientResponseSchemas[channel].safeParse({ ...view, clientSecret: SECRET }).success, channel).toBe(false);
      expect(gmailClientResponseSchemas[channel].safeParse({ ...view, accessToken: 'x' }).success, channel).toBe(false);
    }
    expect(gmailClientResponseSchemas['gmailClient.get'].safeParse({ ...view, status: 'none', clientId: '' }).success).toBe(true);
    expect(gmailClientResponseSchemas['gmailClient.get'].safeParse({ ...view, status: 'other' }).success).toBe(false);
    expect(gmailClientResponseSchemas['gmailClient.get'].safeParse({ ...view, calendar: 'other' }).success).toBe(false);
  });

  it('connect and revoke name one Google app (P6-B3), or none for Gmail', () => {
    for (const channel of ['gmailClient.connect', 'gmailClient.revoke'] as const) {
      for (const app of ['gmail', 'calendar', 'drive']) expect(parseIpcRequest(channel, { app }).ok, `${channel} ${app}`).toBe(true);
      expect(parseIpcRequest(channel, { app: 'photos' }).ok, channel).toBe(false);
      expect(parseIpcRequest(channel, { app: 'calendar', scope: 'https://www.googleapis.com/auth/calendar' }).ok, channel).toBe(false);
    }
  });
});
