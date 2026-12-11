import { afterEach, describe, expect, it } from 'vitest';
import type { EngineEvent } from '@majarra/shared';
import { collect, expectWellFormed } from '../contract/engine-contract.js';
import { closeFakeCodex, fakeCodex, type FakeCodex } from './harness.js';

afterEach(closeFakeCodex);

const text = (events: readonly EngineEvent[]): string =>
  events.flatMap((e) => (e.type === 'text_delta' ? [e.text] : [])).join('');
const sent = (fake: FakeCodex, method: string) => fake.received().filter((r) => r.msg.method === method);
const last = (events: readonly EngineEvent[]) => events.at(-1);

/** A thread that already ran one plain turn, so Codex holds this run's overrides. */
async function warm(fake: FakeCodex, threadId: string): Promise<void> {
  await collect(fake.engine, 'plain', { threadId });
}

async function waitFor(check: () => boolean, ms = 3_000): Promise<void> {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) throw new Error('condition not met in time');
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe('CodexEngine: thread goals (P11-B1)', () => {
  it('works a goal across the turns Codex starts itself, as one run, until Codex calls it complete', async () => {
    const fake = fakeCodex();
    await warm(fake, 't');
    const events = await collect(fake.engine, 'goal_done', { threadId: 't', goal: true });
    expectWellFormed(events);
    expect(text(events)).toBe('Step one.\n\nStep two.');
    expect(last(events)).toMatchObject({ type: 'result', status: 'completed' });
    // The goal replaced any earlier one, with the person as its origin, and no turn/start was sent.
    expect(sent(fake, 'thread/goal/clear')).toHaveLength(1);
    expect(sent(fake, 'thread/goal/set')[0]?.msg.params).toMatchObject({ objective: 'goal_done', status: 'active', origin: 'user' });
    expect(sent(fake, 'turn/start')).toHaveLength(1);
    // Usage covers both of Codex's turns (100 input tokens each in the fake).
    const usage = events.find((e) => e.type === 'usage');
    expect(usage).toMatchObject({ type: 'usage', inputTokens: 180 });
  });

  it('ends when the goal turns complete after its last turn has ended', async () => {
    const fake = fakeCodex();
    await warm(fake, 't');
    const events = await collect(fake.engine, 'goal_late', { threadId: 't', goal: true });
    expect(text(events)).toBe('All done.');
    expect(last(events)).toMatchObject({ type: 'result', status: 'completed' });
  });

  it('ends a blocked goal as a finished run whose text says why, for the job to check', async () => {
    const fake = fakeCodex();
    await warm(fake, 't');
    const events = await collect(fake.engine, 'goal_blocked', { threadId: 't', goal: true });
    expect(text(events)).toBe('I need a key.');
    expect(last(events)).toMatchObject({ type: 'result', status: 'completed' });
  });

  it('reports a goal stopped by Codex usage limits as RATE_LIMITED', async () => {
    const fake = fakeCodex();
    await warm(fake, 't');
    const events = await collect(fake.engine, 'goal_usage', { threadId: 't', goal: true });
    expect(last(events)).toMatchObject({ type: 'error', code: 'RATE_LIMITED', retryable: true });
  });

  it('ends and pauses the goal when Codex starts no next turn in time', async () => {
    const fake = fakeCodex({ goalIdleMs: 150 });
    await warm(fake, 't');
    const events = await collect(fake.engine, 'goal_idle', { threadId: 't', goal: true });
    expect(text(events)).toBe('Thinking.');
    expect(last(events)).toMatchObject({ type: 'result', status: 'completed' });
    await waitFor(() => sent(fake, 'thread/goal/set').some((r) => (r.msg.params as { status?: string }).status === 'paused'));
  });

  it('pauses the goal after the turn cap so Codex cannot go on alone', async () => {
    const fake = fakeCodex({ goalMaxTurns: 3 });
    await warm(fake, 't');
    const events = await collect(fake.engine, 'goal_forever', { threadId: 't', goal: true });
    expect(text(events)).toBe('Turn 0.\n\nTurn 1.\n\nTurn 2.');
    expect(last(events)).toMatchObject({ type: 'result', status: 'completed' });
    const isPause = (r: ReturnType<FakeCodex['received']>[number]): boolean => (r.msg.params as { status?: string }).status === 'paused';
    await waitFor(() => sent(fake, 'thread/goal/set').some(isPause));
    const paused = sent(fake, 'thread/goal/set').filter(isPause);
    expect(paused[0]?.msg.params).toMatchObject({ status: 'paused', origin: 'user' });
    expect(paused[0]?.msg.params).not.toHaveProperty('objective');
  });

  it('cancel pauses the goal and interrupts the running turn', async () => {
    const fake = fakeCodex();
    await warm(fake, 't');
    const events = await collect(fake.engine, 'goal_slow', {
      threadId: 't',
      goal: true,
      onEvent: (e, run) => {
        if (e.type === 'text_delta') run.abort();
      },
    });
    expect(last(events)).toMatchObject({ type: 'result', status: 'cancelled' });
    await waitFor(() => sent(fake, 'thread/goal/set').some((r) => (r.msg.params as { status?: string }).status === 'paused'));
    expect(sent(fake, 'turn/interrupt')).toHaveLength(1);
    // The thread is usable again.
    const next = await collect(fake.engine, 'plain', { threadId: 't' });
    expect(last(next)).toMatchObject({ type: 'result', status: 'completed' });
  });

  it('a failed turn ends the goal run with the turn error and pauses the goal', async () => {
    const fake = fakeCodex();
    await warm(fake, 't');
    const events = await collect(fake.engine, 'goal_fail', { threadId: 't', goal: true });
    expect(last(events)).toMatchObject({ type: 'error', code: 'UNKNOWN' });
    await waitFor(() => sent(fake, 'thread/goal/set').some((r) => (r.msg.params as { status?: string }).status === 'paused'));
  });

  it('asks for approvals in a later goal turn inside the same run', async () => {
    const fake = fakeCodex();
    await warm(fake, 't');
    const events = await collect(fake.engine, 'goal_approval', {
      threadId: 't',
      goal: true,
      onEvent: async (e) => {
        if (e.type === 'approval_request') await fake.engine.send(e.runId, { type: 'approval_decision', approvalId: e.approvalId, decision: 'approve' });
      },
    });
    expect(events.some((e) => e.type === 'approval_request')).toBe(true);
    expect(last(events)).toMatchObject({ type: 'result', status: 'completed' });
  });

  it('runs one plain turn when the thread is new: Codex has not seen this run’s overrides', async () => {
    const fake = fakeCodex();
    const events = await collect(fake.engine, 'plain', { threadId: 'fresh', goal: true });
    expect(text(events)).toBe('Hello from Codex');
    expect(sent(fake, 'thread/goal/set')).toHaveLength(0);
  });

  it('runs one plain turn when the approval policy or model differ from the last turn', async () => {
    const fake = fakeCodex();
    await warm(fake, 't');
    await collect(fake.engine, 'plain', { threadId: 't', goal: true, askEveryTool: true });
    await collect(fake.engine, 'plain', { threadId: 't', goal: true, model: 'gpt-other' });
    expect(sent(fake, 'thread/goal/set')).toHaveLength(0);
    expect(sent(fake, 'turn/start')).toHaveLength(3);
  });

  it('falls back to a plain turn when the app-server refuses goals, and stops asking', async () => {
    const fake = fakeCodex({ fakeEnv: { FAKE_CODEX_NO_GOALS: '1' } });
    await warm(fake, 't');
    const first = await collect(fake.engine, 'plain', { threadId: 't', goal: true });
    expect(text(first)).toBe('Hello from Codex');
    await collect(fake.engine, 'plain', { threadId: 't', goal: true });
    expect(sent(fake, 'thread/goal/clear')).toHaveLength(1);
    expect(fake.logs.some((l) => l.kind === 'goal_refused')).toBe(true);
  });

  it('runs one plain turn for an objective Codex would refuse as too long', async () => {
    const fake = fakeCodex();
    await warm(fake, 't');
    const long = `${'x'.repeat(4_001)}\n\nplain`;
    const events = await collect(fake.engine, long, { threadId: 't', goal: true });
    expect(text(events)).toBe('Hello from Codex');
    expect(sent(fake, 'thread/goal/set')).toHaveLength(0);
  });
});
