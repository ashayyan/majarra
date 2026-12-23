import { describe, expect, it } from 'vitest';
import {
  DEEP_LINK_MAX,
  DEEP_LINK_TEXT_MAX,
  deepLinkPayloadSchema,
  formatDeepLink,
  parseDeepLink,
} from '../src/deep-link.js';
import { DEEP_LINK_CHANNEL, IPC_CHANNEL_NAMES, IPC_PUSH_CHANNEL_NAMES } from '../src/channels.js';

const BOT = '11111111-2222-4333-8444-555555555555';
const CHAT = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

describe('deep links (P12-I5)', () => {
  it('reads the four kinds of link', () => {
    expect(parseDeepLink(`majarra://bot/${BOT}`)).toEqual({ kind: 'bot', botId: BOT });
    expect(parseDeepLink(`majarra://chat/${CHAT}`)).toEqual({ kind: 'chat', threadId: CHAT });
    expect(parseDeepLink(`majarra://thread/${CHAT}`)).toEqual({ kind: 'chat', threadId: CHAT });
    expect(parseDeepLink(`majarra://job/${CHAT}`)).toEqual({ kind: 'job', threadId: CHAT });
    expect(parseDeepLink('majarra://new')).toEqual({ kind: 'new' });
    expect(parseDeepLink(`majarra://new?bot=${BOT}&text=Plan%20my%20week`)).toEqual({
      kind: 'new',
      botId: BOT,
      text: 'Plan my week',
    });
    expect(parseDeepLink('majarra://new?text=a+b%0Ac')).toEqual({ kind: 'new', text: 'a b\nc' });
  });

  it('accepts the scheme and ids in any case, and one trailing slash', () => {
    expect(parseDeepLink(`MAJARRA://Bot/${BOT.toUpperCase()}/`)).toEqual({ kind: 'bot', botId: BOT });
    expect(parseDeepLink('majarra://new/')).toEqual({ kind: 'new' });
  });

  it('refuses anything that is not exactly one of them', () => {
    const bad: unknown[] = [
      undefined,
      42,
      '',
      `https://bot/${BOT}`,
      `majarra:bot/${BOT}`,
      `majarra:///bot/${BOT}`,
      `majarra://bot/${BOT}/extra`,
      `majarra://bot/${BOT}//`,
      'majarra://bot/not-a-uuid',
      `majarra://bot/${BOT}?run=1`,
      `majarra://bot/${BOT}#x`,
      `majarra://user@bot/${BOT}`,
      `majarra://bot:80/${BOT}`,
      `majarra://run/${BOT}`,
      `majarra://send?text=hi`,
      'majarra://new?text=hi&send=1',
      'majarra://new?text=hi&text=again',
      'majarra://new?bot=nope',
      'majarra://new?text=',
      'majarra://new?text=%E0%A4%A',
      'majarra://new?text=a%00b',
      'majarra://new?=x',
      `majarra://new/${BOT}`,
      ` majarra://bot/${BOT}`,
      `majarra://bot/${BOT}\n`,
      `majarra://new?text=${'a'.repeat(DEEP_LINK_TEXT_MAX + 1)}`,
      `majarra://new?text=${'a'.repeat(DEEP_LINK_MAX)}`,
    ];
    for (const link of bad) expect(parseDeepLink(link), String(link)).toBeNull();
  });

  it('never carries anything that could start a run', () => {
    // Every link kind is something to open; none has a field that sends, approves or starts work.
    for (const link of [
      parseDeepLink(`majarra://bot/${BOT}`),
      parseDeepLink(`majarra://job/${CHAT}`),
      parseDeepLink(`majarra://new?bot=${BOT}&text=go`),
    ]) {
      expect(link).not.toBeNull();
      expect(Object.keys(link ?? {}).sort()).not.toContain('send');
      expect(deepLinkPayloadSchema.safeParse({ ...link, send: true }).success).toBe(false);
    }
  });

  it("main's brief push is a payload no link reads as (UX-10)", () => {
    expect(deepLinkPayloadSchema.safeParse({ kind: 'brief' }).success).toBe(true);
    expect(deepLinkPayloadSchema.safeParse({ kind: 'brief', send: true }).success).toBe(false);
    expect(parseDeepLink('majarra://brief')).toBeNull();
  });

  it('formats a link the parser reads back', () => {
    for (const link of [
      { kind: 'bot', botId: BOT },
      { kind: 'chat', threadId: CHAT },
      { kind: 'job', threadId: CHAT },
      { kind: 'new' },
      { kind: 'new', botId: BOT, text: 'Hi & bye? 100% café' },
    ] as const) {
      expect(parseDeepLink(formatDeepLink(link))).toEqual(link);
    }
  });

  it('is a push channel only', () => {
    expect(IPC_PUSH_CHANNEL_NAMES).toContain(DEEP_LINK_CHANNEL);
    expect(IPC_CHANNEL_NAMES as readonly string[]).not.toContain(DEEP_LINK_CHANNEL);
  });
});
