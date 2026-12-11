import { describe, expect, it } from 'vitest';
import { catalogueEntryViewSchema, catalogueRequestSchemas, catalogueResponseSchemas } from '../src/catalogue.js';
import { parseIpcRequest } from '../src/ipc.js';

const ENTRY = {
  id: 'io.github.someone/weather',
  title: 'Weather',
  description: 'Forecasts for any city.',
  url: 'https://weather.example.com/mcp',
  tier: 'community',
  category: 'other',
  websiteUrl: null,
  ownDomain: false,
};

describe('catalogue IPC (P11-B3, P11-F3)', () => {
  it('accepts a search with optional words and paging, and nothing else', () => {
    expect(parseIpcRequest('catalogue.search', {}).ok).toBe(true);
    expect(parseIpcRequest('catalogue.search', { query: 'notion', offset: 50, limit: 50 }).ok).toBe(true);
    for (const bad of [
      { query: 'x'.repeat(101) },
      { limit: 0 },
      { limit: 101 },
      { offset: -1 },
      { offset: 1.5 },
      { url: 'https://evil.example.com' },
    ]) {
      expect(parseIpcRequest('catalogue.search', bad).ok).toBe(false);
    }
    expect(parseIpcRequest('catalogue.refresh', {}).ok).toBe(true);
    expect(parseIpcRequest('catalogue.refresh', { full: true }).ok).toBe(false);
    expect(Object.keys(catalogueRequestSchemas)).toEqual(['catalogue.search', 'catalogue.refresh']);
  });

  it('only lets an https address with no user name or fragment through', () => {
    expect(catalogueEntryViewSchema.safeParse(ENTRY).success).toBe(true);
    for (const url of ['http://weather.example.com/mcp', 'https://me:pw@weather.example.com/mcp', 'https://weather.example.com/mcp#x', 'javascript:alert(1)']) {
      expect(catalogueEntryViewSchema.safeParse({ ...ENTRY, url }).success).toBe(false);
      expect(catalogueEntryViewSchema.safeParse({ ...ENTRY, websiteUrl: url }).success).toBe(false);
    }
    expect(catalogueEntryViewSchema.safeParse({ ...ENTRY, tier: 'trusted' }).success).toBe(false);
    expect(catalogueEntryViewSchema.safeParse({ ...ENTRY, extra: 1 }).success).toBe(false);
  });

  it('answers with entries, a total and where the copy stands', () => {
    const status = { count: 1, syncedAt: '2026-12-11T10:00:00.000Z', fullAt: null };
    expect(catalogueResponseSchemas['catalogue.search'].safeParse({ entries: [ENTRY], total: 20, status }).success).toBe(true);
    expect(catalogueResponseSchemas['catalogue.refresh'].safeParse(status).success).toBe(true);
    expect(catalogueResponseSchemas['catalogue.refresh'].safeParse({ ...status, count: -1 }).success).toBe(false);
  });
});
