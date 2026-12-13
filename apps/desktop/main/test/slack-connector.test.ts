/**
 * P6-B3: Slack's MCP server with the person's own Slack app, main's side. The client id is kept in
 * settings.json; there is no client secret. Connect signs in through the one-at-a-time connection
 * service and the tokens go only to the encrypted connection store. Nothing calls Slack.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AuditLog,
  ConnectionStore,
  McpError,
  SLACK_AUTH_SERVER,
  openDatabase,
  runMigrations,
  type SecretCipher,
  type SignInResult,
  type signInWithOwnSlackApp,
} from '@majarra/core';
import { SLACK_MCP_URL } from '@majarra/shared';
import { createConnectionService } from '../src/connections.js';
import { createSlackClient, readSlackClientSaved } from '../src/slack-connector.js';
import { createDefaultHandlers } from '../src/handlers.js';
import { createIpcDispatcher } from '../src/ipc-router.js';

const CLIENT_ID = '2141029472.691202649728';
const OTHER_ID = '2141029472.111111111111';
// Built at run time so no token-shaped text sits in the source.
const ACCESS = ['xoxe', 'xoxp', '1', 'access0000'].join('-');
const REFRESH = ['xoxe', '1', 'refresh0000'].join('-');

const cipher: SecretCipher = {
  isAvailable: async () => true,
  encrypt: async (plain) => Buffer.from(`v10${Buffer.from(plain).toString('hex')}`),
  decrypt: async (blob) => ({ value: Buffer.from(blob.subarray(3).toString(), 'hex').toString(), shouldReEncrypt: false }),
};

const result = (clientId = CLIENT_ID): SignInResult => ({
  discovery: { resource: SLACK_MCP_URL, authServer: SLACK_AUTH_SERVER },
  client: { clientId },
  tokens: { accessToken: ACCESS, tokenType: 'Bearer', refreshToken: REFRESH, expiresAt: Date.now() + 43_200_000, scope: 'search:read.public,chat:write' },
});

type SignIn = typeof signInWithOwnSlackApp;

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

async function setup(signInImpl?: SignIn) {
  const dir = mkdtempSync(path.join(tmpdir(), 'majarra-slack-mcp-'));
  dirs.push(dir);
  const store = new ConnectionStore({ db, cipher });
  await store.open();
  const opened: string[] = [];
  const calls: Parameters<SignIn>[0][] = [];
  const signIn: SignIn =
    signInImpl ??
    (async (input) => {
      calls.push(input);
      await input.openBrowser('https://slack.com/oauth/v2_user/authorize?client_id=x');
      return result(input.clientId);
    });
  let slackRef: ReturnType<typeof createSlackClient> | null = null;
  const connections = createConnectionService({
    store,
    openExternal: (url) => void opened.push(url),
    onChanged: () => undefined,
    signInFor: (serverUrl) => slackRef?.signInFor(serverUrl) ?? null,
  });
  const log = vi.fn();
  const auditLog = new AuditLog({ db });
  const make = () => createSlackClient({ dataDir: dir, connections, signIn, log, audit: (kind, summary) => auditLog.record({ kind, summary }) });
  const slack = make();
  slackRef = slack;
  const errors: unknown[] = [];
  const dispatch = createIpcDispatcher(createDefaultHandlers({ appVersion: 't', connections, slackClient: slack, audit: auditLog }), {
    onError: (_c, e) => errors.push(e),
  });
  const everything = () =>
    JSON.stringify([db.prepare('SELECT * FROM connection').all(), db.prepare('SELECT * FROM audit_event').all(), log.mock.calls, errors.map(String), readFileSync(path.join(dir, 'settings.json'), 'utf8')]);
  return { dir, store, slack, make, dispatch, opened, calls, log, everything };
}

const none = { clientId: '', status: 'none' };

describe('readSlackClientSaved', () => {
  it('reads only a well-formed client id', () => {
    expect(readSlackClientSaved({ clientId: CLIENT_ID })).toEqual({ clientId: CLIENT_ID });
    expect(readSlackClientSaved({ clientId: '' })).toEqual({ clientId: '' });
    expect(readSlackClientSaved({ clientId: 'nope' })).toBeNull();
    expect(readSlackClientSaved({ clientId: CLIENT_ID, token: ACCESS })).toEqual({ clientId: CLIENT_ID });
    expect(readSlackClientSaved(null)).toBeNull();
  });
});

describe('createSlackClient (P6-B3)', () => {
  it('starts with no client and no sign-in, and keeps a client id across a restart', async () => {
    const t = await setup();
    expect(t.slack.get()).toEqual(none);
    expect(t.slack.setClientId(CLIENT_ID)).toEqual({ clientId: CLIENT_ID, status: 'none' });
    expect(t.make().get()).toEqual({ clientId: CLIENT_ID, status: 'none' });
    expect(() => t.slack.setClientId('not a client')).toThrow(expect.objectContaining({ code: 'SLACK_BAD_CLIENT' }));
  });

  it('needs a client id to connect', async () => {
    const t = await setup();
    await expect(t.slack.connect()).rejects.toMatchObject({ code: 'SLACK_NEEDS_CLIENT' });
    expect(t.calls).toEqual([]);
  });

  it('signs in with the saved app in the browser and keeps the tokens only in the encrypted store', async () => {
    const t = await setup();
    t.slack.setClientId(CLIENT_ID);
    expect(await t.slack.connect()).toEqual({ clientId: CLIENT_ID, status: 'connected' });
    expect(t.calls[0]).toMatchObject({ clientId: CLIENT_ID });
    expect(t.opened).toHaveLength(1);
    const listed = t.store.list();
    expect(listed).toEqual([expect.objectContaining({ name: 'Slack', serverUrl: SLACK_MCP_URL, status: 'connected' })]);
    expect(await t.store.authorization(listed[0]?.id as string)).toBe(`Bearer ${ACCESS}`);
    for (const secret of [ACCESS, REFRESH]) expect(t.everything()).not.toContain(secret);
  });

  it('maps a busy port, an unknown app, a no and a timeout to codes the screen knows', async () => {
    const cases: [McpError, string][] = [
      [new McpError('CLOSED', 'busy', { detail: 'EADDRINUSE' }), 'SLACK_PORT_BUSY'],
      [new McpError('HTTP', 'no', { detail: 'invalid_client_id' }), 'SLACK_BAD_CLIENT'],
      [new McpError('AUTH_REQUIRED', 'no', { detail: 'access_denied' }), 'CONNECT_DENIED'],
      [new McpError('TIMEOUT', 'slow'), 'CONNECT_TIMEOUT'],
    ];
    for (const [error, code] of cases) {
      const t = await setup(async () => Promise.reject(error));
      t.slack.setClientId(CLIENT_ID);
      await expect(t.slack.connect(), code).rejects.toMatchObject({ code });
      expect(t.store.list()).toEqual([]);
      expect(t.slack.get().status).toBe('none');
    }
  });

  it('Revoke forgets the tokens here and keeps the client id; a new client id forgets the sign-in', async () => {
    const t = await setup();
    t.slack.setClientId(CLIENT_ID);
    await t.slack.connect();
    expect(t.slack.revoke()).toEqual({ clientId: CLIENT_ID, status: 'none' });
    expect(t.store.list()).toEqual([]);
    await t.slack.connect();
    expect(t.slack.setClientId(CLIENT_ID).status).toBe('connected');
    expect(t.slack.setClientId(OTHER_ID)).toEqual({ clientId: OTHER_ID, status: 'none' });
    expect(t.store.list()).toEqual([]);
    expect(t.slack.setClientId('')).toEqual(none);
  });

  it('a client id changed while a sign-in waits on the browser ends that sign-in without keeping it', async () => {
    let started!: () => void;
    const waiting = new Promise<void>((resolve) => (started = resolve));
    const t = await setup(async (input) => {
      started();
      await new Promise((resolve, reject) => {
        input.signal?.addEventListener('abort', () => reject(new McpError('ABORTED', 'stopped')));
        setTimeout(resolve, 5_000);
      });
      return result(input.clientId);
    });
    t.slack.setClientId(CLIENT_ID);
    const connecting = t.slack.connect();
    await waiting;
    expect(t.slack.setClientId(OTHER_ID)).toEqual({ clientId: OTHER_ID, status: 'none' });
    await expect(connecting).rejects.toMatchObject({ code: 'CONNECT_DENIED' });
    expect(t.store.list()).toEqual([]);
    expect(t.slack.get()).toEqual({ clientId: OTHER_ID, status: 'none' });
  });

  it('a sign-in that ended shows as needs_sign_in, and Sign in again on the list uses the saved app', async () => {
    const t = await setup();
    t.slack.setClientId(CLIENT_ID);
    await t.slack.connect();
    t.store.markNeedsSignIn(t.store.list()[0]?.id as string);
    expect(t.slack.get().status).toBe('needs_sign_in');
    const answer = await t.dispatch('connection.connect', { serverUrl: SLACK_MCP_URL, name: 'Slack' });
    expect(answer).toMatchObject({ ok: true });
    expect(t.calls).toHaveLength(2);
    expect(t.slack.get().status).toBe('connected');
  });
});

describe('slackClient.* over IPC (P6-B3)', () => {
  it('answers views with no token, and a SLACK_ code for a bad setup', async () => {
    const t = await setup();
    expect(await t.dispatch('slackClient.connect', {})).toMatchObject({ ok: false, error: { code: 'SLACK_NEEDS_CLIENT' } });
    expect(await t.dispatch('slackClient.setClientId', { clientId: CLIENT_ID })).toEqual({ ok: true, data: { clientId: CLIENT_ID, status: 'none' } });
    expect(await t.dispatch('slackClient.setClientId', { clientId: CLIENT_ID, token: ACCESS })).toMatchObject({ ok: false });
    expect(await t.dispatch('slackClient.connect', {})).toEqual({ ok: true, data: { clientId: CLIENT_ID, status: 'connected' } });
    expect(await t.dispatch('slackClient.revoke', {})).toMatchObject({ ok: true, data: { status: 'none' } });
    expect(await t.dispatch('slackClient.get', {})).toMatchObject({ ok: true, data: { clientId: CLIENT_ID } });
    for (const secret of [ACCESS, REFRESH]) expect(t.everything()).not.toContain(secret);
  });

  it('answers SLACK_PORT_BUSY over IPC', async () => {
    const t = await setup(async () => Promise.reject(new McpError('CLOSED', 'busy', { detail: 'EADDRINUSE' })));
    t.slack.setClientId(CLIENT_ID);
    expect(await t.dispatch('slackClient.connect', {})).toMatchObject({ ok: false, error: { code: 'SLACK_PORT_BUSY' } });
  });

  it('answers NOT_IMPLEMENTED without the Slack setup', async () => {
    const dispatch = createIpcDispatcher(createDefaultHandlers({ appVersion: 't' }), { onError: () => undefined });
    expect(await dispatch('slackClient.get', {})).toMatchObject({ ok: false, error: { code: 'NOT_IMPLEMENTED' } });
  });
});
