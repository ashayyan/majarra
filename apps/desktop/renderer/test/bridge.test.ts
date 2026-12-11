import { describe, expect, it, vi } from 'vitest';
import { BRIDGE_CHANNELS, getBridge, listThreads, type MajarraBridge } from '../src/bridge';
import { createMockBridge, SAMPLE_THREADS } from '../src/mockBridge';

const bridgeReturning = (value: unknown): MajarraBridge => ({
  channels: BRIDGE_CHANNELS,
  invoke: vi.fn(async () => value),
});

describe('listThreads', () => {
  it('asks thread.list with an empty payload and returns the threads', async () => {
    const threads = [{ id: 'a', title: 'أ', createdAt: '2026-12-10T06:00:00Z', updatedAt: '2026-12-10T07:00:00Z' }];
    const bridge = bridgeReturning({ ok: true, data: threads });
    await expect(listThreads(bridge)).resolves.toEqual({ ok: true, threads });
    expect(bridge.invoke).toHaveBeenCalledWith('thread.list', {});
  });

  it('sorts the newest update first', async () => {
    const older = { id: 'o', title: 'old', createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' };
    const newer = { id: 'n', title: 'new', createdAt: '2026-12-02T00:00:00Z', updatedAt: '2026-12-09T00:00:00Z' };
    const result = await listThreads(bridgeReturning({ ok: true, data: [older, newer] }));
    expect(result.ok && result.threads.map((t) => t.id)).toEqual(['n', 'o']);
  });

  it('passes main-side error codes through', async () => {
    const bridge = bridgeReturning({ ok: false, error: { code: 'NOT_IMPLEMENTED', message: 'Not implemented yet' } });
    await expect(listThreads(bridge)).resolves.toEqual({ ok: false, code: 'NOT_IMPLEMENTED' });
  });

  it.each([
    ['not an envelope', 'nope'],
    ['data is not a list', { ok: true, data: {} }],
    ['item without an id', { ok: true, data: [{ title: 'x', createdAt: 'a', updatedAt: 'b' }] }],
    ['title is not text', { ok: true, data: [{ id: 'a', title: 7, createdAt: 'a', updatedAt: 'b' }] }],
  ])('treats a malformed answer (%s) as BAD_RESPONSE', async (_name, value) => {
    await expect(listThreads(bridgeReturning(value))).resolves.toEqual({ ok: false, code: 'BAD_RESPONSE' });
  });

  it('turns a rejected call into UNAVAILABLE without leaking the error', async () => {
    const bridge: MajarraBridge = {
      channels: BRIDGE_CHANNELS,
      invoke: vi.fn(async () => {
        throw new Error('secret-ish detail');
      }),
    };
    await expect(listThreads(bridge)).resolves.toEqual({ ok: false, code: 'UNAVAILABLE' });
  });
});

describe('getBridge', () => {
  it('returns null when the preload bridge is missing', () => {
    expect(getBridge({})).toBeNull();
  });

  it('returns window.majarra when it has invoke', () => {
    const bridge = bridgeReturning(null);
    expect(getBridge({ majarra: bridge })).toBe(bridge);
  });
});

describe('mock bridge', () => {
  it('exposes the same twelve channels as the preload', () => {
    expect([...createMockBridge().channels]).toEqual([
      'app.ping',
      'engine.detect',
      'thread.list',
      'thread.create',
      'thread.get',
      'thread.send',
      'approval.decide',
      'settings.getLocale',
      'settings.setLocale',
      'run.reportPaint',
      'engine.prewarm',
      'approval.listPending',
    ]);
  });

  it("lists a thread's waiting approval once its card was shown, and drops it once decided (P1-B9)", async () => {
    vi.useFakeTimers();
    try {
      const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'approval', stepMs: 10 });
      const id = SAMPLE_THREADS[0]?.id ?? '';
      const otherId = SAMPLE_THREADS[1]?.id ?? '';
      await bridge.invoke('thread.send', { threadId: id, text: 'شغّل' });
      await expect(bridge.invoke('approval.listPending', { threadId: id })).resolves.toEqual({
        ok: true,
        data: { approvals: [] },
      });
      await vi.advanceTimersByTimeAsync(100);
      await expect(bridge.invoke('approval.listPending', { threadId: id })).resolves.toEqual({
        ok: true,
        data: {
          approvals: [
            { approvalId: 'ap-shell', runId: 'mock-run-1', toolCallId: 'tc-shell', tool: 'shell', summary: 'dir', risk: 'high' },
          ],
        },
      });
      await expect(bridge.invoke('approval.listPending', { threadId: otherId })).resolves.toEqual({
        ok: true,
        data: { approvals: [] },
      });
      await bridge.invoke('approval.decide', { approvalId: 'ap-shell', decision: 'deny' });
      await expect(bridge.invoke('approval.listPending', { threadId: id })).resolves.toEqual({
        ok: true,
        data: { approvals: [] },
      });
      await vi.advanceTimersByTimeAsync(100);
    } finally {
      vi.useRealTimers();
    }
  });

  it('answers approval.listPending for a thread id only, like main', async () => {
    const bridge = createMockBridge();
    // @ts-expect-error: extra fields are refused, like main's strict schema
    await expect(bridge.invoke('approval.listPending', { threadId: 'x', runId: 'r' })).resolves.toMatchObject({
      ok: false,
      error: { code: 'INVALID_PAYLOAD' },
    });
  });

  it('answers engine.prewarm for a thread id only, like main (P1.5-B4)', async () => {
    const bridge = createMockBridge();
    await expect(bridge.invoke('engine.prewarm', { threadId: '6f1c2a4e-8b3d-4c5e-9f7a-1b2c3d4e5f60' })).resolves.toEqual({
      ok: true,
      data: { warmed: true },
    });
    // @ts-expect-error: extra fields are refused, like main's strict schema
    await expect(bridge.invoke('engine.prewarm', { threadId: 'x', prompt: 'hi' })).resolves.toMatchObject({
      ok: false,
      error: { code: 'INVALID_PAYLOAD' },
    });
  });

  it('answers run.reportPaint once per run, like main', async () => {
    const bridge = createMockBridge();
    await expect(bridge.invoke('run.reportPaint', { runId: 'r1' })).resolves.toEqual({ ok: true, data: { recorded: true } });
    await expect(bridge.invoke('run.reportPaint', { runId: 'r1' })).resolves.toEqual({ ok: true, data: { recorded: false } });
  });

  it('refuses channels off the allowlist, like the preload', async () => {
    const bridge = createMockBridge();
    // @ts-expect-error: deliberately off the typed list
    await expect(bridge.invoke('shell.exec', {})).resolves.toMatchObject({
      ok: false,
      error: { code: 'UNKNOWN_CHANNEL' },
    });
  });

  it('answers thread.list with its threads, and ping with the nonce', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS });
    await expect(bridge.invoke('thread.list', {})).resolves.toEqual({ ok: true, data: SAMPLE_THREADS });
    await expect(bridge.invoke('app.ping', { nonce: 'n1' })).resolves.toMatchObject({
      ok: true,
      data: { pong: true, nonce: 'n1' },
    });
  });

  it('streams the FakeEngine plain reply on run.event after thread.send, then stores it', async () => {
    vi.useFakeTimers();
    try {
      const bridge = createMockBridge({ threads: SAMPLE_THREADS, stepMs: 10 });
      const seen: unknown[] = [];
      const stop = bridge.onRunEvent((p) => seen.push(p));
      const id = SAMPLE_THREADS[0]?.id ?? '';
      await bridge.invoke('thread.send', { threadId: id, text: 'مرحبا' });
      await vi.advanceTimersByTimeAsync(100);
      stop();
      const events = seen.map((p) => (p as { event: { type: string; seq: number } }).event);
      expect(events.map((e) => [e.type, e.seq])).toEqual([
        ['text_delta', 0],
        ['text_delta', 1],
        ['usage', 2],
        ['result', 3],
      ]);
      const got = (await bridge.invoke('thread.get', { threadId: id })) as {
        data: { messages: { role: string; text: string }[] };
      };
      expect(got.data.messages.map((m) => [m.role, m.text])).toEqual([
        ['user', 'مرحبا'],
        ['assistant', 'أهلًا! أنا محرك تجريبي، وهذا ردّ قصير.'],
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('can be told to fail a channel', async () => {
    const bridge = createMockBridge({ fail: { 'thread.list': 'INTERNAL' } });
    await expect(bridge.invoke('thread.list', {})).resolves.toMatchObject({ ok: false, error: { code: 'INTERNAL' } });
  });
});
