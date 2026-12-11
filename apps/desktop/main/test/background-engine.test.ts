/**
 * P1.5-B6: the engine for background jobs. A one-shot Claude Code process on a small model, with
 * no tools and no MCP servers, separate from every thread's warm process.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EngineEvent } from '@majarra/shared';
import type { EngineAdapter } from '@majarra/core';
import {
  BACKGROUND_CLAUDE_MAX_BUDGET_USD,
  BACKGROUND_CLAUDE_MODEL,
  createBackgroundClaudeEngine,
} from '../src/claude-engine.js';

const REPLAY = fileURLToPath(
  new URL('../../../../packages/core/test/fixtures/claude/replay-claude.mjs', import.meta.url),
);
const replay = { command: process.execPath, prefixArgs: [REPLAY] };

async function collect(it: AsyncIterable<EngineEvent>): Promise<EngineEvent[]> {
  const out: EngineEvent[] = [];
  for await (const e of it) out.push(e);
  return out;
}
const echoPid = (events: readonly EngineEvent[]): number => {
  const text = events.map((e) => (e.type === 'text_delta' ? e.text : '')).join('');
  return (JSON.parse(text.slice('ECHO'.length)) as { pid: number }).pid;
};
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

let dir: string;
let argvLog: string;
const engines: EngineAdapter[] = [];
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'majarra-bg-'));
  argvLog = path.join(dir, 'argv.jsonl');
  vi.stubEnv('MAJARRA_REPLAY_ARGV_LOG', argvLog);
});
afterEach(async () => {
  await Promise.all(engines.splice(0).map((e) => e.closeAll?.()));
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});
const make = (options: Parameters<typeof createBackgroundClaudeEngine>[0]): EngineAdapter => {
  const engine = createBackgroundClaudeEngine(options);
  engines.push(engine);
  return engine;
};
const signal = () => new AbortController().signal;

describe('createBackgroundClaudeEngine (P1.5-B6)', () => {
  it('uses a small model with a short budget', () => {
    expect(BACKGROUND_CLAUDE_MODEL).toBe('haiku');
    expect(BACKGROUND_CLAUDE_MAX_BUDGET_USD).toBeGreaterThan(0);
    expect(BACKGROUND_CLAUDE_MAX_BUDGET_USD).toBeLessThanOrEqual(0.02);
  });

  it('with no CLI installed, the job ends with one error instead of throwing', async () => {
    const engine = make({ resolve: () => null });
    const events = await collect(engine.start({ runId: 'j1', threadId: 'background-j1', prompt: 'hi' }, signal()));
    expect(events).toMatchObject([{ type: 'error', code: 'ENGINE_CRASHED' }]);
  });

  it('runs claude with the small model, no tools, no MCP servers and a budget cap', async () => {
    const engine = make({ resolve: () => replay });
    const events = await collect(engine.start({ runId: 'j1', threadId: 'background-j1', prompt: 'plain' }, signal()));
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
    const [line] = readFileSync(argvLog, 'utf8').trim().split('\n');
    const argv = (JSON.parse(line ?? '{}') as { argv: string[] }).argv;
    const after = (flag: string) => argv[argv.indexOf(flag) + 1];
    expect(after('--model')).toBe('haiku');
    expect(after('--tools')).toBe('');
    expect(argv).toContain('--strict-mcp-config');
    expect(after('--mcp-config')).toBe('{"mcpServers":{}}');
    expect(after('--max-budget-usd')).toBe(String(BACKGROUND_CLAUDE_MAX_BUDGET_USD));
  });

  it('is one-shot: every job gets a fresh process that ends with the job', async () => {
    const engine = make({ resolve: () => replay });
    const one = echoPid(await collect(engine.start({ runId: 'j1', threadId: 'background-j', prompt: 'echo one' }, signal())));
    const two = echoPid(await collect(engine.start({ runId: 'j2', threadId: 'background-j', prompt: 'echo two' }, signal())));
    expect(two).not.toBe(one);
    const until = Date.now() + 2_000;
    while ((alive(one) || alive(two)) && Date.now() < until) await new Promise((r) => setTimeout(r, 20));
    expect(alive(one)).toBe(false);
    expect(alive(two)).toBe(false);
  });

  it('has no prewarm', () => {
    expect(make({ resolve: () => replay }).prewarm).toBeUndefined();
  });
});
