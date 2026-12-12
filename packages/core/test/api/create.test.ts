import { API_ENGINES } from '@majarra/shared';
import { describe, expect, it } from 'vitest';
import { createApiBotEngine } from '../../src/engines/api/create.js';
import { PROVIDER_PRESETS, isProviderKey } from '../../src/engines/api/providers.js';
import { checkEngineUse, enginePolicy } from '../../src/engines/engine-policy.js';
import { collect } from '../contract/engine-contract.js';
import { fakeFetch, fakeTools, type FakeFetchLog } from './recorded.js';

// Built at run time so no key-shaped text sits in the source (secret scanners).
const key = (...parts: string[]): string => parts.join('-');

describe('provider presets and bot engines (P3-F1)', () => {
  it('every preset is a bot engine, and every API bot engine has a preset', () => {
    expect(PROVIDER_PRESETS.map((p) => p.id)).toEqual([...API_ENGINES]);
  });

  it('every cloud preset has a key shape and every local one none', () => {
    for (const p of PROVIDER_PRESETS) expect(p.keyShape === undefined).toBe(p.place === 'local');
  });

  it.each([
    ['anthropic', key('sk', 'ant', 'api03', 'a'.repeat(40))],
    ['openai', key('sk', 'proj', 'A1_-'.repeat(10))],
    ['gemini', ['AIza', 'b'.repeat(35)].join('')],
    ['deepseek', key('sk', 'c1'.repeat(16))],
    ['xai', key('xai', 'd'.repeat(40))],
    ['mistral', 'e'.repeat(32)],
    ['groq', ['gsk', 'f'.repeat(40)].join('_')],
    ['openrouter', key('sk', 'or', 'v1', '0'.repeat(40))],
  ])('keeps a %s key of its own shape', (id, key) => {
    expect(isProviderKey(id, key)).toBe(true);
  });

  it('refuses a sentence, another provider\'s key, or any key for a local server', () => {
    expect(isProviderKey('openai', 'please copy this sentence for me')).toBe(false);
    expect(isProviderKey('openai', key('sk', 'ant', 'api03', 'a'.repeat(40)))).toBe(false);
    expect(isProviderKey('openai', key('sk', 'or', 'v1', '0'.repeat(40)))).toBe(false);
    expect(isProviderKey('anthropic', key('sk', 'proj', 'a'.repeat(40)))).toBe(false);
    expect(isProviderKey('anthropic', `${key('sk', 'ant', 'a'.repeat(40))}\nsecond line`)).toBe(false);
    expect(isProviderKey('ollama', 'anything-at-all-here-1234567890')).toBe(false);
    expect(isProviderKey('nobody', 'sk-1234567890')).toBe(false);
  });

  it('API engines may run in chats and routines, with any model', () => {
    for (const id of API_ENGINES) {
      expect(enginePolicy(id)).toMatchObject({ engine: id, acpAgentId: null, termsChecked: true, allowUnattended: true });
      expect(checkEngineUse(id, { unattended: true, model: 'anthropic/claude-sonnet-4.5' })).toBeNull();
    }
  });
});

describe('createApiBotEngine', () => {
  it('refuses a provider with no preset', () => {
    expect(() => createApiBotEngine('nobody', { apiKey: async () => null, model: () => 'm' })).toThrow('No API provider "nobody"');
  });

  it('runs a cloud preset with the vault key and the model picked now, at its documented address', async () => {
    const log: FakeFetchLog[] = [];
    let model = 'gpt-4.1-mini';
    const e = createApiBotEngine('openai', { apiKey: async () => 'sk-from-vault', model: () => model, tools: fakeTools(), fetch: fakeFetch('openai', { log }) });
    expect(e.id).toBe('openai');
    await collect(e, 'plain', { runId: 'c1' });
    model = 'gpt-4.1';
    await collect(e, 'plain', { runId: 'c2', threadId: 'other' });
    expect(log.map((l) => [l.url, l.headers.Authorization ?? l.headers.authorization, l.body.model])).toEqual([
      ['https://api.openai.com/v1/chat/completions', 'Bearer sk-from-vault', 'gpt-4.1-mini'],
      ['https://api.openai.com/v1/chat/completions', 'Bearer sk-from-vault', 'gpt-4.1'],
    ]);
  });

  it('says plainly when no key is saved, and sends nothing', async () => {
    const log: FakeFetchLog[] = [];
    const e = createApiBotEngine('openai', { apiKey: async () => null, model: () => 'gpt-4.1', fetch: fakeFetch('openai', { log }) });
    const events = await collect(e, 'plain');
    expect(events.at(-1)).toMatchObject({ type: 'error', code: 'AUTH_REQUIRED', message: 'No openai key is saved' });
    expect(log).toEqual([]);
    expect(await e.detect()).toEqual({ state: 'signed_out' });
  });

  it('says plainly when no model is picked, and sends nothing', async () => {
    const log: FakeFetchLog[] = [];
    const e = createApiBotEngine('openai', { apiKey: async () => 'sk-k', model: () => '', fetch: fakeFetch('openai', { log }) });
    const events = await collect(e, 'plain');
    expect(events.at(-1)).toMatchObject({ type: 'error', code: 'UNKNOWN', retryable: false });
    expect(String((events.at(-1) as { message: string }).message)).toContain('No model is picked for openai');
    expect(log).toEqual([]);
  });

  it('a local server never asks the vault for a key and costs nothing', async () => {
    let asked = 0;
    const e = createApiBotEngine('ollama', {
      apiKey: async () => {
        asked += 1;
        return 'never';
      },
      model: () => 'qwen3:8b',
      fetch: fakeFetch('ollama'),
    });
    const events = await collect(e, 'plain');
    expect(asked).toBe(0);
    expect(events.find((ev) => ev.type === 'usage')).toMatchObject({ costUsd: 0 });
  });
});

describe('ApiEngine.check (P3-B7)', () => {
  const lister = (status: number, seen: { url: string; headers: Record<string, string>; method: string | undefined }[] = []): typeof fetch =>
    (async (input: string | URL | Request, init?: RequestInit) => {
      seen.push({ url: String(input), headers: { ...(init?.headers as Record<string, string>) }, method: init?.method });
      return new Response('{"data":[]}', { status });
    }) as typeof fetch;

  it('lists models with the key, sending no prompt', async () => {
    const seen: { url: string; headers: Record<string, string>; method: string | undefined }[] = [];
    const e = createApiBotEngine('anthropic', { apiKey: async () => 'k', model: () => 'm', fetch: lister(200, seen) });
    expect(await e.check()).toBe('ready');
    expect(seen).toEqual([{ url: 'https://api.anthropic.com/v1/models', headers: expect.objectContaining({ 'x-api-key': 'k' }) as Record<string, string>, method: undefined }]);
  });

  it('tells a refused key from a missing key and an unreachable service', async () => {
    expect(await createApiBotEngine('openai', { apiKey: async () => 'k', model: () => 'm', fetch: lister(401) }).check()).toBe('key_refused');
    expect(await createApiBotEngine('openai', { apiKey: async () => null, model: () => 'm', fetch: lister(200) }).check()).toBe('no_key');
    expect(await createApiBotEngine('openai', { apiKey: async () => 'k', model: () => 'm', fetch: lister(503) }).check()).toBe('unreachable');
    const down = (async () => {
      throw new TypeError('fetch failed');
    }) as typeof fetch;
    expect(await createApiBotEngine('openai', { apiKey: async () => 'k', model: () => 'm', fetch: down }).check()).toBe('unreachable');
    expect(await createApiBotEngine('ollama', { apiKey: async () => null, model: () => 'm', fetch: down }).check()).toBe('not_running');
    expect(await createApiBotEngine('lmstudio', { apiKey: async () => null, model: () => 'm', fetch: lister(200) }).check()).toBe('ready');
  });
});
