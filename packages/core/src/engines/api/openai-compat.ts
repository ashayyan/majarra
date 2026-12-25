import { randomUUID } from 'node:crypto';
import { pictureUrl } from '../pictures.js';
import type { EnginePicture } from '../types.js';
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

export {
  API_MAX_TOOL_STEPS,
  API_TOOL_RESULT_MAX,
  wireToolNames,
  type ApiProvider,
  type ProviderBilling,
} from './api-engine.js';

/**
 * The OpenAI Chat Completions dialect (P3-B4, P3-B5): OpenAI, DeepSeek, Gemini's OpenAI
 * endpoint, Groq, OpenRouter, Mistral, xAI, Together, and local servers (Ollama, LM Studio,
 * llama.cpp). Streams with `stream_options.include_usage`, so token counts are exact.
 */

/** An OpenAI-style error body's message, if it has one. */
export function openAiErrorDetail(body: string): string {
  try {
    const parsed = JSON.parse(body) as { error?: { message?: unknown } | string };
    if (typeof parsed.error === 'string') return parsed.error;
    if (typeof parsed.error?.message === 'string') return parsed.error.message;
  } catch {
    // not JSON
  }
  return '';
}

/**
 * Token counts from an OpenAI (`prompt_tokens_details.cached_tokens`) or DeepSeek
 * (`prompt_cache_hit_tokens`) usage. Both count cache hits inside prompt_tokens; ours keeps them apart.
 */
export function readUsage(raw: unknown): ApiUsage | null {
  if (!isObject(raw)) return null;
  const details = isObject(raw['prompt_tokens_details']) ? raw['prompt_tokens_details'] : {};
  const prompt = count(raw['prompt_tokens']);
  const cached = Math.min(prompt, count(details['cached_tokens']) || count(raw['prompt_cache_hit_tokens']));
  return { input: prompt - cached, output: count(raw['completion_tokens']), cacheRead: cached, cacheWrite: 0 };
}

const textPart = (text: string): unknown => ({ type: 'text', text });
const picturePart = (picture: EnginePicture): unknown => ({ type: 'image_url', image_url: { url: pictureUrl(picture) } });

function messages(system: string | undefined, turns: readonly Turn[]): unknown[] {
  const out: unknown[] = system === undefined ? [] : [{ role: 'system', content: system }];
  const toolOf = new Map<string, string>();
  for (const turn of turns) {
    if (turn.role === 'user') out.push({ role: 'user', content: turn.pictures ? [textPart(turn.text), ...turn.pictures.map(picturePart)] : turn.text });
    else if (turn.role === 'assistant') {
      out.push({
        role: 'assistant',
        content: turn.text === '' && turn.calls.length > 0 ? null : turn.text,
        ...(turn.calls.length > 0 && {
          tool_calls: turn.calls.map((c) => ({
            id: c.id,
            type: 'function',
            function: { name: c.name, arguments: c.args },
            ...(c.extra !== undefined && { extra_content: c.extra }),
          })),
        }),
      });
      for (const c of turn.calls) toolOf.set(c.id, c.name);
    } else {
      for (const r of turn.results) out.push({ role: 'tool', tool_call_id: r.id, content: r.text });
      // A tool message carries words only, so the pictures follow in a message of their own.
      const pictures = turn.results.flatMap((r) =>
        (r.pictures ?? []).flatMap((p) => [textPart(`The picture ${p.name} from the tool ${toolOf.get(r.id) ?? 'you called'}:`), picturePart(p)]),
      );
      if (pictures.length > 0) out.push({ role: 'user', content: pictures });
    }
  }
  return out;
}

export const OPENAI_CHAT_DIALECT: ApiDialect = {
  path: 'chat/completions',
  modelsPath: 'models',
  headers: (_provider, key) => ({
    'content-type': 'application/json',
    accept: 'text/event-stream',
    ...(key !== null && { authorization: `Bearer ${key}` }),
  }),
  body: (request: DialectRequest) => ({
    model: request.model,
    messages: messages(request.system, request.turns),
    stream: true,
    stream_options: { include_usage: true },
    ...(request.reasoningEffort !== undefined && { reasoning_effort: request.reasoningEffort }),
    // Left out rather than forbidden: a local server may not know `tool_choice`.
    ...(request.tools.length > 0 && request.toolsOff !== true && {
      tools: request.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.inputSchema } })),
    }),
  }),
  errorDetail: openAiErrorDetail,
  async *read(events, provider): AsyncGenerator<{ readonly text: string } | RoundEnd> {
    let text = '';
    const drafts = new Map<number, { id: string; name: string; args: string; extra?: Record<string, unknown> }>();
    let usage: ApiUsage | null = null;
    let model: string | null = null;
    // A reply is whole only with a finish reason or [DONE]; a body that just stops is cut off.
    let finished = false;
    let cutOff = false;
    for await (const data of events) {
      if (data.trim() === '[DONE]') {
        finished = true;
        break;
      }
      let chunk: unknown;
      try {
        chunk = JSON.parse(data);
      } catch {
        throw new ProviderError('INVALID_OUTPUT', `${provider.id} sent a line that is not JSON`, true);
      }
      if (!isObject(chunk)) continue;
      const error = chunk['error'];
      if (error !== undefined) {
        throw streamError(provider.id, typeof error === 'string' ? error : isObject(error) && typeof error['message'] === 'string' ? error['message'] : 'error');
      }
      if (typeof chunk['model'] === 'string' && chunk['model'].length > 0) model = chunk['model'];
      const read = readUsage(chunk['usage']);
      if (read) usage = read;
      const choices = Array.isArray(chunk['choices']) ? chunk['choices'] : [];
      const choice: unknown = choices[0];
      if (isObject(choice) && typeof choice['finish_reason'] === 'string' && choice['finish_reason'] !== '') {
        finished = true;
        if (choice['finish_reason'] === 'length') cutOff = true;
      }
      if (!isObject(choice) || !isObject(choice['delta'])) continue;
      const delta = choice['delta'];
      const content = delta['content'];
      if (typeof content === 'string' && content.length > 0) {
        text += content;
        yield { text: content };
      }
      const calls = Array.isArray(delta['tool_calls']) ? delta['tool_calls'] : [];
      for (const raw of calls) {
        if (!isObject(raw)) continue;
        const index = typeof raw['index'] === 'number' ? raw['index'] : drafts.size;
        const draft = drafts.get(index) ?? { id: '', name: '', args: '' };
        if (typeof raw['id'] === 'string' && raw['id'] !== '') draft.id = raw['id'];
        const fn = isObject(raw['function']) ? raw['function'] : {};
        if (typeof fn['name'] === 'string') draft.name += fn['name'];
        if (typeof fn['arguments'] === 'string') draft.args += fn['arguments'];
        // Gemini's thought signature rides on the call and must go back with it.
        if (isObject(raw['extra_content'])) draft.extra = { ...draft.extra, ...raw['extra_content'] };
        drafts.set(index, draft);
        if (draft.args.length > API_TOOL_ARGS_MAX || (draft.extra !== undefined && JSON.stringify(draft.extra).length > API_TOOL_ARGS_MAX)) {
          throw new ProviderError('INVALID_OUTPUT', `${provider.id} sent tool arguments that are too long`, false);
        }
      }
    }
    if (!finished) throw new ProviderError('INVALID_OUTPUT', `${provider.id} ended the stream before the reply was whole`, true);
    const calls: WireCall[] = [...drafts.entries()]
      .sort(([a], [b]) => a - b)
      .map(([, d]) => ({ name: d.name, args: d.args, id: (d.id || `call_${randomUUID()}`).slice(0, 120), ...(d.extra !== undefined && { extra: d.extra }) }));
    yield { kind: 'done', text, calls, usage, model, ...(cutOff && { cutOff: 'reply' as const }) };
  },
};

export type OpenAiCompatEngineOptions = Omit<ApiEngineOptions, 'dialect'>;

/** An API engine that speaks OpenAI Chat Completions. */
export class OpenAiCompatEngine extends ApiEngine {
  constructor(options: OpenAiCompatEngineOptions) {
    super({ ...options, dialect: OPENAI_CHAT_DIALECT });
  }
}
