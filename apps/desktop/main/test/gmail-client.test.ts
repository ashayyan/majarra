/**
 * P6-B5: Gmail with the person's own Google client, main's side. The client id is kept in
 * settings.json, the client secret only in the vault (from the clipboard, which is then cleared),
 * the tokens only in the encrypted connection store. Connect signs in with that client through the
 * same one-at-a-time connection service; Revoke ends the grant at Google and forgets the tokens.
 * Nothing calls Google: the sign-in is a stub and the revocation goes to a fake fetch.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AuditLog,
  ConnectionStore,
  GMAIL_MCP_URL,
  GOOGLE_AUTH_SERVER,
  GOOGLE_REVOKE_URL,
  McpError,
  openDatabase,
  runMigrations,
  type SecretCipher,
  type SignInResult,
  type signInWithOwnGoogleClient,
} from '@majarra/core';
import { createConnectionService } from '../src/connections.js';
import { GMAIL_CLIENT_SECRET_LABEL, createGmailClient, readGmailClientSaved, type GmailClientVault } from '../src/gmail-client.js';
import { createDefaultHandlers } from '../src/handlers.js';
import { SecretUnavailableError, createIpcDispatcher } from '../src/ipc-router.js';

// Built at run time so no secret-shaped text sits in the source (secret scanners).
const CLIENT_ID = ['123456789012', 'abcdefghijklmnopqrstuvwxyz012345.apps.googleusercontent.com'].join('-');
const OTHER_ID = ['999999999999', 'zyxwvutsrqponmlkjihgfedcba543210.apps.googleusercontent.com'].join('-');
const SECRET = ['GOCSPX', 'NotARealSecretAtAll0123456'].join('-');
const ACCESS = 'ya29-test-access-0000';
const REFRESH = 'google-refresh-test-1111';
const GOOGLE_PAGE = 'https://accounts.google.com/o/oauth2/v2/auth?client_id=x&state=s';

const cipher: SecretCipher = {
  isAvailable: async () => true,
  encrypt: async (plain) => Buffer.from(`v10${Buffer.from(plain).toString('hex')}`),
  decrypt: async (blob) => ({ value: Buffer.from(blob.subarray(3).toString(), 'hex').toString(), shouldReEncrypt: false }),
};

const result = (clientId = CLIENT_ID): SignInResult => ({
  discovery: { resource: GMAIL_MCP_URL, authServer: GOOGLE_AUTH_SERVER },
  client: { clientId, clientSecret: SECRET },
  tokens: { accessToken: ACCESS, tokenType: 'Bearer', refreshToken: REFRESH, expiresAt: Date.now() + 3_600_000, scope: 'gmail' },
});

let db: DatabaseSync;
const dirs: string[] = [];
beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
});
afterEach(() => {
  db.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

type SignIn = typeof signInWithOwnGoogleClient;

async function setup(options: { clip?: string; signIn?: SignIn; revokeAnswer?: number } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'majarra-gmail-'));
  dirs.push(dir);
  const revoked: { url: string; body: string }[] = [];
  const revokeFetch = (async (url: string, init: RequestInit) => {
    revoked.push({ url: String(url), body: String(init.body) });
    return new Response('{}', { status: options.revokeAnswer ?? 200 });
  }) as unknown as typeof fetch;
  const store = new ConnectionStore({ db, cipher, oauth: { fetch: revokeFetch } });
  await store.open();
  const opened: string[] = [];
  const changed: (string | null)[] = [];
  const signInCalls: Parameters<SignIn>[0][] = [];
  const signIn: SignIn =
    options.signIn ??
    (async (input) => {
      signInCalls.push(input);
      await input.openBrowser(GOOGLE_PAGE);
      return result(input.clientId);
    });
  let gmailRef: ReturnType<typeof createGmailClient> | null = null;
  const connections = createConnectionService({
    store,
    openExternal: (url) => void opened.push(url),
    onChanged: (id) => void changed.push(id),
    signInFor: (serverUrl) => gmailRef?.signInFor(serverUrl) ?? null,
  });
  const vaultMap = new Map<string, string>();
  const vault: GmailClientVault = {
    get: (l) => vaultMap.get(l) ?? null,
    put: async (l, v) => void vaultMap.set(l, v),
    has: (l) => vaultMap.has(l),
    delete: (l) => vaultMap.delete(l),
  };
  const clipboard = { text: options.clip ?? '' };
  const log = vi.fn();
  const auditLog = new AuditLog({ db });
  const make = () =>
    createGmailClient({
      dataDir: dir,
      vault: () => vault,
      readClipboard: async () => clipboard.text,
      clearClipboard: () => {
        clipboard.text = '';
      },
      connections,
      signIn,
      log,
      audit: (kind, summary) => auditLog.record({ kind, summary }),
    });
  const gmail = make();
  gmailRef = gmail;
  const errors: unknown[] = [];
  const dispatch = createIpcDispatcher(createDefaultHandlers({ appVersion: 't', connections, gmailClient: gmail, audit: auditLog }), {
    onError: (_c, e) => errors.push(e),
  });
  const everything = () =>
    JSON.stringify([
      db.prepare('SELECT * FROM connection').all(),
      db.prepare('SELECT * FROM audit_event').all(),
      log.mock.calls,
      errors.map(String),
      readFileSync(path.join(dir, 'settings.json'), 'utf8'),
    ]);
  return { dir, store, gmail, make, dispatch, vaultMap, clipboard, opened, changed, revoked, signInCalls, log, errors, everything };
}

describe('readGmailClientSaved', () => {
  it('reads only a well-formed client id', () => {
    expect(readGmailClientSaved({ clientId: CLIENT_ID })).toEqual({ clientId: CLIENT_ID });
    expect(readGmailClientSaved({ clientId: '' })).toEqual({ clientId: '' });
    expect(readGmailClientSaved({ clientId: 'nope' })).toBeNull();
    expect(readGmailClientSaved({ clientId: CLIENT_ID, clientSecret: SECRET })).toEqual({ clientId: CLIENT_ID });
    expect(readGmailClientSaved(null)).toBeNull();
  });
});

describe('createGmailClient (P6-B5)', () => {
  it('starts with no client, no secret and no sign-in', async () => {
    const t = await setup();
    expect(t.gmail.get()).toEqual({ clientId: '', secretSaved: false, status: 'none' });
  });

  it('keeps the client id in settings and the secret only in the vault, from the clipboard, which is then cleared', async () => {
    const t = await setup({ clip: `  ${SECRET}\n` });
    expect(t.gmail.setClientId(CLIENT_ID)).toEqual({ clientId: CLIENT_ID, secretSaved: false, status: 'none' });
    expect(await t.gmail.pasteSecret()).toEqual({ clientId: CLIENT_ID, secretSaved: true, status: 'none' });
    expect(t.vaultMap.get(GMAIL_CLIENT_SECRET_LABEL)).toBe(SECRET);
    expect(t.clipboard.text).toBe('');
    // Kept across a restart; the secret is in no file.
    expect(t.make().get()).toEqual({ clientId: CLIENT_ID, secretSaved: true, status: 'none' });
    expect(t.everything()).not.toContain(SECRET);
  });

  it('refuses an empty clipboard or one that does not hold a Google client secret, and keeps nothing', async () => {
    const t = await setup();
    await expect(t.gmail.pasteSecret()).rejects.toMatchObject({ code: 'GMAIL_CLIPBOARD_EMPTY' });
    t.clipboard.text = 'my diary entry, not a secret';
    await expect(t.gmail.pasteSecret()).rejects.toMatchObject({ code: 'GMAIL_SECRET_SHAPE' });
    expect(t.clipboard.text).toBe('my diary entry, not a secret');
    expect(t.vaultMap.size).toBe(0);
    expect(JSON.stringify(t.log.mock.calls)).not.toContain('diary');
  });

  it('connects only with both parts, in the browser, and the tokens go only to the encrypted store', async () => {
    const t = await setup({ clip: SECRET });
    await expect(t.gmail.connect()).rejects.toMatchObject({ code: 'GMAIL_NEEDS_CLIENT' });
    t.gmail.setClientId(CLIENT_ID);
    await expect(t.gmail.connect()).rejects.toMatchObject({ code: 'GMAIL_NEEDS_CLIENT' });
    await t.gmail.pasteSecret();
    expect(await t.gmail.connect()).toEqual({ clientId: CLIENT_ID, secretSaved: true, status: 'connected' });
    expect(t.signInCalls).toHaveLength(1);
    expect(t.signInCalls[0]).toMatchObject({ clientId: CLIENT_ID, clientSecret: SECRET });
    expect(t.opened).toEqual([GOOGLE_PAGE]);
    const listed = t.store.list();
    expect(listed).toEqual([expect.objectContaining({ name: 'Gmail', serverUrl: GMAIL_MCP_URL, status: 'connected' })]);
    expect(t.changed).toEqual([listed[0]?.id]);
    expect(await t.store.authorization(listed[0]?.id as string)).toBe(`Bearer ${ACCESS}`);
    for (const secret of [ACCESS, REFRESH, SECRET]) expect(t.everything()).not.toContain(secret);
  });

  it('a sign-in page that is not https never opens', async () => {
    const t = await setup({
      clip: SECRET,
      signIn: (async (input: Parameters<SignIn>[0]) => {
        await input.openBrowser('http://evil.example.test/');
        return result();
      }) as SignIn,
    });
    t.gmail.setClientId(CLIENT_ID);
    await t.gmail.pasteSecret();
    await expect(t.gmail.connect()).rejects.toMatchObject({ code: 'CONNECT_UNSUPPORTED' });
    expect(t.opened).toEqual([]);
    expect(t.store.list()).toEqual([]);
  });

  it('Sign in again on the connected apps screen uses the person’s own client for Gmail', async () => {
    const t = await setup({ clip: SECRET });
    t.gmail.setClientId(CLIENT_ID);
    await t.gmail.pasteSecret();
    await t.gmail.connect();
    const id = t.store.list()[0]?.id as string;
    t.store.markNeedsSignIn(id);
    expect(t.gmail.get().status).toBe('needs_sign_in');
    const answer = await t.dispatch('connection.connect', { serverUrl: GMAIL_MCP_URL, name: 'Gmail' });
    expect(answer).toMatchObject({ ok: true, data: { id, status: 'connected' } });
    expect(t.signInCalls).toHaveLength(2);
  });

  it('Revoke ends the grant at Google with the refresh token, forgets the tokens and keeps the client', async () => {
    const t = await setup({ clip: SECRET });
    t.gmail.setClientId(CLIENT_ID);
    await t.gmail.pasteSecret();
    await t.gmail.connect();
    const id = t.store.list()[0]?.id;
    expect(await t.gmail.revoke()).toEqual({ clientId: CLIENT_ID, secretSaved: true, status: 'none' });
    expect(t.revoked).toEqual([{ url: GOOGLE_REVOKE_URL, body: `token=${REFRESH}` }]);
    expect(t.store.list()).toEqual([]);
    expect(t.changed.at(-1)).toBe(id);
    // Nothing to revoke: fine, and nothing is sent.
    expect((await t.gmail.revoke()).status).toBe('none');
    expect(t.revoked).toHaveLength(1);
  });

  it('Revoke forgets the tokens here even when Google cannot be told', async () => {
    const t = await setup({ clip: SECRET, revokeAnswer: 503 });
    t.gmail.setClientId(CLIENT_ID);
    await t.gmail.pasteSecret();
    await t.gmail.connect();
    expect((await t.gmail.revoke()).status).toBe('none');
    expect(t.store.list()).toEqual([]);
    expect(t.log).toHaveBeenCalledWith({ event: 'gmail-revoked', code: 'local-only' });
  });

  it('a new client id ends the sign-in made with the old one', async () => {
    const t = await setup({ clip: SECRET });
    t.gmail.setClientId(CLIENT_ID);
    await t.gmail.pasteSecret();
    await t.gmail.connect();
    expect(t.gmail.setClientId(CLIENT_ID).status).toBe('connected');
    expect(t.gmail.setClientId(OTHER_ID)).toEqual({ clientId: OTHER_ID, secretSaved: true, status: 'none' });
    await vi.waitFor(() => expect(t.revoked).toHaveLength(1));
  });

  it('Forget revokes, deletes the secret from the vault and clears the client id', async () => {
    const t = await setup({ clip: SECRET });
    t.gmail.setClientId(CLIENT_ID);
    await t.gmail.pasteSecret();
    await t.gmail.connect();
    expect(await t.gmail.forget()).toEqual({ clientId: '', secretSaved: false, status: 'none' });
    expect(t.vaultMap.size).toBe(0);
    expect(t.revoked).toHaveLength(1);
    expect(t.make().get()).toEqual({ clientId: '', secretSaved: false, status: 'none' });
  });

  it('without a vault, pasting and connecting say so and keep nothing', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'majarra-gmail-'));
    dirs.push(dir);
    const store = new ConnectionStore({ db, cipher });
    await store.open();
    const gmail = createGmailClient({
      dataDir: dir,
      vault: () => null,
      readClipboard: () => SECRET,
      clearClipboard: () => undefined,
      connections: createConnectionService({ store, openExternal: () => undefined }),
      log: () => undefined,
    });
    await expect(gmail.pasteSecret()).rejects.toBeInstanceOf(SecretUnavailableError);
    expect(gmail.get()).toEqual({ clientId: '', secretSaved: false, status: 'none' });
  });
});

describe('gmailClient.* over IPC (P6-B5)', () => {
  it('answers views with no secret or token, and maps a refused sign-in to a CONNECT code', async () => {
    const t = await setup({
      clip: SECRET,
      signIn: (async () => {
        throw new McpError('AUTH_REQUIRED', 'Reading mail was not allowed', { detail: ACCESS });
      }) as SignIn,
    });
    expect(await t.dispatch('gmailClient.setClientId', { clientId: CLIENT_ID })).toMatchObject({ ok: true, data: { clientId: CLIENT_ID } });
    expect(await t.dispatch('gmailClient.pasteSecret', {})).toEqual({ ok: true, data: { clientId: CLIENT_ID, secretSaved: true, status: 'none' } });
    const failed = await t.dispatch('gmailClient.connect', {});
    expect(failed).toMatchObject({ ok: false, error: { code: 'CONNECT_DENIED' } });
    expect(await t.dispatch('gmailClient.setClientId', { clientId: CLIENT_ID, clientSecret: SECRET })).toMatchObject({ ok: false });
    expect(await t.dispatch('gmailClient.revoke', {})).toMatchObject({ ok: true, data: { status: 'none' } });
    expect(await t.dispatch('gmailClient.forget', {})).toMatchObject({ ok: true, data: { secretSaved: false } });
    expect(JSON.stringify(failed)).not.toContain(ACCESS);
    for (const secret of [ACCESS, SECRET]) expect(t.everything()).not.toContain(secret);
  });

  it('answers NOT_IMPLEMENTED without the Gmail setup', async () => {
    const dispatch = createIpcDispatcher(createDefaultHandlers({ appVersion: 't' }), { onError: () => undefined });
    expect(await dispatch('gmailClient.get', {})).toMatchObject({ ok: false, error: { code: 'NOT_IMPLEMENTED' } });
  });
});
