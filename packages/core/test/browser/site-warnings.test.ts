/** P12-D3: sites that often stop automated browsers are named before a job starts. */
import { describe, expect, it } from 'vitest';
import { SITE_WARNINGS_MAX, siteWarningsResponseSchemas } from '@majarra/shared';
import { BLANK, BotBrowser, type BrowserDriver } from '../../src/browser/bot-browser.js';
import {
  KNOWN_STRICT_SITES,
  LEARNED_SITES_MAX,
  hostsInGoal,
  learnSite,
  looksBlocked,
  siteHost,
  siteWarningsFor,
} from '../../src/browser/site-warnings.js';

describe('siteHost and hostsInGoal', () => {
  it('normalises hosts and refuses what is not one', () => {
    expect(siteHost('https://WWW.LinkedIn.com:443/in/x')).toBe('linkedin.com');
    expect(siteHost('shop.example.co.uk.')).toBe('shop.example.co.uk');
    expect(siteHost('192.168.1.1')).toBeNull();
    expect(siteHost('not a host')).toBeNull();
    expect(siteHost('')).toBeNull();
  });

  it('finds addresses and bare domains once each, not mail addresses', () => {
    expect(hostsInGoal('Post on https://www.linkedin.com/feed and check zillow.com, then zillow.com again')).toEqual([
      'linkedin.com',
      'zillow.com',
    ]);
    expect(hostsInGoal('mail sam@example.com about it')).toEqual([]);
    expect(hostsInGoal('Réserve sur booking.com')).toEqual(['booking.com']);
  });
});

describe('siteWarningsFor', () => {
  it('warns for a listed site by address, subdomain or name', () => {
    expect(siteWarningsFor('Apply to 10 jobs on LinkedIn')).toEqual([{ host: 'linkedin.com', reason: 'known' }]);
    expect(siteWarningsFor('Find flats on m.zillow.com')).toEqual([{ host: 'zillow.com', reason: 'known' }]);
    expect(siteWarningsFor('Build my site on example.com')).toEqual([]);
  });

  it('warns for a learned site, known ones first, capped', () => {
    expect(siteWarningsFor('Order on shop.example.com and post on x.com', ['example.com'])).toEqual([
      { host: 'x.com', reason: 'known' },
      { host: 'example.com', reason: 'learned' },
    ]);
    const all = siteWarningsFor(KNOWN_STRICT_SITES.join(' '));
    expect(all).toHaveLength(SITE_WARNINGS_MAX);
    expect(siteWarningsResponseSchemas['job.siteWarnings'].safeParse({ warnings: all }).success).toBe(true);
  });
});

describe('learnSite', () => {
  it('adds a host once, newest last, never a known one, at most the cap', () => {
    expect(learnSite(['a.com'], 'https://www.b.com/x')).toEqual(['a.com', 'b.com']);
    expect(learnSite(['a.com', 'b.com'], 'a.com')).toEqual(['b.com', 'a.com']);
    expect(learnSite(['a.com'], 'https://www.linkedin.com/')).toEqual(['a.com']);
    expect(learnSite(['a.com'], 'about:blank')).toEqual(['a.com']);
    const many = Array.from({ length: LEARNED_SITES_MAX }, (_, i) => `s${i}.com`);
    const next = learnSite(many, 'new.com');
    expect(next).toHaveLength(LEARNED_SITES_MAX);
    expect(next[0]).toBe('s1.com');
    expect(next.at(-1)).toBe('new.com');
  });
});

describe('looksBlocked and the bot browser', () => {
  it('recognises human checks, not ordinary pages', () => {
    expect(looksBlocked('Please verify you are human to continue')).toBe(true);
    expect(looksBlocked("We've detected unusual traffic from your computer network")).toBe(true);
    expect(looksBlocked('Press & Hold to confirm you are a human')).toBe(true);
    expect(looksBlocked('Welcome to our bakery. Fresh bread daily.')).toBe(false);
  });

  it('tells the host the address of a blocked page, never its text', async () => {
    let page = 'Checking your browser before accessing the site';
    let here = BLANK;
    const driver: BrowserDriver = {
      open: async (url) => {
        here = url;
      },
      url: () => here,
      field: async () => null,
      type: async () => undefined,
      click: async () => undefined,
      read: async () => page,
      leave: async () => undefined,
      close: async () => undefined,
    };
    const seen: unknown[] = [];
    const browser = new BotBrowser({ driver, onBlocked: (...args) => seen.push(args) });
    await browser.open('https://shop.example.com/item');
    expect(await browser.read()).toBe(page);
    expect(seen).toEqual([['https://shop.example.com/item']]);
    page = 'A normal page';
    await browser.read();
    expect(seen).toHaveLength(1);

    const quiet = new BotBrowser({
      driver,
      onBlocked: () => {
        throw new Error('store');
      },
    });
    page = 'Are you a robot?';
    await expect(quiet.read()).resolves.toBe('Are you a robot?');
  });
});
