import { pictureBlock } from '../pictures.js';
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
/** Room for one reply. The API needs a number, and refuses one above the model's own limit. */
export const ANTHROPIC_MAX_TOKENS = 8_192;
/** Room for a long file in one step, for the models whose limit allows it (32,000 or more on Anthropic's models page). */
const LONG_MAX_TOKENS = 32_000;
const LONG_REPLIES = /^claude-(?:(?:opus|sonnet|haiku|fable|mythos)-5|(?:opus|sonnet|haiku)-4)(?:-|$)/;
const maxTokens = (model: string): number => (LONG_REPLIES.test(model) ? LONG_MAX_TOKENS : ANTHROPIC_MAX_TOKENS);

const CACHE = { type: 'ephemeral' } as const;
/** Reasoning kept to send back in one reply; past this the turn stops rather than grow without end. */
const THINKING_REPLAY_MAX = 200_000;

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
      const content: Block[] = [...(turn.pictures ?? []).map(pictureBlock), { type: 'text', text: turn.text.length > 0 ? turn.text : '…' }];
      // P7-B1: a note right after tool results goes in the same user message, after them.
      const prev = out.at(-1);
      if (prev?.role === 'user') prev.content.push(...content);
      else out.push({ role: 'user', content });
    } else if (turn.role === 'assistant') {
      // Signed thinking must go back exactly as it came, in its place, to go on with the same turn.
      if (turn.replay !== undefined && turn.replay.length > 0) {
        out.push({ role: 'assistant', content: turn.replay.filter(isObject).map((block) => ({ ...block })) });
        continue;
      }
      const content: Block[] = turn.text.length > 0 ? [{ type: 'text', text: turn.text }] : [];
      for (const c of turn.calls) content.push({ type: 'tool_use', id: c.id, name: c.name, input: args(c.args) });
      // The API takes no empty assistant message.
      out.push({ role: 'assistant', content: content.length > 0 ? content : [{ type: 'text', text: '…' }] });
    } else {
      out.push({
        role: 'user',
        content: turn.results.map((r) => ({
          type: 'tool_result',
          tool_use_id: r.id,
          content: r.pictures ? [{ type: 'text', text: r.text }, ...r.pictures.map(pictureBlock)] : r.text,
          ...(r.isError && { is_error: true }),
        })),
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
    max_tokens: maxTokens(request.model),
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
      // The list stays, so what the cache holds still counts; the API also wants it while the turn has tool calls in it.
      ...(request.toolsOff === true && { tool_choice: { type: 'none' } }),
    }),
  }),
  errorDetail: openAiErrorDetail,
  async *read(events, provider): AsyncGenerator<{ readonly text: string } | RoundEnd> {
    let text = '';
    const blocks = new Map<
      number,
      { kind: 'text' | 'tool' | 'thinking' | 'redacted' | 'other'; id: string; name: string; args: string; text: string; signature: string; data: string }
    >();
    let stopReason: string | null = null;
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
          const str = (key: string): string => (typeof block[key] === 'string' ? block[key] : '');
          if (block['type'] === 'tool_use') {
            blocks.set(index, { kind: 'tool', id: str('id'), name: str('name'), args: '', text: '', signature: '', data: '' });
          } else if (block['type'] === 'thinking') {
            blocks.set(index, { kind: 'thinking', id: '', name: '', args: '', text: str('thinking'), signature: str('signature'), data: '' });
          } else if (block['type'] === 'redacted_thinking') {
            blocks.set(index, { kind: 'redacted', id: '', name: '', args: '', text: '', signature: '', data: str('data') });
          } else {
            const first = block['type'] === 'text' ? str('text') : '';
            blocks.set(index, { kind: block['type'] === 'text' ? 'text' : 'other', id: '', name: '', args: '', text: first, signature: '', data: '' });
            if (first.length > 0) {
              text += first;
              yield { text: first };
            }
          }
          break;
        }
        case 'content_block_delta': {
          const block = blocks.get(count(event['index']));
          const delta = isObject(event['delta']) ? event['delta'] : {};
          if (delta['type'] === 'text_delta' && block?.kind === 'text' && typeof delta['text'] === 'string' && delta['text'].length > 0) {
            text += delta['text'];
            block.text += delta['text'];
            yield { text: delta['text'] };
          } else if (delta['type'] === 'thinking_delta' && block?.kind === 'thinking' && typeof delta['thinking'] === 'string') {
            // Kept only to send back; never shown as reply text.
            block.text += delta['thinking'];
          } else if (delta['type'] === 'signature_delta' && block?.kind === 'thinking' && typeof delta['signature'] === 'string') {
            block.signature += delta['signature'];
          } else if (delta['type'] === 'input_json_delta' && block?.kind === 'tool' && typeof delta['partial_json'] === 'string') {
            block.args += delta['partial_json'];
            if (block.args.length > API_TOOL_ARGS_MAX) {
              throw new ProviderError('INVALID_OUTPUT', `${provider.id} sent tool arguments that are too long`, false);
            }
          }
          break;
        }
        case 'message_delta': {
          sawUsage = readUsageInto(event['usage'], usage) || sawUsage;
          const delta = isObject(event['delta']) ? event['delta'] : {};
          if (typeof delta['stop_reason'] === 'string') stopReason = delta['stop_reason'];
          break;
        }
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
    const ordered = [...blocks.entries()].sort(([a], [b]) => a - b);
    const callId = (index: number, id: string): string => (id || `toolu_${index}`).slice(0, 120);
    const calls: WireCall[] = ordered
      .filter(([, b]) => b.kind === 'tool')
      .map(([index, b]) => ({ id: callId(index, b.id), name: b.name, args: b.args }));
    let thinkingChars = 0;
    for (const [, b] of ordered) thinkingChars += b.text.length + b.signature.length + b.data.length;
    if (thinkingChars > THINKING_REPLAY_MAX) throw new ProviderError('INVALID_OUTPUT', `${provider.id} sent more reasoning than Majarra keeps`, false);
    // Only a reply with thinking in it needs to go back as sent; any other is rebuilt from text and calls.
    const replay = ordered.some(([, b]) => b.kind === 'thinking' || b.kind === 'redacted')
      ? ordered.flatMap(([index, b]): Block[] => {
          if (b.kind === 'thinking') return [{ type: 'thinking', thinking: b.text, signature: b.signature }];
          if (b.kind === 'redacted') return [{ type: 'redacted_thinking', data: b.data }];
          if (b.kind === 'text') return b.text.length > 0 ? [{ type: 'text', text: b.text }] : [];
          if (b.kind === 'tool') return [{ type: 'tool_use', id: callId(index, b.id), name: b.name, input: args(b.args) }];
          return [];
        })
      : undefined;
    const cutOff = stopReason === 'max_tokens' ? 'reply' : stopReason === 'model_context_window_exceeded' ? 'context' : null;
    yield { kind: 'done', text, calls, usage: sawUsage ? usage : null, model, ...(replay !== undefined && { replay }), ...(cutOff !== null && { cutOff }) };
  },
};

export type AnthropicEngineOptions = Omit<ApiEngineOptions, 'dialect'>;

/** An API engine that speaks Anthropic Messages, with prompt caching. */
export class AnthropicApiEngine extends ApiEngine {
  constructor(options: AnthropicEngineOptions) {
    super({ ...options, dialect: ANTHROPIC_MESSAGES_DIALECT });
  }
}
