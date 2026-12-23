import path from 'node:path';
import { GOOGLE_APPS, GOOGLE_CLIENT_ID_PATTERN, type GmailClientView, type GoogleApp } from '@majarra/shared';
import {
  GOOGLE_OWN_APPS,
  GOOGLE_REVOKE_URL,
  googleAppFor,
  isGoogleClientSecret,
  signInWithOwnGoogleClient,
  type ConnectionInfo,
} from '@majarra/core';
import type { OwnSignIn } from './connections.js';
import { SETTINGS_FILE_NAME, readSettingsFile, writeSettingsKey } from './settings-file.js';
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
 *
 * P6-B3: Google Calendar and Google Drive sign in with the same client, each as its own sign-in
 * with its own scopes and its own connection. Google ends every sign-in of one client at once
 * when any of its tokens is revoked, so Revoke of one app while another is still signed in only
 * forgets that app's tokens here; the last Revoke ends the grant at Google.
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
  /** Forgets a sign-in here only. */
  revoke(id: string): boolean;
  connectWith(serverUrl: string, name: string, signIn: OwnSignIn): Promise<ConnectionInfo>;
  revokeAtServer(id: string, revocationEndpoint: string): Promise<{ revoked: boolean; atServer: boolean }>;
}

export interface GmailClientForIpc {
  get(): GmailClientView;
  setClientId(clientId: string): GmailClientView;
  pasteSecret(): Promise<GmailClientView>;
  /** No app: Gmail. */
  connect(app?: GoogleApp): Promise<GmailClientView>;
  /** No app: Gmail. */
  revoke(app?: GoogleApp): Promise<GmailClientView>;
  forget(): Promise<GmailClientView>;
}

export interface GmailClient extends GmailClientForIpc {
  /** For connection.connect's "Sign in again" on a Gmail, Calendar or Drive row: the sign-in with this client. */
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
  const connection = (app: GoogleApp): ConnectionInfo | undefined => options.connections.list().find((c) => c.serverUrl === GOOGLE_OWN_APPS[app].url);

  const view = (): GmailClientView => ({
    clientId: saved.clientId,
    secretSaved: secretSaved(),
    status: connection('gmail')?.status ?? 'none',
    calendar: connection('calendar')?.status ?? 'none',
    drive: connection('drive')?.status ?? 'none',
  });

  const save = (next: GmailClientSaved) => {
    saved = next;
    writeSettingsKey(options.dataDir, file, SETTINGS_KEY, saved);
  };

  /** The sign-in to one app with the saved client, or GMAIL_NEEDS_CLIENT. The secret is read only here. */
  const ownSignIn =
    (app: GoogleApp): OwnSignIn =>
    ({ signal, openBrowser }) => {
    let secret: string | null;
    try {
      secret = vault()?.get(GMAIL_CLIENT_SECRET_LABEL) ?? null;
    } catch {
      secret = null;
    }
    if (saved.clientId === '' || secret === null) return Promise.reject(new GmailClientRuleError('GMAIL_NEEDS_CLIENT'));
    return signIn({ app, clientId: saved.clientId, clientSecret: secret, openBrowser, signal });
  };

  /**
   * Ends one app's sign-in. While another app of this client is still signed in, its tokens are
   * only forgotten here: revoking any token at Google ends every sign-in of the client.
   */
  const revoke = async (app: GoogleApp): Promise<void> => {
    const c = connection(app);
    if (!c) return;
    const name = GOOGLE_OWN_APPS[app].name;
    if (GOOGLE_APPS.some((other) => other !== app && connection(other) !== undefined)) {
      if (options.connections.revoke(c.id)) options.audit?.('secret_delete', `${name} sign-in`);
      options.log({ event: 'google-app-revoked', code: 'here-only' });
      return;
    }
    const out = await options.connections.revokeAtServer(c.id, GOOGLE_REVOKE_URL);
    if (out.revoked) options.audit?.('secret_delete', `${name} sign-in`);
    options.log({ event: app === 'gmail' ? 'gmail-revoked' : 'google-app-revoked', code: out.atServer ? 'google' : 'local-only' });
  };

  /** Every app's sign-in: the others here, the last at Google (which ends the whole grant). */
  const revokeAll = async (): Promise<void> => {
    for (const app of GOOGLE_APPS) await revoke(app);
  };

  return {
    get: view,
    setClientId(clientId) {
      if (clientId !== '' && !GOOGLE_CLIENT_ID_PATTERN.test(clientId)) throw new GmailClientRuleError('GMAIL_NEEDS_CLIENT');
      if (clientId === saved.clientId) return view();
      // A sign-in belongs to the client that made it: a new client starts without one.
      void revokeAll().catch(() => options.log({ event: 'gmail-revoke-failed' }));
      // Forget it here at once, so the view already says so.
      save({ clientId });
      options.log({ event: 'gmail-client-set', code: clientId === '' ? 'cleared' : 'set' });
      return { ...view(), status: 'none', calendar: 'none', drive: 'none' };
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
    async connect(app = 'gmail') {
      if (saved.clientId === '' || !secretSaved()) throw new GmailClientRuleError('GMAIL_NEEDS_CLIENT');
      const spec = GOOGLE_OWN_APPS[app];
      await options.connections.connectWith(spec.url, spec.name, ownSignIn(app));
      options.audit?.('secret_put', `${spec.name} sign-in`);
      options.log({ event: app === 'gmail' ? 'gmail-connected' : 'google-app-connected', ...(app !== 'gmail' && { code: app }) });
      return view();
    },
    async revoke(app = 'gmail') {
      await revoke(app);
      return view();
    },
    async forget() {
      await revokeAll();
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
    signInFor: (serverUrl) => {
      const app = googleAppFor(serverUrl);
      return app === null ? null : ownSignIn(app);
    },
  };
}
