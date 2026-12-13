/** P7-B1: the mock bridge's message queue, used by the composer's queue until E2E runs main. */
import { describe, expect, it } from 'vitest';
import { QUEUE_MAX_PER_THREAD } from '../src/bridge';
import { createMockBridge } from '../src/mockBridge';

const thread = { id: 't1', title: 'Chat', updatedAt: '2026-12-12T00:00:00.000Z' } as never;

describe('mock thread.queue.* (P7-B1)', () => {
  it('with replies held, messages wait in order; remove and sendNext take them out', async () => {
    const mock = createMockBridge({ threads: [thread], reply: 'manual' });
    const a = await mock.invoke('thread.queue.add', { threadId: 't1', text: 'first' });
    expect(a).toMatchObject({ ok: true, data: { runId: null, problem: null } });
    await mock.invoke('thread.queue.add', { threadId: 't1', text: 'second' });
    const list = await mock.invoke('thread.queue.list', { threadId: 't1' });
    const queued = (list as { data: { queued: { id: string; text: string }[] } }).data.queued;
    expect(queued.map((q) => q.text)).toEqual(['first', 'second']);
    expect(await mock.invoke('thread.queue.remove', { threadId: 't1', id: queued[1]?.id ?? '' })).toMatchObject({ ok: true, data: { removed: true } });
    const next = await mock.invoke('thread.queue.sendNext', { threadId: 't1' });
    expect(next).toMatchObject({ ok: true, data: { queued: [] } });
    expect((next as { data: { runId: string | null } }).data.runId).toBeTruthy();
    expect(await mock.invoke('thread.queue.sendNext', { threadId: 't1' })).toEqual({ ok: true, data: { queued: [], runId: null } });
  });

  it('says full at the limit, and refuses an unknown thread, empty words and extra keys', async () => {
    const mock = createMockBridge({ threads: [thread], reply: 'manual' });
    for (let i = 0; i < QUEUE_MAX_PER_THREAD; i++) await mock.invoke('thread.queue.add', { threadId: 't1', text: `m${i}` });
    expect(await mock.invoke('thread.queue.add', { threadId: 't1', text: 'more' })).toMatchObject({ ok: true, data: { problem: 'full' } });
    expect(await mock.invoke('thread.queue.add', { threadId: 'nope', text: 'x' })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(await mock.invoke('thread.queue.add', { threadId: 't1', text: '  ' })).toMatchObject({ ok: false });
    expect(await mock.invoke('thread.queue.list', { threadId: 't1', extra: 1 } as never)).toMatchObject({ ok: false });
  });

  it('with replies playing, a message goes out at once', async () => {
    const mock = createMockBridge({ threads: [thread] });
    const sent = await mock.invoke('thread.queue.add', { threadId: 't1', text: 'now' });
    expect(sent).toMatchObject({ ok: true, data: { queued: [], problem: null } });
    expect((sent as { data: { runId: string | null } }).data.runId).toBeTruthy();
  });

  it('thread.queue.steer: steered while a reply is held, queued for an engine that cannot, nothing while an approval waits', async () => {
    const held = createMockBridge({ threads: [thread], reply: 'manual' });
    const r = await held.invoke('thread.queue.steer', { threadId: 't1', text: 'note' });
    expect(r).toMatchObject({ ok: true, data: { outcome: 'steered', reason: null, queued: [] } });
    const got = await held.invoke('thread.get', { threadId: 't1' });
    expect((got as { data: { messages: { steering?: boolean }[] } }).data.messages.at(-1)?.steering).toBe(true);
    const engine = createMockBridge({ threads: [thread], reply: 'manual', steer: 'engine' });
    expect(await engine.invoke('thread.queue.steer', { threadId: 't1', text: 'later' })).toMatchObject({
      ok: true,
      data: { outcome: 'queued', reason: 'engine', note: null },
    });
    const waiting = createMockBridge({ threads: [thread], reply: 'manual', steer: 'approval_pending' });
    expect(await waiting.invoke('thread.queue.steer', { threadId: 't1', text: 'yes' })).toMatchObject({ ok: true, data: { outcome: 'approval_pending' } });
    expect(await held.invoke('thread.queue.steer', { threadId: 'nope', text: 'x' })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(await held.invoke('thread.queue.steer', { threadId: 't1', text: ' ' })).toMatchObject({ ok: false });
    const idle = createMockBridge({ threads: [thread] });
    expect(await idle.invoke('thread.queue.steer', { threadId: 't1', text: 'now' })).toMatchObject({ ok: true, data: { outcome: 'sent' } });
  });
});
