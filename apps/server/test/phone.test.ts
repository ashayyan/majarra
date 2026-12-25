/**
 * Phone chats on the person's own server (2026-12-19): the page is served with no data and a
 * strict CSP; every chat request must be signed by a paired device, like the desktop's.
 */
import { createHash, randomBytes, sign, createPrivateKey } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import https from 'node:https';
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeEngine, generateDeviceKey, pairWithOwnServer } from '@majarra/core';
import { OWN_SERVER_HEADERS, ownServerSigningText } from '@majarra/shared';
import { openPairing } from '../src/devices.js';
import { createOwnServer } from '../src/http-server.js';
import { createKeyFileCipher, ensureKeyFile } from '../src/key-cipher.js';
import { openServerRuntime } from '../src/runtime.js';
import { ensureCertificate, readCertificate } from '../src/tls.js';
import { PHONE_JS } from '../src/phone-page.js';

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

interface Answer {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  text: string;
}

async function start() {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'majarra-phone-'));
  cleanups.push(() => rmSync(dataDir, { recursive: true, force: true }));
  ensureKeyFile(path.join(dataDir, 'vault.key'));
  const tls = readCertificate(ensureCertificate(dataDir));
  const runtime = await openServerRuntime({
    dbFile: path.join(dataDir, 'majarra.db'),
    cipher: createKeyFileCipher(path.join(dataDir, 'vault.key')),
    // A stand-in for the Claude Code the person signed in to on this server.
    cliEngines: { claude: new FakeEngine() },
    schedule: false,
  });
  const server = createOwnServer({ runtime, dataDir, version: '1.2.3', tls });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanups.push(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    runtime.close();
  });
  const port = (server.address() as AddressInfo).port;
  const info = { host: '127.0.0.1', port, fingerprint: tls.fingerprint, code: openPairing(dataDir) };

  // The test trusts exactly this server's own certificate (the phone checks its fingerprint).
  const raw = (method: string, p: string, body?: string, headers: Record<string, string> = {}): Promise<Answer> =>
    new Promise((resolve, reject) => {
      const req = https.request(
        { host: '127.0.0.1', port, method, path: p, ca: tls.cert, checkServerIdentity: () => undefined, headers },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }));
        },
      );
      req.on('error', reject);
      req.end(body);
    });

  const key = generateDeviceKey();
  const { deviceId } = await pairWithOwnServer(info, { name: 'Phone', publicKey: key.publicKey });
  const privateKey = createPrivateKey(key.privateKeyPem);
  const signed = (method: string, p: string, body?: unknown): Promise<Answer> => {
    const text = body === undefined ? '' : JSON.stringify(body);
    const time = String(Date.now());
    const nonce = randomBytes(18).toString('base64url');
    const bodySha256 = createHash('sha256').update(text).digest('hex');
    const signature = sign(null, Buffer.from(ownServerSigningText({ method, path: p, time, nonce, bodySha256 })), privateKey).toString('base64');
    return raw(method, p, body === undefined ? undefined : text, {
      'content-type': 'application/json',
      [OWN_SERVER_HEADERS.device]: deviceId,
      [OWN_SERVER_HEADERS.time]: time,
      [OWN_SERVER_HEADERS.nonce]: nonce,
      [OWN_SERVER_HEADERS.signature]: signature,
    });
  };
  return { runtime, raw, signed };
}

const json = (a: Answer): Record<string, unknown> => JSON.parse(a.text) as Record<string, unknown>;

describe.skipIf(!hasOpenssl)('phone chats on your own server', { timeout: 60_000 }, () => {
  it('serves the page with no data and a strict CSP, and its script runs no inline code', async () => {
    const { raw } = await start();
    const page = await raw('GET', '/');
    expect(page.status).toBe(200);
    expect(page.headers['content-security-policy']).toMatch(/default-src 'none'; script-src 'self';/);
    expect(page.headers['x-frame-options']).toBe('DENY');
    expect(page.text).not.toMatch(/<script>|\son[a-z]+=/);
    expect(page.text).toContain('<html lang="en" dir="ltr">');
    expect(page.text).toContain('<meta name="color-scheme" content="dark">');
    const js = await raw('GET', '/phone.js');
    expect(js.status).toBe(200);
    expect(js.headers['content-type']).toMatch(/javascript/);
    // Server text only ever goes in with textContent.
    expect(PHONE_JS).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|eval\(|new Function/);
    expect((await raw('GET', '/phone.css')).status).toBe(200);
    // Anything but GET on the page's own files goes through the signed door.
    expect((await raw('POST', '/')).status).toBe(401);
  });

  it('refuses every chat request that is not signed by a paired device', async () => {
    const { raw } = await start();
    for (const [method, p] of [
      ['GET', '/v1/bots'],
      ['GET', '/v1/chats'],
      ['POST', '/v1/chats'],
      ['GET', '/v1/chats/00000000-0000-4000-8000-000000000000'],
      ['POST', '/v1/chats/00000000-0000-4000-8000-000000000000/messages'],
    ] as const) {
      const answer = await raw(method, p, method === 'POST' ? '{"text":"hi"}' : undefined);
      expect(answer.status, `${method} ${p}`).toBe(401);
      expect(json(answer)).toEqual({ error: 'UNSIGNED' });
    }
  });

  it('lists bots, starts a chat with a server bot, reads the reply and sends another message', async () => {
    const { runtime, signed } = await start();
    const bot = runtime.addBot({ name: 'Coder', engine: 'claude' });
    expect(json(await signed('GET', '/v1/bots'))).toEqual({ bots: [{ id: bot.id, name: 'Coder', engine: 'claude' }] });
    expect(json(await signed('GET', '/v1/chats'))).toEqual({ chats: [] });

    const started = await signed('POST', '/v1/chats', { botId: bot.id, text: 'Hello from my phone' });
    expect(started.status).toBe(201);
    const { chatId } = json(started) as { chatId: string };

    let chat: Record<string, unknown> = {};
    for (let i = 0; i < 100; i += 1) {
      chat = json(await signed('GET', `/v1/chats/${chatId}`));
      if (chat['running'] === false) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    expect(chat).toMatchObject({ id: chatId, botId: bot.id, running: false, error: null });
    const messages = chat['messages'] as { role: string; text: string }[];
    expect(messages.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(messages[0]?.text).toBe('Hello from my phone');
    expect(messages[1]?.text).toContain('I am a test engine');
    expect((json(await signed('GET', '/v1/chats')) as { chats: { id: string }[] }).chats.map((c) => c.id)).toEqual([chatId]);

    expect((await signed('POST', `/v1/chats/${chatId}/messages`, { text: 'And again' })).status).toBe(202);
    expect((await signed('POST', `/v1/chats/${chatId}/messages`, { text: '   ' })).status).toBe(400);
    expect((await signed('POST', `/v1/chats/${chatId}/messages`, { text: 'x', extra: 1 })).status).toBe(400);
    expect((await signed('GET', '/v1/chats/00000000-0000-4000-8000-000000000000')).status).toBe(404);
    expect((await signed('POST', '/v1/chats', { botId: '00000000-0000-4000-8000-000000000000', text: 'hi' })).status).toBe(404);
  });
});
