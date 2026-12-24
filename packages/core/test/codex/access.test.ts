/**
 * What a turn may touch, on Codex: a plan turn and a side question start a thread in the read-only
 * sandbox, and a thread started for one kind of turn is never used for another.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { MemoryCodexState } from '../../src/engines/codex/codex-state.js';
import { collect } from '../contract/engine-contract.js';
import { closeFakeCodex, fakeCodex, type FakeCodex } from './harness.js';

afterEach(closeFakeCodex);

const params = (fake: FakeCodex, method: string): Record<string, unknown>[] =>
  fake.received().flatMap((r) => (r.msg.method === method ? [r.msg.params as Record<string, unknown>] : []));

describe('CodexEngine access', () => {
  it('starts a plan turn in the read-only sandbox', async () => {
    const fake = fakeCodex();
    await collect(fake.engine, 'plain', { threadId: 't', access: 'read' });
    expect(params(fake, 'thread/start')).toMatchObject([{ sandbox: 'read-only', approvalPolicy: 'on-request', ephemeral: false }]);
  });

  it('never uses the thread of a "do" turn for a plan turn, or the other way round', async () => {
    const fake = fakeCodex();
    await collect(fake.engine, 'plain', { threadId: 't' });
    await collect(fake.engine, 'plain', { threadId: 't', access: 'read' });
    await collect(fake.engine, 'plain', { threadId: 't', access: 'read' });
    await collect(fake.engine, 'plain', { threadId: 't' });
    expect(params(fake, 'thread/start').map((p) => p['sandbox'])).toEqual(['workspace-write', 'read-only', 'workspace-write']);
  });

  it('does not resume a plan thread for doing after a restart', async () => {
    const state = new MemoryCodexState();
    const first = fakeCodex({ state });
    await collect(first.engine, 'plain', { threadId: 't', access: 'read' });
    await first.engine.closeAll();
    const second = fakeCodex({ state });
    await collect(second.engine, 'plain', { threadId: 't' });
    expect(params(second, 'thread/resume')).toEqual([]);
    expect(params(second, 'thread/start').map((p) => p['sandbox'])).toEqual(['workspace-write']);
  });

  it('keeps nothing of a side question, in Codex or in Majarra', async () => {
    const state = new MemoryCodexState();
    const fake = fakeCodex({ state });
    await collect(fake.engine, 'plain', { threadId: 'side', access: 'none' });
    expect(params(fake, 'thread/start')).toMatchObject([{ sandbox: 'read-only', ephemeral: true }]);
    expect(state.getThread('side')).toBeUndefined();
  });
});
