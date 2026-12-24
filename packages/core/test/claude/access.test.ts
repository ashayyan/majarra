/**
 * What a turn may touch, on Claude Code: a plan turn starts the CLI with the reading tools only, a
 * side question with no tools and no bridge. A process started for one is never used for another.
 */
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { EngineEvent } from '@majarra/shared';
import { MAX_WARM_SESSIONS, type ClaudeAdapter } from '../../src/engines/claude/claude-adapter.js';
import { collect } from '../contract/engine-contract.js';
import { closeReplayAdapters, replayAdapter } from './replay.js';

const BRIDGE = '{"mcpServers":{"majarra":{"type":"stdio","command":"bridge"}}}';
const APP_TOOLS = ['Read', 'Glob', 'Grep', 'Bash', 'Edit', 'Write', 'TodoWrite', 'AskUserQuestion'];

let dir = '';
let argvLog = '';
let stdinLog = '';
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'majarra-access-')));
  argvLog = join(dir, 'argv.jsonl');
  stdinLog = join(dir, 'stdin.jsonl');
});
afterEach(async () => {
  await closeReplayAdapters();
  rmSync(dir, { recursive: true, force: true });
});

const make = (): ClaudeAdapter =>
  replayAdapter({
    tools: APP_TOOLS,
    mcpConfig: () => BRIDGE,
    hookSettings: () => ({ PreToolUse: [] }),
    env: { MAJARRA_REPLAY_ARGV_LOG: argvLog, MAJARRA_REPLAY_STDIN_LOG: stdinLog },
  });

const jsonl = <T,>(file: string): T[] =>
  existsSync(file)
    ? readFileSync(file, 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l) as T)
    : [];
const spawns = (): { pid: number; argv: string[] }[] => jsonl(argvLog);
const flag = (argv: readonly string[], name: string): string | undefined => argv[argv.indexOf(name) + 1];
const pidOf = (events: readonly EngineEvent[]): number => {
  const text = events.flatMap((e) => (e.type === 'text_delta' ? [e.text] : [])).join('');
  return (JSON.parse(text.slice('ECHO'.length)) as { pid: number }).pid;
};

describe('ClaudeAdapter access', () => {
  it('starts a plan turn with the reading tools and keeps the bridge', async () => {
    await collect(make(), 'echo plan', { threadId: 't', access: 'read' });
    const [plan] = spawns();
    expect(flag(plan?.argv ?? [], '--tools')).toBe('Read,Glob,Grep,TodoWrite,AskUserQuestion');
    expect(flag(plan?.argv ?? [], '--mcp-config')).toBe(BRIDGE);
  });

  it('gives a plan turn no tool the app itself does not give', async () => {
    const engine = replayAdapter({ tools: ['Read', 'Bash'], env: { MAJARRA_REPLAY_ARGV_LOG: argvLog } });
    await collect(engine, 'echo plan', { threadId: 't', access: 'read' });
    expect(flag(spawns()[0]?.argv ?? [], '--tools')).toBe('Read');
  });

  it('starts a side question with no tools, no bridge and no hooks', async () => {
    await collect(make(), 'echo side', { threadId: 'side', access: 'none' });
    const [side] = spawns();
    expect(flag(side?.argv ?? [], '--tools')).toBe('');
    expect(flag(side?.argv ?? [], '--mcp-config')).toBe('{"mcpServers":{}}');
    expect(side?.argv.join(' ')).not.toContain('PreToolUse');
  });

  it('asks for the reading tools only when a careful bot plans', async () => {
    await collect(make(), 'echo plan', { threadId: 't', access: 'read', askEveryTool: true });
    const argv = (spawns()[0]?.argv ?? []).join(' ');
    expect(argv).toContain('Grep');
    expect(argv).not.toContain('Bash');
  });

  it('never uses a warm "do" process for a plan turn, or a plan process for doing', async () => {
    const engine = make();
    const first = pidOf(await collect(engine, 'echo do', { threadId: 't' }));
    const plan = pidOf(await collect(engine, 'echo plan', { threadId: 't', access: 'read' }));
    const again = pidOf(await collect(engine, 'echo plan more', { threadId: 't', access: 'read' }));
    const back = pidOf(await collect(engine, 'echo do it', { threadId: 't' }));
    expect(plan).not.toBe(first);
    expect(again).toBe(plan);
    expect(back).not.toBe(plan);
  });

  it('warms a plan process for a plan turn', async () => {
    const engine = make();
    expect(await engine.prewarm({ threadId: 't', access: 'read' })).toBe(true);
    const pid = pidOf(await collect(engine, 'echo plan', { threadId: 't', access: 'read' }));
    expect(spawns().map((s) => s.pid)).toEqual([pid]);
  });

  it('closes no warm chat to make room for a side question', async () => {
    const engine = make();
    const warm: number[] = [];
    for (let i = 0; i < MAX_WARM_SESSIONS; i += 1) warm.push(pidOf(await collect(engine, 'echo hi', { threadId: `t${i}` })));
    await collect(engine, 'echo side', { threadId: 'side', access: 'none' });
    for (let i = 0; i < MAX_WARM_SESSIONS; i += 1) {
      expect(pidOf(await collect(engine, 'echo again', { threadId: `t${i}` }))).toBe(warm[i]);
    }
  });

  it('gives the reason for a no after the no itself', async () => {
    const engine = make();
    let runs = 0;
    const answer = (note?: string): Promise<EngineEvent[]> => {
      const runId = `deny-${++runs}`;
      return collect(engine, 'approval', {
        threadId: 't',
        runId,
        onEvent: async (e) => {
          if (e.type !== 'approval_request') return;
          await engine.send(runId, { type: 'approval_decision', approvalId: e.approvalId, decision: 'deny', ...(note !== undefined && { note }) });
        },
      });
    };
    await answer('That folder is not part of this task.');
    await answer();
    const denied = jsonl<{ line: string }>(stdinLog)
      .map((l) => JSON.parse(l.line) as { response?: { response?: { behavior?: string; message?: string } } })
      .flatMap((m) => (m.response?.response?.behavior === 'deny' ? [m.response.response.message] : []));
    expect(denied).toEqual(['Denied by the user in Majarra. That folder is not part of this task.', 'Denied by the user in Majarra.']);
  });
});
