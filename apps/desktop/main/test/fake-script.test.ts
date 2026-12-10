import { describe, expect, it } from 'vitest';
import type { EngineEvent } from '@majarra/shared';
import { APPROVAL_TIMEOUT_MS, type FakeEngine } from '@majarra/core';
import {
  APPROVAL_TIMEOUT_ENV,
  FAKE_SCRIPT_ENV,
  createE2eEngine,
  e2eOrchestratorOptions,
  isFakeScriptName,
} from '../src/fake-script.js';
import type { LogEntry } from '../src/log.js';

async function play(engine: FakeEngine, prompt: string): Promise<EngineEvent[]> {
  const events: EngineEvent[] = [];
  const signal = new AbortController().signal;
  for await (const event of engine.start({ runId: 'run-1', prompt }, signal)) {
    events.push(event);
  }
  return events;
}

const text = (events: EngineEvent[]): string =>
  events.map((e) => (e.type === 'text_delta' ? e.text : '')).join('');

describe('createE2eEngine (P1-Q2)', () => {
  it('names the variable the E2E harness sets', () => {
    expect(FAKE_SCRIPT_ENV).toBe('MAJARRA_FAKE_SCRIPT');
  });

  it('plays the selected script whatever the prompt says', async () => {
    const events = await play(createE2eEngine({ [FAKE_SCRIPT_ENV]: 'error' }), 'مرحبا، كيف الحال؟');
    expect(events.at(-1)).toMatchObject({ type: 'error', code: 'RATE_LIMITED' });
    expect(text(events)).toBe('لحظة…');
  });

  it('overrides a prompt that names another script', async () => {
    const events = await play(createE2eEngine({ [FAKE_SCRIPT_ENV]: 'tool_call' }), 'plain');
    expect(events.some((e) => e.type === 'tool_call')).toBe(true);
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
  });

  it('leaves prompt selection alone when the variable is unset or empty', async () => {
    for (const env of [{}, { [FAKE_SCRIPT_ENV]: '' }]) {
      const events = await play(createE2eEngine(env), 'error');
      expect(events.at(-1)).toMatchObject({ type: 'error', code: 'RATE_LIMITED' });
    }
  });

  it('logs and falls back to prompt selection for an unknown name', async () => {
    const logged: LogEntry[] = [];
    const engine = createE2eEngine({ [FAKE_SCRIPT_ENV]: 'nope' }, (e) => logged.push(e));
    expect(logged).toEqual([expect.objectContaining({ event: 'fake-script-unknown' })]);
    const events = await play(engine, 'plain');
    expect(text(events)).toBe('أهلًا! أنا محرك تجريبي، وهذا ردّ قصير.');
  });

  it('rejects inherited object keys as script names', () => {
    expect(isFakeScriptName('plain')).toBe(true);
    expect(isFakeScriptName('toString')).toBe(false);
    expect(isFakeScriptName('__proto__')).toBe(false);
  });
});

describe('e2eOrchestratorOptions (P1-Q1)', () => {
  it('names the variable the E2E harness sets', () => {
    expect(APPROVAL_TIMEOUT_ENV).toBe('MAJARRA_APPROVAL_TIMEOUT_MS');
  });

  it('passes a valid timeout through, bounds included', () => {
    for (const ms of [100, 1500, APPROVAL_TIMEOUT_MS]) {
      expect(e2eOrchestratorOptions({ [APPROVAL_TIMEOUT_ENV]: String(ms) })).toEqual({ approvalTimeoutMs: ms });
    }
  });

  it('keeps the default, silently, when unset or empty', () => {
    const logged: LogEntry[] = [];
    for (const env of [{}, { [APPROVAL_TIMEOUT_ENV]: '' }]) {
      expect(e2eOrchestratorOptions(env, (e) => logged.push(e))).toEqual({});
    }
    expect(logged).toEqual([]);
  });

  it('logs and keeps the default for a value that is not a sane whole number of ms', () => {
    const bad = ['abc', '-5', '1.5', '1e3', ' 1500', '0', '99', String(APPROVAL_TIMEOUT_MS + 1), '9999999999'];
    for (const raw of bad) {
      const logged: LogEntry[] = [];
      expect(e2eOrchestratorOptions({ [APPROVAL_TIMEOUT_ENV]: raw }, (e) => logged.push(e))).toEqual({});
      expect(logged).toEqual([{ event: 'approval-timeout-invalid' }]);
    }
  });
});
