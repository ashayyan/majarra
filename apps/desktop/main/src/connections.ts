import { signInToMcpServer, type ConnectionInfo, type ConnectionStore, type SignInResult } from '@majarra/core';
import type { ConnectionsForIpc } from './handlers.js';
import { ConnectionRuleError } from './ipc-router.js';

/**
 * P6-B2: connector sign-ins for the connection.* channels. One sign-in at a time: it opens the
 * server's page in the person's own browser (never a window of ours), waits for the loopback
 * answer, and keeps the tokens in the encrypted ConnectionStore. A quit stops a sign-in in flight.
 */
/** A sign-in with a fixed, known client instead of discovery (P6-B5: Gmail with the person's own client). */
export type OwnSignIn = (input: { signal: AbortSignal; openBrowser: (url: string) => Promise<void> }) => Promise<SignInResult>;

export interface ConnectionService extends ConnectionsForIpc {
  /** Signs in with `signIn` under the same one-at-a-time rule and browser check, and keeps it. */
  connectWith(serverUrl: string, name: string, signIn: OwnSignIn): Promise<ConnectionInfo>;
  /** Ends the sign-in at the server (RFC 7009), then forgets it here whatever the server says. */
  revokeAtServer(id: string, revocationEndpoint: string): Promise<{ revoked: boolean; atServer: boolean }>;
  /** Stops a sign-in in flight (app quit). */
  abort(): void;
}

export interface ConnectionServiceOptions {
  readonly store: Pick<ConnectionStore, 'list' | 'save' | 'revoke' | 'revokeAll' | 'revokeAtServer'>;
  /** Opens an https address in the person's default browser (Electron's shell.openExternal). */
  readonly openExternal: (url: string) => Promise<void> | void;
  /** A connection was saved (signed in again) or removed; null: all of them (P11-B3: drop its tools). */
  readonly onChanged?: (id: string | null) => void;
  /** Default signInToMcpServer; tests pass a stub. */
  readonly signIn?: typeof signInToMcpServer;
  /** A server signed in to with a known client rather than discovery (P6-B5), so Sign in again uses it too. */
  readonly signInFor?: (serverUrl: string) => OwnSignIn | null;
}

/** Only an https sign-in page (or a loopback one, for a server on this machine) goes to the browser. */
export function isSignInPage(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.username !== '' || url.password !== '') return false;
  return url.protocol === 'https:' || (url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname));
}

export function createConnectionService(options: ConnectionServiceOptions): ConnectionService {
  const signIn = options.signIn ?? signInToMcpServer;
  let running: AbortController | null = null;
  const run = async (
    serverUrl: string,
    name: string,
    start: (signal: AbortSignal, openBrowser: (url: string) => Promise<void>) => Promise<SignInResult>,
  ): Promise<ConnectionInfo> => {
    if (running) throw new ConnectionRuleError('CONNECT_BUSY');
    const controller = new AbortController();
    running = controller;
    try {
      const result = await start(controller.signal, async (url) => {
        if (!isSignInPage(url)) throw new ConnectionRuleError('CONNECT_UNSUPPORTED');
        await options.openExternal(url);
      });
      const saved = await options.store.save({ serverUrl, name, result });
      options.onChanged?.(saved.id);
      return saved;
    } finally {
      if (running === controller) running = null;
    }
  };
  return {
    list: () => options.store.list(),
    connect({ serverUrl, name }): Promise<ConnectionInfo> {
      const own = options.signInFor?.(serverUrl) ?? null;
      return run(serverUrl, name, (signal, openBrowser) =>
        own
          ? own({ signal, openBrowser })
          : signIn({ serverUrl, clientName: 'Majarra', signal, openBrowser }),
      );
    },
    connectWith: (serverUrl, name, own) => run(serverUrl, name, (signal, openBrowser) => own({ signal, openBrowser })),
    async revokeAtServer(id, revocationEndpoint) {
      const out = await options.store.revokeAtServer(id, revocationEndpoint);
      options.onChanged?.(id);
      return out;
    },
    revoke: (id) => {
      const out = options.store.revoke(id);
      options.onChanged?.(id);
      return out;
    },
    revokeAll: () => {
      const out = options.store.revokeAll();
      options.onChanged?.(null);
      return out;
    },
    abort: () => running?.abort(),
  };
}
