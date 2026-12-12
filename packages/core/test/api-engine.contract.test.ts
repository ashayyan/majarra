import { AnthropicApiEngine } from '../src/engines/api/anthropic-messages.js';
import { OpenAiCompatEngine } from '../src/engines/api/openai-compat.js';
import { anthropicFetch } from './api/anthropic-recorded.js';
import { runEngineContract } from './contract/engine-contract.js';
import { fakeFetch, fakeTools, type Flavor } from './api/recorded.js';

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
