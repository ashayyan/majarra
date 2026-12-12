import {
  ApiEngine,
  API_TOOL_ARGS_MAX,
  count,
  isObject,
  ProviderError,
  streamError,
  type ApiDialect,
  type ApiEngineOptions,
  type ApiUsage,
  type DialectRequest,
  type RoundEnd,
  type Turn,
  type WireCall,
} from './api-engine.js';
import { openAiErrorDetail } from './openai-compat.js';

/**
 * The Anthropic Messages dialect (P3-B3), with prompt caching: the tool list, the system text and
 * the newest message each carry a cache breakpoint, so a warm thread's next request reads the whole
 * earlier conversation from the cache. Cache reads and writes are counted apart, as the API reports
 * them, and priced at the model's cache prices.
 */

export const ANTHROPIC_VERSION = '2023-06-01';
/** Room for one reply. The API needs a number; bots rarely write more in one step. */
export const ANTHROPIC_MAX_TOKENS = 8_192;

const CACHE = { type: 'ephemeral' } as const;

type Block = Record<string, unknown>;

function args(raw: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw);
    return isObject(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function messages(turns: readonly Turn[]): { role: 'user' | 'assistant'; content: Block[] }[] {
  const out: { role: 'user' | 'assistant'; content: Block[] }[] = [];
  for (const turn of turns) {
    if (turn.role === 'user') {
      out.push({ role: 'user', content: [{ type: 'text', text: turn.text.length > 0 ? turn.text : '…' }] });
    } else if (turn.role === 'assistant') {
      const content: Block[] = turn.text.length > 0 ? [{ type: 'text', text: turn.text }] : [];
      for (const c of turn.calls) content.push({ type: 'tool_use', id: c.id, name: c.name, input: args(c.args) });
      // The API takes no empty assistant message.
      out.push({ role: 'assistant', content: content.length > 0 ? content : [{ type: 'text', text: '…' }] });
    } else {
      out.push({
        role: 'user',
        content: turn.results.map((r) => ({ type: 'tool_result', tool_use_id: r.id, content: r.text, ...(r.isError && { is_error: true }) })),
      });
    }
  }
  const last = out.at(-1)?.content;
  const tail = last?.at(-1);
  if (last && tail) last[last.length - 1] = { ...tail, cache_control: CACHE };
  return out;
}

function readUsageInto(raw: unknown, into: { -readonly [K in keyof ApiUsage]: ApiUsage[K] }): boolean {
  if (!isObject(raw)) return false;
  if (raw['input_tokens'] !== undefined) into.input = count(raw['input_tokens']);
  if (raw['output_tokens'] !== undefined) into.output = count(raw['output_tokens']);
  if (raw['cache_read_input_tokens'] !== undefined) into.cacheRead = count(raw['cache_read_input_tokens']);
  if (raw['cache_creation_input_tokens'] !== undefined) into.cacheWrite = count(raw['cache_creation_input_tokens']);
  return true;
}

export const ANTHROPIC_MESSAGES_DIALECT: ApiDialect = {
  path: 'messages',
  modelsPath: 'models',
  headers: (_provider, key) => ({
    'content-type': 'application/json',
    accept: 'text/event-stream',
    'anthropic-version': ANTHROPIC_VERSION,
    ...(key !== null && { 'x-api-key': key }),
  }),
  body: (request: DialectRequest) => ({
    model: request.model,
    max_tokens: ANTHROPIC_MAX_TOKENS,
    stream: true,
    ...(request.system !== undefined && { system: [{ type: 'text', text: request.system, cache_control: CACHE }] }),
    messages: messages(request.turns),
    ...(request.tools.length > 0 && {
      tools: request.tools.map((t, i) => ({
        name: t.name,
        description: t.description,
        input_schema: t.inputSchema,
        ...(i === request.tools.length - 1 && { cache_control: CACHE }),
      })),
    }),
  }),
  errorDetail: openAiErrorDetail,
  async *read(events, provider): AsyncGenerator<{ readonly text: string } | RoundEnd> {
    let text = '';
    const blocks = new Map<number, { kind: 'text' | 'tool' | 'other'; id: string; name: string; args: string }>();
    const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    let sawUsage = false;
    let model: string | null = null;
    let stopped = false;
    for await (const data of events) {
      let event: unknown;
      try {
        event = JSON.parse(data);
      } catch {
        throw new ProviderError('INVALID_OUTPUT', `${provider.id} sent a line that is not JSON`, true);
      }
      if (!isObject(event)) continue;
      switch (event['type']) {
        case 'message_start': {
          const message = isObject(event['message']) ? event['message'] : {};
          if (typeof message['model'] === 'string' && message['model'].length > 0) model = message['model'];
          sawUsage = readUsageInto(message['usage'], usage) || sawUsage;
          break;
        }
        case 'content_block_start': {
          const index = count(event['index']);
          const block = isObject(event['content_block']) ? event['content_block'] : {};
          if (block['type'] === 'tool_use') {
            blocks.set(index, {
              kind: 'tool',
              id: typeof block['id'] === 'string' ? block['id'] : '',
              name: typeof block['name'] === 'string' ? block['name'] : '',
              args: '',
            });
          } else {
            blocks.set(index, { kind: block['type'] === 'text' ? 'text' : 'other', id: '', name: '', args: '' });
            if (block['type'] === 'text' && typeof block['text'] === 'string' && block['text'].length > 0) {
              text += block['text'];
              yield { text: block['text'] };
            }
          }
          break;
        }
        case 'content_block_delta': {
          const block = blocks.get(count(event['index']));
          const delta = isObject(event['delta']) ? event['delta'] : {};
          if (delta['type'] === 'text_delta' && block?.kind === 'text' && typeof delta['text'] === 'string' && delta['text'].length > 0) {
            text += delta['text'];
            yield { text: delta['text'] };
          } else if (delta['type'] === 'input_json_delta' && block?.kind === 'tool' && typeof delta['partial_json'] === 'string') {
            block.args += delta['partial_json'];
            if (block.args.length > API_TOOL_ARGS_MAX) {
              throw new ProviderError('INVALID_OUTPUT', `${provider.id} sent tool arguments that are too long`, false);
            }
          }
          // Thinking and signature deltas are not reply text.
          break;
        }
        case 'message_delta':
          sawUsage = readUsageInto(event['usage'], usage) || sawUsage;
          break;
        case 'message_stop':
          stopped = true;
          break;
        case 'error': {
          const error = isObject(event['error']) ? event['error'] : {};
          const message = typeof error['message'] === 'string' ? error['message'] : 'error';
          if (error['type'] === 'rate_limit_error') throw streamError(provider.id, message, 'RATE_LIMITED', true);
          if (error['type'] === 'overloaded_error') throw streamError(provider.id, message, 'NETWORK', true);
          throw streamError(provider.id, message);
        }
        default:
          break;
      }
      if (stopped) break;
    }
    if (!stopped) throw new ProviderError('INVALID_OUTPUT', `${provider.id} ended the stream early`, true);
    const calls: WireCall[] = [...blocks.entries()]
      .filter(([, b]) => b.kind === 'tool')
      .sort(([a], [b]) => a - b)
      .map(([index, b]) => ({ id: (b.id || `toolu_${index}`).slice(0, 120), name: b.name, args: b.args }));
    yield { kind: 'done', text, calls, usage: sawUsage ? usage : null, model };
  },
};

export type AnthropicEngineOptions = Omit<ApiEngineOptions, 'dialect'>;

/** An API engine that speaks Anthropic Messages, with prompt caching. */
export class AnthropicApiEngine extends ApiEngine {
  constructor(options: AnthropicEngineOptions) {
    super({ ...options, dialect: ANTHROPIC_MESSAGES_DIALECT });
  }
}
