import { describe, expect, it } from 'vitest';
import { filterMembers, mentionAt, parseMentions, routeRoomMessage } from '../src/rooms/mentions';

const members = [
  { botId: 'g', name: 'General' },
  { botId: 'r', name: 'Researcher' },
  { botId: 'c', name: 'Computer operator' },
  { botId: 'cc', name: 'Computer' },
];

describe('parseMentions (mirror of core rooms/mentions.ts)', () => {
  it('finds whole names, case-insensitive, in mention order, once each', () => {
    expect(parseMentions('@Researcher then @general and @General again', members)).toEqual(['r', 'g']);
  });

  it('prefers the longest name and needs the name to end the word', () => {
    expect(parseMentions('@Computer   operator please', members)).toEqual(['c']);
    expect(parseMentions('@Computer, hi', members)).toEqual(['cc']);
    expect(parseMentions('@Generality', members)).toEqual([]);
  });

  it('ignores emails, URLs and code', () => {
    expect(parseMentions('bob@General.com https://x.io/@General `@General`', members)).toEqual([]);
  });

  it('matches across Unicode forms (NFC)', () => {
    const decomposed = [{ botId: 'e', name: 'René' }];
    expect(parseMentions('@René hi', decomposed)).toEqual(['e']);
  });

  it('finds a name the person wrote in another alphabet', () => {
    const named = [...members, { botId: 'ar', name: 'الباحث' }];
    expect(parseMentions('hi @الباحث', named)).toEqual(['ar']);
    expect(mentionAt('hi @البا', 8)).toEqual({ start: 3, query: 'البا' });
  });

  it('routes untagged messages to the lead, else the first member', () => {
    expect(routeRoomMessage('hello', { members, leadBotId: 'r' })).toEqual(['r']);
    expect(routeRoomMessage('hello', { members, leadBotId: null })).toEqual(['g']);
    expect(routeRoomMessage('@General hi', { members, leadBotId: 'r' })).toEqual(['g']);
  });
});

describe('mentionAt: the @word being typed at the caret', () => {
  it('opens after @ at the start or after a space, with the text typed so far', () => {
    expect(mentionAt('@', 1)).toEqual({ start: 0, query: '' });
    expect(mentionAt('hi @Gen', 7)).toEqual({ start: 3, query: 'Gen' });
    expect(mentionAt('hello @Rese', 11)).toEqual({ start: 6, query: 'Rese' });
  });

  it('stays closed in an email, after the word ended, or in code', () => {
    expect(mentionAt('bob@Gen', 7)).toBeNull();
    expect(mentionAt('@General  ', 10)).toBeNull();
    expect(mentionAt('`@Gen', 5)).toBeNull();
  });

  it('keeps one space inside a two-word name', () => {
    expect(mentionAt('@Computer op', 12)).toEqual({ start: 0, query: 'Computer op' });
  });
});

describe('filterMembers', () => {
  const list = [
    { id: 'g', name: 'General' },
    { id: 'r', name: 'Researcher' },
    { id: 'c', name: 'Computer operator' },
  ];
  it('keeps everyone for an empty query and filters by prefix first, then contains', () => {
    expect(filterMembers(list, '').map((m) => m.id)).toEqual(['g', 'r', 'c']);
    expect(filterMembers(list, 'gEN').map((m) => m.id)).toEqual(['g']);
    expect(filterMembers(list, 'op').map((m) => m.id)).toEqual(['c']);
    expect(filterMembers(list, 'res').map((m) => m.id)).toEqual(['r']);
    expect(filterMembers(list, 'zz')).toEqual([]);
  });
});
