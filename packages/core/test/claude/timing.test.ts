/**
 * P1.5-B5: the Claude adapter reports spawn and init through onTiming only for the turn that
 * started the process; a turn on the warm process reports neither.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { EngineTimingMark } from '../../src/engines/types.js';
import { closeReplayAdapters, replayAdapter } from './replay.js';

afterEach(closeReplayAdapters);

async function marksOf(engine: ReturnType<typeof replayAdapter>, runId: string): Promise<string[]> {
  const marks: string[] = [];
  let events = 0;
  const onTiming = (m: EngineTimingMark): void => {
    marks.push(`${m}@${events}`);
  };
  for await (const e of engine.start({ runId, threadId: 't1', prompt: 'echo hi', onTiming }, new AbortController().signal)) {
    events += 1;
    if (e.type === 'result') expect(e.status).toBe('completed');
  }
  return marks;
}

describe('ClaudeAdapter timing marks', () => {
  it('a new process reports spawn, then init, before the first event; the warm turn reports none', async () => {
    const engine = replayAdapter();
    expect(await marksOf(engine, 'r1')).toEqual(['spawn@0', 'init@0']);
    expect(await marksOf(engine, 'r2')).toEqual([]);
  });
});
