import { describe, expect, it } from 'vitest';
import { readUsageEngine, type UsageEngineView } from '../src/usage/api';
import { runCostFor } from '../src/usage/runCost';
import { pickedModel } from '../src/bots/draft';

const ROWS: UsageEngineView[] = [
  { engine: 'claude', model: 'claude-opus-4-5', runs: 2, costedRuns: 2, costUsd: 0.5, costEstimated: false },
  { engine: 'opencode', model: '', runs: 3, costedRuns: 2, costUsd: 0.04, costEstimated: false },
  { engine: 'copilot', model: '', runs: 4, costedRuns: 0, costUsd: 0, costEstimated: false },
  { engine: 'openai', model: 'gpt-5-mini', runs: 1, costedRuns: 0, costUsd: 0, costEstimated: false },
  { engine: 'openai', model: 'GPT-5', runs: 1, costedRuns: 1, costUsd: 0.3, costEstimated: true },
  { engine: 'gemini', model: 'pro', runs: 2, costedRuns: 2, costUsd: 0.5, costEstimated: false },
  { engine: 'gemini', model: 'flash', runs: 3, costedRuns: 2, costUsd: 0.2, costEstimated: true },
];

describe('P3-F1 per-run cost', () => {
  it("averages over a key's runs that reported a cost only, never counting the rest as $0", () => {
    expect(runCostFor(ROWS, 'gemini', null)).toEqual({ kind: 'average', usd: 0.175, runs: 4, estimated: true });
    expect(runCostFor(ROWS, 'gemini', 'pro')).toEqual({ kind: 'average', usd: 0.25, runs: 2, estimated: false });
    expect(runCostFor(ROWS, 'openai', 'gpt-5-mini')).toEqual({ kind: 'unpriced' });
    expect(runCostFor(ROWS, 'openai', 'o9')).toEqual({ kind: 'none' });
  });

  it('matches a typed model by its exact name, ignoring case', () => {
    expect(runCostFor(ROWS, 'openai', 'gpt-5')).toEqual({ kind: 'average', usd: 0.3, runs: 1, estimated: true });
  });

  it('gives no dollars for a plan, whatever its tool reported, and a local model is free', () => {
    for (const engine of ['claude', 'opencode', 'devin', 'copilot']) expect(runCostFor(ROWS, engine, null), engine).toEqual({ kind: 'plan' });
    expect(runCostFor(ROWS, 'claude', 'opus')).toEqual({ kind: 'plan' });
    expect(runCostFor(ROWS, 'ollama', 'qwen3')).toEqual({ kind: 'free' });
    expect(runCostFor(null, 'lmstudio', null)).toEqual({ kind: 'free' });
  });

  it("shows nothing for a key's engine until main answers", () => {
    expect(runCostFor(undefined, 'openai', null)).toBeNull();
    expect(runCostFor(null, 'openai', 'gpt-5')).toBeNull();
  });

  it('reads the picked model from the draft: default and a blank id are the engine default', () => {
    expect(pickedModel({ model: 'default', modelOther: 'x' })).toBeNull();
    expect(pickedModel({ model: 'other', modelOther: '  ' })).toBeNull();
    expect(pickedModel({ model: 'other', modelOther: ' gpt-5 ' })).toBe('gpt-5');
    expect(pickedModel({ model: 'sonnet', modelOther: '' })).toBe('sonnet');
  });

  it('reads usage.engines rows and refuses anything off-shape', () => {
    const row = { engine: 'openai', model: 'gpt-5', runs: 2, costedRuns: 1, costUsd: 0.1, costEstimated: true };
    expect(readUsageEngine(row)).toEqual(row);
    expect(readUsageEngine({ ...row, model: '' })).toEqual({ ...row, model: '' });
    expect(readUsageEngine({ ...row, engine: '' })).toBeNull();
    expect(readUsageEngine({ ...row, costedRuns: 3 })).toBeNull();
    expect(readUsageEngine({ ...row, costUsd: -1 })).toBeNull();
    expect(readUsageEngine({ ...row, runs: 1.5 })).toBeNull();
    expect(readUsageEngine({ ...row, costEstimated: 'yes' })).toBeNull();
    expect(readUsageEngine(null)).toBeNull();
  });
});
