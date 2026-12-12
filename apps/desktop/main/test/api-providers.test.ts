import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiProviderHealth } from '@majarra/shared';
import { ApiProviderRuleError } from '../src/ipc-router.js';
import { apiKeyLabel, createApiProviders, readApiModels, type ApiProviderVault } from '../src/api-providers.js';

// Built at run time so no key-shaped text sits in the source (secret scanners).
const OPENAI_KEY = ['sk', 'proj', 'NOTAREALKEY0000000000000000'].join('-');
const ANTHROPIC_KEY = ['sk', 'ant', 'api03', 'NOTAREALKEY0000000000000000'].join('-');

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function setup(clip = '', health: ApiProviderHealth = 'ready') {
  const dir = mkdtempSync(path.join(tmpdir(), 'majarra-api-'));
  dirs.push(dir);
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
  const check = vi.fn(async () => health);
  let open = true;
  const make = () =>
    createApiProviders({
      dataDir: dir,
      vault: () => (open ? vault : null),
      readClipboard: async () => clipboard.text,
      clearClipboard: () => {
        clipboard.text = '';
      },
      check,
      log,
      audit,
    });
  return {
    dir,
    store,
    clipboard,
    log,
    audit,
    check,
    make,
    close: () => {
      open = false;
    },
  };
}

describe('readApiModels', () => {
  it('keeps only known providers with valid model ids', () => {
    expect(readApiModels({ openai: 'gpt-4.1', ollama: 'qwen3:8b', claude: 'opus', groq: '-x', mistral: 7 })).toEqual({ openai: 'gpt-4.1', ollama: 'qwen3:8b' });
    expect(readApiModels(null)).toEqual({});
    expect(readApiModels(['openai'])).toEqual({});
  });
});

describe('createApiProviders (P3-F1)', () => {
  it('lists every provider with no key and no model at first', () => {
    const view = setup().make().get();
    expect(view.providers.map((p) => p.id)).toEqual(['anthropic', 'openai', 'gemini', 'deepseek', 'xai', 'mistral', 'groq', 'openrouter', 'ollama', 'lmstudio']);
    expect(view.providers.every((p) => !p.hasKey && p.model === '')).toBe(true);
    expect(view.providers.filter((p) => p.place === 'local').map((p) => p.id)).toEqual(['ollama', 'lmstudio']);
  });

  it('takes a key from the clipboard only when it has that provider\'s shape, then clears the clipboard', async () => {
    const t = setup('copy this sentence please');
    const providers = t.make();
    await expect(providers.pasteKey('openai')).rejects.toThrow(ApiProviderRuleError);
    expect(t.store.size).toBe(0);
    expect(t.clipboard.text).toBe('copy this sentence please');
    t.clipboard.text = ANTHROPIC_KEY;
    await expect(providers.pasteKey('openai')).rejects.toMatchObject({ code: 'API_PROVIDER_KEY_SHAPE' });
    const view = await providers.pasteKey('anthropic');
    expect(view.providers.find((p) => p.id === 'anthropic')?.hasKey).toBe(true);
    expect(t.store.get(apiKeyLabel('anthropic'))).toBe(ANTHROPIC_KEY);
    expect(t.clipboard.text).toBe('');
    await expect(providers.pasteKey('openai')).rejects.toMatchObject({ code: 'API_PROVIDER_CLIPBOARD_EMPTY' });
    t.clipboard.text = `  ${OPENAI_KEY}\n`;
    await providers.pasteKey('openai');
    expect(providers.key('openai')).toBe(OPENAI_KEY);
    expect(t.audit).toHaveBeenCalledWith('secret_put', 'OpenAI API key');
    expect(JSON.stringify([t.log.mock.calls, t.audit.mock.calls])).not.toContain('NOTAREALKEY');
  });

  it('a local server takes no key, and a closed vault saves none', async () => {
    const t = setup(OPENAI_KEY);
    const providers = t.make();
    await expect(providers.pasteKey('ollama')).rejects.toMatchObject({ code: 'API_PROVIDER_NO_KEY_NEEDED' });
    expect(() => providers.forget('lmstudio')).toThrow(expect.objectContaining({ code: 'API_PROVIDER_NO_KEY_NEEDED' }));
    expect(providers.key('ollama')).toBeNull();
    t.close();
    await expect(providers.pasteKey('openai')).rejects.toMatchObject({ code: 'API_PROVIDER_VAULT_CLOSED' });
    expect(t.clipboard.text).toBe(OPENAI_KEY);
  });

  it('forget deletes the key from the vault', async () => {
    const t = setup(OPENAI_KEY);
    const providers = t.make();
    await providers.pasteKey('openai');
    const view = providers.forget('openai');
    expect(view.providers.find((p) => p.id === 'openai')?.hasKey).toBe(false);
    expect(t.store.size).toBe(0);
    expect(t.audit).toHaveBeenCalledWith('secret_delete', 'OpenAI API key');
  });

  it('remembers the model per provider in settings, with no key there', async () => {
    const t = setup(OPENAI_KEY);
    const providers = t.make();
    await providers.pasteKey('openai');
    providers.setModel('openrouter', 'deepseek/deepseek-chat');
    providers.setModel('ollama', 'qwen3:8b');
    expect(providers.model('openrouter')).toBe('deepseek/deepseek-chat');
    const saved = JSON.parse(readFileSync(path.join(t.dir, 'settings.json'), 'utf8')) as Record<string, unknown>;
    expect(saved.apiProviders).toEqual({ openrouter: 'deepseek/deepseek-chat', ollama: 'qwen3:8b' });
    expect(JSON.stringify(saved)).not.toContain('NOTAREALKEY');
    const again = t.make();
    expect(again.model('ollama')).toBe('qwen3:8b');
    again.setModel('ollama', '');
    expect(again.model('ollama')).toBe('');
    expect(again.get().providers.find((p) => p.id === 'ollama')?.model).toBe('');
  });

  it('a health check reports what the engine found, and a thrown check as unreachable', async () => {
    const t = setup('', 'key_refused');
    const providers = t.make();
    expect(await providers.check('openai')).toEqual({ id: 'openai', health: 'key_refused' });
    expect(t.check).toHaveBeenCalledWith('openai');
    t.check.mockRejectedValueOnce(new Error('boom'));
    expect(await providers.check('openai')).toEqual({ id: 'openai', health: 'unreachable' });
  });
});
