import path from 'node:path';
import { GOOGLE_CLIENT_ID_PATTERN, type GmailClientView } from '@majarra/shared';
import {
  GMAIL_CONNECTION_NAME,
  GMAIL_MCP_URL,
  GOOGLE_REVOKE_URL,
  isGoogleClientSecret,
  signInWithOwnGoogleClient,
  type ConnectionInfo,
} from '@majarra/core';
import type { OwnSignIn } from './connections.js';
import { SETTINGS_FILE_NAME, readSettingsFile, writeSettingsKey } from './locale.js';
import { GmailClientRuleError, SecretUnavailableError } from './ipc-router.js';

/**
 * Gmail with the person's own Google Cloud client (P6-B5), main's side. The client id lives in
 * `dataDir/settings.json` under "gmailClient" (it is not a secret: Google shows it in the sign-in
 * address); the client secret lives only in the vault. It reaches the vault from the clipboard when
 * the person presses Paste: main reads the clipboard once, keeps the text only if it has the shape
 * of a Google client secret, and then clears the clipboard. No secret is typed into Majarra's
 * window, returned over IPC or logged. The tokens of the sign-in live in the connection store,
 * encrypted like the vault, and the Gmail tools reach the bots like any connected app's: through
 * the bridge and the PolicyEngine, their results marked as text from outside.
 */

export const GMAIL_CLIENT_SECRET_LABEL = 'gmail.client-secret';

const SETTINGS_KEY = 'gmailClient';

interface GmailClientSaved {
  readonly clientId: string;
}

/** The saved client id, or null when missing or broken (then: none). Any other field is dropped. */
export function readGmailClientSaved(raw: unknown): GmailClientSaved | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { clientId } = raw as Record<string, unknown>;
  if (typeof clientId !== 'string' || (clientId !== '' && !GOOGLE_CLIENT_ID_PATTERN.test(clientId))) return null;
  return { clientId };
}

export interface GmailClientVault {
  get(label: string): string | null;
  put(label: string, value: string): Promise<void>;
  has(label: string): boolean;
  delete(label: string): boolean;
}

/** The slice of the connection service this needs (connections.ts). */
export interface GmailConnections {
  list(): readonly ConnectionInfo[];
  connectWith(serverUrl: string, name: string, signIn: OwnSignIn): Promise<ConnectionInfo>;
  revokeAtServer(id: string, revocationEndpoint: string): Promise<{ revoked: boolean; atServer: boolean }>;
}

export interface GmailClientForIpc {
  get(): GmailClientView;
  setClientId(clientId: string): GmailClientView;
  pasteSecret(): Promise<GmailClientView>;
  connect(): Promise<GmailClientView>;
  revoke(): Promise<GmailClientView>;
  forget(): Promise<GmailClientView>;
}

export interface GmailClient extends GmailClientForIpc {
  /** For connection.connect's "Sign in again" on the Gmail row: the sign-in with this client. */
  signInFor(serverUrl: string): OwnSignIn | null;
}

export interface GmailClientOptions {
  readonly dataDir: string;
  /** Null while the vault cannot open: the secret then counts as missing. */
  readonly vault: () => GmailClientVault | null;
  readonly readClipboard: () => Promise<string> | string;
  readonly clearClipboard: () => void;
  readonly connections: GmailConnections;
  /** Default signInWithOwnGoogleClient; tests pass a stub. */
  readonly signIn?: typeof signInWithOwnGoogleClient;
  readonly log: (entry: { event: string; code?: string }) => void;
  readonly audit?: (kind: 'secret_put' | 'secret_delete', summary: string) => void;
}

export function createGmailClient(options: GmailClientOptions): GmailClient {
  const file = path.join(options.dataDir, SETTINGS_FILE_NAME);
  const signIn = options.signIn ?? signInWithOwnGoogleClient;
  let saved: GmailClientSaved = readGmailClientSaved(readSettingsFile(file)?.[SETTINGS_KEY]) ?? { clientId: '' };

  const vault = (): GmailClientVault | null => {
    try {
      return options.vault();
    } catch {
      return null;
    }
  };
  const secretSaved = (): boolean => {
    try {
      return vault()?.has(GMAIL_CLIENT_SECRET_LABEL) ?? false;
    } catch {
      return false;
    }
  };
  const connection = (): ConnectionInfo | undefined => options.connections.list().find((c) => c.serverUrl === GMAIL_MCP_URL);

  const view = (): GmailClientView => ({
    clientId: saved.clientId,
    secretSaved: secretSaved(),
    status: connection()?.status ?? 'none',
  });

  const save = (next: GmailClientSaved) => {
    saved = next;
    writeSettingsKey(options.dataDir, file, SETTINGS_KEY, saved);
  };

  /** The sign-in with the saved client, or GMAIL_NEEDS_CLIENT. The secret is read only here. */
  const ownSignIn: OwnSignIn = ({ signal, openBrowser }) => {
    let secret: string | null;
    try {
      secret = vault()?.get(GMAIL_CLIENT_SECRET_LABEL) ?? null;
    } catch {
      secret = null;
    }
    if (saved.clientId === '' || secret === null) return Promise.reject(new GmailClientRuleError('GMAIL_NEEDS_CLIENT'));
    return signIn({ clientId: saved.clientId, clientSecret: secret, openBrowser, signal });
  };

  const revoke = async (): Promise<void> => {
    const c = connection();
    if (!c) return;
    const out = await options.connections.revokeAtServer(c.id, GOOGLE_REVOKE_URL);
    if (out.revoked) options.audit?.('secret_delete', 'Gmail sign-in');
    options.log({ event: 'gmail-revoked', code: out.atServer ? 'google' : 'local-only' });
  };

  return {
    get: view,
    setClientId(clientId) {
      if (clientId !== '' && !GOOGLE_CLIENT_ID_PATTERN.test(clientId)) throw new GmailClientRuleError('GMAIL_NEEDS_CLIENT');
      if (clientId === saved.clientId) return view();
      // A sign-in belongs to the client that made it: a new client starts without one.
      void revoke().catch(() => options.log({ event: 'gmail-revoke-failed' }));
      // Forget it here at once, so the view already says so.
      save({ clientId });
      options.log({ event: 'gmail-client-set', code: clientId === '' ? 'cleared' : 'set' });
      return { ...view(), status: 'none' };
    },
    async pasteSecret() {
      const v = vault();
      if (!v) throw new SecretUnavailableError();
      let text: string;
      try {
        text = (await options.readClipboard()).trim();
      } catch {
        text = '';
      }
      if (text.length === 0) throw new GmailClientRuleError('GMAIL_CLIPBOARD_EMPTY');
      // The text is never kept, logged or returned unless it is a Google client secret.
      if (!isGoogleClientSecret(text)) throw new GmailClientRuleError('GMAIL_SECRET_SHAPE');
      await v.put(GMAIL_CLIENT_SECRET_LABEL, text);
      try {
        options.clearClipboard();
      } catch {
        // The secret is saved either way.
      }
      options.audit?.('secret_put', 'Gmail client secret');
      options.log({ event: 'gmail-secret-saved' });
      return view();
    },
    async connect() {
      if (saved.clientId === '' || !secretSaved()) throw new GmailClientRuleError('GMAIL_NEEDS_CLIENT');
      await options.connections.connectWith(GMAIL_MCP_URL, GMAIL_CONNECTION_NAME, ownSignIn);
      options.audit?.('secret_put', 'Gmail sign-in');
      options.log({ event: 'gmail-connected' });
      return view();
    },
    async revoke() {
      await revoke();
      return view();
    },
    async forget() {
      await revoke();
      let removed: boolean;
      try {
        removed = vault()?.delete(GMAIL_CLIENT_SECRET_LABEL) ?? false;
      } catch {
        removed = false;
      }
      if (removed) options.audit?.('secret_delete', 'Gmail client secret');
      save({ clientId: '' });
      options.log({ event: 'gmail-forgot' });
      return view();
    },
    signInFor: (serverUrl) => (serverUrl === GMAIL_MCP_URL ? ownSignIn : null),
  };
}
