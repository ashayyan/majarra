/** A model server on the machine, as Ollama's OpenAI-compatible endpoint streams one reply. */
export function fakeOllama(reply: string): { fetch: typeof globalThis.fetch; calls: { url: string; body: unknown }[] } {
  const calls: { url: string; body: unknown }[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, body: typeof init?.body === 'string' ? JSON.parse(init.body) : null });
    if (init?.method !== 'POST') return new Response(JSON.stringify({ object: 'list', data: [] }), { status: 200 });
    const base = { id: 'chatcmpl-1', object: 'chat.completion.chunk', created: 1765540000, model: 'qwen3:8b' };
    const line = (choices: unknown[], extra: Record<string, unknown> = {}): string => `data: ${JSON.stringify({ ...base, choices, ...extra })}\n\n`;
    const text = [
      line([{ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: null }]),
      line([{ index: 0, delta: { content: reply }, finish_reason: null }]),
      line([{ index: 0, delta: {}, finish_reason: 'stop' }]),
      line([], { usage: { prompt_tokens: 20, completion_tokens: 8, total_tokens: 28 } }),
      'data: [DONE]\n\n',
    ].join('');
    return new Response(text, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
  return { fetch, calls };
}
