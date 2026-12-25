/**
 * P3-B7: a bot's backups. When its engine fails before showing any of an answer (no sign-in or
 * key, rate limited, unreachable, crashed), the next backup takes the turn, with the same thread
 * history; once an answer has started, a failure stays the turn's own.
 */
import type { EngineDetectResult, EngineErrorCode, EngineEvent } from '@majarra/shared';
import { describe, expect, it, vi } from 'vitest';
import { EngineRouter } from '../../src/engines/engine-router.js';
import type { EngineAdapter, EngineRunRequest } from '../../src/engines/types.js';

type Script = (runId: string) => Omit<EngineEvent, 'runId' | 'seq'>[];

/** An engine that plays a fixed list of events and records every request it got. */
function scripted(id: string, script: Script): EngineAdapter & { requests: EngineRunRequest[] } {
  const requests: EngineRunRequest[] = [];
  return {
    id,
    requests,
    detect: async (): Promise<EngineDetectResult> => ({ installed: true }) as unknown as EngineDetectResult,
    async *start(request: EngineRunRequest) {
      requests.push(request);
      let seq = 0;
      for (const e of script(request.runId)) yield { ...e, runId: request.runId, seq: seq++ } as EngineEvent;
    },
    send: async () => undefined,
  };
}

const failing = (code: EngineErrorCode): Script => () => [{ type: 'error', code, message: `${code} here`, retryable: true }];
const answering: Script = () => [
  { type: 'text_delta', text: 'hi' },
  { type: 'result', status: 'completed' },
];

async function drain(stream: AsyncIterable<EngineEvent>): Promise<EngineEvent[]> {
  const out: EngineEvent[] = [];
  for await (const e of stream) out.push(e);
  return out;
}

const base = { runId: 'r1', threadId: 't1', prompt: 'hello', history: [{ role: 'user', text: 'earlier' }] } as unknown as EngineRunRequest;

describe('P3-B7 engine fallbacks', () => {
  it.each(['AUTH_REQUIRED', 'RATE_LIMITED', 'NETWORK', 'ENGINE_CRASHED'] as const)(
    'hands the turn to the next backup when the engine fails with %s before answering',
    async (code) => {
      const claude = scripted('claude', failing(code));
      const openai = scripted('openai', answering);
      const onFallback = vi.fn();
      const onEngineSwitch = vi.fn();
      const router = new EngineRouter({ defaultEngine: 'claude', engines: { claude, openai }, onFallback });
      const events = await drain(
        router.start({ ...base, model: 'opus', fallbacks: [{ engine: 'openai', model: 'gpt-5-mini' }], onEngineSwitch }, new AbortController().signal),
      );
      expect(events.map((e) => [e.seq, e.type])).toEqual([
        [0, 'text_delta'],
        [1, 'result'],
      ]);
      expect(onEngineSwitch).toHaveBeenCalledWith('openai', 'gpt-5-mini', code);
      expect(onFallback).toHaveBeenCalledWith({ from: 'claude', to: 'openai', code });
      // The backup gets the same thread and history, its own model, and no backups of its own.
      const sent = openai.requests[0];
      expect(sent).toMatchObject({ threadId: 't1', prompt: 'hello', history: base.history, engine: 'openai', model: 'gpt-5-mini' });
      expect(sent?.fallbacks).toBeUndefined();
      expect(sent?.onEngineSwitch).toBeUndefined();
    },
  );

  it('runs a backup on its default model when it names none', async () => {
    const openai = scripted('openai', answering);
    const router = new EngineRouter({ defaultEngine: 'claude', engines: { claude: scripted('claude', failing('NETWORK')), openai } });
    await drain(router.start({ ...base, model: 'opus', fallbacks: [{ engine: 'openai' }] }, new AbortController().signal));
    expect(openai.requests[0]?.model).toBeUndefined();
  });

  it('never falls back once the engine has started answering', async () => {
    const claude = scripted('claude', () => [
      { type: 'text_delta', text: 'half' },
      { type: 'error', code: 'NETWORK', message: 'gone', retryable: true },
    ]);
    const openai = scripted('openai', answering);
    const router = new EngineRouter({ defaultEngine: 'claude', engines: { claude, openai } });
    const events = await drain(router.start({ ...base, fallbacks: [{ engine: 'openai' }] }, new AbortController().signal));
    expect(events.map((e) => e.type)).toEqual(['text_delta', 'error']);
    expect(openai.requests).toHaveLength(0);
  });

  it('keeps a failure a backup would repeat, like a cut-off or invalid reply, as the turn\'s own', async () => {
    for (const code of ['UNKNOWN', 'INVALID_OUTPUT'] as const) {
      const openai = scripted('openai', answering);
      const router = new EngineRouter({ defaultEngine: 'claude', engines: { claude: scripted('claude', failing(code)), openai } });
      const events = await drain(router.start({ ...base, fallbacks: [{ engine: 'openai' }] }, new AbortController().signal));
      expect(events).toEqual([expect.objectContaining({ type: 'error', code })]);
      expect(openai.requests).toHaveLength(0);
    }
  });

  it('tries each backup in order, numbers events after what was already passed on, and shows the last failure', async () => {
    const claude = scripted('claude', () => [
      { type: 'usage', inputTokens: 5, outputTokens: 0 },
      { type: 'error', code: 'RATE_LIMITED', message: 'slow down', retryable: true },
    ]);
    const openai = scripted('openai', failing('AUTH_REQUIRED'));
    const ollama = scripted('ollama', failing('NETWORK'));
    const switches: string[] = [];
    const router = new EngineRouter({ defaultEngine: 'claude', engines: { claude, openai, ollama } });
    const events = await drain(
      router.start(
        { ...base, fallbacks: [{ engine: 'openai' }, { engine: 'ollama', model: 'qwen3:8b' }], onEngineSwitch: (e) => switches.push(e) },
        new AbortController().signal,
      ),
    );
    expect(switches).toEqual(['openai', 'ollama']);
    expect(events.map((e) => [e.seq, e.type, e.type === 'error' ? e.code : ''])).toEqual([
      [0, 'usage', ''],
      [1, 'error', 'NETWORK'],
    ]);
  });

  it('skips a backup that is not available here, and never switches after a cancel', async () => {
    const openai = scripted('openai', answering);
    const router = new EngineRouter({ defaultEngine: 'claude', engines: { claude: scripted('claude', failing('NETWORK')), openai } });
    const events = await drain(router.start({ ...base, engine: 'grok', fallbacks: [{ engine: 'openai' }] }, new AbortController().signal));
    expect(events.map((e) => e.type)).toEqual(['text_delta', 'result']);

    const stopped = new AbortController();
    stopped.abort();
    const openai2 = scripted('openai', answering);
    const router2 = new EngineRouter({ defaultEngine: 'claude', engines: { claude: scripted('claude', failing('NETWORK')), openai: openai2 } });
    const after = await drain(router2.start({ ...base, fallbacks: [{ engine: 'openai' }] }, stopped.signal));
    expect(after.map((e) => e.type)).toEqual(['error']);
    expect(openai2.requests).toHaveLength(0);
  });

  it('sends input to the backup that took the turn over', async () => {
    const openai = scripted('openai', answering);
    const send = vi.spyOn(openai, 'send');
    const router = new EngineRouter({ defaultEngine: 'claude', engines: { claude: scripted('claude', failing('NETWORK')), openai } });
    const it1 = router.start({ ...base, fallbacks: [{ engine: 'openai' }] }, new AbortController().signal)[Symbol.asyncIterator]();
    await it1.next();
    await router.send('r1', { type: 'user_text', text: 'more' } as never);
    expect(send).toHaveBeenCalledTimes(1);
    while (!(await it1.next()).done);
  });

  it('drops a backup that cannot be held to reading, and ends in the error instead', async () => {
    const claude = scripted('claude', failing('AUTH_REQUIRED'));
    const copilot = scripted('copilot', answering);
    const onEngineSwitch = vi.fn();
    const router = new EngineRouter({ defaultEngine: 'claude', engines: { claude, copilot } });
    const events = await drain(
      router.start({ ...base, access: 'read', fallbacks: [{ engine: 'copilot' }], onEngineSwitch }, new AbortController().signal),
    );
    expect(events).toMatchObject([{ seq: 0, type: 'error', code: 'AUTH_REQUIRED' }]);
    expect(copilot.requests).toHaveLength(0);
    expect(onEngineSwitch).not.toHaveBeenCalled();
  });

  it('passes a plan turn on to the backup that can be held to reading', async () => {
    const claude = scripted('claude', failing('RATE_LIMITED'));
    const copilot = scripted('copilot', answering);
    const openai = scripted('openai', answering);
    const router = new EngineRouter({ defaultEngine: 'claude', engines: { claude, copilot, openai } });
    await drain(router.start({ ...base, access: 'read', fallbacks: [{ engine: 'copilot' }, { engine: 'openai' }] }, new AbortController().signal));
    expect(copilot.requests).toHaveLength(0);
    expect(openai.requests).toMatchObject([{ access: 'read' }]);
  });

  it('starts nothing when the turn itself is on an engine that cannot be held', async () => {
    const claude = scripted('claude', answering);
    const devin = scripted('devin', answering);
    const router = new EngineRouter({ defaultEngine: 'claude', engines: { claude, devin } });
    const events = await drain(
      router.start({ ...base, engine: 'devin', access: 'read', fallbacks: [{ engine: 'claude' }] }, new AbortController().signal),
    );
    expect(events).toMatchObject([{ seq: 0, type: 'error', code: 'UNKNOWN', retryable: false }]);
    expect(devin.requests).toHaveLength(0);
    expect(claude.requests).toHaveLength(0);
  });
});
