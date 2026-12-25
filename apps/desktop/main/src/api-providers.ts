import path from 'node:path';
import { API_ENGINES, isBotModelId, type ApiEngineId, type ApiProviderHealth, type ApiProvidersView } from '@majarra/shared';
import { isProviderKey, providerPreset } from '@majarra/core';
import { SETTINGS_FILE_NAME, readSettingsFile, writeSettingsKey } from './settings-file.js';
import { ApiProviderRuleError } from './ipc-router.js';

/**
 * Model APIs (P3-F1), main's side. The model picked for each provider lives in
 * `dataDir/settings.json` under "apiProviders"; each key lives only in the vault, under
 * `api.<provider>.key`. A key reaches the vault from the clipboard when the person presses Paste:
 * main reads the clipboard once, keeps the text only if it has that provider's key shape, and
 * then clears the clipboard. No key is typed into Majarra's window, returned over IPC or logged.
 */

const SETTINGS_KEY = 'apiProviders';

export function apiKeyLabel(id: ApiEngineId): string {
  return `api.${id}.key`;
}

/** The saved models, keeping only known providers and valid model ids. */
export function readApiModels(raw: unknown): Partial<Record<ApiEngineId, string>> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
  const out: Partial<Record<ApiEngineId, string>> = {};
  for (const id of API_ENGINES) {
    const model = (raw as Record<string, unknown>)[id];
    if (typeof model === 'string' && isBotModelId(model)) out[id] = model;
  }
  return out;
}

export interface ApiProviderVault {
  get(label: string): string | null;
  put(label: string, value: string): Promise<void>;
  has(label: string): boolean;
  delete(label: string): boolean;
}

export interface ApiProvidersForIpc {
  get(): ApiProvidersView;
  pasteKey(id: ApiEngineId): Promise<ApiProvidersView>;
  forget(id: ApiEngineId): ApiProvidersView;
  setModel(id: ApiEngineId, model: string): ApiProvidersView;
  check(id: ApiEngineId): Promise<{ id: ApiEngineId; health: ApiProviderHealth }>;
}

export interface ApiProvidersOptions {
  readonly dataDir: string;
  /** Null while the vault cannot open: keys then count as missing. */
  readonly vault: () => ApiProviderVault | null;
  readonly readClipboard: () => Promise<string> | string;
  readonly clearClipboard: () => void;
  /** The engine's own health check (ApiEngine.check), for apiProviders.check. */
  readonly check: (id: ApiEngineId) => Promise<ApiProviderHealth>;
  readonly log: (entry: { event: string; code?: string }) => void;
  readonly audit?: (kind: 'secret_put' | 'secret_delete', summary: string) => void;
}

export interface ApiProviders extends ApiProvidersForIpc {
  /** The key for an engine's run, read from the vault; null when none is saved. */
  key(id: ApiEngineId): string | null;
  /** The model picked for a provider; empty when none. */
  model(id: ApiEngineId): string;
}

export function createApiProviders(options: ApiProvidersOptions): ApiProviders {
  const file = path.join(options.dataDir, SETTINGS_FILE_NAME);
  let models = readApiModels(readSettingsFile(file)?.[SETTINGS_KEY]);

  const isLocal = (id: ApiEngineId): boolean => providerPreset(id)?.place === 'local';
  const has = (id: ApiEngineId): boolean => {
    if (isLocal(id)) return false;
    try {
      return options.vault()?.has(apiKeyLabel(id)) ?? false;
    } catch {
      return false;
    }
  };

  const view = (): ApiProvidersView => ({
    providers: API_ENGINES.map((id) => ({ id, place: isLocal(id) ? 'local' : 'cloud', hasKey: has(id), model: models[id] ?? '' })),
  });

  const name = (id: ApiEngineId): string => providerPreset(id)?.label ?? id;

  return {
    get: view,
    key(id) {
      if (isLocal(id)) return null;
      try {
        return options.vault()?.get(apiKeyLabel(id)) ?? null;
      } catch {
        return null;
      }
    },
    model: (id) => models[id] ?? '',
    async pasteKey(id) {
      if (isLocal(id)) throw new ApiProviderRuleError('API_PROVIDER_NO_KEY_NEEDED');
      const vault = options.vault();
      if (!vault) throw new ApiProviderRuleError('API_PROVIDER_VAULT_CLOSED');
      let text: string;
      try {
        text = (await options.readClipboard()).trim();
      } catch {
        text = '';
      }
      if (text.length === 0) throw new ApiProviderRuleError('API_PROVIDER_CLIPBOARD_EMPTY');
      // The text is never kept, logged or returned unless it is that provider's key.
      if (!isProviderKey(id, text)) throw new ApiProviderRuleError('API_PROVIDER_KEY_SHAPE');
      await vault.put(apiKeyLabel(id), text);
      try {
        options.clearClipboard();
      } catch {
        // The key is saved either way.
      }
      options.audit?.('secret_put', `${name(id)} API key`);
      options.log({ event: 'api-key-saved', code: id });
      return view();
    },
    forget(id) {
      if (isLocal(id)) throw new ApiProviderRuleError('API_PROVIDER_NO_KEY_NEEDED');
      const removed = options.vault()?.delete(apiKeyLabel(id)) ?? false;
      if (removed) options.audit?.('secret_delete', `${name(id)} API key`);
      options.log({ event: 'api-key-forgot', code: id });
      return view();
    },
    setModel(id, model) {
      models = Object.fromEntries([
        ...Object.entries(models).filter(([key]) => key !== id),
        ...(model === '' ? [] : [[id, model]]),
      ]) as Partial<Record<ApiEngineId, string>>;
      writeSettingsKey(options.dataDir, file, SETTINGS_KEY, models);
      options.log({ event: 'api-model-set', code: id });
      return view();
    },
    async check(id) {
      let health: ApiProviderHealth;
      try {
        health = await options.check(id);
      } catch {
        health = 'unreachable';
      }
      options.log({ event: 'api-provider-checked', code: health });
      return { id, health };
    },
  };
}
