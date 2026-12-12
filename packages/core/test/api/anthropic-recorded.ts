/**
 * Anthropic Messages streams in the documented event format (message_start, content_block_*,
 * message_delta with the stop reason and output tokens, message_stop), for the contract suite and
 * unit tests. Ids and token counts are made up. Scenario from the newest user text, step from the
 * tool_result blocks sent back so far.
 */
import { streamResponse, type Reply } from './recorded.js';

type Block =
  | { readonly text: string }
  | { readonly tool: { id: string; name: string; json: readonly string[] } }
  | { readonly thinking: string }
  | { readonly redacted: string };

export interface AnthropicTokens {
  readonly input: number;
  readonly output: number;
  readonly cacheRead?: number;
  readonly cacheWrite?: number;
}

export function anthropicSse(
  blocks: readonly Block[],
  tokens: AnthropicTokens = { input: 20, output: 8 },
  model = 'claude-haiku-4-5-20251001',
  stopReason?: string,
): string[] {
  const ev = (type: string, body: Record<string, unknown>): string => `event: ${type}\ndata: ${JSON.stringify({ type, ...body })}\n\n`;
  const out = [
    ev('message_start', {
      message: {
        id: 'msg_01', type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null,
        usage: { input_tokens: tokens.input, cache_creation_input_tokens: tokens.cacheWrite ?? 0, cache_read_input_tokens: tokens.cacheRead ?? 0, output_tokens: 1 },
      },
    }),
    ev('ping', {}),
  ];
  let stop = 'end_turn';
  blocks.forEach((b, index) => {
    if ('text' in b) {
      out.push(ev('content_block_start', { index, content_block: { type: 'text', text: '' } }));
      for (const piece of b.text.split(/(?<= )/)) out.push(ev('content_block_delta', { index, delta: { type: 'text_delta', text: piece } }));
    } else if ('redacted' in b) {
      out.push(ev('content_block_start', { index, content_block: { type: 'redacted_thinking', data: b.redacted } }));
    } else if ('thinking' in b) {
      out.push(ev('content_block_start', { index, content_block: { type: 'thinking', thinking: '' } }));
      out.push(ev('content_block_delta', { index, delta: { type: 'thinking_delta', thinking: b.thinking } }));
      out.push(ev('content_block_delta', { index, delta: { type: 'signature_delta', signature: 'sig' } }));
    } else {
      stop = 'tool_use';
      out.push(ev('content_block_start', { index, content_block: { type: 'tool_use', id: b.tool.id, name: b.tool.name, input: {} } }));
      for (const j of b.tool.json) out.push(ev('content_block_delta', { index, delta: { type: 'input_json_delta', partial_json: j } }));
    }
    out.push(ev('content_block_stop', { index }));
  });
  out.push(ev('message_delta', { delta: { stop_reason: stopReason ?? stop, stop_sequence: null }, usage: { output_tokens: tokens.output } }));
  out.push(ev('message_stop', {}));
  return out;
}

export type AnthropicBody = {
  model: string;
  max_tokens: number;
  system?: { type: string; text: string; cache_control?: unknown }[];
  messages: { role: string; content: Record<string, unknown>[] }[];
  tools?: Record<string, unknown>[];
};

function scenario(body: AnthropicBody): Reply {
  const results = body.messages.flatMap((m) => m.content).filter((b) => b['type'] === 'tool_result');
  const userTexts = body.messages.filter((m) => m.role === 'user').flatMap((m) => m.content).filter((b) => b['type'] === 'text');
  const prompt = String(userTexts.at(-1)?.['text'] ?? '').split('\n').at(-1) ?? '';
  const last = String(results.at(-1)?.['content'] ?? '');
  switch (prompt) {
    case 'plain':
      return { lines: anthropicSse([{ thinking: 'Say hello.' }, { text: 'أهلًا! This is a short reply.' }], { input: 30, output: 9, cacheWrite: 1200 }) };
    case 'tool_call':
      return results.length === 0
        ? { lines: anthropicSse([{ text: 'Let me look.' }, { tool: { id: 'toolu_list', name: 'list_files', json: ['{"path":', '"C:\\\\Users"}'] } }], { input: 12, output: 18, cacheRead: 1200 }) }
        : { lines: anthropicSse([{ text: 'I cannot list files here.' }], { input: 40, output: 7, cacheRead: 1300 }) };
    case 'approval':
      if (results.length === 0) {
        return { lines: anthropicSse([{ text: 'I will save the note.' }, { tool: { id: 'toolu_save', name: 'documents__write', json: ['{"name":"note.md",', '"text":"hi"}'] } }]) };
      }
      return { lines: anthropicSse([{ text: last.startsWith('The person declined') ? 'I did not save it.' : 'Saved.' }]) };
    case 'error':
      return { status: 401, body: JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }) };
    case 'slow':
      return { lines: anthropicSse([{ text: Array.from({ length: 40 }, (_, i) => `${i} `).join('') }]), delayMs: 100 };
    default:
      return { lines: anthropicSse([{ text: `echo: ${prompt.slice(0, 40)}` }]) };
  }
}

export interface AnthropicLog {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body: AnthropicBody;
}

export function anthropicFetch(options: { reply?: (body: AnthropicBody) => Reply | undefined; log?: AnthropicLog[] } = {}): typeof globalThis.fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const signal = init?.signal ?? undefined;
    if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
    const body = JSON.parse(String(init?.body)) as AnthropicBody;
    options.log?.push({ url: String(input), headers: { ...(init?.headers as Record<string, string>) }, body });
    const reply = options.reply?.(body) ?? scenario(body);
    if (reply.status !== undefined && reply.status !== 200) return new Response(reply.body ?? '', { status: reply.status });
    return streamResponse(reply, signal);
  }) as typeof globalThis.fetch;
}
