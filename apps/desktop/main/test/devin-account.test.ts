import { describe, expect, it, vi } from 'vitest';
import type { DevinHealthState } from '@majarra/shared';
import { ApiProviderRuleError } from '../src/ipc-router.js';
import { createDevinAccount, DEVIN_KEY_LABEL } from '../src/devin-account.js';
import type { ApiProviderVault } from '../src/api-providers.js';

// Built at run time so no token-shaped text sits in the source (secret scanners).
const TOKEN = ['cog', 'NOTAREALTOKEN00000000000000000'].join('_');

function setup(clip = '', health: DevinHealthState = 'ready') {
  const store = new Map<string, string>();
  const vault: ApiProviderVault = {
    get: (l) => store.get(l) ?? null,
    put: async (l, v) => void store.set(l, v),
    has: (l) => store.has(l),
    delete: (l) => store.delete(l),
  };
  const clipboard = { text: clip };
  const log = vi.fn();
  const audit = vi.fn();
  let open = true;
  const account = createDevinAccount({
    vault: () => (open ? vault : null),
    readClipboard: async () => clipboard.text,
    clearClipboard: () => {
      clipboard.text = '';
    },
    check: async () => health,
    log,
    audit,
  });
  return { account, store, clipboard, log, audit, close: () => (open = false) };
}

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(ApiProviderRuleError);
    return (e as ApiProviderRuleError).code;
  }
  throw new Error('not refused');
}

describe('Devin token (main)', () => {
  it('keeps a Devin token from the clipboard in the vault, clears the clipboard and never returns or logs it', async () => {
    const { account, store, clipboard, log, audit } = setup(`  ${TOKEN}\n`);
    expect(account.get()).toEqual({ hasKey: false });
    expect(await account.pasteKey()).toEqual({ hasKey: true });
    expect(store.get(DEVIN_KEY_LABEL)).toBe(TOKEN);
    expect(clipboard.text).toBe('');
    expect(account.key()).toBe(TOKEN);
    expect(JSON.stringify([log.mock.calls, audit.mock.calls])).not.toContain(TOKEN);
    expect(audit).toHaveBeenCalledWith('secret_put', 'Devin token');
    expect(account.forget()).toEqual({ hasKey: false });
    expect(account.key()).toBeNull();
    expect(audit).toHaveBeenCalledWith('secret_delete', 'Devin token');
  });

  it('refuses an empty clipboard, text that is not a Devin token, and a closed vault, keeping nothing', async () => {
    expect(await code(setup('').account.pasteKey())).toBe('API_PROVIDER_CLIPBOARD_EMPTY');
    const wrong = setup('my secret sentence copied by mistake');
    expect(await code(wrong.account.pasteKey())).toBe('API_PROVIDER_KEY_SHAPE');
    expect(wrong.store.size).toBe(0);
    expect(wrong.clipboard.text).toBe('my secret sentence copied by mistake');
    expect(JSON.stringify(wrong.log.mock.calls)).not.toContain('secret sentence');
    // Devin's old v1 keys do not work with the API Majarra uses.
    expect(await code(setup(['apk', 'user', 'NOTAREALKEY000000000000'].join('_')).account.pasteKey())).toBe('API_PROVIDER_KEY_SHAPE');
    const closed = setup(TOKEN);
    closed.close();
    expect(await code(closed.account.pasteKey())).toBe('API_PROVIDER_VAULT_CLOSED');
    expect(closed.account.get()).toEqual({ hasKey: false });
  });

  it('checks the token through the engine, and says unreachable when the check fails', async () => {
    expect(await setup('', 'no_org').account.check()).toEqual({ health: 'no_org' });
    const failing = createDevinAccount({
      vault: () => null,
      readClipboard: () => '',
      clearClipboard: () => undefined,
      check: () => Promise.reject(new Error('boom')),
      log: () => undefined,
    });
    expect(await failing.check()).toEqual({ health: 'unreachable' });
  });
});
