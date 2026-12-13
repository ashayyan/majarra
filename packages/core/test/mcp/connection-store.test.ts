/**
 * P6-B2: connector sign-ins are kept encrypted, refreshed and rotated, and forgotten on revoke.
 * No token is readable in the database, the list, an error or (once masked) any text.
 */
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ConnectionStore, ConnectionStoreError } from '../../src/mcp/client/connection-store.js';
import type { SignInResult } from '../../src/mcp/client/mcp-oauth.js';
import { createRedactor } from '../../src/secrets/redact.js';
import type { SecretCipher } from '../../src/secrets/secret-store.js';
import { MIGRATIONS, migrateDown, openDatabase, runMigrations } from '../../src/store/index.js';

let available = true;
/** 'v10' blobs are current; 'v09' ones read but ask to be encrypted again. */
const cipher: SecretCipher = {
  isAvailable: async () => available,
  encrypt: async (plain) => Buffer.from(`v10${Buffer.from(plain).toString('hex')}`),
  decrypt: async (blob) => {
    const head = blob.subarray(0, 3).toString();
    if (head !== 'v10' && head !== 'v09') throw new Error('bad blob');
    return { value: Buffer.from(blob.subarray(3).toString(), 'hex').toString(), shouldReEncrypt: head === 'v09' };
  },
};

const ACCESS = 'mcp-access-7f3a9c1e5b2d4f60';
const REFRESH = 'mcp-refresh-1b8e4d2a9c7f3e05';
const CLIENT_SECRET = 'mcp-client-secret-4c2e9a7b1d';
const SERVER = 'https://mcp.example.test/mcp';
const AUTH = {
  issuer: 'https://auth.example.test',
  authorizationEndpoint: 'https://auth.example.test/authorize',
  tokenEndpoint: 'https://auth.example.test/token',
};
const NOW = 1_800_000_000_000;

type TokenOverrides = { [K in keyof SignInResult['tokens']]?: SignInResult['tokens'][K] | undefined };
/** An override of undefined drops that field, as a server that sends no expiry or refresh token would. */
const signIn = (over: TokenOverrides = {}, clientSecret?: string): SignInResult => {
  const tokens: Record<string, unknown> = { accessToken: ACCESS, tokenType: 'Bearer', expiresAt: NOW + 3_600_000, refreshToken: REFRESH, scope: 'read', ...over };
  for (const key of Object.keys(tokens)) if (tokens[key] === undefined) Reflect.deleteProperty(tokens, key);
  return {
    discovery: { resource: SERVER, authServer: AUTH },
    client: { clientId: 'client-1', ...(clientSecret !== undefined && { clientSecret }) },
    tokens: tokens as unknown as SignInResult['tokens'],
  };
};

type TokenAnswer = { status: number; body: Record<string, unknown> };
let db: DatabaseSync;
let clock: number;
let requests: URLSearchParams[];
let answers: TokenAnswer[];
const tokenFetch = (async (_url: string, init: RequestInit) => {
  requests.push(new URLSearchParams(String(init.body)));
  const next = answers.shift() ?? { status: 500, body: {} };
  return new Response(JSON.stringify(next.body), { status: next.status, headers: { 'content-type': 'application/json' } });
}) as unknown as typeof fetch;

const store = async (): Promise<ConnectionStore> => {
  const s = new ConnectionStore({ db, cipher, oauth: { fetch: tokenFetch, now: () => clock } });
  await s.open();
  return s;
};
const dumpAll = (): string =>
  ['connection', 'connection_secret']
    .map((t) => JSON.stringify(db.prepare(`SELECT * FROM ${t}`).all(), (_k, v: unknown) => (v instanceof Uint8Array ? Buffer.from(v).toString('latin1') : v)))
    .join('\n');

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  available = true;
  clock = NOW;
  requests = [];
  answers = [];
});
afterEach(() => db.close());

describe('ConnectionStore (P6-B2)', () => {
  it('keeps a sign-in encrypted and lists it without any token', async () => {
    const s = await store();
    const info = await s.save({ serverUrl: SERVER, name: '  Notion  ', result: signIn({}, CLIENT_SECRET) });
    expect(info).toEqual({
      id: info.id,
      name: 'Notion',
      serverUrl: SERVER,
      status: 'connected',
      scope: 'read',
      expiresAt: NOW + 3_600_000,
      connectedAt: expect.any(String) as string,
    });
    expect(s.list()).toEqual([info]);
    const shown = JSON.stringify(s.list());
    for (const secret of [ACCESS, REFRESH, CLIENT_SECRET]) {
      expect(shown).not.toContain(secret);
      expect(dumpAll()).not.toContain(secret);
    }
    expect(s.client(info.id)).toEqual({ clientId: 'client-1', clientSecret: CLIENT_SECRET });
  });

  it('signing in again to the same server keeps its id and replaces the tokens', async () => {
    const s = await store();
    const first = await s.save({ serverUrl: SERVER, name: 'Notion', result: signIn() });
    const again = await s.save({ serverUrl: SERVER, name: 'Notion', result: signIn({ accessToken: 'mcp-access-second-0000' }) });
    expect(again.id).toBe(first.id);
    expect(s.list()).toHaveLength(1);
    expect(await s.authorization(first.id)).toBe('Bearer mcp-access-second-0000');
  });

  it('gives the bearer token while it lasts, and refreshes it once it ends, keeping a rotated refresh token', async () => {
    const s = await store();
    const { id } = await s.save({ serverUrl: SERVER, name: 'Notion', result: signIn() });
    expect(await s.authorization(id)).toBe(`Bearer ${ACCESS}`);
    expect(requests).toHaveLength(0);

    clock = NOW + 3_600_000;
    answers.push({ status: 200, body: { access_token: 'mcp-access-new-1111', token_type: 'Bearer', expires_in: 3600, refresh_token: 'mcp-refresh-new-2222' } });
    // Requests in parallel share one refresh: a rotated refresh token is spent once.
    const [a, b] = await Promise.all([s.authorization(id), s.authorization(id)]);
    expect([a, b]).toEqual(['Bearer mcp-access-new-1111', 'Bearer mcp-access-new-1111']);
    expect(requests).toHaveLength(1);
    expect(Object.fromEntries(requests[0] ?? [])).toMatchObject({ grant_type: 'refresh_token', refresh_token: REFRESH, resource: SERVER, client_id: 'client-1' });
    expect(s.get(id)?.expiresAt).toBe(clock + 3_600_000);

    clock += 3_600_000;
    answers.push({ status: 200, body: { access_token: 'mcp-access-third-3333', token_type: 'Bearer', expires_in: 3600 } });
    expect(await s.authorization(id)).toBe('Bearer mcp-access-third-3333');
    expect(requests[1]?.get('refresh_token')).toBe('mcp-refresh-new-2222');
    // The server did not rotate this time: the last refresh token is kept, and nothing is readable at rest.
    clock += 3_600_000;
    answers.push({ status: 200, body: { access_token: 'mcp-access-fourth-4444', token_type: 'Bearer', expires_in: 3600 } });
    await s.authorization(id);
    expect(requests[2]?.get('refresh_token')).toBe('mcp-refresh-new-2222');
    expect(dumpAll()).not.toContain('mcp-access-fourth-4444');
    expect(dumpAll()).not.toContain('mcp-refresh-new-2222');
  });

  it('a dead refresh token means signing in again: the tokens are dropped and the status says so', async () => {
    const s = await store();
    const { id } = await s.save({ serverUrl: SERVER, name: 'Notion', result: signIn() });
    clock = NOW + 3_600_000;
    answers.push({ status: 400, body: { error: 'invalid_grant' } });
    expect(await s.authorization(id)).toBeNull();
    expect(s.get(id)?.status).toBe('needs_sign_in');
    expect(db.prepare('SELECT COUNT(*) AS n FROM connection_secret').get()).toEqual({ n: 0 });
    expect(await s.authorization(id)).toBeNull();
    expect(requests).toHaveLength(1);
  });

  it('a server that cannot be reached keeps the sign-in for the next try', async () => {
    const s = await store();
    const { id } = await s.save({ serverUrl: SERVER, name: 'Notion', result: signIn() });
    clock = NOW + 3_600_000;
    answers.push({ status: 503, body: {} });
    await expect(s.authorization(id)).rejects.toMatchObject({ code: 'HTTP' });
    expect(s.get(id)?.status).toBe('connected');
    answers.push({ status: 200, body: { access_token: 'mcp-access-later-5555', token_type: 'Bearer' } });
    expect(await s.authorization(id)).toBe('Bearer mcp-access-later-5555');
  });

  it('a token with no end and no refresh token is used as is; one that ended with no refresh token asks to sign in', async () => {
    const s = await store();
    const forever = await s.save({ serverUrl: SERVER, name: 'A', result: signIn({ expiresAt: undefined, refreshToken: undefined }) });
    clock = NOW + 10 * 3_600_000;
    expect(await s.authorization(forever.id)).toBe(`Bearer ${ACCESS}`);
    const ended = await s.save({ serverUrl: 'https://other.example.test/mcp', name: 'B', result: signIn({ refreshToken: undefined }) });
    expect(await s.authorization(ended.id)).toBeNull();
    expect(s.get(ended.id)?.status).toBe('needs_sign_in');
    s.markNeedsSignIn(forever.id);
    expect(await s.authorization(forever.id)).toBeNull();
  });

  it('revoke forgets one connection; revokeAll leaves no row and no ciphertext', async () => {
    const s = await store();
    const a = await s.save({ serverUrl: SERVER, name: 'A', result: signIn() });
    await s.save({ serverUrl: 'https://two.example.test/mcp', name: 'B', result: signIn() });
    await s.save({ serverUrl: 'https://three.example.test/mcp', name: 'C', result: signIn() });
    expect(s.revoke(a.id)).toBe(true);
    expect(s.revoke(a.id)).toBe(false);
    expect(await s.authorization(a.id)).toBeNull();
    expect(s.list().map((c) => c.name)).toEqual(['B', 'C']);
    expect(s.revokeAll()).toBe(2);
    expect(s.list()).toEqual([]);
    expect(db.prepare('SELECT (SELECT COUNT(*) FROM connection) AS c, (SELECT COUNT(*) FROM connection_secret) AS s').get()).toEqual({ c: 0, s: 0 });
    expect(s.knownValues()).toEqual([]);
  });

  it('masks every token and client secret wherever the redactor runs, the replaced ones too', async () => {
    const s = await store();
    const { id } = await s.save({ serverUrl: SERVER, name: 'Notion', result: signIn({}, CLIENT_SECRET) });
    const redact = createRedactor(() => s.knownValues());
    const line = `GET /x Authorization: ${ACCESS} refresh=${REFRESH} secret=${CLIENT_SECRET}`;
    const masked = redact.text(line);
    for (const secret of [ACCESS, REFRESH, CLIENT_SECRET]) expect(masked).not.toContain(secret);

    clock = NOW + 3_600_000;
    answers.push({ status: 200, body: { access_token: 'mcp-access-rotated-6666', token_type: 'Bearer', refresh_token: 'mcp-refresh-rotated-7777' } });
    await s.authorization(id);
    const after = redact.text(`${ACCESS} mcp-access-rotated-6666 mcp-refresh-rotated-7777`);
    expect(after).not.toContain(ACCESS);
    expect(after).not.toContain('mcp-access-rotated-6666');
    expect(after).not.toContain('mcp-refresh-rotated-7777');
    // A fresh store (the next app start) reads them back from the encrypted rows.
    expect((await store()).knownValues()).toEqual(expect.arrayContaining(['mcp-access-rotated-6666', 'mcp-refresh-rotated-7777', CLIENT_SECRET]));
  });

  it('refuses to keep a sign-in without OS encryption, and says so without any token', async () => {
    available = false;
    const s = await store();
    expect(s.isAvailable()).toBe(false);
    let error: unknown;
    try {
      await s.save({ serverUrl: SERVER, name: 'Notion', result: signIn() });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(ConnectionStoreError);
    expect((error as ConnectionStoreError).code).toBe('UNAVAILABLE');
    expect(String((error as Error).message)).not.toContain(ACCESS);
    expect(s.list()).toEqual([]);
    expect(s.knownValues()).toEqual([]);
  });

  it('a sign-in kept before the OS key rotated is read, and written again with a fresh blob', async () => {
    const s = await store();
    const { id } = await s.save({ serverUrl: SERVER, name: 'Notion', result: signIn({}, CLIENT_SECRET) });
    const blob = () => Buffer.from((db.prepare('SELECT ciphertext FROM connection_secret').get() as { ciphertext: Uint8Array }).ciphertext);
    db.prepare('UPDATE connection_secret SET ciphertext = ?').run(Buffer.concat([Buffer.from('v09'), blob().subarray(3)]));
    const next = await store();
    expect(blob().subarray(0, 3).toString()).toBe('v10');
    expect(await next.authorization(id)).toBe(`Bearer ${ACCESS}`);
    expect(next.client(id)).toEqual({ clientId: 'client-1', clientSecret: CLIENT_SECRET });
  });

  it('a sign-in that does not decrypt at start reads as DECRYPT_FAILED, and before open() as UNAVAILABLE', async () => {
    const s = await store();
    const { id } = await s.save({ serverUrl: SERVER, name: 'Notion', result: signIn() });
    const closed = new ConnectionStore({ db, cipher });
    expect(closed.isAvailable()).toBe(false);
    await expect(closed.authorization(id)).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    expect(closed.knownValues()).toEqual([]);
    db.prepare('UPDATE connection_secret SET ciphertext = ?').run(Buffer.from('garbage'));
    const broken = await store();
    await expect(broken.authorization(id)).rejects.toMatchObject({ code: 'DECRYPT_FAILED' });
    expect(broken.knownValues()).toEqual([]);
    // Signing in again mends it.
    await broken.save({ serverUrl: SERVER, name: 'Notion', result: signIn({ accessToken: 'mcp-access-mended-8888' }) });
    expect(await broken.authorization(id)).toBe('Bearer mcp-access-mended-8888');
  });

  it('migration 18 adds both tables and rolls back cleanly', () => {
    expect(MIGRATIONS.find((m) => m.name === 'connections')?.version).toBe(18);
    const tables = () => (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'connection%' ORDER BY name").all() as { name: string }[]).map((t) => t.name);
    expect(tables()).toEqual(['connection', 'connection_secret']);
    migrateDown(db, 16);
    expect(tables()).toEqual([]);
    runMigrations(db);
    expect(tables()).toEqual(['connection', 'connection_secret']);
  });
});

describe('ConnectionStore with a server that takes no resource indicator, and revoking at the server (P6-B5)', () => {
  const REVOKE = 'https://auth.example.test/revoke';
  const noResource = (): SignInResult => ({ ...signIn({}, CLIENT_SECRET), discovery: { resource: SERVER, authServer: { ...AUTH, noResourceIndicator: true } } });

  it('refreshes without a resource when the sign-in kept none', async () => {
    const s = await store();
    const { id } = await s.save({ serverUrl: SERVER, name: 'Gmail', result: noResource() });
    clock = NOW + 3_600_000;
    answers.push({ status: 200, body: { access_token: 'mcp-access-new-1111', token_type: 'Bearer', expires_in: 3600 } });
    expect(await s.authorization(id)).toBe('Bearer mcp-access-new-1111');
    expect(requests[0]?.has('resource')).toBe(false);
    expect(requests[0]?.get('refresh_token')).toBe(REFRESH);
  });

  it('posts the refresh token to the revocation endpoint only, then forgets the connection', async () => {
    const calls: { url: string; body: string }[] = [];
    const revokeFetch = (async (url: string, init: RequestInit) => {
      calls.push({ url: String(url), body: String(init.body) });
      return new Response('{}', { status: 200 });
    }) as unknown as typeof fetch;
    const s = new ConnectionStore({ db, cipher, oauth: { fetch: revokeFetch, now: () => clock } });
    await s.open();
    const { id } = await s.save({ serverUrl: SERVER, name: 'Gmail', result: noResource() });
    expect(await s.revokeAtServer(id, REVOKE)).toEqual({ revoked: true, atServer: true });
    expect(calls).toEqual([{ url: REVOKE, body: `token=${REFRESH}` }]);
    expect(s.list()).toEqual([]);
    expect(dumpAll()).not.toContain(REFRESH);
    expect(dumpAll()).not.toContain(ACCESS);
    // Gone already: nothing more is sent.
    expect(await s.revokeAtServer(id, REVOKE)).toEqual({ revoked: false, atServer: false });
    expect(calls).toHaveLength(1);
  });

  it('still forgets the connection when the server cannot be reached or says no, and sends the access token when there is no refresh token', async () => {
    const urls: string[] = [];
    let mode: 'down' | 'no' = 'down';
    const flaky = (async (url: string, init: RequestInit) => {
      urls.push(`${String(url)} ${String(init.body)}`);
      if (mode === 'down') throw new Error('offline');
      return new Response('{"error":"invalid_token"}', { status: 400 });
    }) as unknown as typeof fetch;
    const s = new ConnectionStore({ db, cipher, oauth: { fetch: flaky, now: () => clock } });
    await s.open();
    const a = await s.save({ serverUrl: SERVER, name: 'Gmail', result: noResource() });
    expect(await s.revokeAtServer(a.id, REVOKE)).toEqual({ revoked: true, atServer: false });
    mode = 'no';
    const b = await s.save({ serverUrl: SERVER, name: 'Gmail', result: { ...noResource(), tokens: { accessToken: ACCESS, tokenType: 'Bearer' } } });
    expect(await s.revokeAtServer(b.id, REVOKE)).toEqual({ revoked: true, atServer: false });
    expect(urls[1]).toBe(`${REVOKE} token=${ACCESS}`);
    expect(s.list()).toEqual([]);
  });

  it('refuses a revocation endpoint that is not https, and still forgets the connection', async () => {
    const s = await store();
    const { id } = await s.save({ serverUrl: SERVER, name: 'Gmail', result: noResource() });
    expect(await s.revokeAtServer(id, 'http://evil.example.test/revoke')).toEqual({ revoked: true, atServer: false });
    expect(requests).toHaveLength(0);
  });

  it('a GitHub sign-in (no client secret, an error with HTTP 200) refreshes, and asks to sign in again once the refresh token is dead (P6-B3)', async () => {
    const s = await store();
    const { id } = await s.save({ serverUrl: SERVER, name: 'GitHub', result: noResource() });
    clock = NOW + 3_600_000;
    answers.push({ status: 200, body: { access_token: 'mcp-access-new-2222', token_type: 'bearer', expires_in: 28_800, refresh_token: 'mcp-refresh-new-2222', scope: 'repo' } });
    expect(await s.authorization(id)).toBe('Bearer mcp-access-new-2222');
    expect(requests[0]?.has('client_secret')).toBe(false);
    expect(requests[0]?.has('resource')).toBe(false);
    clock = NOW + 3_600_000 + 28_800_000;
    answers.push({ status: 200, body: { error: 'bad_refresh_token', error_description: 'The refresh token passed is incorrect or expired.' } });
    expect(await s.authorization(id)).toBeNull();
    expect(requests[1]?.get('refresh_token')).toBe('mcp-refresh-new-2222');
    expect(s.get(id)?.status).toBe('needs_sign_in');
  });
});
