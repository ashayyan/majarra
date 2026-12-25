import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { EngineEvent } from '@majarra/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AcpEngine, type AcpSessionStore, type AcpStoredSession } from '../../src/engines/acp/acp-engine.js';
import { acpFingerprint } from '../../src/engines/acp/acp-mapper.js';
import type { AcpLogEntry } from '../../src/engines/acp/json-rpc.js';
import { CANCEL_DEADLINE_MS, type EngineTimingMark } from '../../src/engines/types.js';
import type { EngineLauncher } from '../../src/machines/machine-engines.js';
import { collect, expectWellFormed } from '../contract/engine-contract.js';
import { closeFakeAcpEngines, fakeAcpEngine, readAgentLog } from './fake-acp.js';

/** Alive and not a zombie (a reparented grandchild may wait for a reaper in a sandbox). */
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    return stat.slice(stat.lastIndexOf(')') + 2)[0] !== 'Z';
  } catch {
    return true;
  }
};

async function waitGone(pids: readonly number[], ms: number): Promise<boolean> {
  const until = performance.now() + ms;
  while (performance.now() < until) {
    if (pids.every((p) => !alive(p))) return true;
    await new Promise((r) => setTimeout(r, 20));
  }
  return pids.every((p) => !alive(p));
}

const storeOf = (store: Map<string, AcpStoredSession>): AcpSessionStore => ({
  get: (t) => store.get(t),
  set: (t, s) => void store.set(t, s),
  delete: (t) => void store.delete(t),
});

let dir = '';
let log = '';
let pidfile = '';
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'majarra-acp-'));
  log = join(dir, 'stdin.log');
  pidfile = join(dir, 'pids');
});
afterEach(async () => {
  await closeFakeAcpEngines();
  rmSync(dir, { recursive: true, force: true });
});

const text = (events: readonly EngineEvent[]): string =>
  events.map((e) => (e.type === 'text_delta' ? e.text : '')).join('');
const echoOf = (events: readonly EngineEvent[]): { pid: number; sessionId: string; turn: number; input: string; systemPrompt: string | null } => {
  const t = text(events);
  return JSON.parse(t.slice(t.indexOf('ECHO') + 4)) as never;
};
const readPids = (): number[] => readFileSync(pidfile, 'utf8').trim().split(' ').map(Number);
const sentTo = (method: string): Record<string, unknown>[] =>
  readAgentLog(log)
    .map((e) => e.msg)
    .filter((m) => m['method'] === method);

describe('AcpEngine: initialize and detect', () => {
  it('initializes with protocol version 1 and no fs or terminal capability by default', async () => {
    const engine = fakeAcpEngine({ env: { FAKE_ACP_LOG: log } });
    const events = await collect(engine, 'plain');
    expectWellFormed(events);
    const [init] = sentTo('initialize');
    expect(init?.['params']).toMatchObject({
      protocolVersion: 1,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: 'majarra' },
    });
  });

  it('advertises fs read/write only when handlers are given', async () => {
    const engine = fakeAcpEngine({
      env: { FAKE_ACP_LOG: log },
      fs: { readTextFile: () => Promise.resolve(''), writeTextFile: () => Promise.resolve() },
    });
    await collect(engine, 'plain');
    expect(sentTo('initialize')[0]?.['params']).toMatchObject({
      clientCapabilities: { fs: { readTextFile: true, writeTextFile: true }, terminal: false },
    });
  });

  it('detect() starts the agent and reports its version', async () => {
    await expect(fakeAcpEngine().detect()).resolves.toEqual({ state: 'ready', version: '0.9.1' });
  });

  it('detect() reports a missing command as not installed', async () => {
    const engine = fakeAcpEngine({ command: join(dir, 'no-such-agent'), args: [] });
    await expect(engine.detect()).resolves.toEqual({ state: 'not_installed' });
  });

  it('an agent on another protocol version is unsupported, and its runs fail cleanly', async () => {
    const logs: AcpLogEntry[] = [];
    const engine = fakeAcpEngine({ env: { FAKE_ACP_PROTOCOL: '2' }, log: (e) => logs.push(e) });
    await expect(engine.detect()).resolves.toMatchObject({ state: 'unsupported_version' });
    const events = await collect(engine, 'plain');
    expectWellFormed(events);
    expect(events.at(-1)).toMatchObject({ type: 'error', code: 'ENGINE_CRASHED', retryable: false });
    expect(logs.some((l) => l.event === 'protocol_mismatch')).toBe(true);
  });

  it('a command that cannot start fails the run without retry', async () => {
    const events = await collect(fakeAcpEngine({ command: join(dir, 'missing'), args: [] }), 'plain');
    expectWellFormed(events);
    expect(events.at(-1)).toMatchObject({ type: 'error', code: 'ENGINE_CRASHED', retryable: false });
  });
});

describe('AcpEngine: sessions', () => {
  it('one warm process; session/new once per thread; later turns reuse the thread session', async () => {
    const engine = fakeAcpEngine({ env: { FAKE_ACP_LOG: log } });
    const a1 = echoOf(await collect(engine, 'echo', { threadId: 'A' }));
    const b1 = echoOf(await collect(engine, 'echo', { threadId: 'B' }));
    const a2 = echoOf(await collect(engine, 'echo', { threadId: 'A' }));
    expect(a1.pid).toBe(b1.pid);
    expect(a2.pid).toBe(a1.pid);
    expect(a1.sessionId).not.toBe(b1.sessionId);
    expect(a2.sessionId).toBe(a1.sessionId);
    expect(a2.turn).toBe(2);
    expect(a2.input).toBe('echo');
    expect(sentTo('initialize')).toHaveLength(1);
    expect(sentTo('session/new')).toHaveLength(2);
    expect(sentTo('session/new')[0]?.['params']).toMatchObject({ cwd: expect.any(String), mcpServers: [] });
  });

  it("a new session's first message carries the thread's history (recovery block)", async () => {
    const engine = fakeAcpEngine();
    const first = echoOf(
      await collect(engine, 'echo', {
        history: [
          { role: 'user', text: 'my name is Ahmad' },
          { role: 'assistant', text: 'hello Ahmad' },
        ],
      }),
    );
    expect(first.input).toContain('my name is Ahmad');
    expect(first.input.trim().endsWith('echo')).toBe(true);
  });

  it('instructions go in session/new systemPrompt when the agent supports it', async () => {
    const engine = fakeAcpEngine({ env: { FAKE_ACP_SYSTEM_PROMPT: '1' } });
    const e = echoOf(await collect(engine, 'echo', { instructions: 'You are the researcher.' }));
    expect(e.systemPrompt).toBe('You are the researcher.');
    expect(e.input).not.toContain('You are the researcher.');
  });

  it('instructions lead the first message when the agent has no systemPrompt support', async () => {
    const engine = fakeAcpEngine();
    const e = echoOf(await collect(engine, 'echo', { instructions: 'You are the researcher.' }));
    expect(e.systemPrompt).toBeNull();
    expect(e.input).toContain('You are the researcher.');
  });

  it('different instructions on a thread start a fresh session', async () => {
    const engine = fakeAcpEngine();
    const one = echoOf(await collect(engine, 'echo', { threadId: 'T', instructions: 'one' }));
    const two = echoOf(await collect(engine, 'echo', { threadId: 'T', instructions: 'two' }));
    expect(two.sessionId).not.toBe(one.sessionId);
    expect(two.pid).toBe(one.pid);
  });

  it('resumes a thread with session/load after a restart when the agent supports loadSession', async () => {
    const sessionsFile = join(dir, 'sessions.json');
    const store = new Map<string, AcpStoredSession>();
    const sessionStore = storeOf(store);
    const env = { FAKE_ACP_LOAD_SESSION: '1', FAKE_ACP_SESSIONS: sessionsFile, FAKE_ACP_LOG: log };
    const first = fakeAcpEngine({ env, sessionStore });
    const one = echoOf(await collect(first, 'echo', { threadId: 'R' }));
    await first.closeAll();

    const second = fakeAcpEngine({ env, sessionStore });
    const events = await collect(second, 'echo', {
      threadId: 'R',
      history: [
        { role: 'user', text: 'echo' },
        { role: 'assistant', text: 'old reply' },
      ],
    });
    expectWellFormed(events);
    const two = echoOf(events);
    expect(two.pid).not.toBe(one.pid);
    expect(two.sessionId).toBe(one.sessionId);
    expect(two.turn).toBe(2);
    // The agent already has the conversation: no recovery block, and the replay is not re-emitted.
    expect(two.input).toBe('echo');
    expect(text(events).startsWith('ECHO')).toBe(true);
    expect(sentTo('session/load')).toHaveLength(1);
    expect(sentTo('session/load')[0]?.['params']).toMatchObject({ sessionId: one.sessionId });
  });

  it('works in the folder of the turn, with a session for each folder, except on another machine', async () => {
    const env = { FAKE_ACP_LOG: log };
    const engine = fakeAcpEngine({ env, cwd: dir });
    const copy = join(dir, 'copy');
    for (const cwd of [undefined, dir, copy]) await collect(engine, 'plain', { threadId: 'W', ...(cwd !== undefined && { request: { cwd } }) });
    expect(await engine.prewarm?.({ threadId: 'W', cwd: copy })).toBe(true);
    expect(sentTo('session/new').map((m) => (m['params'] as { cwd: string }).cwd)).toEqual([dir, copy]);
    const launcher: EngineLauncher = { machineId: 'm', launch: (command, args) => ({ command, args }), cwd: () => '/there' };
    await collect(fakeAcpEngine({ env, launcher }), 'plain', { threadId: 'M', request: { cwd: copy } });
    expect(sentTo('session/new').at(-1)?.['params']).toMatchObject({ cwd: '/there' });
  });

  it('falls back to session/new with recovery when session/load fails', async () => {
    const store = new Map<string, AcpStoredSession>([['R', { sessionId: 'sess-gone', fingerprint: acpFingerprint(undefined) }]]);
    const sessionStore = storeOf(store);
    const logs: AcpLogEntry[] = [];
    const engine = fakeAcpEngine({ env: { FAKE_ACP_LOAD_SESSION: '1' }, sessionStore, log: (e) => logs.push(e) });
    const e = echoOf(await collect(engine, 'echo', { threadId: 'R', history: [{ role: 'user', text: 'earlier words' }] }));
    expect(e.sessionId).not.toBe('sess-gone');
    expect(e.input).toContain('earlier words');
    expect(store.get('R')?.sessionId).toBe(e.sessionId);
    expect(logs.some((l) => l.event === 'session_load_failed')).toBe(true);
  });

  it('a fresh turn (P3-Q1: another engine answered since) starts a new session from history, live or stored', async () => {
    const sessionsFile = join(dir, 'sessions.json');
    const store = new Map<string, AcpStoredSession>();
    const sessionStore = storeOf(store);
    const env = { FAKE_ACP_LOAD_SESSION: '1', FAKE_ACP_SESSIONS: sessionsFile, FAKE_ACP_LOG: log };
    const first = fakeAcpEngine({ env, sessionStore });
    const one = echoOf(await collect(first, 'echo', { threadId: 'F' }));
    const live = echoOf(await collect(first, 'echo', { threadId: 'F', history: [{ role: 'user', text: 'asked codex' }], fresh: true }));
    expect(live.sessionId).not.toBe(one.sessionId);
    expect(live.turn).toBe(1);
    expect(live.input).toContain('asked codex');
    expect(store.get('F')?.sessionId).toBe(live.sessionId);
    await first.closeAll();

    const second = fakeAcpEngine({ env, sessionStore });
    const stored = echoOf(await collect(second, 'echo', { threadId: 'F', history: [{ role: 'user', text: 'asked claude' }], fresh: true }));
    expect(stored.sessionId).not.toBe(live.sessionId);
    expect(stored.input).toContain('asked claude');
    expect(sentTo('session/load')).toHaveLength(0);
  });

  it('without loadSession, a restarted process starts a new session and rebuilds from history', async () => {
    const store = new Map<string, AcpStoredSession>();
    const sessionStore = storeOf(store);
    const env = { FAKE_ACP_LOG: log };
    const first = fakeAcpEngine({ env, sessionStore });
    await collect(first, 'echo', { threadId: 'N' });
    await first.closeAll();
    const second = fakeAcpEngine({ env, sessionStore });
    const e = echoOf(await collect(second, 'echo', { threadId: 'N', history: [{ role: 'user', text: 'remember me' }] }));
    expect(e.turn).toBe(1);
    expect(e.input).toContain('remember me');
    expect(sentTo('session/load')).toHaveLength(0);
  });

  it('reports spawn and init only on the turn that started the process; prewarm takes both', async () => {
    const engine = fakeAcpEngine({ env: { FAKE_ACP_LOG: log } });
    const marks: EngineTimingMark[] = [];
    const runOnce = (threadId: string): Promise<EngineEvent[]> => {
      const events: EngineEvent[] = [];
      return (async () => {
        for await (const e of engine.start({ runId: `r-${threadId}-${marks.length}-${Math.random()}`, threadId, prompt: 'plain', onTiming: (m) => marks.push(m) }, new AbortController().signal)) events.push(e);
        return events;
      })();
    };
    await runOnce('T1');
    expect(marks).toEqual(['spawn', 'init']);
    marks.length = 0;
    await runOnce('T1');
    expect(marks).toEqual([]);

    const warm = fakeAcpEngine({ env: { FAKE_ACP_LOG: join(dir, 'warm.log') } });
    await expect(warm.prewarm({ threadId: 'W' })).resolves.toBe(true);
    expect(readAgentLog(join(dir, 'warm.log')).some((e) => e.msg['method'] === 'session/prompt')).toBe(false);
    const warmMarks: EngineTimingMark[] = [];
    for await (const ev of warm.start({ runId: 'warm-1', threadId: 'W', prompt: 'plain', onTiming: (m) => warmMarks.push(m) }, new AbortController().signal)) void ev;
    expect(warmMarks).toEqual([]);
    expect(readAgentLog(join(dir, 'warm.log')).filter((e) => e.msg['method'] === 'session/new')).toHaveLength(1);
  });
});

describe('AcpEngine: streaming', () => {
  it('maps agent_message_chunk to text deltas and ends with result completed', async () => {
    const events = await collect(fakeAcpEngine(), 'plain');
    expectWellFormed(events);
    expect(events.filter((e) => e.type === 'text_delta').map((e) => (e as { text: string }).text)).toEqual(['Hello ', 'from the fake agent.']);
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
  });

  it('never puts thoughts or plans into the reply text', async () => {
    const events = await collect(fakeAcpEngine(), 'thought');
    expectWellFormed(events);
    expect(text(events)).toBe('Visible answer.');
  });

  it('a step that asks with more than it first said is judged by what it asks for', async () => {
    const results: [string, string][] = [];
    const engine = fakeAcpEngine();
    const events: EngineEvent[] = [];
    for await (const e of engine.start({ runId: 'gr', threadId: 'gr', prompt: 'grown_permission', onToolResult: (id, s) => results.push([id, s]) }, new AbortController().signal)) {
      events.push(e);
      if (e.type === 'approval_request') await engine.send('gr', { type: 'approval_decision', approvalId: e.approvalId, decision: 'approve' });
    }
    expectWellFormed(events);
    const calls = events.filter((e) => e.type === 'tool_call');
    expect(calls.map((c) => c.input)).toEqual([{ path: '/work/a.txt' }, { path: '/work/a.txt', locations: ['/work/other.txt'] }]);
    const asked = events.find((e) => e.type === 'approval_request');
    expect(calls[0]?.toolCallId).toBe('call-grown');
    expect(asked?.toolCallId).toBe(calls[1]?.toolCallId);
    expect(asked?.toolCallId).not.toBe('call-grown');
    expect(results).toEqual(calls.map((c) => [c.toolCallId, 'done']));
  });

  it('maps tool_call to one tool_call event and reports its completion through onToolResult', async () => {
    const results: [string, string][] = [];
    const engine = fakeAcpEngine();
    const events: EngineEvent[] = [];
    for await (const e of engine.start({ runId: 'tc', threadId: 'tc', prompt: 'tool_call', onToolResult: (id, s) => results.push([id, s]) }, new AbortController().signal)) events.push(e);
    expectWellFormed(events);
    const calls = events.filter((e) => e.type === 'tool_call');
    expect(calls).toEqual([expect.objectContaining({ toolCallId: 'call-read', name: 'read', input: { path: '/work/README.md' } })]);
    expect(results).toEqual([['call-read', 'done']]);
  });

  it('ignores malformed lines (the ACP SDK answers them with a parse error) and the turn still completes', async () => {
    const events = await collect(fakeAcpEngine(), 'malformed');
    expectWellFormed(events);
    expect(text(events)).toBe('Before after.');
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
  });

  it('keeps updates the schema calls incomplete: an untitled tool_call and a cost-only usage_update', async () => {
    const events = await collect(fakeAcpEngine(), 'lenient');
    expectWellFormed(events);
    expect(events.filter((e) => e.type === 'tool_call')).toEqual([expect.objectContaining({ toolCallId: 'call-plain' })]);
    const usage = events.filter((e) => e.type === 'usage');
    expect(usage).toHaveLength(1);
    expect((usage[0] as { costUsd: number }).costUsd).toBeCloseTo(0.05, 6);
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
  });

  it('an agent that writes its last chunks and result, then exits at once, still completes the turn', async () => {
    for (let i = 0; i < 5; i += 1) {
      const events = await collect(fakeAcpEngine(), 'flush_exit', { threadId: `F${i}` });
      expectWellFormed(events);
      expect(text(events)).toBe(Array.from({ length: 200 }, (_, n) => `w${n} `).join(''));
      expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
    }
  });

  it('an agent error answer to the prompt ends the run with one error event', async () => {
    const events = await collect(fakeAcpEngine(), 'error');
    expectWellFormed(events);
    expect(events.at(-1)).toMatchObject({ type: 'error', code: 'UNKNOWN' });
  });
});

describe('AcpEngine: usage', () => {
  it('reports tokens from the prompt response and the cost as a per-turn delta of the session total', async () => {
    const engine = fakeAcpEngine();
    const first = await collect(engine, 'costed', { threadId: 'C' });
    const second = await collect(engine, 'costed', { threadId: 'C' });
    for (const events of [first, second]) {
      expectWellFormed(events);
      const usage = events.filter((e) => e.type === 'usage');
      expect(usage).toHaveLength(1);
      expect(usage[0]).toMatchObject({ inputTokens: 20, outputTokens: 10, cacheReadTokens: 4, cacheWriteTokens: 1 });
      expect((usage[0] as { costUsd: number }).costUsd).toBeCloseTo(0.01, 6);
    }
  });

  it('cumulative token mode turns session totals into per-turn deltas', async () => {
    const engine = fakeAcpEngine({ promptUsage: 'cumulative' });
    await collect(engine, 'costed', { threadId: 'K' });
    const second = await collect(engine, 'costed', { threadId: 'K' });
    expect(second.find((e) => e.type === 'usage')).toMatchObject({ inputTokens: 0, outputTokens: 0 });
  });

  it('emits no usage when the agent reports none (unknown, never invented)', async () => {
    const events = await collect(fakeAcpEngine(), 'plain');
    expect(events.some((e) => e.type === 'usage')).toBe(false);
  });
});

describe('AcpEngine: permissions', () => {
  async function decide(prompt: string, decision: 'approve' | 'deny', options: Parameters<typeof fakeAcpEngine>[0] = {}): Promise<EngineEvent[]> {
    const engine = fakeAcpEngine(options);
    const runId = `perm-${prompt}-${decision}-${Math.random()}`;
    return collect(engine, prompt, {
      runId,
      onEvent: async (e) => {
        if (e.type === 'approval_request') await engine.send(runId, { type: 'approval_decision', approvalId: e.approvalId, decision });
      },
    });
  }
  const outcome = (events: readonly EngineEvent[]): unknown => {
    const t = text(events);
    const at = t.indexOf('OUTCOME') + 'OUTCOME'.length;
    let depth = 0;
    for (let i = at; i < t.length; i += 1) {
      if (t[i] === '{') depth += 1;
      if (t[i] === '}') depth -= 1;
      if (depth === 0) return JSON.parse(t.slice(at, i + 1));
    }
    return null;
  };

  it('maps session/request_permission to an approval_request after its tool_call', async () => {
    const events = await decide('approval', 'approve');
    expectWellFormed(events);
    const call = events.findIndex((e) => e.type === 'tool_call');
    const ask = events.findIndex((e) => e.type === 'approval_request');
    expect(call).toBeGreaterThanOrEqual(0);
    expect(ask).toBeGreaterThan(call);
    expect(events[call]).toMatchObject({ toolCallId: 'call-shell', name: 'shell', input: { command: 'ls -la' } });
    expect(events[ask]).toMatchObject({ toolCallId: 'call-shell', tool: 'shell', summary: 'Run ls -la', risk: 'high' });
  });

  it('approve selects the allow_once option, never allow_always', async () => {
    const events = await decide('approval', 'approve');
    expect(outcome(events)).toEqual({ outcome: 'selected', optionId: 'once' });
    expect(text(events)).toContain('Command ran.');
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
  });

  it('deny selects reject_once and the tool does not run', async () => {
    const events = await decide('approval', 'deny');
    expect(outcome(events)).toEqual({ outcome: 'selected', optionId: 'no' });
    expect(text(events)).toContain('Not run.');
  });

  it('approve without an allow_once option rejects rather than grant a standing permission', async () => {
    const logs: AcpLogEntry[] = [];
    const events = await decide('allow_always_only', 'approve', { log: (e) => logs.push(e) });
    expect(outcome(events)).toEqual({ outcome: 'selected', optionId: 'no' });
    expect(logs.some((l) => l.event === 'permission_no_allow_once')).toBe(true);
  });

  it('a permission request for a tool never announced emits its tool_call first', async () => {
    const events = await decide('update_only_permission', 'approve');
    expectWellFormed(events);
    const ask = events.findIndex((e) => e.type === 'approval_request');
    expect(events.slice(0, ask).some((e) => e.type === 'tool_call' && e.toolCallId === 'call-shell')).toBe(true);
  });

  it('cancel while waiting answers the permission request with outcome cancelled', async () => {
    const engine = fakeAcpEngine({ env: { FAKE_ACP_LOG: log } });
    const events = await collect(engine, 'approval', {
      onEvent: (e, run) => {
        if (e.type === 'approval_request') setTimeout(() => run.abort(), 20);
      },
    });
    expectWellFormed(events);
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'cancelled' });
    const answers = readAgentLog(log).map((e) => e.msg).filter((m) => m['result'] !== undefined && typeof m['id'] === 'string');
    expect(answers.at(-1)?.['result']).toEqual({ outcome: { outcome: 'cancelled' } });
    expect(sentTo('session/cancel')).toHaveLength(1);
  });
});

describe('AcpEngine: client fs (PolicyEngine-gated)', () => {
  const fsLog: string[] = [];
  const fs = {
    readTextFile: (path: string) => {
      fsLog.push(`read ${path}`);
      return Promise.resolve('file body');
    },
    writeTextFile: (path: string, content: string) => {
      fsLog.push(`write ${path} ${content}`);
      return Promise.resolve();
    },
  };
  beforeEach(() => {
    fsLog.length = 0;
  });

  async function run(prompt: string, decision: 'approve' | 'deny'): Promise<EngineEvent[]> {
    const engine = fakeAcpEngine({ fs });
    const runId = `fs-${Math.random()}`;
    return collect(engine, prompt, {
      runId,
      onEvent: async (e) => {
        if (e.type === 'approval_request') await engine.send(runId, { type: 'approval_decision', approvalId: e.approvalId, decision });
      },
    });
  }

  it('a read goes through tool_call + approval, then the handler', async () => {
    const events = await run('fs_read:/work/notes.txt', 'approve');
    expectWellFormed(events);
    expect(events.find((e) => e.type === 'tool_call')).toMatchObject({ name: 'read_file', input: { path: '/work/notes.txt' } });
    expect(events.find((e) => e.type === 'approval_request')).toMatchObject({ tool: 'read_file', risk: 'low' });
    expect(fsLog).toEqual(['read /work/notes.txt']);
    expect(text(events)).toContain('FS_READ"file body"');
  });

  it('a denied write never touches the file and the agent gets an error', async () => {
    const events = await run('fs_write:/work/out.txt', 'deny');
    expect(events.find((e) => e.type === 'approval_request')).toMatchObject({ tool: 'write_file', risk: 'high' });
    expect(fsLog).toEqual([]);
    expect(text(events)).toContain('FS_ERROR');
  });

  it('an approved write calls the handler', async () => {
    await run('fs_write:/work/out.txt', 'approve');
    expect(fsLog).toEqual(['write /work/out.txt written by agent']);
  });

  it('a relative path is refused without asking', async () => {
    const events = await run('fs_read:notes.txt', 'approve');
    expect(events.some((e) => e.type === 'approval_request')).toBe(false);
    expect(fsLog).toEqual([]);
    expect(text(events)).toContain('FS_ERROR');
  });
});

describe('AcpEngine: cancel and crashes', () => {
  it('cancel sends session/cancel, ends cancelled fast, and keeps the process', async () => {
    const engine = fakeAcpEngine({ env: { FAKE_ACP_LOG: log } });
    let abortedAt = 0;
    const events = await collect(engine, 'slow', {
      threadId: 'S',
      onEvent: (e, run) => {
        if (e.seq === 0) {
          abortedAt = performance.now();
          run.abort();
        }
      },
    });
    expect(performance.now() - abortedAt).toBeLessThan(CANCEL_DEADLINE_MS);
    expectWellFormed(events);
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'cancelled' });
    expect(sentTo('session/cancel')).toHaveLength(1);
    const pids = new Set(readAgentLog(log).map((e) => e.pid));
    await collect(engine, 'plain', { threadId: 'S' });
    expect(new Set(readAgentLog(log).map((e) => e.pid))).toEqual(pids);
  });

  it(`an agent that ignores session/cancel is killed with its children within ${CANCEL_DEADLINE_MS} ms`, async () => {
    const engine = fakeAcpEngine({ env: { FAKE_ACP_PIDFILE: pidfile } });
    let abortedAt = 0;
    const events = await collect(engine, 'stuck', {
      onEvent: (e, run) => {
        if (e.type === 'text_delta' && abortedAt === 0) {
          abortedAt = performance.now();
          run.abort();
        }
      },
    });
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'cancelled' });
    const pids = readPids();
    expect(pids).toHaveLength(2);
    expect(await waitGone(pids, CANCEL_DEADLINE_MS - (performance.now() - abortedAt))).toBe(true);
    expect(performance.now() - abortedAt).toBeLessThan(CANCEL_DEADLINE_MS);
  });

  it('a crash fails the run with ENGINE_CRASHED; the next prompt restarts the agent', async () => {
    const engine = fakeAcpEngine({ env: { FAKE_ACP_PIDFILE: pidfile } });
    const crashed = await collect(engine, 'crash', { threadId: 'X' });
    expectWellFormed(crashed);
    expect(crashed.at(-1)).toMatchObject({ type: 'error', code: 'ENGINE_CRASHED', retryable: true });
    const [dead] = readPids();
    const next = await collect(engine, 'echo', { threadId: 'X', history: [{ role: 'user', text: 'before the crash' }] });
    expectWellFormed(next);
    const e = echoOf(next);
    expect(e.pid).not.toBe(dead);
    expect(e.input).toContain('before the crash');
  });

  it('a crash fails every running turn on the shared process', async () => {
    const engine = fakeAcpEngine();
    const slow = collect(engine, 'slow', { threadId: 'other' });
    await new Promise((r) => setTimeout(r, 100));
    const crashed = await collect(engine, 'crash', { threadId: 'mine' });
    const other = await slow;
    expect(crashed.at(-1)).toMatchObject({ type: 'error', code: 'ENGINE_CRASHED' });
    expectWellFormed(other);
    expect(other.at(-1)).toMatchObject({ type: 'error', code: 'ENGINE_CRASHED' });
  });

  it('closeAll ends a running turn as cancelled and kills the agent', async () => {
    const engine = fakeAcpEngine({ env: { FAKE_ACP_PIDFILE: pidfile } });
    const events = await collect(engine, 'slow', {
      onEvent: (e) => {
        if (e.seq === 0) void engine.closeAll();
      },
    });
    expectWellFormed(events);
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'cancelled' });
    expect(await waitGone(readPids(), CANCEL_DEADLINE_MS)).toBe(true);
  });
});

describe('AcpEngine: authentication (AC5)', () => {
  it('probeSignIn (owner, 2026-12-19): session/new answers signed in; auth_required signed out; no CLI not installed', async () => {
    const signedIn = fakeAcpEngine();
    await expect(signedIn.probeSignIn(10_000)).resolves.toBe('signed_in');
    await signedIn.closeAll();
    const signedOut = fakeAcpEngine({ env: { FAKE_ACP_AUTH: 'required' } });
    await expect(signedOut.probeSignIn(10_000)).resolves.toBe('signed_out');
    await signedOut.closeAll();
    const missing = new AcpEngine({ command: join(tmpdir(), 'no-such-acp-agent'), args: [] });
    await expect(missing.probeSignIn(10_000)).resolves.toBe('not_installed');
  });

  it('session/new auth errors end the run with AUTH_REQUIRED', async () => {
    const events = await collect(fakeAcpEngine({ env: { FAKE_ACP_AUTH: 'required' } }), 'plain');
    expectWellFormed(events);
    expect(events.at(-1)).toMatchObject({ type: 'error', code: 'AUTH_REQUIRED', retryable: false });
  });

  it("lists the agent's own auth methods and triggers one; only advertised ids are accepted", async () => {
    const engine = fakeAcpEngine({ env: { FAKE_ACP_AUTH: 'required', FAKE_ACP_LOG: log } });
    await expect(engine.authMethods()).resolves.toEqual([{ id: 'fake-login', name: 'Sign in with Fake' }]);
    await expect(engine.authenticate('made-up')).rejects.toThrow(/not advertised/i);
    expect(sentTo('authenticate')).toHaveLength(0);
    await engine.authenticate('fake-login');
    const events = await collect(engine, 'plain');
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
    expect(sentTo('authenticate')[0]?.['params']).toEqual({ methodId: 'fake-login' });
  });
});
