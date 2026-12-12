/**
 * Server-sent events (the `text/event-stream` format the OpenAI-compatible APIs stream in):
 * yields each event's data, its `data:` lines joined by a newline. Comments (`:`), `event:`,
 * `id:` and `retry:` lines are read past. A line longer than `maxLine` ends the stream with an
 * error, so a broken server cannot grow memory without end.
 */
export class SseLineTooLongError extends Error {
  override readonly name = 'SseLineTooLongError';
}

export const SSE_MAX_LINE = 4_000_000;

export async function* readSse(
  body: AsyncIterable<Uint8Array>,
  maxLine: number = SSE_MAX_LINE,
): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let buffer = '';
  let data: string[] = [];
  const line = function* (raw: string): Generator<string> {
    const text = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    if (text === '') {
      if (data.length > 0) yield data.join('\n');
      data = [];
      return;
    }
    if (text.startsWith(':')) return;
    const colon = text.indexOf(':');
    const field = colon === -1 ? text : text.slice(0, colon);
    if (field !== 'data') return;
    let value = colon === -1 ? '' : text.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    data.push(value);
  };
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    for (let nl = buffer.indexOf('\n'); nl !== -1; nl = buffer.indexOf('\n')) {
      yield* line(buffer.slice(0, nl));
      buffer = buffer.slice(nl + 1);
    }
    if (buffer.length > maxLine) throw new SseLineTooLongError('An event stream line is too long');
  }
  buffer += decoder.decode();
  if (buffer.length > 0) yield* line(buffer);
  if (data.length > 0) yield data.join('\n');
}
