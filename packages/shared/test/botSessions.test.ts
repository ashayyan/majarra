import { describe, expect, it } from 'vitest';
import { botSessionRequestSchemas, botSessionResponseSchemas } from '../src/bot-sessions.js';

// P12-M1: only a plain site name crosses IPC; never a cookie name or value.
describe('bot sessions over IPC', () => {
  it('takes a plain lower-case host name and nothing else', () => {
    const signOut = botSessionRequestSchemas['botSessions.signOut'];
    expect(signOut.safeParse({ site: 'github.com' }).success).toBe(true);
    expect(signOut.safeParse({ site: 'amazon.co.uk' }).success).toBe(true);
    for (const site of ['https://github.com', 'GitHub.com', 'localhost', 'a..com', 'x.com/', '']) {
      expect(signOut.safeParse({ site }).success, site).toBe(false);
    }
    expect(signOut.safeParse({ site: 'github.com', all: true }).success).toBe(false);
  });

  it('answers with names and counts only', () => {
    const list = botSessionResponseSchemas['botSessions.list'];
    expect(list.safeParse({ sites: [{ site: 'github.com', cookies: 3 }] }).success).toBe(true);
    expect(list.safeParse({ sites: [{ site: 'github.com', cookies: 3, value: 'x' }] }).success).toBe(false);
    expect(list.safeParse({ sites: [{ site: 'github.com', cookies: 0 }] }).success).toBe(false);
  });
});
