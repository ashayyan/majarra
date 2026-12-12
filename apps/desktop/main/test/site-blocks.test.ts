import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { openLearnedSites, SITE_BLOCKS_FILE } from '../src/site-blocks.js';

const dir = () => mkdtempSync(path.join(tmpdir(), 'majarra-sites-'));

describe('openLearnedSites (P12-D3)', () => {
  it('starts empty and learns a blocked site by host only', () => {
    const dataDir = dir();
    const sites = openLearnedSites(dataDir);
    expect(sites.list()).toEqual([]);
    expect(sites.learn('https://shop.example.com/cart?item=secret')).toBe(true);
    expect(sites.learn('https://shop.example.com/other')).toBe(false);
    expect(sites.list()).toEqual(['shop.example.com']);
    const saved = readFileSync(path.join(dataDir, SITE_BLOCKS_FILE), 'utf8');
    expect(saved).not.toContain('cart');
    expect(saved).not.toContain('secret');
    expect(openLearnedSites(dataDir).list()).toEqual(['shop.example.com']);
  });

  it('warns about a learned site named in a goal', () => {
    const sites = openLearnedSites(dir());
    sites.learn('https://shop.example.com/');
    expect(sites.warningsFor('Buy the mug on shop.example.com')).toEqual([{ host: 'shop.example.com', reason: 'learned' }]);
    expect(sites.warningsFor('Write a poem')).toEqual([]);
  });

  it('reads a broken or odd file as empty, keeping only real hosts', () => {
    const broken = dir();
    writeFileSync(path.join(broken, SITE_BLOCKS_FILE), '{not json');
    expect(openLearnedSites(broken).list()).toEqual([]);
    const odd = dir();
    writeFileSync(path.join(odd, SITE_BLOCKS_FILE), JSON.stringify({ sites: ['shop.example.com', 42, 'shop.example.com'] }));
    expect(openLearnedSites(odd).list()).toEqual(['shop.example.com']);
  });
});
