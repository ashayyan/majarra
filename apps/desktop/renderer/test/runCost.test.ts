import { describe, expect, it } from 'vitest';
import { readUsageEngine, type UsageEngineView } from '../src/usage/api';
import { runCostFor } from '../src/usage/runCost';
import { pickedModel } from '../src/bots/draft';

const ROWS: UsageEngineView[] = [
  { engine: 'claude', model: 'claude-opus-4-5', runs: 2, costedRuns: 2, costUsd: 0.5, costEstimated: false },
  { engine: 'claude', model: 'claude-sonnet-4-5', runs: 3, costedRuns: 2, costUsd: 0.2, costEstimated: true },
  { engine: 'copilot', model: '', runs: 4, costedRuns: 0, costUsd: 0, costEstimated: false },
  { engine: 'openai', model: 'gpt-5-mini', runs: 1, costedRuns: 0, costUsd: 0, costEstimated: false },
  { engine: 'openai', model: 'GPT-5', runs: 1, costedRuns: 1, costUsd: 0.3, costEstimated: true },
];

describe('P3-F1 per-run cost', () => {
  it('averages over the runs that reported a cost only, never counting the rest as $0', () => {
    expect(runCostFor(ROWS, 'claude', null)).toEqual({ kind: 'average', usd: 0.175, runs: 4, estimated: true });
    expect(runCostFor(ROWS, 'claude', 'opus')).toEqual({ kind: 'average', usd: 0.25, runs: 2, estimated: false });
    expect(runCostFor(ROWS, 'claude', 'haiku')).toEqual({ kind: 'none', api: false });
  });

  it('matches a typed model by its exact name, ignoring case', () => {
    expect(runCostFor(ROWS, 'openai', 'gpt-5')).toEqual({ kind: 'average', usd: 0.3, runs: 1, estimated: true });
    expect(runCostFor(ROWS, 'openai', 'gpt-5-mini')).toEqual({ kind: 'unpriced' });
    // An alias is Claude Code's alone: on another engine it is just a name.
    expect(runCostFor(ROWS, 'openai', 'opus')).toEqual({ kind: 'none', api: true });
  });

  it('says a subscription tool with no cost is covered by its plan, and a local model is free', () => {
    expect(runCostFor(ROWS, 'copilot', null)).toEqual({ kind: 'plan' });
    expect(runCostFor(ROWS, 'ollama', 'qwen3')).toEqual({ kind: 'free' });
    expect(runCostFor(null, 'lmstudio', null)).toEqual({ kind: 'free' });
  });

  it('OpenCode (P3-B6): averages the runs it priced; with none priced, says there is no price, never that a plan covers it', () => {
    const row: UsageEngineView = { engine: 'opencode', model: '', runs: 3, costedRuns: 0, costUsd: 0, costEstimated: false };
    expect(runCostFor([row], 'opencode', null)).toEqual({ kind: 'unpriced' });
    expect(runCostFor([{ ...row, costedRuns: 2, costUsd: 0.04 }], 'opencode', null)).toEqual({ kind: 'average', usd: 0.02, runs: 2, estimated: false });
    expect(runCostFor([], 'opencode', null)).toEqual({ kind: 'none', api: false });
    // Devin bills in ACUs, never dollars here: no price to show, never "your plan covers it".
    expect(runCostFor([{ ...row, engine: 'devin' }], 'devin', null)).toEqual({ kind: 'unpriced' });
  });

  it('shows nothing for any other engine until main answers', () => {
    expect(runCostFor(undefined, 'claude', null)).toBeNull();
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
