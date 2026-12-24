import { describe, expect, it } from 'vitest';
import { BOT_AVATARS, BRIDGE_CHANNELS, MAX_BOTS, listBots, readBot, type MajarraBridge } from '../src/bridge';
import { SAMPLE_BOTS, SAMPLE_GALAXY, createMockBridge } from '../src/mockBridge';

/** P2-B1: bot.* on the bridge mirror and the mock. */
const answerOf = async (bridge: MajarraBridge, channel: Parameters<MajarraBridge['invoke']>[0], payload: unknown) =>
  (await bridge.invoke(channel, payload as never)) as { ok: boolean; data?: unknown; error?: { code: string } };

describe('bot channels on the bridge', () => {
  it('are mirrored', () => {
    for (const c of ['bot.list', 'bot.get', 'bot.create', 'bot.update', 'bot.delete']) {
      expect(BRIDGE_CHANNELS).toContain(c);
    }
    expect(MAX_BOTS).toBe(8);
  });

  it('readBot keeps a well-formed bot and drops anything else', () => {
    const [bot] = SAMPLE_BOTS;
    expect(readBot(bot)).toEqual(bot);
    // Eight planets, the ones main accepts (packages/shared bot.ts).
    expect(BOT_AVATARS).toEqual(['sky', 'oasis', 'rose', 'gold', 'ember', 'violet', 'silver', 'sulphur']);
    for (const avatar of BOT_AVATARS) expect(readBot({ ...bot, avatar })?.avatar).toBe(avatar);
    expect(readBot({ ...bot, avatar: 'moon' })).toBeNull();
    expect(readBot({ ...bot, name: '' })).toBeNull();
    expect(readBot(null)).toBeNull();
    // P3-B7: backups in order; an older main that sends none reads as none.
    const older: Record<string, unknown> = { ...bot };
    delete older.fallbacks;
    expect(readBot(older)?.fallbacks).toEqual([]);
    expect(readBot({ ...bot, fallbacks: [{ engine: 'openai', model: 'gpt-5-mini' }, { engine: 'codex', model: null }] })?.fallbacks).toEqual([
      { engine: 'openai', model: 'gpt-5-mini' },
      { engine: 'codex', model: null },
    ]);
    expect(readBot({ ...bot, fallbacks: [{ engine: 'qwen', model: null }] })).toBeNull();
    expect(readBot({ ...bot, fallbacks: [{ engine: 'codex', model: '--yolo' }] })).toBeNull();
    expect(readBot({ ...bot, fallbacks: [{ engine: 'codex', model: null, key: 'x' }] })).toBeNull();
    expect(readBot({ ...bot, fallbacks: [1, 2, 3] })).toBeNull();
    // P3-B7: a light model is a model id or null; an older main that sends none reads as none.
    const noLight: Record<string, unknown> = { ...bot };
    delete noLight.lightModel;
    expect(readBot(noLight)?.lightModel).toBeNull();
    expect(readBot({ ...bot, lightModel: 'gpt-5-mini' })?.lightModel).toBe('gpt-5-mini');
    expect(readBot({ ...bot, lightModel: '--x' })).toBeNull();
    expect(readBot({ ...bot, lightModel: 3 })).toBeNull();
    // P3-B12: a yes or no; an older main that sends none reads as off.
    const noSpread: Record<string, unknown> = { ...bot };
    delete noSpread.skipFullPlan;
    expect(readBot(noSpread)?.skipFullPlan).toBe(false);
    expect(readBot({ ...bot, skipFullPlan: true })?.skipFullPlan).toBe(true);
    expect(readBot({ ...bot, skipFullPlan: 'yes' })).toBeNull();
  });

  it('listBots answers the bots, or a code; never throws', async () => {
    await expect(listBots(createMockBridge())).resolves.toEqual({ ok: true, bots: [...SAMPLE_BOTS] });
    await expect(listBots(createMockBridge({ fail: { 'bot.list': 'NOT_IMPLEMENTED' } }))).resolves.toEqual({
      ok: false,
      code: 'NOT_IMPLEMENTED',
    });
    const throwing: MajarraBridge = { channels: BRIDGE_CHANNELS, invoke: () => Promise.reject(new Error('x')) };
    await expect(listBots(throwing)).resolves.toEqual({ ok: false, code: 'UNAVAILABLE' });
    const bad: MajarraBridge = { channels: BRIDGE_CHANNELS, invoke: async () => ({ ok: true, data: { bots: [{}] } }) };
    await expect(listBots(bad)).resolves.toEqual({ ok: false, code: 'BAD_RESPONSE' });
  });
});

describe('mock bot.* (P2-B1)', () => {
  it('lists the same bots the dev galaxy shows', async () => {
    const res = await answerOf(createMockBridge(), 'bot.list', {});
    expect(res).toEqual({ ok: true, data: { bots: SAMPLE_BOTS.map((b) => ({ ...b })) } });
    expect(SAMPLE_BOTS.map((b) => [b.id, b.name, b.avatar])).toEqual(
      SAMPLE_GALAXY.bots.map((b) => [b.id, b.name, b.color]),
    );
    expect(SAMPLE_BOTS.map((b) => b.name)).toEqual(['General', 'Researcher', 'Computer operator']);
  });

  it('create, get, update and delete like main, with its error codes', async () => {
    const bridge = createMockBridge();
    const created = await answerOf(bridge, 'bot.create', { name: '  Writer ', avatar: 'gold' });
    expect(created).toMatchObject({ ok: true, data: { name: 'Writer', avatar: 'gold', approvalLevel: 'ask_risky' } });
    const id = (created.data as { id: string }).id;
    expect(await answerOf(bridge, 'bot.get', { botId: id })).toMatchObject({ ok: true, data: { name: 'Writer' } });
    expect(await answerOf(bridge, 'bot.create', { name: 'writer', avatar: 'sky' })).toMatchObject({
      ok: false,
      error: { code: 'BOT_NAME_TAKEN' },
    });
    expect(await answerOf(bridge, 'bot.update', { botId: id, rolePrompt: 'Write.' })).toMatchObject({
      ok: true,
      data: { rolePrompt: 'Write.' },
    });
    expect(await answerOf(bridge, 'bot.update', { botId: id })).toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
    expect(await answerOf(bridge, 'bot.delete', { botId: id })).toEqual({ ok: true, data: { deleted: true, archived: false } });
    expect(await answerOf(bridge, 'bot.get', { botId: id })).toEqual({ ok: true, data: null });
    expect(await answerOf(bridge, 'bot.delete', { botId: id })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(await answerOf(bridge, 'bot.create', { name: 'x', avatar: 'moon' })).toMatchObject({
      ok: false,
      error: { code: 'INVALID_PAYLOAD' },
    });
  });

  it(`refuses bot ${MAX_BOTS + 1} with BOT_LIMIT`, async () => {
    const bridge = createMockBridge();
    for (let i = SAMPLE_BOTS.length; i < MAX_BOTS; i += 1) {
      expect(await answerOf(bridge, 'bot.create', { name: `b${i}`, avatar: 'sky' })).toMatchObject({ ok: true });
    }
    expect(await answerOf(bridge, 'bot.create', { name: 'ninth', avatar: 'sky' })).toMatchObject({
      ok: false,
      error: { code: 'BOT_LIMIT' },
    });
  });

  it('never changes the shared sample objects', async () => {
    const bridge = createMockBridge();
    const [first] = SAMPLE_BOTS;
    await answerOf(bridge, 'bot.update', { botId: first?.id, name: 'Renamed' });
    expect(first?.name).toBe('General');
  });
});
