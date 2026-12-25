import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll } from 'vitest';
import { AnthropicApiEngine } from '../src/engines/api/anthropic-messages.js';
import { OpenAiCompatEngine } from '../src/engines/api/openai-compat.js';
import { anthropicFetch } from './api/anthropic-recorded.js';
import { runEngineContract } from './contract/engine-contract.js';
import { fakeFetch, fakeTools, sse, type Flavor } from './api/recorded.js';
import { workspaceOn } from './api/workspace.js';

const PROVIDERS: Record<Flavor, { baseUrl: string; place: 'cloud' | 'local'; key: boolean; model: string }> = {
  openai: { baseUrl: 'https://api.openai.com/v1', place: 'cloud', key: true, model: 'gpt-4.1-mini' },
  deepseek: { baseUrl: 'https://api.deepseek.com', place: 'cloud', key: true, model: 'deepseek-chat' },
  ollama: { baseUrl: 'http://127.0.0.1:11434/v1', place: 'local', key: false, model: 'qwen3:8b' },
};

for (const flavor of Object.keys(PROVIDERS) as Flavor[]) {
  const p = PROVIDERS[flavor];
  runEngineContract(
    `OpenAiCompatEngine (${flavor} streams)`,
    () =>
      new OpenAiCompatEngine({
        id: `api-${flavor}`,
        provider: {
          id: flavor,
          baseUrl: p.baseUrl,
          place: p.place,
          ...(p.key && { apiKey: async () => 'sk-test' }),
          defaultModel: p.model,
          billing: p.place === 'local' ? 'free' : 'list_price',
        },
        tools: fakeTools(),
        fetch: fakeFetch(flavor),
      }),
    { plain: 'plain', toolCall: 'tool_call', approval: 'approval', error: 'error', slow: 'slow' },
  );
}

runEngineContract(
  'AnthropicApiEngine (Anthropic Messages streams)',
  () =>
    new AnthropicApiEngine({
      id: 'api-anthropic',
      provider: {
        id: 'anthropic',
        baseUrl: 'https://api.anthropic.com/v1',
        place: 'cloud',
        apiKey: async () => 'sk-ant-test',
        defaultModel: 'claude-haiku-4-5',
        billing: 'list_price',
      },
      tools: fakeTools(),
      fetch: anthropicFetch(),
    }),
  { plain: 'plain', toolCall: 'tool_call', approval: 'approval', error: 'error', slow: 'slow' },
);

const folder = mkdtempSync(path.join(tmpdir(), 'majarra-contract-'));
writeFileSync(path.join(folder, 'a.txt'), 'some text');
afterAll(() => rmSync(folder, { recursive: true, force: true }));
const shell = process.platform === 'win32' ? 'PowerShell' : 'Bash';

runEngineContract(
  'OpenAiCompatEngine with files and commands',
  () =>
    new OpenAiCompatEngine({
      id: 'openai',
      provider: { id: 'openai', baseUrl: PROVIDERS.openai.baseUrl, place: 'cloud', apiKey: async () => 'sk-test', defaultModel: 'gpt-4.1-mini', billing: 'list_price' },
      tools: fakeTools(),
      workspace: workspaceOn(folder).tools,
      fetch: fakeFetch('openai', {
        reply: (body) => {
          const asked = body.messages.filter((m) => m.role === 'user').at(-1)?.content;
          if (asked !== 'tool_call' && asked !== 'approval') return undefined;
          if (body.messages.at(-1)?.role === 'tool') return { lines: sse('openai', [{ content: 'Done.' }]) };
          const call = asked === 'approval' ? { name: shell, args: '{"command":"echo hi"}' } : { name: 'Read', args: '{"file_path":"a.txt"}' };
          return { lines: sse('openai', [{ toolCalls: [{ index: 0, id: `call_${asked}`, ...call }] }, { finish: 'tool_calls' }]) };
        },
      }),
    }),
  { plain: 'plain', toolCall: 'tool_call', approval: 'approval', error: 'error', slow: 'slow' },
);
