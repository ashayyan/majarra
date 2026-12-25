import { PassThrough, Writable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { JsonRpcError, JsonRpcPeer, LineSplitter, type AcpLogEntry } from '../../src/engines/acp/json-rpc.js';

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

describe('LineSplitter', () => {
  it('splits chunks on newlines, joins partial lines and strips CR', () => {
    const lines: string[] = [];
    const s = new LineSplitter((l) => lines.push(l), () => undefined);
    s.push(Buffer.from('{"a":1}\r\n{"b"'));
    s.push(Buffer.from(':2}\n\n{"c":3}'));
    expect(lines).toEqual(['{"a":1}', '{"b":2}', '']);
    s.end();
    expect(lines).toEqual(['{"a":1}', '{"b":2}', '', '{"c":3}']);
  });

  it('keeps a multi-byte character split across chunks intact', () => {
    const lines: string[] = [];
    const s = new LineSplitter((l) => lines.push(l), () => undefined);
    const bytes = Buffer.from('café ☕\n', 'utf8');
    s.push(bytes.subarray(0, 4));
    s.push(bytes.subarray(4));
    expect(lines).toEqual(['café ☕']);
  });

  it('drops a line longer than the cap, reports it once, and resumes at the next newline', () => {
    const lines: string[] = [];
    let overflows = 0;
    const s = new LineSplitter((l) => lines.push(l), () => (overflows += 1), 16);
    s.push(Buffer.from('x'.repeat(10)));
    s.push(Buffer.from('x'.repeat(10)));
    s.push(Buffer.from('x'.repeat(10)));
    s.push(Buffer.from('tail\nok\n'));
    expect(lines).toEqual(['ok']);
    expect(overflows).toBe(1);
  });
});

function pair(log?: (e: AcpLogEntry) => void): {
  toPeer: PassThrough;
  fromPeer: PassThrough;
  peer: JsonRpcPeer;
  sent: () => unknown[];
  requests: { method: string; params: unknown }[];
  notes: { method: string; params: unknown }[];
} {
  const toPeer = new PassThrough();
  const fromPeer = new PassThrough();
  const requests: { method: string; params: unknown }[] = [];
  const notes: { method: string; params: unknown }[] = [];
  const out: string[] = [];
  fromPeer.on('data', (c: Buffer) => out.push(c.toString('utf8')));
  const peer = new JsonRpcPeer({
    input: toPeer,
    output: fromPeer,
    onRequest: (method, params) => {
      requests.push({ method, params });
      if (method === 'boom') throw new JsonRpcError(-32001, 'nope');
      return { ok: method };
    },
    onNotification: (method, params) => notes.push({ method, params }),
    ...(log && { log }),
  });
  const sent = (): unknown[] =>
    out
      .join('')
      .split('\n')
      .filter((l) => l.length > 0)
      .map((l) => JSON.parse(l) as unknown);
  return { toPeer, fromPeer, peer, sent, requests, notes };
}

describe('JsonRpcPeer', () => {
  it('correlates responses with requests, also out of order', async () => {
    const { toPeer, peer, sent } = pair();
    const a = peer.request('alpha', { n: 1 });
    const b = peer.request('beta', { n: 2 });
    await tick();
    const [ra, rb] = sent() as { id: number; method: string; jsonrpc: string }[];
    expect(ra).toMatchObject({ jsonrpc: '2.0', method: 'alpha', params: { n: 1 } });
    toPeer.write(`${JSON.stringify({ jsonrpc: '2.0', id: rb?.id, result: 'B' })}\n`);
    toPeer.write(`${JSON.stringify({ jsonrpc: '2.0', id: ra?.id, result: 'A' })}\n`);
    await expect(a).resolves.toBe('A');
    await expect(b).resolves.toBe('B');
  });

  it('rejects a request answered with an error, keeping the code', async () => {
    const { toPeer, peer, sent } = pair();
    const p = peer.request('x', {});
    await tick();
    const [r] = sent() as { id: number }[];
    toPeer.write(`${JSON.stringify({ jsonrpc: '2.0', id: r?.id, error: { code: -32000, message: 'Authentication required' } })}\n`);
    await expect(p).rejects.toMatchObject({ name: 'JsonRpcError', code: -32000 });
  });

  it('answers incoming requests with the handler result or its error, and dispatches notifications', async () => {
    const { toPeer, sent, requests, notes } = pair();
    toPeer.write(`${JSON.stringify({ jsonrpc: '2.0', id: 'q1', method: 'fs/read_text_file', params: { path: '/a' } })}\n`);
    toPeer.write(`${JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'boom', params: {} })}\n`);
    toPeer.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { u: 1 } })}\n`);
    await tick();
    await tick();
    expect(requests.map((r) => r.method)).toEqual(['fs/read_text_file', 'boom']);
    expect(notes).toEqual([{ method: 'session/update', params: { u: 1 } }]);
    // Answers may go out in any order; each carries its request's id.
    expect(sent()).toHaveLength(2);
    expect(sent()).toEqual(
      expect.arrayContaining([
        { jsonrpc: '2.0', id: 'q1', result: { ok: 'fs/read_text_file' } },
        { jsonrpc: '2.0', id: 7, error: { code: -32001, message: 'nope' } },
      ]),
    );
  });

  it('ignores malformed lines and logs them by kind only, never their text', async () => {
    const logs: AcpLogEntry[] = [];
    const { toPeer, notes } = pair((e) => logs.push(e));
    toPeer.write('not json at all SECRET\n');
    toPeer.write('[1,2]\n');
    toPeer.write('{"jsonrpc":"2.0"}\n');
    toPeer.write('{"jsonrpc":"2.0","id":99,"result":1}\n');
    toPeer.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: {} })}\n`);
    await tick();
    expect(notes).toHaveLength(1);
    expect(logs.map((l) => l.event)).toEqual(['malformed_line', 'malformed_line', 'malformed_line', 'unknown_response']);
    expect(JSON.stringify(logs)).not.toContain('SECRET');
  });

  it('rejects pending requests when closed', async () => {
    const { peer } = pair();
    const p = peer.request('never', {});
    peer.close();
    await expect(p).rejects.toMatchObject({ name: 'JsonRpcClosedError' });
    await expect(peer.request('after', {})).rejects.toMatchObject({ name: 'JsonRpcClosedError' });
  });

  it('never writes while the output needs a drain, and keeps message order', async () => {
    const chunks: string[] = [];
    let writesWhileFull = 0;
    const output = new Writable({
      highWaterMark: 8,
      write(chunk: Buffer, _enc, cb) {
        chunks.push(chunk.toString('utf8'));
        setTimeout(cb, 1);
      },
    });
    const write = output.write.bind(output);
    output.write = ((...args: Parameters<Writable['write']>) => {
      if (output.writableNeedDrain) writesWhileFull += 1;
      return write(...args);
    }) as Writable['write'];
    const peer = new JsonRpcPeer({ input: new PassThrough(), output, onRequest: () => null, onNotification: () => undefined });
    for (let i = 0; i < 30; i += 1) peer.notify('n', { i });
    const got = (): number[] =>
      chunks
        .join('')
        .split('\n')
        .filter((l) => l)
        .map((l) => (JSON.parse(l) as { params: { i: number } }).params.i);
    // Each message waits for a drain, and a 1 ms timer is about 16 ms on Windows,
    // so wait for all 30 instead of a fixed time.
    await vi.waitFor(() => expect(got()).toHaveLength(30), { timeout: 5000, interval: 20 });
    expect(writesWhileFull).toBe(0);
    expect(got()).toEqual(Array.from({ length: 30 }, (_, i) => i));
  });
});
