import path from 'node:path';
import { SLACK_CLIENT_ID_PATTERN, SLACK_MCP_URL, type SlackClientView } from '@majarra/shared';
import { ConnectionStoreError, McpError, SLACK_CONNECTION_NAME, signInWithOwnSlackApp, type ConnectionInfo } from '@majarra/core';
import type { OwnSignIn } from './connections.js';
import { SETTINGS_FILE_NAME, readSettingsFile, writeSettingsKey } from './settings-file.js';
import { ConnectionRuleError, SecretUnavailableError, SlackClientRuleError } from './ipc-router.js';

/**
 * Slack's own MCP server with the person's own Slack app (P6-B3), main's side. Not the Slack bots
 * of P12-I1 (slack.ts). The client id lives in `dataDir/settings.json` under "slackClient" (not a
 * secret: Slack shows it in every sign-in); with PKCE there is no client secret. Connect opens
 * Slack's page in the person's own browser and waits for the redirect on this PC; the tokens then
 * go to the encrypted connection store, never over IPC, never to a log. The Slack tools reach the
 * bots like any connected app's: through the bridge and the PolicyEngine (searches and reads run;
 * every post asks). Revoke forgets the tokens here; the screen says where to remove the app on Slack.
 */

const SETTINGS_KEY = 'slackClient';

interface SlackClientSaved {
  readonly clientId: string;
}

/** The saved client id, or null when missing or broken (then: none). Any other field is dropped. */
export function readSlackClientSaved(raw: unknown): SlackClientSaved | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { clientId } = raw as Record<string, unknown>;
  if (typeof clientId !== 'string' || (clientId !== '' && !SLACK_CLIENT_ID_PATTERN.test(clientId))) return null;
  return { clientId };
}

/** The slice of the connection service this needs (connections.ts). */
export interface SlackConnections {
  list(): readonly ConnectionInfo[];
  connectWith(serverUrl: string, name: string, signIn: OwnSignIn): Promise<ConnectionInfo>;
  revoke(id: string): boolean;
}

export interface SlackClientForIpc {
  get(): SlackClientView;
  setClientId(clientId: string): SlackClientView;
  connect(): Promise<SlackClientView>;
  revoke(): SlackClientView;
}

export interface SlackClient extends SlackClientForIpc {
  /** For connection.connect on Slack's address (Sign in again on the list): the saved app's sign-in. */
  signInFor(serverUrl: string): OwnSignIn | null;
}

export interface SlackClientOptions {
  readonly dataDir: string;
  readonly connections: SlackConnections;
  /** Default signInWithOwnSlackApp; tests pass a stub. */
  readonly signIn?: typeof signInWithOwnSlackApp;
  readonly log: (entry: { event: string; code?: string }) => void;
  readonly audit?: (kind: 'secret_put' | 'secret_delete', summary: string) => void;
}

const sameServer = (a: string, b: string): boolean => a.replace(/\/+$/, '') === b.replace(/\/+$/, '');

/** A sign-in that did not finish, as a refusal the IPC router knows. Never carries Slack's words. */
export function slackFailure(error: unknown): ConnectionRuleError | SlackClientRuleError | SecretUnavailableError {
  if (error instanceof SlackClientRuleError || error instanceof ConnectionRuleError || error instanceof SecretUnavailableError) return error;
  if (error instanceof ConnectionStoreError && error.code === 'UNAVAILABLE') return new SecretUnavailableError();
  if (error instanceof McpError) {
    if (error.extra.detail === 'EADDRINUSE') return new SlackClientRuleError('SLACK_PORT_BUSY');
    if (error.extra.detail === 'invalid_client_id' || error.extra.detail === 'invalid_client') return new SlackClientRuleError('SLACK_BAD_CLIENT');
    switch (error.code) {
      case 'AUTH_REQUIRED':
      case 'ABORTED':
        return new ConnectionRuleError('CONNECT_DENIED');
      case 'TIMEOUT':
        return new ConnectionRuleError('CONNECT_TIMEOUT');
      case 'PROTOCOL':
        return new ConnectionRuleError('CONNECT_UNSUPPORTED');
      default:
        return new ConnectionRuleError('CONNECT_FAILED');
    }
  }
  return new ConnectionRuleError('CONNECT_FAILED');
}

export function createSlackClient(options: SlackClientOptions): SlackClient {
  const file = path.join(options.dataDir, SETTINGS_FILE_NAME);
  const signIn = options.signIn ?? signInWithOwnSlackApp;
  let saved: SlackClientSaved = readSlackClientSaved(readSettingsFile(file)?.[SETTINGS_KEY]) ?? { clientId: '' };

  const connection = (): ConnectionInfo | undefined => options.connections.list().find((c) => sameServer(c.serverUrl, SLACK_MCP_URL));

  const view = (): SlackClientView => ({ clientId: saved.clientId, status: connection()?.status ?? 'none' });

  const forget = (): void => {
    const c = connection();
    if (!c) return;
    if (options.connections.revoke(c.id)) options.audit?.('secret_delete', 'Slack sign-in');
    options.log({ event: 'slack-mcp-revoked', code: 'local-only' });
  };

  // Sign-ins still waiting on the browser, so a changed client id can end them before they save.
  const pending = new Set<AbortController>();
  const ownSignIn: OwnSignIn = async ({ signal, openBrowser }) => {
    if (saved.clientId === '') throw new SlackClientRuleError('SLACK_NEEDS_CLIENT');
    const mine = new AbortController();
    pending.add(mine);
    try {
      return await signIn({ clientId: saved.clientId, signal: AbortSignal.any([signal, mine.signal]), openBrowser });
    } finally {
      pending.delete(mine);
    }
  };

  return {
    get: view,
    setClientId(clientId) {
      if (clientId !== '' && !SLACK_CLIENT_ID_PATTERN.test(clientId)) throw new SlackClientRuleError('SLACK_BAD_CLIENT');
      if (clientId === saved.clientId) return view();
      // A sign-in belongs to the app that made it: a new app starts without one.
      for (const p of pending) p.abort();
      forget();
      saved = { clientId };
      writeSettingsKey(options.dataDir, file, SETTINGS_KEY, saved);
      options.log({ event: 'slack-mcp-client-set', code: clientId === '' ? 'cleared' : 'set' });
      return view();
    },
    async connect() {
      if (saved.clientId === '') throw new SlackClientRuleError('SLACK_NEEDS_CLIENT');
      try {
        await options.connections.connectWith(SLACK_MCP_URL, SLACK_CONNECTION_NAME, ownSignIn);
      } catch (error) {
        const failure = slackFailure(error);
        options.log({ event: 'slack-mcp-sign-in-failed', code: failure instanceof SecretUnavailableError ? 'SECRET_STORE_UNAVAILABLE' : failure.code });
        throw failure;
      }
      options.audit?.('secret_put', 'Slack sign-in');
      options.log({ event: 'slack-mcp-connected' });
      return view();
    },
    revoke() {
      forget();
      return view();
    },
    signInFor: (serverUrl) => (sameServer(serverUrl, SLACK_MCP_URL) ? ownSignIn : null),
  };
}
