import type { DevinHealthState, DevinView } from '@majarra/shared';
import { isDevinKey } from '@majarra/core';
import { ApiProviderRuleError } from './ipc-router.js';
import type { ApiProviderVault } from './api-providers.js';

/**
 * Devin as a bot engine (owner, 2026-12-17), main's side. The person's Devin token lives only in
 * the vault, under `devin.key`. It reaches the vault from the clipboard when the person presses
 * Paste: main reads the clipboard once, keeps the text only if it is a Devin token (`cog_…`), and
 * then clears the clipboard. No token is typed into Majarra's window, returned over IPC or logged.
 */

export const DEVIN_KEY_LABEL = 'devin.key';

export interface DevinAccountForIpc {
  get(): DevinView;
  pasteKey(): Promise<DevinView>;
  forget(): DevinView;
  check(): Promise<{ health: DevinHealthState }>;
}

export interface DevinAccountOptions {
  /** Null while the vault cannot open: the token then counts as missing. */
  readonly vault: () => ApiProviderVault | null;
  readonly readClipboard: () => Promise<string> | string;
  readonly clearClipboard: () => void;
  /** The engine's own check (DevinEngine.check), for devin.check. */
  readonly check: () => Promise<DevinHealthState>;
  readonly log: (entry: { event: string; code?: string }) => void;
  readonly audit?: (kind: 'secret_put' | 'secret_delete', summary: string) => void;
}

export interface DevinAccount extends DevinAccountForIpc {
  /** The token for a Devin run, read from the vault; null when none is saved. */
  key(): string | null;
}

export function createDevinAccount(options: DevinAccountOptions): DevinAccount {
  const has = (): boolean => {
    try {
      return options.vault()?.has(DEVIN_KEY_LABEL) ?? false;
    } catch {
      return false;
    }
  };
  const view = (): DevinView => ({ hasKey: has() });
  return {
    get: view,
    key() {
      try {
        return options.vault()?.get(DEVIN_KEY_LABEL) ?? null;
      } catch {
        return null;
      }
    },
    async pasteKey() {
      const vault = options.vault();
      if (!vault) throw new ApiProviderRuleError('API_PROVIDER_VAULT_CLOSED');
      let text: string;
      try {
        text = (await options.readClipboard()).trim();
      } catch {
        text = '';
      }
      if (text.length === 0) throw new ApiProviderRuleError('API_PROVIDER_CLIPBOARD_EMPTY');
      // The text is never kept, logged or returned unless it is a Devin token.
      if (!isDevinKey(text)) throw new ApiProviderRuleError('API_PROVIDER_KEY_SHAPE');
      await vault.put(DEVIN_KEY_LABEL, text);
      try {
        options.clearClipboard();
      } catch {
        // The token is saved either way.
      }
      options.audit?.('secret_put', 'Devin token');
      options.log({ event: 'devin-key-saved' });
      return view();
    },
    forget() {
      const removed = options.vault()?.delete(DEVIN_KEY_LABEL) ?? false;
      if (removed) options.audit?.('secret_delete', 'Devin token');
      options.log({ event: 'devin-key-forgot' });
      return view();
    },
    async check() {
      let health: DevinHealthState;
      try {
        health = await options.check();
      } catch {
        health = 'unreachable';
      }
      options.log({ event: 'devin-checked', code: health });
      return { health };
    },
  };
}
