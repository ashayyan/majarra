import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { AcpPeer } from '../../src/engines/acp/acp-peer.js';

function peerWith(): { input: PassThrough; seen: [string, unknown][]; closed: Promise<number> } {
  const input = new PassThrough();
  const output = new PassThrough();
  output.resume();
  const seen: [string, unknown][] = [];
  let resolveClosed: (n: number) => void = () => undefined;
  const closed = new Promise<number>((r) => (resolveClosed = r));
  new AcpPeer({
    input,
    output,
    onRequest: () => null,
    onNotification: (method, params) => void seen.push([method, params]),
    onClose: () => resolveClosed(seen.length),
  });
  return { input, seen, closed };
}

const line = (method: string, params: unknown): string => `${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`;

describe('AcpPeer', () => {
  it('hands session/update to the engine as sent, even when the schema would refuse it', async () => {
    const { input, seen, closed } = peerWith();
    const costOnly = { sessionId: 's1', update: { sessionUpdate: 'usage_update', cost: { amount: 0.05, currency: 'USD' } } };
    const untitled = { sessionId: 's1', update: { sessionUpdate: 'tool_call', toolCallId: 't1', kind: 'read' } };
    input.end(line('session/update', costOnly) + line('session/update', untitled) + line('_vendor/ping', { n: 1 }));
    await closed;
    expect(seen).toEqual([
      ['session/update', costOnly],
      ['session/update', untitled],
      ['_vendor/ping', { n: 1 }],
    ]);
  });

  it('delivers every notification already sent before it reports the end of the output', async () => {
    const { input, closed } = peerWith();
    const update = (i: number) => ({ sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `w${i}` } } });
    input.end(Array.from({ length: 200 }, (_, i) => line('session/update', update(i))).join(''));
    expect(await closed).toBe(200);
  });
});
