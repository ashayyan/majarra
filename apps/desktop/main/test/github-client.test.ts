/**
 * P6-B3: GitHub with the person's own OAuth app, main's side. The client id is kept in
 * settings.json; there is no client secret. Connect starts GitHub's device flow through the same
 * one-at-a-time connection service: it answers as soon as the code is out, the wait goes on in
 * main, and the tokens go only to the encrypted connection store. Revoke forgets them here.
 * Nothing calls GitHub: the device flow is a stub.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AuditLog,
  ConnectionStore,
  GITHUB_AUTH_SERVER,
  GITHUB_MCP_URL,
  GithubDeviceError,
  McpError,
  openDatabase,
  runMigrations,
  type SecretCipher,
  type SignInResult,
  type signInWithGithubDevice,
} from '@majarra/core';
import { createConnectionService } from '../src/connections.js';
import { createGithubClient, readGithubClientSaved } from '../src/github-client.js';
import { createDefaultHandlers } from '../src/handlers.js';
import { createIpcDispatcher } from '../src/ipc-router.js';

// Built at run time so no token-shaped text sits in the source.
const CLIENT_ID = ['Ov23', 'liAbCdEfGhIjKlMn'].join('');
const OTHER_ID = ['Ov23', 'liZzZzZzZzZzZzZz'].join('');
const ACCESS = ['gho', 'access0000000000000000000000000000000'].join('_');
const REFRESH = ['ghr', 'refresh000000000000000000000000000000'].join('_');
const CODE = { userCode: 'WDJB-MJHT', expiresAt: Date.now() + 900_000 };

const cipher: SecretCipher = {
  isAvailable: async () => true,
  encrypt: async (plain) => Buffer.from(`v10${Buffer.from(plain).toString('hex')}`),
  decrypt: async (blob) => ({ value: Buffer.from(blob.subarray(3).toString(), 'hex').toString(), shouldReEncrypt: false }),
};

const result = (clientId = CLIENT_ID): SignInResult => ({
  discovery: { resource: GITHUB_MCP_URL, authServer: GITHUB_AUTH_SERVER },
  client: { clientId },
  tokens: { accessToken: ACCESS, tokenType: 'Bearer', refreshToken: REFRESH, expiresAt: Date.now() + 28_800_000, scope: 'repo' },
});

type SignIn = typeof signInWithGithubDevice;
type Gate = { resolve: (r: SignInResult) => void; reject: (e: unknown) => void };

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

/** A device flow that shows the code, opens the page, then waits for the test to answer for GitHub. */
function deviceStub() {
  const gates: Gate[] = [];
  const calls: Parameters<SignIn>[0][] = [];
  const signIn: SignIn = (input) => {
    calls.push(input);
    input.onCode(CODE);
    return Promise.resolve(input.openBrowser('https://github.com/login/device')).then(
      () =>
        new Promise<SignInResult>((resolve, reject) => {
          gates.push({ resolve, reject });
          input.signal?.addEventListener('abort', () => reject(new McpError('ABORTED', 'stopped')), { once: true });
        }),
    );
  };
  return { signIn, gates, calls };
}

async function setup(options: { signIn?: SignIn } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'majarra-github-'));
  dirs.push(dir);
  const store = new ConnectionStore({ db, cipher });
  await store.open();
  const opened: string[] = [];
  const changed: (string | null)[] = [];
  const stub = deviceStub();
  let githubRef: ReturnType<typeof createGithubClient> | null = null;
  const connections = createConnectionService({
    store,
    openExternal: (url) => void opened.push(url),
    onChanged: (id) => void changed.push(id),
    signInFor: (serverUrl) => githubRef?.signInFor(serverUrl) ?? null,
  });
  const log = vi.fn();
  const auditLog = new AuditLog({ db });
  const make = () => createGithubClient({ dataDir: dir, connections, signIn: options.signIn ?? stub.signIn, log, audit: (kind, summary) => auditLog.record({ kind, summary }) });
  const github = make();
  githubRef = github;
  const errors: unknown[] = [];
  const dispatch = createIpcDispatcher(createDefaultHandlers({ appVersion: 't', connections, githubClient: github, audit: auditLog }), {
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
  return { dir, store, github, make, dispatch, opened, changed, log, errors, everything, ...stub };
}

const none = { clientId: '', status: 'none', code: null, problem: null };

describe('readGithubClientSaved', () => {
  it('reads only a well-formed client id', () => {
    expect(readGithubClientSaved({ clientId: CLIENT_ID })).toEqual({ clientId: CLIENT_ID });
    expect(readGithubClientSaved({ clientId: '' })).toEqual({ clientId: '' });
    expect(readGithubClientSaved({ clientId: 'nope' })).toBeNull();
    expect(readGithubClientSaved({ clientId: CLIENT_ID, token: ACCESS })).toEqual({ clientId: CLIENT_ID });
    expect(readGithubClientSaved(null)).toBeNull();
  });
});

describe('createGithubClient (P6-B3)', () => {
  it('starts with no client and no sign-in, and keeps a client id across a restart', async () => {
    const t = await setup();
    expect(t.github.get()).toEqual(none);
    expect(t.github.setClientId(CLIENT_ID)).toEqual({ ...none, clientId: CLIENT_ID });
    expect(t.make().get()).toEqual({ ...none, clientId: CLIENT_ID });
    expect(() => t.github.setClientId('not a client')).toThrow(expect.objectContaining({ code: 'GITHUB_BAD_CLIENT' }));
  });

  it('needs a client id to connect', async () => {
    const t = await setup();
    await expect(t.github.connect()).rejects.toMatchObject({ code: 'GITHUB_NEEDS_CLIENT' });
    expect(t.calls).toEqual([]);
  });

  it('answers with the code as soon as it is out, opens GitHub’s page, and keeps the tokens only in the encrypted store once GitHub says yes', async () => {
    const t = await setup();
    t.github.setClientId(CLIENT_ID);
    expect(await t.github.connect()).toEqual({ clientId: CLIENT_ID, status: 'waiting', code: CODE, problem: null });
    expect(t.calls[0]).toMatchObject({ clientId: CLIENT_ID });
    expect(t.opened).toEqual(['https://github.com/login/device']);
    // A second press while waiting starts nothing new.
    expect((await t.github.connect()).status).toBe('waiting');
    expect(t.calls).toHaveLength(1);
    t.gates[0]?.resolve(result());
    await vi.waitFor(() => expect(t.github.get().status).toBe('connected'));
    expect(t.github.get()).toEqual({ clientId: CLIENT_ID, status: 'connected', code: null, problem: null });
    const listed = t.store.list();
    expect(listed).toEqual([expect.objectContaining({ name: 'GitHub', serverUrl: GITHUB_MCP_URL, status: 'connected' })]);
    expect(t.changed).toEqual([listed[0]?.id]);
    expect(await t.store.authorization(listed[0]?.id as string)).toBe(`Bearer ${ACCESS}`);
    for (const secret of [ACCESS, REFRESH]) expect(t.everything()).not.toContain(secret);
    expect(t.everything()).not.toContain(CODE.userCode);
  });

  it('a no on GitHub, or a code that ran out, shows as a problem once the wait is over', async () => {
    const t = await setup();
    t.github.setClientId(CLIENT_ID);
    await t.github.connect();
    t.gates[0]?.reject(new McpError('AUTH_REQUIRED', 'no'));
    await vi.waitFor(() => expect(t.github.get().problem).toBe('CONNECT_DENIED'));
    expect(t.github.get()).toMatchObject({ status: 'none', code: null });
    await t.github.connect();
    expect(t.github.get().problem).toBeNull();
    t.gates[1]?.reject(new McpError('TIMEOUT', 'ran out'));
    await vi.waitFor(() => expect(t.github.get().problem).toBe('CONNECT_TIMEOUT'));
    expect(t.store.list()).toEqual([]);
  });

  it('says plainly when device flow is off in the person’s app, before any code', async () => {
    const t = await setup({
      signIn: (async () => {
        throw new GithubDeviceError('DEVICE_FLOW_OFF');
      }) as SignIn,
    });
    t.github.setClientId(CLIENT_ID);
    await expect(t.github.connect()).rejects.toMatchObject({ code: 'GITHUB_DEVICE_FLOW_OFF' });
    expect(t.github.get()).toMatchObject({ status: 'none', problem: null });
  });

  it('Cancel stops the wait at once, and leaves no problem behind', async () => {
    const t = await setup();
    t.github.setClientId(CLIENT_ID);
    await t.github.connect();
    expect(t.github.cancel()).toEqual({ clientId: CLIENT_ID, status: 'none', code: null, problem: null });
    await new Promise((r) => setTimeout(r, 10));
    expect(t.github.get()).toEqual({ clientId: CLIENT_ID, status: 'none', code: null, problem: null });
    // The one-at-a-time lock is free again.
    expect((await t.github.connect()).status).toBe('waiting');
  });

  it('Revoke forgets the tokens here and keeps the client id', async () => {
    const t = await setup();
    t.github.setClientId(CLIENT_ID);
    await t.github.connect();
    t.gates[0]?.resolve(result());
    await vi.waitFor(() => expect(t.github.get().status).toBe('connected'));
    const id = t.store.list()[0]?.id;
    expect(t.github.revoke()).toEqual({ clientId: CLIENT_ID, status: 'none', code: null, problem: null });
    expect(t.store.list()).toEqual([]);
    expect(t.changed.at(-1)).toBe(id);
    expect(t.github.revoke().status).toBe('none');
  });

  it('a new client id forgets the sign-in made with the old one; an empty one clears it', async () => {
    const t = await setup();
    t.github.setClientId(CLIENT_ID);
    await t.github.connect();
    t.gates[0]?.resolve(result());
    await vi.waitFor(() => expect(t.github.get().status).toBe('connected'));
    expect(t.github.setClientId(CLIENT_ID).status).toBe('connected');
    expect(t.github.setClientId(OTHER_ID)).toEqual({ clientId: OTHER_ID, status: 'none', code: null, problem: null });
    expect(t.store.list()).toEqual([]);
    expect(t.github.setClientId('')).toEqual(none);
  });

  it('a sign-in that ended shows as needs_sign_in; Sign in again on the generic list is not used for GitHub', async () => {
    const t = await setup();
    t.github.setClientId(CLIENT_ID);
    await t.github.connect();
    t.gates[0]?.resolve(result());
    await vi.waitFor(() => expect(t.github.get().status).toBe('connected'));
    t.store.markNeedsSignIn(t.store.list()[0]?.id as string);
    expect(t.github.get().status).toBe('needs_sign_in');
    const answer = await t.dispatch('connection.connect', { serverUrl: GITHUB_MCP_URL, name: 'GitHub' });
    expect(answer).toMatchObject({ ok: false, error: { code: 'CONNECT_UNSUPPORTED' } });
    expect(t.calls).toHaveLength(1);
  });
});

describe('githubClient.* over IPC (P6-B3)', () => {
  it('answers views with no token, the code only while waiting, and a GITHUB_ code for a bad setup', async () => {
    const t = await setup();
    expect(await t.dispatch('githubClient.connect', {})).toMatchObject({ ok: false, error: { code: 'GITHUB_NEEDS_CLIENT' } });
    expect(await t.dispatch('githubClient.setClientId', { clientId: CLIENT_ID })).toEqual({ ok: true, data: { ...none, clientId: CLIENT_ID } });
    expect(await t.dispatch('githubClient.setClientId', { clientId: CLIENT_ID, token: ACCESS })).toMatchObject({ ok: false });
    const waiting = await t.dispatch('githubClient.connect', {});
    expect(waiting).toEqual({ ok: true, data: { clientId: CLIENT_ID, status: 'waiting', code: CODE, problem: null } });
    expect(await t.dispatch('githubClient.cancel', {})).toMatchObject({ ok: true, data: { status: 'none' } });
    expect(await t.dispatch('githubClient.revoke', {})).toMatchObject({ ok: true, data: { status: 'none' } });
    expect(await t.dispatch('githubClient.get', {})).toMatchObject({ ok: true, data: { clientId: CLIENT_ID } });
    for (const secret of [ACCESS, REFRESH]) expect(t.everything()).not.toContain(secret);
  });

  it('answers NOT_IMPLEMENTED without the GitHub setup', async () => {
    const dispatch = createIpcDispatcher(createDefaultHandlers({ appVersion: 't' }), { onError: () => undefined });
    expect(await dispatch('githubClient.get', {})).toMatchObject({ ok: false, error: { code: 'NOT_IMPLEMENTED' } });
  });
});
