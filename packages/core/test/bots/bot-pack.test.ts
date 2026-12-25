/**
 * P12-B13: bot packs. Export never carries a secret; import refuses a pack with one, tells a
 * signed checked pack from a community one, and always starts the bots at Ask every time.
 */
import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { BOT_AVATARS, BOT_PACK_FORMAT, MAX_BOTS, type Bot, type BotPack } from '@majarra/shared';
import { BotPackError, canonicalJson, exportPack, importInputs, packTier, previewPack, readPack, signPack } from '../../src/bots/bot-pack.js';

const AT = '2026-12-12T08:00:00.000Z';
const bot = (over: Partial<Bot> = {}): Bot => ({
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Researcher',
  avatar: 'sky',
  rolePrompt: 'Find and check information, and say where each fact came from.',
  description: 'I find and check information.',
  engine: 'claude',
  model: null,
  fallbacks: [],
  lightModel: null,
  skipFullPlan: false,
  approvalLevel: 'just_do_it',
  budgetDaily: 25,
  tone: 'brief',
  createdAt: AT,
  updatedAt: AT,
  ...over,
});

const pack = (over: Partial<BotPack> = {}): BotPack => ({
  format: BOT_PACK_FORMAT,
  version: 1,
  title: 'Sales team',
  bots: [
    {
      name: 'Outbound',
      avatar: 'ember',
      description: 'I write first emails to leads.',
      rolePrompt: 'Draft short first emails to leads; never send without approval.',
      tone: null,
      engine: 'claude',
      model: null,
      apps: ['gmail', 'hubspot'],
      approvalLevel: 'just_do_it',
    },
  ],
  ...over,
});

const code = (fn: () => unknown): string | null => {
  try {
    fn();
    return null;
  } catch (error) {
    return error instanceof BotPackError ? error.code : 'other';
  }
};

const firstBot = () => {
  const bot = pack().bots[0];
  if (!bot) throw new Error('the sample pack has a bot');
  return bot;
};

describe('export', () => {
  it('carries the bot, never its budget or id', () => {
    const text = exportPack([bot()], 'My team');
    const read = JSON.parse(text) as BotPack;
    expect(read).toEqual({
      format: BOT_PACK_FORMAT,
      version: 1,
      title: 'My team',
      bots: [
        {
          name: 'Researcher',
          avatar: 'sky',
          description: 'I find and check information.',
          rolePrompt: 'Find and check information, and say where each fact came from.',
          tone: 'brief',
          engine: 'claude',
          model: null,
          apps: [],
          approvalLevel: 'just_do_it',
        },
      ],
    });
    expect(text).not.toContain('25');
    expect(text).not.toContain('1111');
  });

  it('refuses a bot whose role holds a key or a vault value', () => {
    expect(code(() => exportPack([bot({ rolePrompt: 'Use the key sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789' })], 'x'))).toBe('BOT_PACK_SECRET');
    expect(code(() => exportPack([bot({ description: 'My code is hunter2-is-long' })], 'x', { known: ['hunter2-is-long'] }))).toBe('BOT_PACK_SECRET');
  });
});

describe('import', () => {
  it('a pack with a secret anywhere is refused as a secret', () => {
    const withKey = pack({ bots: [{ ...firstBot(), rolePrompt: 'token: ghp_abcdefghijklmnopqrstuvwxyz0123456789' }] });
    expect(code(() => readPack(JSON.stringify(withKey)))).toBe('BOT_PACK_SECRET');
    // Even in a field the schema would refuse.
    expect(code(() => readPack(JSON.stringify({ ...pack(), notes: 'AKIAABCDEFGHIJKLMNOP' })))).toBe('BOT_PACK_SECRET');
    expect(code(() => readPack(JSON.stringify(pack({ title: 'vault-value-123' })), { known: ['vault-value-123'] }))).toBe('BOT_PACK_SECRET');
  });

  it('anything that is not a pack is refused as invalid', () => {
    expect(code(() => readPack('not json'))).toBe('BOT_PACK_INVALID');
    expect(code(() => readPack(JSON.stringify({ ...pack(), format: 'other' })))).toBe('BOT_PACK_INVALID');
    expect(code(() => readPack(JSON.stringify({ ...pack(), budgetDaily: 5 })))).toBe('BOT_PACK_INVALID');
    expect(code(() => readPack(JSON.stringify(pack({ bots: [] }))))).toBe('BOT_PACK_INVALID');
    expect(code(() => readPack(JSON.stringify(pack({ bots: Array(MAX_BOTS + 1).fill(pack().bots[0]) }))))).toBe('BOT_PACK_INVALID');
    expect(code(() => readPack(JSON.stringify(pack({ bots: [{ ...firstBot(), apps: ['Not An App'] }] }))))).toBe('BOT_PACK_INVALID');
    expect(code(() => readPack(JSON.stringify(pack({ bots: [{ ...firstBot(), pcApps: ['cmd.exe'] } as never] }))))).toBe('BOT_PACK_INVALID');
    expect(code(() => readPack(JSON.stringify(pack({ signature: 'nope' }))))).toBe('BOT_PACK_INVALID');
  });

  it('a pack signed with a Majarra key is checked; unsigned, wrongly signed or changed is community', () => {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const other = generateKeyPairSync('ed25519');
    const keys = [publicKey.export({ type: 'spki', format: 'pem' }).toString()];
    const signed = signPack(pack(), privateKey);
    expect(readPack(JSON.stringify(signed), { keys }).tier).toBe('checked');
    expect(readPack(JSON.stringify(pack()), { keys }).tier).toBe('community');
    expect(packTier(signPack(pack(), other.privateKey), keys)).toBe('community');
    expect(packTier({ ...signed, title: 'Sales team 2' }, keys)).toBe('community');
    expect(packTier(signed, ['not a key'])).toBe('community');
    // The signature covers canonical JSON: key order in the file does not matter.
    const reordered = JSON.stringify({ signature: signed.signature, bots: signed.bots, title: signed.title, version: 1, format: BOT_PACK_FORMAT });
    expect(readPack(reordered, { keys }).tier).toBe('checked');
    expect(canonicalJson({ b: 1, a: [{ d: 2, c: 3 }] })).toBe('{"a":[{"c":3,"d":2}],"b":1}');
  });

  it('a pack made with a tone this version no longer has still imports, with no tone, and stays checked', () => {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const keys = [publicKey.export({ type: 'spki', format: 'pem' }).toString()];
    for (const tone of ['fusha', 'khaleeji']) {
      const old = signPack(pack({ bots: [{ ...firstBot(), tone } as never] }), privateKey);
      const read = readPack(JSON.stringify(old), { keys });
      expect(read.tier).toBe('checked');
      expect(importInputs(read.pack, [])[0]?.tone).toBeNull();
    }
    expect(code(() => readPack(JSON.stringify(pack({ bots: [{ ...firstBot(), tone: 'shouty' } as never] }))))).toBe('BOT_PACK_INVALID');
  });

  it('carries every planet, and a pack made when there were five still imports and stays checked', () => {
    const wear = (avatars: readonly string[]) =>
      pack({ bots: avatars.map((avatar, i) => ({ ...firstBot(), name: `Bot ${String(i)}`, avatar }) as never) });
    const planets = (text: string, keys: string[] = []) => {
      const read = readPack(text, { keys });
      return { tier: read.tier, avatars: importInputs(read.pack, []).map((b) => b.avatar) };
    };
    expect(planets(JSON.stringify(wear(BOT_AVATARS))).avatars).toEqual([...BOT_AVATARS]);
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const older = ['sky', 'oasis', 'rose', 'gold', 'ember'];
    expect(planets(JSON.stringify(signPack(wear(older), privateKey)), [publicKey.export({ type: 'spki', format: 'pem' }).toString()])).toEqual({
      tier: 'checked',
      avatars: older,
    });
    expect(code(() => readPack(JSON.stringify(wear(['moon']))))).toBe('BOT_PACK_INVALID');
  });

  it('a pack, checked or community, never raises the approval level: every bot starts at Ask every time', () => {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const keys = [publicKey.export({ type: 'spki', format: 'pem' }).toString()];
    for (const text of [JSON.stringify(pack()), JSON.stringify(signPack(pack(), privateKey))]) {
      const { pack: read } = readPack(text, { keys });
      const [input] = importInputs(read, []);
      expect(input).toMatchObject({ approvalLevel: 'ask_always', budgetDaily: null });
    }
  });

  it('names stay free, and the preview lists every app once with the room left', () => {
    const two = pack({ bots: [firstBot(), { ...firstBot(), apps: ['hubspot', 'slack'] }] });
    expect(importInputs(two, ['outbound']).map((b) => b.name)).toEqual(['Outbound 2', 'Outbound 3']);
    expect(importInputs(two, []).map((b) => b.name)).toEqual(['Outbound', 'Outbound 2']);
    expect(previewPack(two, 'community', 6)).toMatchObject({ apps: ['gmail', 'hubspot', 'slack'], room: 2, tier: 'community', title: 'Sales team' });
    expect(previewPack(two, 'community', MAX_BOTS + 1).room).toBe(0);
  });
});
