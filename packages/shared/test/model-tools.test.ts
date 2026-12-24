import { describe, expect, it } from 'vitest';
import { modelToolsRequestSchemas, modelToolsResponseSchemas } from '../src/model-tools.js';
import { AT, ID, checkChannels } from './channel-table.js';

describe('model tool requests', () => {
  checkChannels(modelToolsRequestSchemas, {
    'engine.abilities': { good: { threadId: ID, botId: null }, bad: { threadId: ID } },
    'toolInstall.list': { good: {}, bad: null },
    'toolInstall.start': { good: { id: 'codex', action: 'install', line: 'npm install -g @openai/codex' }, bad: { id: 'curl', action: 'install', line: 'x' } },
    'research.status': { good: {}, bad: null },
    'research.pasteKey': { good: {}, bad: { key: 'tvly-x' } },
    'research.removeKey': { good: {}, bad: [] },
    'research.sources': { good: { threadId: ID }, bad: {} },
    'pictures.status': { good: {}, bad: null },
    'pictures.set': { good: { provider: 'openai', model: 'gpt-image-1' }, bad: { off: false } },
    'settings.getReadAloud': { good: {}, bad: null },
    'settings.setReadAloud': { good: { voice: null, rate: 1 }, bad: { voice: null, rate: 3 } },
  });

  it('pictures are turned off on their own, not beside a pick', () => {
    const set = modelToolsRequestSchemas['pictures.set'];
    expect(set.safeParse({ off: true }).success).toBe(true);
    expect(set.safeParse({ off: true, provider: 'openai', model: 'x' }).success).toBe(false);
  });
});

describe('model tool answers', () => {
  it('hold no key and only https pages', () => {
    expect(Object.keys(modelToolsResponseSchemas).sort()).toEqual(Object.keys(modelToolsRequestSchemas).sort());
    expect(modelToolsResponseSchemas['research.status'].safeParse({ key: true }).success).toBe(true);
    expect(modelToolsResponseSchemas['research.status'].safeParse({ key: 'tvly-x' }).success).toBe(false);
    const tool = { id: 'codex', name: 'Codex', state: 'missing', line: 'npm install -g @openai/codex', updateLine: null, needs: 'node', page: 'https://example.com/codex' };
    expect(modelToolsResponseSchemas['toolInstall.list'].safeParse({ tools: [tool] }).success).toBe(true);
    expect(modelToolsResponseSchemas['toolInstall.list'].safeParse({ tools: [{ ...tool, page: 'http://example.com' }] }).success).toBe(false);
    const source = { n: 1, url: 'https://example.com/a', title: 'A', site: 'example.com', readAt: AT };
    expect(modelToolsResponseSchemas['research.sources'].safeParse({ sources: [source] }).success).toBe(true);
  });
});
