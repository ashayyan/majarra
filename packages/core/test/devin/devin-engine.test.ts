/**
 * Devin as a bot engine (owner, 2026-12-17): a turn is a Devin session driven through Devin's API
 * v3 with the person's own token. Replayed against devin-recorded.ts, written from the documented
 * response shapes; no real token or network.
 */
import { describe, expect, it } from 'vitest';
import type { EngineEvent } from '@majarra/shared';
import * as core from '../../src/index.js';
import { DevinEngine, devinSessionUrl, isDevinKey } from '../../src/engines/devin/devin-engine.js';
import { collect, expectWellFormed } from '../contract/engine-contract.js';
import { fakeDevin, KEY, ORG, SESSION, SESSION_URL, type FakeDevinOptions } from './devin-recorded.js';

const immediate = (_ms: number, signal: AbortSignal): Promise<void> => (signal.aborted ? Promise.resolve() : new Promise((r) => setImmediate(r)));

function make(options: FakeDevinOptions, extra: Partial<ConstructorParameters<typeof DevinEngine>[0]> = {}) {
  const devin = fakeDevin(options);
  const engine = new DevinEngine({ apiKey: async () => KEY, fetch: devin.fetch, sleep: immediate, ...extra });
  return { engine, devin };
}

const texts = (events: readonly EngineEvent[]): string =>
  events.map((e) => (e.type === 'text_delta' ? e.text : '')).join('');

const WORKED_THEN_WAITS: FakeDevinOptions['states'] = [
  { status: 'claimed' },
  { status: 'running', status_detail: 'working', acus_consumed: 0.5, say: ['On it. Cloning the repo.'] },
  { status: 'running', status_detail: 'working', acus_consumed: 1.25, say: ['Opened a pull request: fixes the build.'] },
  { status: 'running', status_detail: 'waiting_for_user', acus_consumed: 1.5 },
];

describe('DevinEngine', () => {
  it('starts a session with the prompt, shows its link, streams Devin’s messages and ends when Devin waits', async () => {
    const { engine, devin } = make({ states: WORKED_THEN_WAITS });
    const events = await collect(engine, 'Fix the failing build', { instructions: 'You are the release bot.', threadId: 't1' });
    expectWellFormed(events);
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
    expect(texts(events)).toBe(`${SESSION_URL}\n\nOn it. Cloning the repo.\n\nOpened a pull request: fixes the build.`);
    // Cost: the turn's ACUs, never dollars or tokens.
    const usage = events.find((e) => e.type === 'usage');
    expect(usage).toMatchObject({ inputTokens: 0, outputTokens: 0, planUnits: { unit: 'acu', amount: 1.5 } });
    expect(usage && 'costUsd' in usage).toBe(false);
    // The person's own prompt is never shown back as Devin's.
    expect(texts(events)).not.toContain('Fix the failing build');
    const create = devin.requests.find((r) => r.method === 'POST' && r.path === `/v3/organizations/${ORG}/sessions`);
    const prompt = (create?.body as { prompt: string }).prompt;
    expect(prompt.startsWith('You are the release bot.\n\n')).toBe(true);
    expect(prompt).toContain('Fix the failing build');
    // The token goes only to api.devin.ai, never through a redirect.
    for (const r of devin.requests) {
      expect(r.url.startsWith('https://api.devin.ai/v3/')).toBe(true);
      expect(r.redirect).toBe('error');
      expect(r.headers['authorization']).toBe(`Bearer ${KEY}`);
    }
  });

  it('sends the next turn to the same session, without its link or old messages again', async () => {
    const { engine, devin } = make({
      states: [
        { status: 'running', status_detail: 'working', acus_consumed: 1, say: ['First answer.'] },
        { status: 'running', status_detail: 'waiting_for_user', acus_consumed: 1 },
        // The second turn: Devin still shows "waiting" until it picks the message up.
        { status: 'running', status_detail: 'waiting_for_user', acus_consumed: 1 },
        { status: 'running', status_detail: 'working', acus_consumed: 2, say: ['Second answer.'] },
        { status: 'running', status_detail: 'waiting_for_user', acus_consumed: 2.5 },
      ],
    });
    await collect(engine, 'One', { threadId: 't2' });
    const second = await collect(engine, 'Two', { threadId: 't2' });
    expectWellFormed(second);
    expect(texts(second)).toBe('Second answer.');
    expect(second.find((e) => e.type === 'usage')).toMatchObject({ planUnits: { unit: 'acu', amount: 1.5 } });
    expect(devin.requests.filter((r) => r.method === 'POST' && r.path.endsWith('/sessions'))).toHaveLength(1);
    expect(devin.requests.find((r) => r.method === 'POST' && r.path.endsWith(`/${SESSION}/messages`))?.body).toEqual({ message: 'Two' });
  });

  it('does not take a "waiting" from before Devin picked the turn up as its answer', async () => {
    const { engine } = make({
      states: [
        { status: 'running', status_detail: 'waiting_for_user' },
        { status: 'running', status_detail: 'waiting_for_user' },
        { status: 'running', status_detail: 'working', say: ['Done.'] },
        { status: 'running', status_detail: 'waiting_for_user' },
      ],
    });
    const events = await collect(engine, 'Go', { threadId: 't3' });
    expect(texts(events)).toContain('Done.');
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
  });

  it('Stop cancels within the deadline and ends the session in Devin', async () => {
    const { engine, devin } = make({ states: [{ status: 'running', status_detail: 'working' }] });
    let at = 0;
    const events = await collect(engine, 'A long job', {
      threadId: 't4',
      onEvent: (e, run) => {
        if (e.seq === 0) {
          at = performance.now();
          run.abort();
        }
      },
    });
    expect(performance.now() - at).toBeLessThan(core.CANCEL_DEADLINE_MS);
    expectWellFormed(events);
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'cancelled' });
    await new Promise((r) => setImmediate(r));
    expect(devin.requests.some((r) => r.method === 'DELETE' && r.path === `/v3/organizations/${ORG}/sessions/${SESSION}`)).toBe(true);
    // The next turn starts a new session: a stopped one cannot be resumed.
    const again = fakeDevin({ states: WORKED_THEN_WAITS });
    const next = new DevinEngine({ apiKey: async () => KEY, fetch: again.fetch, sleep: immediate });
    await collect(next, 'Again', { threadId: 't4' });
    expect(again.requests.some((r) => r.method === 'POST' && r.path.endsWith('/sessions'))).toBe(true);
  });

  it('maps a used-up plan to a limit error and a failed session to a crash', async () => {
    const limit = await collect(make({ states: [{ status: 'suspended', status_detail: 'out_of_credits', acus_consumed: 3 }] }).engine, 'x');
    expectWellFormed(limit);
    expect(limit.at(-1)).toMatchObject({ type: 'error', code: 'RATE_LIMITED', retryable: false });
    expect(limit.at(-1)).toMatchObject({ message: expect.stringContaining('out of credits') });
    const crashed = await collect(make({ states: [{ status: 'error', status_detail: 'error' }] }).engine, 'x');
    expect(crashed.at(-1)).toMatchObject({ type: 'error', code: 'ENGINE_CRASHED' });
  });

  it('ends the turn as done when the session finishes or sleeps, and starts a new session after it exits', async () => {
    const { engine, devin } = make({ states: [{ status: 'running', status_detail: 'working', say: ['All done.'] }, { status: 'exit' }] });
    const events = await collect(engine, 'x', { threadId: 't5' });
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
    await collect(engine, 'y', { threadId: 't5' });
    expect(devin.requests.filter((r) => r.method === 'POST' && r.path.endsWith('/sessions'))).toHaveLength(2);
  });

  it('starts over when the session no longer takes messages', async () => {
    const { engine, devin } = make({ states: WORKED_THEN_WAITS, messageStatus: 410 });
    await collect(engine, 'One', { threadId: 't6' });
    const second = await collect(engine, 'Two', { threadId: 't6' });
    expect(second.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
    expect(devin.requests.filter((r) => r.method === 'POST' && r.path.endsWith('/sessions'))).toHaveLength(2);
  });

  it('a fresh turn or new instructions start a new session from the history', async () => {
    const { engine, devin } = make({ states: WORKED_THEN_WAITS });
    await collect(engine, 'One', { threadId: 't7' });
    await collect(engine, 'Two', { threadId: 't7', fresh: true, history: [{ role: 'user', text: 'One' }, { role: 'assistant', text: 'Earlier answer' }] });
    const creates = devin.requests.filter((r) => r.method === 'POST' && r.path.endsWith('/sessions'));
    expect(creates).toHaveLength(2);
    expect((creates[1]?.body as { prompt: string }).prompt).toContain('Earlier answer');
  });

  it('passes a note sent while Devin works on to the session', async () => {
    const { engine, devin } = make({ states: WORKED_THEN_WAITS });
    const runId = 'run-note';
    await collect(engine, 'Go', {
      runId,
      threadId: 't8',
      onEvent: async (e) => {
        if (e.seq === 0) {
          await engine.send(runId, { type: 'user_text', text: 'Use the staging branch' });
          await expect(engine.send(runId, { type: 'approval_decision', approvalId: 'a1', decision: 'approve' })).rejects.toMatchObject({ code: 'NOT_WAITING' });
        }
      },
    });
    expect(devin.requests.find((r) => r.method === 'POST' && r.path.endsWith('/messages'))?.body).toEqual({ message: 'Use the staging branch' });
  });

  it('shows the session link again when Devin waits for an approval in its own app', async () => {
    const { engine } = make({
      states: [
        { status: 'running', status_detail: 'working', say: ['I need your OK to push.'] },
        { status: 'running', status_detail: 'waiting_for_approval' },
      ],
      url: 'https://evil.example/phish',
    });
    const events = await collect(engine, 'Push it');
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
    // A link that is not Devin's own page is never shown.
    expect(texts(events)).toBe('I need your OK to push.');
  });

  it('asks for a token when none is saved or Devin refuses it, and names no organization problem as one', async () => {
    const none = new DevinEngine({ apiKey: async () => null, fetch: fakeDevin({ states: [] }).fetch, sleep: immediate });
    expect(await none.detect()).toEqual({ state: 'signed_out' });
    expect((await collect(none, 'x')).at(-1)).toMatchObject({ type: 'error', code: 'AUTH_REQUIRED' });
    expect(await none.check()).toBe('no_key');

    const refused = make({ states: [], self: { status: 401 } }).engine;
    expect((await collect(refused, 'x')).at(-1)).toMatchObject({ type: 'error', code: 'AUTH_REQUIRED', retryable: false });
    expect(await refused.check()).toBe('key_refused');

    const noOrg = make({ states: [], self: { principal_type: 'pat_user', org_id: null, devin_sessions_org_id: null, primary_billing_org_id: null } }).engine;
    expect((await collect(noOrg, 'x')).at(-1)).toMatchObject({ type: 'error', code: 'AUTH_REQUIRED' });
    expect(await noOrg.check()).toBe('no_org');

    const ok = make({ states: [] }).engine;
    expect(await ok.detect()).toEqual({ state: 'ready' });
    expect(await ok.check()).toBe('ready');

    const down = new DevinEngine({ apiKey: async () => KEY, fetch: () => Promise.reject(new TypeError('fetch failed')), sleep: immediate });
    expect(await down.check()).toBe('unreachable');
    expect((await collect(down, 'x')).at(-1)).toMatchObject({ type: 'error', code: 'NETWORK', retryable: true });
  });

  it('gives up after repeated network failures while polling, and refuses a second turn on a busy thread', async () => {
    const devin = fakeDevin({ states: WORKED_THEN_WAITS });
    let calls = 0;
    const flaky: typeof globalThis.fetch = (input, init) => {
      calls += 1;
      if (calls > 2) return Promise.reject(new TypeError('fetch failed'));
      return devin.fetch(input, init);
    };
    const engine = new DevinEngine({ apiKey: async () => KEY, fetch: flaky, sleep: immediate });
    const events = await collect(engine, 'x');
    expectWellFormed(events);
    expect(events.at(-1)).toMatchObject({ type: 'error', code: 'NETWORK' });

    const slow = make({ states: [{ status: 'running', status_detail: 'working' }] }).engine;
    const controller = new AbortController();
    const first = collect(slow, 'a', { threadId: 'busy', signal: controller });
    await new Promise((r) => setImmediate(r));
    await expect(collect(slow, 'b', { threadId: 'busy' })).rejects.toMatchObject({ code: 'BUSY' });
    controller.abort();
    await first;
  });

  it('ends a turn that runs past the limit, leaving the session working', async () => {
    let now = 0;
    const { engine } = make({ states: [{ status: 'running', status_detail: 'working' }] }, { now: () => (now += 60_000), maxTurnMs: 10 * 60_000 });
    const events = await collect(engine, 'x');
    expectWellFormed(events);
    expect(events.at(-1)).toMatchObject({ type: 'error', code: 'UNKNOWN', message: expect.stringContaining('still working') });
  });

  it('knows a Devin token and Devin’s own session pages', () => {
    expect(isDevinKey(KEY)).toBe(true);
    expect(isDevinKey('apk_user_0123456789abcdefghij')).toBe(false);
    expect(isDevinKey('cog_ short')).toBe(false);
    expect(devinSessionUrl(SESSION_URL)).toBe(SESSION_URL);
    expect(devinSessionUrl('http://app.devin.ai/sessions/x')).toBeNull();
    expect(devinSessionUrl('https://app.devin.ai.evil.example/x')).toBeNull();
    expect(devinSessionUrl('https://user:pw@app.devin.ai/x')).toBeNull();
    expect(devinSessionUrl(7)).toBeNull();
  });

  it('is exported from the package', () => {
    expect(core.DevinEngine).toBe(DevinEngine);
    expect(core.isDevinKey).toBe(isDevinKey);
  });
});
