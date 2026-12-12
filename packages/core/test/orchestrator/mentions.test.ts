/** P2-B2: @mention parsing for room routing. */
import { describe, expect, it } from 'vitest';
import { mentionsInReply, parseMentions, routeRoomMessage } from '../../src/rooms/mentions.js';

const members = [
  { botId: 'gen', name: 'General' },
  { botId: 'res', name: 'Researcher' },
  { botId: 'op', name: 'Computer operator' },
  { botId: 'comp', name: 'Computer' },
  { botId: 'ar', name: 'الباحث' },
  { botId: 'ar2', name: 'مشغّل الحاسوب' },
  { botId: 'cafe', name: 'Café' },
];
const ids = (text: string): string[] => parseMentions(text, members);

describe('parseMentions', () => {
  it('finds one mention, case-insensitively', () => {
    expect(ids('@Researcher find the paper')).toEqual(['res']);
    expect(ids('hey @researcher, find it')).toEqual(['res']);
  });

  it('keeps mention order and drops repeats', () => {
    expect(ids('@Researcher and @General please')).toEqual(['res', 'gen']);
    expect(ids('@General then @Researcher then @general')).toEqual(['gen', 'res']);
  });

  it('matches the longest name, names with spaces and any whitespace between words', () => {
    expect(ids('@Computer operator open the file')).toEqual(['op']);
    expect(ids('@computer   OPERATOR open it')).toEqual(['op']);
    expect(ids('@Computer open it')).toEqual(['comp']);
    expect(ids('@Computer operators unite')).toEqual(['comp']);
  });

  it('matches Arabic names, in any Unicode form, followed by Arabic punctuation', () => {
    expect(ids('@الباحث ابحث عن المصدر')).toEqual(['ar']);
    expect(ids('شكرًا @الباحث، والآن @مشغّل الحاسوب.')).toEqual(['ar', 'ar2']);
    // A decomposed é is the same name after NFC.
    expect(ids('@Cafe\u0301 hi')).toEqual(['cafe']);
    expect(ids('@CAFÉ hi')).toEqual(['cafe']);
  });

  it('needs a whole name: no partial word, no letter right after', () => {
    expect(ids('@Generality')).toEqual([]);
    expect(ids('@Gen')).toEqual([]);
    expect(ids('@الباحثون')).toEqual([]);
    expect(ids("@General's turn")).toEqual(['gen']);
    expect(ids('(@General)')).toEqual(['gen']);
  });

  it('ignores @ inside emails, URLs and code', () => {
    expect(ids('mail me at bob@General.com')).toEqual([]);
    expect(ids('see https://example.com/@Researcher/posts')).toEqual([]);
    expect(ids('see www.example.com/@Researcher')).toEqual([]);
    expect(ids('run `@Researcher` literally')).toEqual([]);
    expect(ids('```\n@Researcher\n```\n@General')).toEqual(['gen']);
  });

  it('ignores names that are not members', () => {
    expect(ids('@Nobody hi')).toEqual([]);
  });
});

describe('routeRoomMessage', () => {
  it('mentioned members in order, else the lead', () => {
    expect(routeRoomMessage('@Researcher go', { leadBotId: 'gen', members })).toEqual(['res']);
    expect(routeRoomMessage('just a question', { leadBotId: 'gen', members })).toEqual(['gen']);
    expect(routeRoomMessage('just a question', { leadBotId: null, members })).toEqual(['gen']);
    expect(routeRoomMessage('hi', { leadBotId: null, members: [] })).toEqual([]);
  });
});

describe('P12-H2: mentions in a member reply', () => {
  const pair = [
    { botId: 'a', name: 'Researcher' },
    { botId: 'b', name: 'الكاتب' },
  ];
  it('names the other members it mentions, never the speaker', () => {
    expect(mentionsInReply('Done. @الكاتب please write it, @Researcher out.', 'a', pair)).toEqual(['b']);
  });
  it('ignores mentions in quoted lines and in room blocks it repeats', () => {
    expect(mentionsInReply('> @الكاتب said hi\nok', 'a', pair)).toEqual([]);
    expect(mentionsInReply('<room_messages>\n{"text":"@الكاتب"}\n</room_messages>\nok', 'a', pair)).toEqual([]);
    expect(mentionsInReply('<conversation_so_far>@الكاتب</conversation_so_far> then @الكاتب', 'a', pair)).toEqual(['b']);
  });
});
