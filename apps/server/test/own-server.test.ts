import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { OwnServerClientError, createOwnServerClient, generateDeviceKey, pairWithOwnServer, parsePairingText, formatPairingText } from '@majarra/core';
import { openPairing } from '../src/devices.js';
import { createOwnServer } from '../src/http-server.js';
import { createKeyFileCipher, ensureKeyFile } from '../src/key-cipher.js';
import { openServerRuntime, type ServerRuntime } from '../src/runtime.js';
import { ensureCertificate, readCertificate } from '../src/tls.js';
import { fakeOllama } from './fake-ollama.js';

const hasOpenssl = ((): boolean => {
  try {
    execFileSync('openssl', ['version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const clean of cleanups.splice(0).reverse()) await clean();
});

const KEY = `sk-${'a1B2'.repeat(10)}`;

async function start() {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'majarra-srv-'));
  cleanups.push(() => rmSync(dataDir, { recursive: true, force: true }));
  ensureKeyFile(path.join(dataDir, 'vault.key'));
  const tls = readCertificate(ensureCertificate(dataDir));
  let clock = new Date('2026-12-13T09:00:00.000Z').getTime();
  const ollama = fakeOllama('hello from your server');
  const runtime: ServerRuntime = await openServerRuntime({
    dbFile: path.join(dataDir, 'majarra.db'),
    cipher: createKeyFileCipher(path.join(dataDir, 'vault.key')),
    fetch: ollama.fetch,
    now: () => new Date(clock),
  });
  const logs: unknown[] = [];
  const server = createOwnServer({ runtime, dataDir, version: '1.2.3', tls, log: (entry) => logs.push(entry) });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanups.push(async () => {
    await runtime.idle();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    runtime.close();
  });
  const port = (server.address() as AddressInfo).port;
  const info = { host: '127.0.0.1', port, fingerprint: tls.fingerprint, code: openPairing(dataDir) };
  return { dataDir, runtime, info, logs, ollama, advance: (ms: number) => (clock += ms), clock: () => clock };
}

// The first test makes the certificate with openssl, which took 14 s on a busy Windows runner.
describe.skipIf(!hasOpenssl)('own server over TLS', { timeout: 60_000 }, () => {
  it('pairs once with the code and refuses a server with another certificate', async () => {
    const { info } = await start();
    const key = generateDeviceKey();
    expect(parsePairingText(formatPairingText(info))).toEqual(info);
    await expect(pairWithOwnServer({ ...info, fingerprint: '0'.repeat(64) }, { name: 'PC', publicKey: key.publicKey })).rejects.toEqual(
      new OwnServerClientError('WRONG_SERVER'),
    );
    await expect(pairWithOwnServer({ ...info, code: 'ZZZZZZZZZZZZ' }, { name: 'PC', publicKey: key.publicKey })).rejects.toMatchObject({ code: 'PAIRING_REFUSED' });
    const paired = await pairWithOwnServer(info, { name: 'PC', publicKey: key.publicKey });
    expect(paired.version).toBe('1.2.3');
    await expect(pairWithOwnServer(info, { name: 'PC 2', publicKey: generateDeviceKey().publicKey })).rejects.toMatchObject({ code: 'PAIRING_CLOSED' });
  });

  it('keeps keys, runs a scheduled bot on the machine\'s model server, and forgets the device on unpair', async () => {
    const { dataDir, runtime, info, logs, ollama, advance, clock } = await start();
    const key = generateDeviceKey();
    const { deviceId } = await pairWithOwnServer(info, { name: 'PC', publicKey: key.publicKey });
    const client = createOwnServerClient({ ...info, deviceId, privateKeyPem: key.privateKeyPem });

    expect(await client.status()).toEqual({ version: '1.2.3', protocol: 1, keys: [], routines: [] });
    await expect(client.putKey('openai', 'not-a-key')).rejects.toMatchObject({ code: 'KEY_SHAPE' });
    await expect(client.putKey('ollama', KEY)).rejects.toMatchObject({ code: 'NO_KEY_NEEDED' });
    await client.putKey('openai', KEY);
    expect((await client.status()).keys).toEqual(['openai']);

    await expect(
      client.pushRoutine({
        bot: { name: 'Watcher', engine: 'ollama', model: 'qwen3:8b' },
        routine: { name: 'On event', prompt: 'x', schedule: { kind: 'event', source: 'github', name: 'push' } as never },
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });

    const at = new Date(clock() + 10 * 60_000).toISOString();
    const { id } = await client.pushRoutine({
      bot: { name: 'Morning', engine: 'ollama', model: 'qwen3:8b', rolePrompt: 'Be brief.' },
      routine: { name: 'Morning note', prompt: 'Say hello', schedule: { kind: 'once', at }, timezone: 'Asia/Riyadh' },
    });
    const pushed = (await client.status()).routines;
    expect(pushed).toEqual([{ id, name: 'Morning note', engine: 'ollama', enabled: true, nextRunAt: at.replace(/\.\d{3}Z$/, '.000Z'), lastRun: null }]);

    advance(11 * 60_000);
    runtime.tick();
    await runtime.idle();
    const runs = await client.runs(id);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ status: 'done', errorCode: null, reply: 'hello from your server' });
    expect(ollama.calls.some((c) => c.url === 'http://127.0.0.1:11434/v1/chat/completions')).toBe(true);
    expect((await client.status()).routines[0]?.lastRun).toMatchObject({ status: 'done', reply: null });

    const { runId } = await client.runNow(id);
    await runtime.idle();
    expect((await client.runs(id)).map((r) => r.id)).toContain(runId);

    await client.deleteRoutine(id);
    await expect(client.runs(id)).rejects.toMatchObject({ code: 'NOT_FOUND' });

    // The key is only ever stored encrypted, and no log line carries it.
    expect(JSON.stringify(logs)).not.toContain(KEY);
    for (const file of ['majarra.db', 'majarra.db-wal', 'devices.json']) {
      const full = path.join(dataDir, file);
      if (existsSync(full)) expect(readFileSync(full).includes(Buffer.from(KEY))).toBe(false);
    }

    await client.unpair();
    await expect(client.status()).rejects.toMatchObject({ code: 'UNKNOWN_DEVICE' });
  });

  it('refuses unsigned requests and oversized bodies', async () => {
    const { info } = await start();
    const key = generateDeviceKey();
    const { deviceId } = await pairWithOwnServer(info, { name: 'PC', publicKey: key.publicKey });
    const stranger = createOwnServerClient({ ...info, deviceId, privateKeyPem: generateDeviceKey().privateKeyPem });
    await expect(stranger.status()).rejects.toMatchObject({ code: 'BAD_SIGNATURE' });
    const client = createOwnServerClient({ ...info, deviceId, privateKeyPem: key.privateKeyPem });
    await expect(
      client.pushRoutine({
        bot: { name: 'Big', engine: 'ollama', model: 'm' },
        routine: { name: 'Big', prompt: 'x'.repeat(70_000), schedule: { kind: 'interval', minutes: 60 } as never },
      }),
    ).rejects.toMatchObject({ code: expect.stringMatching(/TOO_LARGE|UNREACHABLE/) });
  });
});
