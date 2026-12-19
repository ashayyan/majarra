import { describe, expect, it, vi } from 'vitest';
import { combinedSessionTarget, cookieHost, createBotSessions, siteOf, type BotSessionTarget, type JarCookie } from '../src/bot-sessions.js';

// P12-M1: the bots' browser keeps sign-ins; the person sees which sites and can sign it out.
function jar(cookies: JarCookie[]) {
  const live = [...cookies];
  const target: BotSessionTarget = {
    cookies: {
      get: vi.fn(async () => [...live]),
      remove: vi.fn(async (url: string, name: string) => {
        const host = new URL(url).hostname;
        const i = live.findIndex((c) => c.name === name && (c.domain ?? '').replace(/^\./, '') === host);
        if (i >= 0) live.splice(i, 1);
      }),
    },
    clearStorageData: vi.fn(async (options?: { origin?: string }) => {
      if (options === undefined) live.splice(0);
    }),
  };
  return { target, live };
}

const COOKIES: JarCookie[] = [
  { domain: '.github.com', name: 'logged_in', path: '/' },
  { domain: 'github.com', name: 'user_session', path: '/' },
  { domain: 'gist.github.com', name: 'g', path: '/x' },
  { domain: '.amazon.co.uk', name: 'session-id', path: '/' },
  { domain: 'www.noon.com', name: 'n' },
  { domain: '', name: 'odd' },
  { domain: 'bad host!', name: 'odd2' },
];

describe('P12-M1 sites the bots are signed in to', () => {
  it('names a site by its last two labels, or three under a country second level', () => {
    expect(siteOf('gist.github.com')).toBe('github.com');
    expect(siteOf('www.amazon.co.uk')).toBe('amazon.co.uk');
    expect(siteOf('shop.example.com.sa')).toBe('example.com.sa');
    expect(siteOf('noon.com')).toBe('noon.com');
    expect(siteOf('10.1.2.3')).toBe('10.1.2.3');
    expect(cookieHost('.GitHub.com')).toBe('github.com');
    expect(cookieHost('localhost')).toBeNull();
    expect(cookieHost(undefined)).toBeNull();
  });

  it('lists sites with a count, and never a cookie name or value', async () => {
    const { target } = jar([...COOKIES, { domain: '.github.com', name: 'secret-token-value', path: '/' }]);
    const listed = await createBotSessions(target).list();
    expect(listed).toEqual({
      sites: [
        { site: 'amazon.co.uk', cookies: 1 },
        { site: 'github.com', cookies: 4 },
        { site: 'noon.com', cookies: 1 },
      ],
    });
    const text = JSON.stringify(listed);
    for (const name of ['logged_in', 'user_session', 'secret-token-value', 'session-id']) expect(text).not.toContain(name);
  });

  it('signs out of one site: its cookies on every host, and its stored data', async () => {
    const { target, live } = jar(COOKIES);
    const sessions = createBotSessions(target);
    expect(await sessions.signOut('github.com')).toEqual({ removed: 3 });
    expect(target.cookies.remove).toHaveBeenCalledWith('https://gist.github.com/x', 'g');
    expect(target.cookies.remove).toHaveBeenCalledWith('https://github.com/', 'logged_in');
    const origins = vi.mocked(target.clearStorageData).mock.calls.map(([o]) => o?.origin).sort();
    expect(origins).toEqual(['https://gist.github.com', 'https://github.com', 'https://www.github.com']);
    expect((await sessions.list()).sites.map((s) => s.site)).toEqual(['amazon.co.uk', 'noon.com']);
    expect(live.some((c) => c.domain === '.amazon.co.uk')).toBe(true);
  });

  it('refuses a site that is not a plain host name', async () => {
    const { target } = jar(COOKIES);
    await expect(createBotSessions(target).signOut('https://github.com/')).rejects.toThrow();
    expect(target.cookies.remove).not.toHaveBeenCalled();
  });

  it('signs out of everything at once', async () => {
    const { target } = jar(COOKIES);
    const sessions = createBotSessions(target);
    expect(await sessions.signOutAll()).toEqual({ removed: 5 });
    expect(target.clearStorageData).toHaveBeenCalledWith();
    expect(await sessions.list()).toEqual({ sites: [] });
  });
});

describe("every bot's own browser in one sign-ins list", () => {
  it('lists the sites of every bot partition, and signs a site out of all of them', async () => {
    const a = jar([{ domain: '.github.com', name: 'logged_in', path: '/' }]);
    const b = jar([
      { domain: 'github.com', name: 'user_session', path: '/' },
      { domain: 'www.noon.com', name: 'n' },
    ]);
    const sessions = createBotSessions(combinedSessionTarget(() => [a.target, b.target]));
    expect(await sessions.list()).toEqual({
      sites: [
        { site: 'github.com', cookies: 2 },
        { site: 'noon.com', cookies: 1 },
      ],
    });
    expect(await sessions.signOut('github.com')).toEqual({ removed: 2 });
    expect(a.live).toEqual([]);
    expect(b.live.map((c) => c.name)).toEqual(['n']);
    expect(await sessions.signOutAll()).toEqual({ removed: 1 });
    expect(b.live).toEqual([]);
  });

  it('one partition failing to read does not hide the others', async () => {
    const a = jar([{ domain: 'github.com', name: 'x' }]);
    const broken: BotSessionTarget = {
      cookies: { get: async () => Promise.reject(new Error('gone')), remove: async () => undefined },
      clearStorageData: async () => Promise.reject(new Error('gone')),
    };
    const sessions = createBotSessions(combinedSessionTarget(() => [broken, a.target]));
    expect((await sessions.list()).sites).toEqual([{ site: 'github.com', cookies: 1 }]);
    await expect(sessions.signOutAll()).resolves.toEqual({ removed: 1 });
  });
});
