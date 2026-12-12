/**
 * Streams as three Chat Completions servers send them, for the API engine's contract suite and
 * unit tests: OpenAI (usage with prompt_tokens_details.cached_tokens), DeepSeek (usage with
 * prompt_cache_hit_tokens, reasoning_content deltas) and Ollama's OpenAI-compatible endpoint
 * (usage without cache details). Written in each provider's documented chunk format; the ids and
 * token counts are made up. A fake fetch replays them: the scenario comes from the first user
 * message, the step from the tool messages sent back so far.
 */

export type Flavor = 'openai' | 'deepseek' | 'ollama';

interface Chunk {
  readonly content?: string;
  readonly reasoning?: string;
  readonly toolCalls?: readonly { index: number; id?: string; name?: string; args?: string }[];
  readonly finish?: 'stop' | 'tool_calls' | 'length';
}

const MODEL: Record<Flavor, string> = { openai: 'gpt-4.1-mini-2025-04-14', deepseek: 'deepseek-chat', ollama: 'qwen3:8b' };

function usage(flavor: Flavor, prompt: number, completion: number, cached: number): Record<string, unknown> {
  const total = { prompt_tokens: prompt, completion_tokens: completion, total_tokens: prompt + completion };
  if (flavor === 'openai') return { ...total, prompt_tokens_details: { cached_tokens: cached, audio_tokens: 0 } };
  if (flavor === 'deepseek') return { ...total, prompt_cache_hit_tokens: cached, prompt_cache_miss_tokens: prompt - cached };
  return total;
}

/** One SSE stream: role chunk, the chunks, a finish chunk, the usage chunk and [DONE]. */
export function sse(flavor: Flavor, chunks: readonly Chunk[], tokens: readonly [number, number, number] = [20, 8, 0]): string[] {
  const id = `chatcmpl-${flavor}-1`;
  const base = { id, object: 'chat.completion.chunk', created: 1765540000, model: MODEL[flavor] };
  const line = (choice: Record<string, unknown> | null, extra: Record<string, unknown> = {}): string =>
    `data: ${JSON.stringify({ ...base, choices: choice ? [choice] : [], ...extra })}\n\n`;
  const out = [line({ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: null })];
  let finish: 'stop' | 'tool_calls' | 'length' = 'stop';
  for (const c of chunks) {
    if (c.finish) {
      finish = c.finish;
      continue;
    }
    const delta: Record<string, unknown> = {};
    if (c.content !== undefined) delta['content'] = c.content;
    if (c.reasoning !== undefined) {
      if (flavor !== 'deepseek') continue;
      delta['reasoning_content'] = c.reasoning;
    }
    if (c.toolCalls) {
      delta['tool_calls'] = c.toolCalls.map((t) => ({
        index: t.index,
        ...(t.id !== undefined && { id: t.id, type: 'function' }),
        function: { ...(t.name !== undefined && { name: t.name }), arguments: t.args ?? '' },
      }));
    }
    out.push(line({ index: 0, delta, finish_reason: null }));
  }
  out.push(line({ index: 0, delta: {}, finish_reason: finish }));
  out.push(line(null, { usage: usage(flavor, ...tokens) }));
  out.push('data: [DONE]\n\n');
  return out;
}

type Body = { messages: { role: string; content: string | null }[]; tools?: unknown[]; model: string };

export interface Reply {
  readonly status?: number;
  readonly lines?: readonly string[];
  readonly body?: string;
  /** Wait this long before each line. */
  readonly delayMs?: number;
}

function scenario(flavor: Flavor, prompt: string, body: Body): Reply {
  const tools = body.messages.filter((m) => m.role === 'tool');
  const last = tools.at(-1)?.content ?? '';
  switch (prompt) {
    case 'plain':
      return { lines: sse(flavor, [{ reasoning: 'Say hello.' }, { content: 'أهلًا! ' }, { content: 'This is a short reply.' }], [24, 9, 0]) };
    case 'tool_call':
      // The model calls a tool it was not given: the call shows, nothing runs, the model hears why.
      return tools.length === 0
        ? {
            lines: sse(flavor, [
              { content: 'Let me look.' },
              { toolCalls: [{ index: 0, id: 'call_list', name: 'list_files', args: '' }] },
              { toolCalls: [{ index: 0, args: '{"path":' }] },
              { toolCalls: [{ index: 0, args: '"C:\\\\Users\\\\Public"}' }] },
              { finish: 'tool_calls' },
            ], [60, 18, 40]),
          }
        : { lines: sse(flavor, [{ content: 'I cannot list files here.' }], [90, 7, 64]) };
    case 'approval':
      if (tools.length === 0) {
        return {
          lines: sse(flavor, [
            { content: 'I will save the note.' },
            { toolCalls: [{ index: 0, id: 'call_save', name: 'documents__write', args: '{"name":"note.md",' }] },
            { toolCalls: [{ index: 0, args: '"text":"hi"}' }] },
            { finish: 'tool_calls' },
          ]),
        };
      }
      return { lines: sse(flavor, [{ content: last.startsWith('The person declined') ? 'I did not save it.' : 'Saved.' }]) };
    case 'error':
      return { status: 401, body: JSON.stringify({ error: { message: 'Incorrect API key provided.', type: 'invalid_request_error', code: 'invalid_api_key' } }) };
    case 'slow':
      return { lines: sse(flavor, Array.from({ length: 40 }, (_, i) => ({ content: `${i} ` }))), delayMs: 100 };
    default:
      return { lines: sse(flavor, [{ content: `echo: ${prompt.slice(0, 40)}` }]) };
  }
}

export interface FakeFetchLog {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body: Body;
  readonly redirect: string | undefined;
}

/** The first user message's text: the prompt on a fresh session, or a recovery block ending with it. */
function promptOf(body: Body): string {
  const user = body.messages.filter((m) => m.role === 'user').at(-1)?.content ?? '';
  return user.split('\n').at(-1) ?? '';
}

export function fakeFetch(
  flavor: Flavor,
  options: { reply?: (body: Body) => Reply | undefined; log?: FakeFetchLog[] } = {},
): typeof globalThis.fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const signal = init?.signal ?? undefined;
    if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
    if (init?.method !== 'POST') return new Response(JSON.stringify({ object: 'list', data: [] }), { status: 200 });
    const body = JSON.parse(String(init.body)) as Body;
    options.log?.push({ url, headers: { ...(init.headers as Record<string, string>) }, body, redirect: init.redirect });
    const reply = options.reply?.(body) ?? scenario(flavor, promptOf(body), body);
    if (reply.status !== undefined && reply.status !== 200) return new Response(reply.body ?? '', { status: reply.status });
    return streamResponse(reply, signal);
  }) as typeof globalThis.fetch;
}

/** A bridge with one tool, documents__write, that records its calls. */
export function fakeTools(calls: { name: string; args: unknown }[] = []): {
  list: () => Promise<{ name: string; description: string; inputSchema: Record<string, unknown> }[]>;
  call: (name: string, args: Readonly<Record<string, unknown>>) => Promise<{ text: string; isError: boolean }>;
} {
  return {
    list: async () => [
      {
        name: 'documents__write',
        description: 'Write a document in the workspace.',
        inputSchema: { type: 'object', properties: { name: { type: 'string' }, text: { type: 'string' } }, required: ['name', 'text'] },
      },
    ],
    call: async (name, args) => {
      calls.push({ name, args });
      return { text: 'Saved note.md', isError: false };
    },
  };
}

/** A 200 text/event-stream response that sends `reply.lines`, each split in two, stopping on abort. */
export function streamResponse(reply: Reply, signal: AbortSignal | undefined): Response {
  const lines = [...(reply.lines ?? [])];
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = lines.shift();
      if (next === undefined) {
        controller.close();
        return;
      }
      if (reply.delayMs !== undefined) {
        await new Promise<void>((resolve, reject) => {
          const t = setTimeout(resolve, reply.delayMs);
          signal?.addEventListener('abort', () => {
            clearTimeout(t);
            reject(new DOMException('aborted', 'AbortError'));
          }, { once: true });
        }).catch((e: unknown) => controller.error(e));
      }
      if (signal?.aborted) return;
      // Split each line in two, so the parser must join chunks.
      const half = Math.floor(next.length / 2);
      controller.enqueue(encoder.encode(next.slice(0, half)));
      controller.enqueue(encoder.encode(next.slice(half)));
    },
  });
  signal?.addEventListener('abort', () => {
    try {
      stream.cancel().catch(() => undefined);
    } catch {
      // locked by the reader: the pull above errors it
    }
  }, { once: true });
  return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}
