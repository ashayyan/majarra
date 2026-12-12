import { describe, expect, it } from 'vitest';
import { API_ENGINES, BOT_ENGINES, apiProviderResponseSchemas, isBotModelId, parseIpcRequest } from '../src/index.js';

describe('model API IPC (P3-F1)', () => {
  it('names a provider and never carries a key', () => {
    expect(parseIpcRequest('apiProviders.pasteKey', { id: 'anthropic' }).ok).toBe(true);
    expect(parseIpcRequest('apiProviders.pasteKey', { id: 'anthropic', key: 'sk-ant-1' }).ok).toBe(false);
    expect(parseIpcRequest('apiProviders.pasteKey', { id: 'claude' }).ok).toBe(false);
    expect(parseIpcRequest('apiProviders.forget', { id: 'ollama' }).ok).toBe(true);
    expect(parseIpcRequest('apiProviders.check', { id: 'gemini' }).ok).toBe(true);
    expect(parseIpcRequest('apiProviders.get', {}).ok).toBe(true);
  });

  it('takes a model id or empty, never something that could pose as a flag', () => {
    expect(parseIpcRequest('apiProviders.setModel', { id: 'openrouter', model: 'anthropic/claude-sonnet-4.5' }).ok).toBe(true);
    expect(parseIpcRequest('apiProviders.setModel', { id: 'ollama', model: 'qwen3:8b' }).ok).toBe(true);
    expect(parseIpcRequest('apiProviders.setModel', { id: 'ollama', model: '' }).ok).toBe(true);
    expect(parseIpcRequest('apiProviders.setModel', { id: 'ollama', model: '--help' }).ok).toBe(false);
    expect(parseIpcRequest('apiProviders.setModel', { id: 'ollama', model: 'a b' }).ok).toBe(false);
  });

  it('answers carry only whether a key is saved', () => {
    const view = { providers: [{ id: 'openai', place: 'cloud', hasKey: true, model: 'gpt-4.1' }] };
    expect(apiProviderResponseSchemas['apiProviders.get'].safeParse(view).success).toBe(true);
    const leaky = { providers: [{ id: 'openai', place: 'cloud', hasKey: true, model: 'gpt-4.1', key: 'sk-1' }] };
    expect(apiProviderResponseSchemas['apiProviders.get'].safeParse(leaky).success).toBe(false);
  });

  it('every API engine is a bot engine, and a bot model may be named vendor/model', () => {
    for (const id of API_ENGINES) expect(BOT_ENGINES).toContain(id);
    expect(isBotModelId('deepseek/deepseek-chat')).toBe(true);
    expect(isBotModelId('/etc')).toBe(false);
  });
});
