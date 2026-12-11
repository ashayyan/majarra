import type { EngineEvent } from '@majarra/shared';
import { describe, expect, it, vi } from 'vitest';
import { EngineRouter } from '../../src/engines/engine-router.js';
import { FakeEngine } from '../../src/engines/fake-engine.js';
import type { EngineAdapter, EngineInputError } from '../../src/engines/types.js';

async function drain(stream: AsyncIterable<EngineEvent>): Promise<EngineEvent[]> {
  const out: EngineEvent[] = [];
  for await (const e of stream) out.push(e);
  return out;
}

const named = (id: string): FakeEngine => Object.assign(new FakeEngine(), { id }) as FakeEngine;

describe('EngineRouter', () => {
  it('runs a turn on the engine the request names, else on the default', async () => {
    const claude = named('claude');
    const copilot = named('copilot');
    const startA = vi.spyOn(claude, 'start');
    const startB = vi.spyOn(copilot, 'start');
    const router = new EngineRouter({ defaultEngine: 'claude', engines: { claude, copilot: () => copilot } });

    await drain(router.start({ runId: 'r1', threadId: 't1', prompt: 'plain', engine: 'copilot' }, new AbortController().signal));
    await drain(router.start({ runId: 'r2', threadId: 't1', prompt: 'plain' }, new AbortController().signal));

    expect(startB).toHaveBeenCalledTimes(1);
    expect(startA).toHaveBeenCalledTimes(1);
    expect(router.id).toBe('claude');
  });

  it('builds a lazy engine once, on first use, and never one that is not used', async () => {
    const make = vi.fn(() => named('copilot'));
    const unused = vi.fn(() => named('codex'));
    const router = new EngineRouter({ defaultEngine: 'claude', engines: { claude: named('claude'), copilot: make, codex: unused } });
    expect(make).not.toHaveBeenCalled();
    await drain(router.start({ runId: 'r1', threadId: 't', prompt: 'plain', engine: 'copilot' }, new AbortController().signal));
    await drain(router.start({ runId: 'r2', threadId: 't', prompt: 'plain', engine: 'copilot' }, new AbortController().signal));
    expect(make).toHaveBeenCalledTimes(1);
    expect(unused).not.toHaveBeenCalled();
  });

  it('ends a turn on an unknown engine with one error event and starts nothing', async () => {
    const router = new EngineRouter({ defaultEngine: 'claude', engines: { claude: named('claude') } });
    const events = await drain(router.start({ runId: 'r1', threadId: 't', prompt: 'plain', engine: 'grok' }, new AbortController().signal));
    expect(events).toEqual([
      { runId: 'r1', seq: 0, type: 'error', code: 'UNKNOWN', message: 'Engine grok is not available', retryable: false },
    ]);
  });

  it('ends the turn with an error when the engine cannot be built', async () => {
    const router = new EngineRouter({
      defaultEngine: 'claude',
      engines: {
        claude: named('claude'),
        copilot: () => {
          throw new Error('no copilot');
        },
      },
    });
    const events = await drain(router.start({ runId: 'r1', threadId: 't', prompt: 'plain', engine: 'copilot' }, new AbortController().signal));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: 'error', code: 'ENGINE_CRASHED', retryable: false });
  });

  it('sends input to the engine that started the run', async () => {
    const claude = named('claude');
    const copilot = named('copilot');
    const sendA = vi.spyOn(claude, 'send');
    const sendB = vi.spyOn(copilot, 'send');
    const router = new EngineRouter({ defaultEngine: 'claude', engines: { claude, copilot } });
    const it1 = router.start({ runId: 'r1', threadId: 't', prompt: 'approval', engine: 'copilot' }, new AbortController().signal)[Symbol.asyncIterator]();
    let next = await it1.next();
    while (!next.done && next.value.type !== 'approval_request') next = await it1.next();
    expect(next.done).toBe(false);
    const approval = next.value as Extract<EngineEvent, { type: 'approval_request' }>;
    await router.send('r1', { type: 'approval_decision', approvalId: approval.approvalId, decision: 'deny' });
    while (!(await it1.next()).done);
    expect(sendB).toHaveBeenCalledTimes(1);
    expect(sendA).not.toHaveBeenCalled();
  });

  it('rejects input for a run it does not know', async () => {
    const router = new EngineRouter({ defaultEngine: 'claude', engines: { claude: named('claude') } });
    await expect(router.send('nope', { type: 'approval_decision', approvalId: 'a', decision: 'deny' })).rejects.toMatchObject({
      code: 'UNKNOWN_RUN',
    } satisfies Partial<EngineInputError>);
  });

  it('pre-warms on the named engine and says false for one that cannot pre-warm', async () => {
    const warm: EngineAdapter = Object.assign(named('claude'), { prewarm: vi.fn(async () => true) });
    const cold = named('copilot');
    const router = new EngineRouter({ defaultEngine: 'claude', engines: { claude: warm, copilot: cold } });
    expect(await router.prewarm({ threadId: 't' })).toBe(true);
    expect(await router.prewarm({ threadId: 't', engine: 'copilot' })).toBe(false);
    expect(await router.prewarm({ threadId: 't', engine: 'grok' })).toBe(false);
  });

  it('closes every engine it built, and builds none just to close it', async () => {
    const closeA = vi.fn(async () => undefined);
    const make = vi.fn(() => named('copilot'));
    const claude = Object.assign(named('claude'), { closeAll: closeA });
    const router = new EngineRouter({ defaultEngine: 'claude', engines: { claude, copilot: make } });
    await router.closeAll();
    expect(closeA).toHaveBeenCalledTimes(1);
    expect(make).not.toHaveBeenCalled();
  });

  it('detects the default engine, and any engine by id', async () => {
    const router = new EngineRouter({ defaultEngine: 'claude', engines: { claude: named('claude'), copilot: () => named('copilot') } });
    expect((await router.detect()).state).toBe('ready');
    expect((await router.detectEngine('copilot'))?.state).toBe('ready');
    expect(await router.detectEngine('grok')).toBeUndefined();
    expect(router.engineIds()).toEqual(['claude', 'copilot']);
  });

  it('refuses a default engine it does not have', () => {
    expect(() => new EngineRouter({ defaultEngine: 'claude', engines: {} })).toThrow(/claude/);
  });
});
