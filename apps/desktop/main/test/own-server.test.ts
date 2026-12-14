import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OwnServerClientError, formatPairingText, type OwnServerClient, type OwnServerDevice } from '@majarra/core';
import { isSecretLabel, type Bot, type OwnServerStatus, type Routine } from '@majarra/shared';
import { OwnServerRuleError } from '../src/ipc-router.js';
import { OWN_SERVER_DEVICE_KEY_LABEL, createOwnServer, readOwnServerSaved, type OwnServerVault } from '../src/own-server.js';

// Built at run time so no key-shaped text sits in the source (secret scanners).
const OPENAI_KEY = ['sk', 'TESTnotARealKeyTESTnotARealKey00'].join('-');
const FINGERPRINT = 'ab'.repeat(32);
const DEVICE_ID = '00000000-0000-4000-8000-0000000000d1';
const SERVER_ROUTINE = '00000000-0000-4000-8000-0000000000e1';
const PAIRING = formatPairingText({ host: 'vps.example.com', port: 47720, fingerprint: FINGERPRINT, code: '0123456789AB' });

const STATUS: OwnServerStatus = {
  version: '0.9.0',
  protocol: 1,
  keys: ['openai'],
  routines: [{ id: SERVER_ROUTINE, name: 'Morning', engine: 'openai', enabled: true, nextRunAt: '2026-12-14T06:00:00.000Z', lastRun: null }],
};

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function bot(over: Partial<Bot> = {}): Bot {
  return { id: 'b1', name: 'Reader', engine: 'openai', model: '', rolePrompt: '', budgetDaily: 2, ...over } as Bot;
}

function routine(over: Partial<Routine> = {}): Routine {
  return {
    id: 'r1',
    name: 'Morning',
    botId: 'b1',
    roomId: null,
    prompt: 'Summarise the news',
    schedule: { kind: 'cron', expr: '0 6 * * *' },
    timezone: 'Asia/Riyadh',
    enabled: true,
    capDaily: 1,
    catchUp: 'skip',
    threadMode: 'new',
    ...over,
  } as Routine;
}

function setup(clip = PAIRING) {
  const dir = mkdtempSync(path.join(tmpdir(), 'majarra-own-server-'));
  dirs.push(dir);
  const store = new Map<string, string>([['api.openai.key', OPENAI_KEY]]);
  const vault: OwnServerVault = {
    get: (l) => store.get(l) ?? null,
    put: async (l, v) => void store.set(l, v),
    has: (l) => store.has(l),
    delete: (l) => store.delete(l),
  };
  const clipboard = { text: clip };
  const devices: OwnServerDevice[] = [];
  const client = {
    status: vi.fn(async () => STATUS),
    putKey: vi.fn(async () => {}),
    deleteKey: vi.fn(async () => {}),
    pushRoutine: vi.fn(async () => ({ id: SERVER_ROUTINE })),
    deleteRoutine: vi.fn(async () => {}),
    runNow: vi.fn(async () => ({ runId: SERVER_ROUTINE })),
    runs: vi.fn(async () => []),
    unpair: vi.fn(async () => {}),
  } satisfies OwnServerClient;
  const pair = vi.fn(async () => ({ deviceId: DEVICE_ID, version: '0.9.0' }));
  const log = vi.fn();
  const audit = vi.fn();
  const bots = new Map<string, Bot>([['b1', bot()]]);
  const routines = new Map<string, Routine>([['r1', routine()]]);
  const skills = new Map<string, string[]>();
  const make = () =>
    createOwnServer({
      dataDir: dir,
      vault: () => vault,
      readClipboard: async () => clipboard.text,
      clearClipboard: () => {
        clipboard.text = '';
      },
      routine: (id) => routines.get(id) ?? null,
      bot: (id) => bots.get(id) ?? null,
      skillNames: (id) => skills.get(id) ?? [],
      defaultModel: () => 'gpt-4o-mini',
      deviceName: () => 'Test PC',
      pair,
      connect: (device) => {
        devices.push(device);
        return client;
      },
      generateKey: () => ({ publicKey: 'A'.repeat(43) + '=', privateKeyPem: 'PRIVATE-PEM' }),
      now: () => new Date('2026-12-13T10:00:00.000Z'),
      log,
      audit,
    });
  return { dir, store, clipboard, devices, client, pair, log, audit, bots, routines, skills, make };
}

const settings = (dir: string) => JSON.parse(readFileSync(path.join(dir, 'settings.json'), 'utf8')) as Record<string, unknown>;
const code = async (p: Promise<unknown>) => p.then(() => null, (e: unknown) => (e instanceof OwnServerRuleError ? e.code : String(e)));

describe('readOwnServerSaved', () => {
  it('reads only a well-formed server', () => {
    const good = { host: 'h', port: 47720, fingerprint: FINGERPRINT, deviceId: DEVICE_ID, version: '1', pairedAt: '2026-12-13T10:00:00.000Z' };
    expect(readOwnServerSaved(good)).toEqual(good);
    expect(readOwnServerSaved({ ...good, port: 0 })).toBeNull();
    expect(readOwnServerSaved({ ...good, fingerprint: 'zz' })).toBeNull();
    expect(readOwnServerSaved(null)).toBeNull();
  });
});

describe('createOwnServer', () => {
  it('keeps the device key under a label the vault accepts', () => {
    expect(isSecretLabel(OWN_SERVER_DEVICE_KEY_LABEL)).toBe(true);
  });

  it('pairs from the clipboard, keeps the key in the vault only, and clears the clipboard', async () => {
    const t = setup();
    const own = t.make();
    expect((await own.get()).server).toBeNull();
    const view = await own.pastePairing();
    expect(t.pair).toHaveBeenCalledWith(
      { host: 'vps.example.com', port: 47720, fingerprint: FINGERPRINT, code: '0123456789AB' },
      { name: 'Test PC', publicKey: 'A'.repeat(43) + '=' },
    );
    expect(view).toMatchObject({ server: { host: 'vps.example.com', port: 47720, version: '0.9.0' }, reachable: true, keysHere: ['openai'], keysThere: ['openai'] });
    expect(view.routines[0]).toMatchObject({ id: SERVER_ROUTINE, name: 'Morning', lastStatus: null });
    expect(t.store.get(OWN_SERVER_DEVICE_KEY_LABEL)).toBe('PRIVATE-PEM');
    expect(t.clipboard.text).toBe('');
    const file = readFileSync(path.join(t.dir, 'settings.json'), 'utf8');
    expect(file).not.toContain('PRIVATE-PEM');
    expect(file).not.toContain('0123456789AB');
    expect(JSON.stringify(view)).not.toContain('PRIVATE-PEM');
    expect(t.devices[0]).toMatchObject({ deviceId: DEVICE_ID, fingerprint: FINGERPRINT, privateKeyPem: 'PRIVATE-PEM' });
    expect(t.audit).toHaveBeenCalledWith('secret_put', 'Own server device key');
    // A restart reads the same server back.
    expect((await t.make().get()).server?.host).toBe('vps.example.com');
  });

  it('refuses an empty clipboard, a stray text, a second server and a spent code', async () => {
    expect(await code(setup('').make().pastePairing())).toBe('OWN_SERVER_CLIPBOARD_EMPTY');
    expect(await code(setup('hello').make().pastePairing())).toBe('OWN_SERVER_TEXT_SHAPE');
    const spent = setup();
    spent.pair.mockRejectedValueOnce(new OwnServerClientError('PAIRING_REFUSED'));
    expect(await code(spent.make().pastePairing())).toBe('OWN_SERVER_PAIRING_REFUSED');
    expect(spent.store.has(OWN_SERVER_DEVICE_KEY_LABEL)).toBe(false);
    expect(spent.clipboard.text).toBe(PAIRING);
    const pinned = setup();
    pinned.pair.mockRejectedValueOnce(new OwnServerClientError('WRONG_SERVER'));
    expect(await code(pinned.make().pastePairing())).toBe('OWN_SERVER_WRONG_SERVER');
    const twice = setup();
    const own = twice.make();
    await own.pastePairing();
    twice.clipboard.text = PAIRING;
    expect(await code(own.pastePairing())).toBe('OWN_SERVER_PAIRED');
  });

  it('shows an unreachable server without failing', async () => {
    const t = setup();
    const own = t.make();
    await own.pastePairing();
    t.client.status.mockRejectedValueOnce(new OwnServerClientError('TIMEOUT'));
    expect(await own.get()).toMatchObject({ server: { host: 'vps.example.com' }, reachable: false, keysThere: [], routines: [] });
  });

  it('sends a key only from the vault, and refuses a provider with none', async () => {
    const t = setup();
    const own = t.make();
    expect(await code(own.sendKey('openai'))).toBe('OWN_SERVER_NOT_PAIRED');
    await own.pastePairing();
    await own.sendKey('openai');
    expect(t.client.putKey).toHaveBeenCalledWith('openai', OPENAI_KEY);
    expect(await code(own.sendKey('anthropic'))).toBe('OWN_SERVER_NO_KEY');
    expect(await code(own.sendKey('ollama'))).toBe('OWN_SERVER_NO_KEY');
    for (const call of t.log.mock.calls) expect(JSON.stringify(call)).not.toContain(OPENAI_KEY);
    for (const call of t.audit.mock.calls) expect(JSON.stringify(call)).not.toContain(OPENAI_KEY);
    await own.removeKey('openai');
    expect(t.client.deleteKey).toHaveBeenCalledWith('openai');
  });

  it("copies a routine of an API bot, with this PC's model when the bot names none", async () => {
    const t = setup();
    const own = t.make();
    await own.pastePairing();
    await own.pushRoutine('r1');
    expect(t.client.pushRoutine).toHaveBeenCalledWith({
      bot: { name: 'Reader', engine: 'openai', model: 'gpt-4o-mini', budgetDaily: 2 },
      routine: { name: 'Morning', prompt: 'Summarise the news', schedule: { kind: 'cron', expr: '0 6 * * *' }, timezone: 'Asia/Riyadh', enabled: true, capDaily: 1, catchUp: 'skip', threadMode: 'new' },
    });
    t.bots.set('b1', bot({ model: 'gpt-4.1', rolePrompt: 'Be brief' }));
    await own.pushRoutine('r1');
    expect(t.client.pushRoutine).toHaveBeenLastCalledWith(expect.objectContaining({ bot: { name: 'Reader', engine: 'openai', model: 'gpt-4.1', budgetDaily: 2, rolePrompt: 'Be brief' } }));
  });

  it('keeps Claude Code, Codex, room and event routines on this PC', async () => {
    const t = setup();
    const own = t.make();
    await own.pastePairing();
    t.bots.set('b1', bot({ engine: 'claude' as Bot['engine'] }));
    expect(await code(own.pushRoutine('r1'))).toBe('OWN_SERVER_ENGINE');
    t.bots.set('b1', bot());
    t.routines.set('r1', routine({ botId: null, roomId: 'room1' }));
    expect(await code(own.pushRoutine('r1'))).toBe('OWN_SERVER_ENGINE');
    t.routines.set('r1', routine({ schedule: { kind: 'event', source: 'github', name: 'push' } }));
    expect(await code(own.pushRoutine('r1'))).toBe('OWN_SERVER_EVENT');
    expect(await code(own.pushRoutine('gone'))).toBe('OWN_SERVER_REFUSED');
    expect(t.client.pushRoutine).not.toHaveBeenCalled();
  });

  it("keeps a routine that runs one of its bot's saved skills on this PC, since the server has none of them", async () => {
    const t = setup();
    const own = t.make();
    await own.pastePairing();
    t.skills.set('b1', ['weekly-report']);
    t.routines.set('r1', routine({ prompt: '/weekly-report for this week' }));
    expect(await code(own.pushRoutine('r1'))).toBe('OWN_SERVER_SKILL');
    expect(t.client.pushRoutine).not.toHaveBeenCalled();
    t.routines.set('r1', routine({ prompt: '/standup notes' }));
    await own.pushRoutine('r1');
    expect(t.client.pushRoutine).toHaveBeenCalledTimes(1);
  });

  it('runs and removes a server routine, and maps a forgotten device', async () => {
    const t = setup();
    const own = t.make();
    await own.pastePairing();
    await own.runRoutine(SERVER_ROUTINE);
    expect(t.client.runNow).toHaveBeenCalledWith(SERVER_ROUTINE);
    await own.removeRoutine(SERVER_ROUTINE);
    expect(t.client.deleteRoutine).toHaveBeenCalledWith(SERVER_ROUTINE);
    t.client.runNow.mockRejectedValueOnce(new OwnServerClientError('UNKNOWN_DEVICE'));
    expect(await code(own.runRoutine(SERVER_ROUTINE))).toBe('OWN_SERVER_DEVICE_GONE');
  });

  it('forgets the server even when it does not answer', async () => {
    const t = setup();
    const own = t.make();
    await own.pastePairing();
    t.client.unpair.mockRejectedValueOnce(new OwnServerClientError('UNREACHABLE'));
    const view = await own.forget();
    expect(view.server).toBeNull();
    expect(t.client.unpair).toHaveBeenCalled();
    expect(t.store.has(OWN_SERVER_DEVICE_KEY_LABEL)).toBe(false);
    expect(settings(t.dir).ownServer).toBeNull();
    expect(t.audit).toHaveBeenCalledWith('secret_delete', 'Own server device key');
    expect((await t.make().get()).server).toBeNull();
  });
});
