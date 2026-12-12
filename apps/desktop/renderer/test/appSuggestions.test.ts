/** P12-K4: which catalogue entries are offered for an app a job needs. */
import { describe, expect, it } from 'vitest';
import type { CatalogueEntryView } from '../src/bridge';
import { appKeyOf, appWords, CONNECT_CHOICES_MAX, rankForApp } from '../src/jobs/appSuggestions';

const entry = (title: string, tier: 'vetted' | 'community' = 'vetted', id = title): CatalogueEntryView => ({
  id: `x/${id}`,
  title,
  description: '',
  url: `https://${appKeyOf(title) || 'x'}.example.com/mcp`,
  tier,
  category: 'other',
  websiteUrl: null,
  ownDomain: false,
});

describe('P12-K4 connect choices', () => {
  it('puts the same name first, checked before community, and drops unrelated entries', () => {
    const ranked = rankForApp('google-calendar', [
      entry('Calendar Helper', 'community'),
      entry('Google Calendar', 'community', 'gc-community'),
      entry('Weather'),
      entry('Google Calendar', 'vetted', 'gc'),
    ]);
    expect(ranked.map((e) => e.id)).toEqual(['x/gc', 'x/gc-community']);
  });

  it('offers a name that holds the app, and at most three', () => {
    const many = Array.from({ length: 6 }, (_, i) => entry(`Figma Tool ${i}`, 'community'));
    expect(rankForApp('figma', many)).toHaveLength(CONNECT_CHOICES_MAX);
    expect(rankForApp('figma', [entry('Notion')])).toEqual([]);
  });

  it('turns app keys into search words', () => {
    expect(appWords('google-calendar')).toBe('google calendar');
    expect(appKeyOf('Google Calendar')).toBe('google-calendar');
  });
});
