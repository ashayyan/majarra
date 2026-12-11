import { describe, expect, it } from 'vitest';
import { PHONE_SERVER_DEFAULT, isPhoneServer, phoneRequestSchemas, phoneSettingsSchema } from '../src/phone.js';
import { parseIpcRequest } from '../src/ipc.js';

const SETTINGS = {
  enabled: true,
  server: PHONE_SERVER_DEFAULT,
  topic: 'majarra-AbCdEfGhIjKlMnOpQrStUv_-',
  showGoal: false,
};

describe('phone IPC (P11-B2)', () => {
  it('takes only an https server root', () => {
    for (const ok of ['https://ntfy.sh', 'https://ntfy.sh/', 'https://push.example.com:8443']) expect(isPhoneServer(ok)).toBe(true);
    for (const bad of [
      'http://ntfy.sh',
      'https://me:pw@ntfy.sh',
      'https://ntfy.sh/topic',
      'https://ntfy.sh/?x=1',
      'https://ntfy.sh/#x',
      'https://ntfy.sh?',
      'javascript:alert(1)',
      '',
      `https://${'a'.repeat(200)}.sh`,
      42,
    ]) {
      expect(isPhoneServer(bad)).toBe(false);
    }
  });

  it('checks the saved settings field by field, topic shape included', () => {
    expect(phoneSettingsSchema.safeParse(SETTINGS).success).toBe(true);
    for (const topic of ['majarra-short', 'other-AbCdEfGhIjKlMnOpQrStUv_-', 'majarra-AbCdEfGhIjKlMnOpQrStUv_-x', 'majarra-AbCdEfGhIjKlMnOpQrSt/v_-']) {
      expect(phoneSettingsSchema.safeParse({ ...SETTINGS, topic }).success).toBe(false);
    }
    expect(phoneSettingsSchema.safeParse({ ...SETTINGS, extra: 1 }).success).toBe(false);
  });

  it('never lets the renderer choose the topic', () => {
    expect(parseIpcRequest('phone.get', {}).ok).toBe(true);
    expect(parseIpcRequest('phone.test', {}).ok).toBe(true);
    expect(parseIpcRequest('phone.test', { topic: SETTINGS.topic }).ok).toBe(false);
    expect(parseIpcRequest('phone.set', { enabled: true, server: PHONE_SERVER_DEFAULT, showGoal: false }).ok).toBe(true);
    expect(parseIpcRequest('phone.set', { enabled: true, server: PHONE_SERVER_DEFAULT, showGoal: false, newTopic: true }).ok).toBe(true);
    expect(parseIpcRequest('phone.set', { enabled: true, server: PHONE_SERVER_DEFAULT, showGoal: false, topic: SETTINGS.topic }).ok).toBe(false);
    expect(parseIpcRequest('phone.set', { enabled: true, server: 'http://ntfy.sh', showGoal: false }).ok).toBe(false);
    expect(Object.keys(phoneRequestSchemas)).toEqual(['phone.get', 'phone.set', 'phone.test']);
  });
});
