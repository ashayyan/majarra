import { signInToMcpServer, type ConnectionInfo, type ConnectionStore, type SignInResult } from '@majarra/core';
import type { ConnectionsForIpc } from './handlers.js';
import { ConnectionRuleError } from './ipc-router.js';

/**
 * P6-B2: connector sign-ins for the connection.* channels. One sign-in at a time: it opens the
 * server's page in the person's own browser (never a window of ours), waits for the loopback
 * answer, and keeps the tokens in the encrypted ConnectionStore. A quit stops a sign-in in flight.
 */
export interface ConnectionService extends ConnectionsForIpc {
  /** Stops a sign-in in flight (app quit). */
  abort(): void;
}

export interface ConnectionServiceOptions {
  readonly store: Pick<ConnectionStore, 'list' | 'save' | 'revoke' | 'revokeAll'>;
  /** Opens an https address in the person's default browser (Electron's shell.openExternal). */
  readonly openExternal: (url: string) => Promise<void> | void;
  /** A connection was saved (signed in again) or removed; null: all of them (P11-B3: drop its tools). */
  readonly onChanged?: (id: string | null) => void;
  /** Default signInToMcpServer; tests pass a stub. */
  readonly signIn?: typeof signInToMcpServer;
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
  return {
    list: () => options.store.list(),
    async connect({ serverUrl, name }): Promise<ConnectionInfo> {
      if (running) throw new ConnectionRuleError('CONNECT_BUSY');
      const controller = new AbortController();
      running = controller;
      try {
        const result: SignInResult = await signIn({
          serverUrl,
          clientName: 'Majarra',
          signal: controller.signal,
          openBrowser: async (url) => {
            if (!isSignInPage(url)) throw new ConnectionRuleError('CONNECT_UNSUPPORTED');
            await options.openExternal(url);
          },
        });
        const saved = await options.store.save({ serverUrl, name, result });
        options.onChanged?.(saved.id);
        return saved;
      } finally {
        if (running === controller) running = null;
      }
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
