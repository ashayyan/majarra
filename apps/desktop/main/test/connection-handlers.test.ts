/**
 * P6-B2: connection.* through the dispatcher, the real ConnectionStore and audit log, with a
 * stubbed sign-in. No token reaches a response, the audit log, the error sink or the database.
 */
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuditLog, ConnectionStore, McpError, openDatabase, runMigrations, type SecretCipher, type SignInResult, type signInToMcpServer } from '@majarra/core';
import { createConnectionService, isSignInPage } from '../src/connections.js';
import { createDefaultHandlers } from '../src/handlers.js';
import { createIpcDispatcher } from '../src/ipc-router.js';

const ACCESS = 'mcp-access-9d1c7e3b5a20f468';
const REFRESH = 'mcp-refresh-2a6f8c4e0b1d3957';
const SERVER = 'https://mcp.example.test/mcp';
const SIGN_IN_PAGE = 'https://auth.example.test/authorize?client_id=c1&state=s';

let available = true;
const cipher: SecretCipher = {
  isAvailable: async () => available,
  encrypt: async (plain) => Buffer.from(`v10${Buffer.from(plain).toString('hex')}`),
  decrypt: async (blob) => ({ value: Buffer.from(blob.subarray(3).toString(), 'hex').toString(), shouldReEncrypt: false }),
};
const RESULT: SignInResult = {
  discovery: { resource: SERVER, authServer: { issuer: 'https://auth.example.test', authorizationEndpoint: SIGN_IN_PAGE, tokenEndpoint: 'https://auth.example.test/token' } },
  client: { clientId: 'c1' },
  tokens: { accessToken: ACCESS, tokenType: 'Bearer', refreshToken: REFRESH, expiresAt: Date.now() + 3_600_000, scope: 'read' },
};

let db: DatabaseSync;
beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  available = true;
});
afterEach(() => db.close());

type SignIn = typeof signInToMcpServer;
async function setup(signIn: SignIn) {
  const store = new ConnectionStore({ db, cipher });
  await store.open();
  const audit = new AuditLog({ db });
  const opened: string[] = [];
  const service = createConnectionService({ store, openExternal: (url) => void opened.push(url), signIn });
  const errors: unknown[] = [];
  const dispatch = createIpcDispatcher(createDefaultHandlers({ appVersion: 't', connections: service, audit }), {
    onError: (_c, e) => errors.push(e),
  });
  return { store, audit, opened, service, dispatch, errors };
}

/** A sign-in that opens the page and then finishes, the way the real one does. */
const opens = (result: SignInResult = RESULT): SignIn =>
  (async (input) => {
    await input.openBrowser(SIGN_IN_PAGE);
    return result;
  }) as SignIn;

const everything = (t: Awaited<ReturnType<typeof setup>>, ...more: unknown[]): string =>
  JSON.stringify([db.prepare('SELECT * FROM connection').all(), db.prepare('SELECT * FROM audit_event').all(), t.errors.map(String), ...more]);

describe('connection.* handlers (P6-B2)', () => {
  it('connects in the browser, keeps the tokens out of every answer, and audits the name only', async () => {
    const t = await setup(opens());
    const connected = await t.dispatch('connection.connect', { serverUrl: SERVER, name: 'Notion' });
    expect(connected).toMatchObject({ ok: true, data: { name: 'Notion', serverUrl: SERVER, status: 'connected', scope: 'read' } });
    expect(t.opened).toEqual([SIGN_IN_PAGE]);
    const listed = await t.dispatch('connection.list', {});
    expect(listed).toMatchObject({ ok: true, data: { connections: [{ name: 'Notion' }] } });
    expect(t.audit.list({ limit: 10 }).events.map((e) => [e.kind, e.summary])).toEqual([['secret_put', 'Notion sign-in']]);
    const all = everything(t, connected, listed);
    expect(all).not.toContain(ACCESS);
    expect(all).not.toContain(REFRESH);
  });

  it('revoke and revoke all forget the sign-ins, leave no ciphertext, and say so in the audit log', async () => {
    const t = await setup(opens());
    const first = await t.dispatch('connection.connect', { serverUrl: SERVER, name: 'Notion' });
    await t.dispatch('connection.connect', { serverUrl: 'https://two.example.test/mcp', name: 'Linear' });
    await t.dispatch('connection.connect', { serverUrl: 'https://three.example.test/mcp', name: 'Slack' });
    const id = (first as { data: { id: string } }).data.id;
    expect(await t.dispatch('connection.revoke', { id })).toEqual({ ok: true, data: { revoked: true } });
    expect(await t.dispatch('connection.revoke', { id })).toEqual({ ok: true, data: { revoked: false } });
    expect(await t.dispatch('connection.revokeAll', {})).toEqual({ ok: true, data: { revoked: 2 } });
    expect(db.prepare('SELECT (SELECT COUNT(*) FROM connection) AS c, (SELECT COUNT(*) FROM connection_secret) AS s').get()).toEqual({ c: 0, s: 0 });
    expect(t.audit.list({ limit: 10 }).events.map((e) => e.summary)).toEqual(['every connector sign-in (2)', 'Notion sign-in', 'Slack sign-in', 'Linear sign-in', 'Notion sign-in']);
  });

  it('says why a sign-in did not finish with a code, never the error text', async () => {
    const cases: [unknown, string][] = [
      [new McpError('AUTH_REQUIRED', `refused ${ACCESS}`), 'CONNECT_DENIED'],
      [new McpError('ABORTED', 'stopped'), 'CONNECT_DENIED'],
      [new McpError('TIMEOUT', 'slow'), 'CONNECT_TIMEOUT'],
      [new McpError('PROTOCOL', 'The authorization server offers no client registration'), 'CONNECT_UNSUPPORTED'],
      [new McpError('CLOSED', 'unreachable'), 'CONNECT_FAILED'],
      [new Error(`boom ${ACCESS}`), 'CONNECT_FAILED'],
    ];
    for (const [error, code] of cases) {
      const t = await setup((async () => {
        throw error;
      }) as SignIn);
      const answer = await t.dispatch('connection.connect', { serverUrl: SERVER, name: 'Notion' });
      expect(answer).toMatchObject({ ok: false, error: { code } });
      expect(JSON.stringify(answer)).not.toContain(ACCESS);
      expect(t.errors).toEqual([]);
    }
  });

  it('opens only an https sign-in page, one sign-in at a time, and a quit stops the one in flight', async () => {
    const plain = await setup((async (input) => {
      await input.openBrowser('http://auth.example.test/authorize');
      return RESULT;
    }) as SignIn);
    expect(await plain.dispatch('connection.connect', { serverUrl: SERVER, name: 'Notion' })).toMatchObject({ ok: false, error: { code: 'CONNECT_UNSUPPORTED' } });
    expect(plain.opened).toEqual([]);
    for (const page of ['https://auth.example.test/a', 'http://127.0.0.1:9/a']) expect(isSignInPage(page), page).toBe(true);
    for (const page of ['http://auth.example.test/a', 'javascript:alert(1)', 'file:///c:/x', 'https://u:p@auth.example.test/']) expect(isSignInPage(page), page).toBe(false);

    let seen: AbortSignal | undefined;
    const waiting = await setup((async (input) => {
      seen = input.signal;
      await new Promise<void>((_r, reject) => input.signal?.addEventListener('abort', () => reject(new McpError('ABORTED', 'stopped')), { once: true }));
      return RESULT;
    }) as SignIn);
    const first = waiting.dispatch('connection.connect', { serverUrl: SERVER, name: 'Notion' });
    await vi.waitFor(() => expect(seen).toBeDefined());
    expect(await waiting.dispatch('connection.connect', { serverUrl: SERVER, name: 'Notion' })).toMatchObject({ ok: false, error: { code: 'CONNECT_BUSY' } });
    waiting.service.abort();
    expect(await first).toMatchObject({ ok: false, error: { code: 'CONNECT_DENIED' } });
    expect(seen?.aborted).toBe(true);
    // Free again once it ended.
    waiting.service.abort();
  });

  it('without OS encryption the sign-in is not kept, and the answer says secure storage is missing', async () => {
    available = false;
    const t = await setup(opens());
    expect(await t.dispatch('connection.connect', { serverUrl: SERVER, name: 'Notion' })).toMatchObject({ ok: false, error: { code: 'SECRET_STORE_UNAVAILABLE' } });
    expect(t.store.list()).toEqual([]);
    expect(t.audit.list({ limit: 10 }).events).toEqual([]);
  });
  it('tells the connected apps’ tools when a sign-in is saved or removed, so stale tools go (P11-B3)', async () => {
    const store = new ConnectionStore({ db, cipher });
    await store.open();
    const changed: (string | null)[] = [];
    const service = createConnectionService({ store, openExternal: () => undefined, signIn: opens(), onChanged: (id) => void changed.push(id) });
    const info = await service.connect({ serverUrl: SERVER, name: 'Notion' });
    service.revoke(info.id);
    service.revokeAll();
    expect(changed).toEqual([info.id, info.id, null]);
  });
});
