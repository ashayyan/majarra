import path from 'node:path';
import { GITHUB_CLIENT_ID_PATTERN, type GithubClientView, type GithubProblem } from '@majarra/shared';
import {
  ConnectionStoreError,
  GITHUB_CONNECTION_NAME,
  GITHUB_MCP_URL,
  GithubDeviceError,
  McpError,
  signInWithGithubDevice,
  type ConnectionInfo,
  type GithubCode,
} from '@majarra/core';
import type { OwnSignIn } from './connections.js';
import { SETTINGS_FILE_NAME, readSettingsFile, writeSettingsKey } from './settings-file.js';
import { ConnectionRuleError, GithubClientRuleError, SecretUnavailableError } from './ipc-router.js';

/**
 * GitHub with the person's own GitHub OAuth app (P6-B3), main's side. The client id lives in
 * `dataDir/settings.json` under "githubClient" (it is not a secret: GitHub shows it in every
 * sign-in); there is no client secret at all in GitHub's device flow. Connect asks GitHub for a
 * code, answers the screen with it at once, opens GitHub's device page in the person's own browser
 * and waits here for their yes; the tokens then go to the encrypted connection store, never over
 * IPC, never to a log. The GitHub tools reach the bots like any connected app's: through the bridge
 * and the PolicyEngine (reads run; writes, pushes, comments, PRs ask), their results marked as text
 * from outside. Revoke forgets the tokens here; ending the grant at GitHub needs the app's client
 * secret, which Majarra never has, so the screen says where the person can do it on GitHub.
 */

const SETTINGS_KEY = 'githubClient';

interface GithubClientSaved {
  readonly clientId: string;
}

/** The saved client id, or null when missing or broken (then: none). Any other field is dropped. */
export function readGithubClientSaved(raw: unknown): GithubClientSaved | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { clientId } = raw as Record<string, unknown>;
  if (typeof clientId !== 'string' || (clientId !== '' && !GITHUB_CLIENT_ID_PATTERN.test(clientId))) return null;
  return { clientId };
}

/** The slice of the connection service this needs (connections.ts). */
export interface GithubConnections {
  list(): readonly ConnectionInfo[];
  connectWith(serverUrl: string, name: string, signIn: OwnSignIn): Promise<ConnectionInfo>;
  revoke(id: string): boolean;
  /** Stops the sign-in in flight; only called while GitHub's is the one waiting. */
  abort(): void;
}

export interface GithubClientForIpc {
  get(): GithubClientView;
  setClientId(clientId: string): GithubClientView;
  connect(): Promise<GithubClientView>;
  cancel(): GithubClientView;
  revoke(): GithubClientView;
}

export interface GithubClient extends GithubClientForIpc {
  /** For connection.connect on GitHub's address: refused, the GitHub section signs in (it shows the code). */
  signInFor(serverUrl: string): OwnSignIn | null;
}

export interface GithubClientOptions {
  readonly dataDir: string;
  readonly connections: GithubConnections;
  /** Default signInWithGithubDevice; tests pass a stub. */
  readonly signIn?: typeof signInWithGithubDevice;
  readonly now?: () => number;
  readonly log: (entry: { event: string; code?: string }) => void;
  readonly audit?: (kind: 'secret_put' | 'secret_delete', summary: string) => void;
}

const sameServer = (a: string, b: string): boolean => a.replace(/\/+$/, '') === b.replace(/\/+$/, '');

/** A sign-in that did not finish, as a refusal the IPC router knows. Never carries GitHub's words. */
export function githubFailure(error: unknown): ConnectionRuleError | GithubClientRuleError | SecretUnavailableError {
  if (error instanceof GithubClientRuleError || error instanceof ConnectionRuleError || error instanceof SecretUnavailableError) return error;
  if (error instanceof GithubDeviceError) return new GithubClientRuleError(error.code === 'DEVICE_FLOW_OFF' ? 'GITHUB_DEVICE_FLOW_OFF' : 'GITHUB_BAD_CLIENT');
  if (error instanceof ConnectionStoreError && error.code === 'UNAVAILABLE') return new SecretUnavailableError();
  if (error instanceof McpError) {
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

const problemOf = (error: unknown): GithubProblem => {
  const failure = githubFailure(error);
  return failure instanceof SecretUnavailableError ? 'SECRET_STORE_UNAVAILABLE' : failure.code === 'GITHUB_NEEDS_CLIENT' ? 'CONNECT_FAILED' : failure.code;
};

export function createGithubClient(options: GithubClientOptions): GithubClient {
  const file = path.join(options.dataDir, SETTINGS_FILE_NAME);
  const signIn = options.signIn ?? signInWithGithubDevice;
  const now = options.now ?? Date.now;
  let saved: GithubClientSaved = readGithubClientSaved(readSettingsFile(file)?.[SETTINGS_KEY]) ?? { clientId: '' };
  /** The sign-in waiting for the person's yes on GitHub: its code, and a number to tell attempts apart. */
  let waiting: { attempt: number; code: GithubCode | null } | null = null;
  let attempts = 0;
  let problem: GithubProblem | null = null;

  const connection = (): ConnectionInfo | undefined => options.connections.list().find((c) => sameServer(c.serverUrl, GITHUB_MCP_URL));

  const view = (): GithubClientView => {
    const code = waiting?.code ?? null;
    const live = code !== null && code.expiresAt > now();
    return {
      clientId: saved.clientId,
      status: live ? 'waiting' : (connection()?.status ?? 'none'),
      code: live ? { userCode: code.userCode, expiresAt: code.expiresAt } : null,
      problem,
    };
  };

  const save = (next: GithubClientSaved) => {
    saved = next;
    writeSettingsKey(options.dataDir, file, SETTINGS_KEY, saved);
  };

  const cancel = (): void => {
    if (waiting === null) return;
    waiting = null;
    options.connections.abort();
    options.log({ event: 'github-cancelled' });
  };

  const forget = (): void => {
    const c = connection();
    if (!c) return;
    if (options.connections.revoke(c.id)) options.audit?.('secret_delete', 'GitHub sign-in');
    options.log({ event: 'github-revoked', code: 'local-only' });
  };

  const refused: OwnSignIn = () => Promise.reject(new ConnectionRuleError('CONNECT_UNSUPPORTED'));

  return {
    get: view,
    setClientId(clientId) {
      if (clientId !== '' && !GITHUB_CLIENT_ID_PATTERN.test(clientId)) throw new GithubClientRuleError('GITHUB_BAD_CLIENT');
      if (clientId === saved.clientId) return view();
      // A sign-in belongs to the app that made it: a new app starts without one.
      cancel();
      forget();
      problem = null;
      save({ clientId });
      options.log({ event: 'github-client-set', code: clientId === '' ? 'cleared' : 'set' });
      return view();
    },
    async connect() {
      if (saved.clientId === '') throw new GithubClientRuleError('GITHUB_NEEDS_CLIENT');
      if (view().status === 'waiting') return view();
      const attempt = ++attempts;
      const clientId = saved.clientId;
      problem = null;
      waiting = { attempt, code: null };
      let codeOut!: () => void;
      let failedEarly!: (error: unknown) => void;
      const ready = new Promise<void>((resolve, reject) => {
        codeOut = resolve;
        failedEarly = reject;
      });
      const mine = () => waiting?.attempt === attempt;
      let out = false;
      options.connections
        .connectWith(GITHUB_MCP_URL, GITHUB_CONNECTION_NAME, ({ signal, openBrowser }) =>
          signIn({
            clientId,
            signal,
            openBrowser,
            onCode: (code) => {
              if (mine()) waiting = { attempt, code };
              out = true;
              options.log({ event: 'github-code-shown' });
              codeOut();
            },
          }),
        )
        .then(
          () => {
            if (mine()) waiting = null;
            options.audit?.('secret_put', 'GitHub sign-in');
            options.log({ event: 'github-connected' });
          },
          (error: unknown) => {
            const wasMine = mine();
            if (wasMine) waiting = null;
            const failure = githubFailure(error);
            options.log({ event: 'github-sign-in-failed', code: failure instanceof SecretUnavailableError ? 'SECRET_STORE_UNAVAILABLE' : failure.code });
            // Before the code, Connect itself answers with the refusal; after it, the screen shows it.
            // A cancel is no problem to show.
            if (!out) failedEarly(failure);
            else if (wasMine) problem = problemOf(error);
          },
        );
      await ready;
      return view();
    },
    cancel() {
      cancel();
      return view();
    },
    revoke() {
      cancel();
      forget();
      problem = null;
      return view();
    },
    signInFor: (serverUrl) => (sameServer(serverUrl, GITHUB_MCP_URL) ? refused : null),
  };
}
