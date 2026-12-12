/**
 * P1.5-B4: cache-stable prefix and pre-warm. Runs against the recorded fake CLI, which logs its
 * argv (MAJARRA_REPLAY_ARGV_LOG) and every stdin line (MAJARRA_REPLAY_STDIN_LOG) per process.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { EngineEvent } from '@majarra/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  IDLE_CLOSE_MS,
  MAX_WARM_SESSIONS,
  type ClaudeAdapter,
  type ClaudeAdapterOptions,
  type SessionClock,
} from '../../src/engines/claude/claude-adapter.js';
import type { EngineTimingMark, HistoryTurn } from '../../src/engines/types.js';
import { collect, type CollectOptions } from '../contract/engine-contract.js';
import { replayAdapter } from './replay.js';

interface Echo {
  turn: number;
  pid: number;
  earlier: string[];
  input: string;
}

const textOf = (events: readonly EngineEvent[]): string =>
  events.flatMap((e) => (e.type === 'text_delta' ? [e.text] : [])).join('');

function echoOf(events: readonly EngineEvent[]): Echo {
  expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
  const text = textOf(events);
  expect(text.startsWith('ECHO')).toBe(true);
  return JSON.parse(text.slice('ECHO'.length)) as Echo;
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  if (process.platform !== 'linux') return true;
  try {
    return readFileSync(`/proc/${pid}/stat`, 'utf8').replace(/^.*\) /s, '').charAt(0) !== 'Z';
  } catch {
    return false;
  }
};

async function waitGone(pid: number, ms: number): Promise<boolean> {
  const until = performance.now() + ms;
  while (alive(pid) && performance.now() < until) await new Promise((r) => setTimeout(r, 20));
  return !alive(pid);
}

class FakeClock implements SessionClock {
  t = 1_000;
  #timers: { at: number; fn: () => void }[] = [];
  now = (): number => this.t;
  setTimeout = (fn: () => void, ms: number): unknown => {
    const timer = { at: this.t + ms, fn };
    this.#timers.push(timer);
    return timer;
  };
  clearTimeout = (handle: unknown): void => {
    this.#timers = this.#timers.filter((t) => t !== handle);
  };
  advance(ms: number): void {
    this.t += ms;
    const due = this.#timers.filter((t) => t.at <= this.t).sort((a, b) => a.at - b.at);
    this.#timers = this.#timers.filter((t) => t.at > this.t);
    for (const t of due) t.fn();
  }
}

let dir = '';
let argvLog = '';
let stdinLog = '';
let engines: ClaudeAdapter[] = [];
let clock: FakeClock;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'majarra-prewarm-'));
  argvLog = join(dir, 'argv.jsonl');
  stdinLog = join(dir, 'stdin.jsonl');
  engines = [];
  clock = new FakeClock();
});
afterEach(async () => {
  await Promise.all(engines.map((e) => e.closeAll()));
  rmSync(dir, { recursive: true, force: true });
});

const make = (options: Partial<ClaudeAdapterOptions> = {}): ClaudeAdapter => {
  const engine = replayAdapter({
    clock,
    env: { MAJARRA_REPLAY_ARGV_LOG: argvLog, MAJARRA_REPLAY_STDIN_LOG: stdinLog },
    ...options,
  });
  engines.push(engine);
  return engine;
};

const readLog = <T>(file: string): T[] =>
  existsSync(file)
    ? readFileSync(file, 'utf8')
        .split('\n')
        .filter((l) => l.length > 0)
        .map((l) => JSON.parse(l) as T)
    : [];
const spawns = (): { pid: number; argv: string[] }[] => readLog(argvLog);
const stdinLines = (): { pid: number; line: string }[] => readLog(stdinLog);

/** The CLI logs its argv as it starts; wait for it. */
async function waitSpawns(n: number, ms = 3_000): Promise<{ pid: number; argv: string[] }[]> {
  const until = performance.now() + ms;
  while (spawns().length < n && performance.now() < until) await new Promise((r) => setTimeout(r, 10));
  return spawns();
}

const turn = (engine: ClaudeAdapter, threadId: string, prompt: string, opts: CollectOptions = {}): Promise<EngineEvent[]> =>
  collect(engine, prompt, { threadId, ...opts });

const ROLE = 'You are Suhail, a careful helper.\nAnswer in the user\'s language.';

describe('ClaudeAdapter cache-stable prefix (P1.5-B4)', () => {
  it('argv and the injected role text are byte-identical across 3 turns; turns carry only the user text', async () => {
    const engine = make();
    const first = await turn(engine, 't1', 'echo one', { instructions: ROLE });
    const one = echoOf(first);
    const history: HistoryTurn[] = [
      { role: 'user', text: 'echo one' },
      { role: 'assistant', text: textOf(first) },
    ];
    const two = echoOf(await turn(engine, 't1', 'echo two', { instructions: ROLE, history }));
    const three = echoOf(await turn(engine, 't1', 'echo three', { instructions: ROLE, history }));
    // One process for all three turns: its argv (model, tools, MCP config, role text) never changed.
    expect([two.pid, three.pid]).toEqual([one.pid, one.pid]);
    const started = spawns();
    expect(started).toHaveLength(1);
    const argv = started[0]?.argv ?? [];
    expect(argv[argv.indexOf('--append-system-prompt') + 1]).toBe(ROLE);

    // Nothing volatile is prepended or appended on a warm process: each message is the user text.
    const sent = stdinLines().map((l) => JSON.parse(l.line) as { type: string; message: { content: string } });
    expect(sent.map((m) => m.message.content)).toEqual(['echo one', 'echo two', 'echo three']);
  });

  it('a new process for the same config gets byte-identical argv (only the recovery turn differs, on stdin)', async () => {
    const options = { model: 'claude-sonnet-4-5', maxBudgetUsd: 2 };
    const first = await turn(make(options), 't1', 'echo one', { instructions: ROLE });
    echoOf(first);
    await Promise.all(engines.map((e) => e.closeAll()));
    const history: HistoryTurn[] = [
      { role: 'user', text: 'echo one' },
      { role: 'assistant', text: textOf(first) },
    ];
    for (const prompt of ['echo two', 'echo three']) {
      const engine = make(options);
      const echo = echoOf(await turn(engine, 't1', prompt, { instructions: ROLE, history }));
      // The recovery block is the first user message of the new process: history, never argv.
      expect(echo.input.startsWith('<conversation_so_far>\n')).toBe(true);
      expect(echo.input.endsWith(`\n\n${prompt}`)).toBe(true);
      await engine.closeAll();
    }
    const started = spawns();
    expect(started).toHaveLength(3);
    const [a, b, c] = started.map((s) => JSON.stringify(s.argv));
    expect(b).toBe(a);
    expect(c).toBe(a);
  });

  it('a changed role text (even one trailing space) starts a new process', async () => {
    const engine = make();
    const one = echoOf(await turn(engine, 't1', 'echo one', { instructions: ROLE }));
    const two = echoOf(await turn(engine, 't1', 'echo two', { instructions: `${ROLE} ` }));
    expect(two.pid).not.toBe(one.pid);
    expect(two.turn).toBe(1);
    expect(spawns()).toHaveLength(2);
  });
});

describe('ClaudeAdapter model per turn (P2-B1)', () => {
  const modelOf = (argv: readonly string[]): string | undefined => argv[argv.indexOf('--model') + 1];

  it("a turn's model (a bot's) replaces the adapter default in argv; changing it starts a new process", async () => {
    const engine = make({ model: 'opus' });
    const one = echoOf(await turn(engine, 't1', 'echo one'));
    const two = echoOf(await turn(engine, 't2', 'echo two', { model: 'haiku' }));
    const same = echoOf(await turn(engine, 't2', 'echo three', { model: 'haiku' }));
    const three = echoOf(await turn(engine, 't2', 'echo four', { model: 'sonnet' }));
    expect(same.pid).toBe(two.pid);
    expect(three.pid).not.toBe(two.pid);
    const byPid = new Map(spawns().map((s) => [s.pid, modelOf(s.argv)]));
    expect([byPid.get(one.pid), byPid.get(two.pid), byPid.get(three.pid)]).toEqual(['opus', 'haiku', 'sonnet']);
  });

  it('prewarm with the same model is reused by the turn', async () => {
    const engine = make();
    await engine.prewarm({ threadId: 't1', instructions: ROLE, model: 'haiku' });
    const [warm] = await waitSpawns(1);
    expect(modelOf(warm?.argv ?? [])).toBe('haiku');
    const one = echoOf(await turn(engine, 't1', 'echo one', { instructions: ROLE, model: 'haiku' }));
    expect(one.pid).toBe(warm?.pid);
  });
});

describe('ClaudeAdapter.prewarm (P1.5-B4)', () => {
  it('spawns the thread\'s process and never writes to its stdin', async () => {
    const engine = make();
    await expect(engine.prewarm({ threadId: 't1', instructions: ROLE })).resolves.toBe(true);
    const [started] = await waitSpawns(1);
    expect(started).toBeDefined();
    const pid = started?.pid ?? 0;
    await new Promise((r) => setTimeout(r, 200));
    expect(alive(pid)).toBe(true);
    expect(stdinLines()).toEqual([]);
  });

  it('prewarm then send: no second spawn, and the first turn still gets the recovery block', async () => {
    const engine = make();
    await engine.prewarm({ threadId: 't1', instructions: ROLE });
    const [warm] = await waitSpawns(1);
    const marks: EngineTimingMark[] = [];
    const history: HistoryTurn[] = [
      { role: 'user', text: 'earlier question' },
      { role: 'assistant', text: 'earlier answer' },
    ];
    const events: EngineEvent[] = [];
    for await (const e of engine.start(
      { runId: 'r1', threadId: 't1', prompt: 'echo one', instructions: ROLE, history, onTiming: (m) => marks.push(m) },
      new AbortController().signal,
    )) {
      events.push(e);
    }
    const one = echoOf(events);
    expect(one.pid).toBe(warm?.pid);
    expect(one.turn).toBe(1);
    // The warm process has seen nothing of the thread yet.
    expect(one.input).toContain('{"role":"user","text":"earlier question"}');
    expect(one.input.endsWith('\n\necho one')).toBe(true);
    // The process was started ahead of the turn: no spawn on the critical path.
    expect(marks).not.toContain('spawn');
    expect(spawns()).toHaveLength(1);

    const two = echoOf(await turn(engine, 't1', 'echo two', { instructions: ROLE }));
    expect(two).toMatchObject({ pid: warm?.pid, turn: 2, input: 'echo two' });
  });

  it('a second prewarm of a warm thread starts nothing', async () => {
    const engine = make();
    await engine.prewarm({ threadId: 't1', instructions: ROLE });
    await engine.prewarm({ threadId: 't1', instructions: ROLE });
    echoOf(await turn(engine, 't1', 'echo one', { instructions: ROLE }));
    await engine.prewarm({ threadId: 't1', instructions: ROLE });
    expect(await waitSpawns(1)).toHaveLength(1);
    await new Promise((r) => setTimeout(r, 100));
    expect(spawns()).toHaveLength(1);
  });

  it('a prewarmed thread whose config then changes gets a new process; the old one ends', async () => {
    const engine = make();
    await engine.prewarm({ threadId: 't1', instructions: 'role A' });
    const [warm] = await waitSpawns(1);
    const one = echoOf(await turn(engine, 't1', 'echo one', { instructions: 'role B' }));
    expect(one.pid).not.toBe(warm?.pid);
    expect(spawns()).toHaveLength(2);
    expect(await waitGone(warm?.pid ?? 0, 3_000)).toBe(true);
  });

  it('a prewarm with a new config replaces an idle process', async () => {
    const engine = make();
    const one = echoOf(await turn(engine, 't1', 'echo one', { instructions: 'role A' }));
    await expect(engine.prewarm({ threadId: 't1', instructions: 'role B' })).resolves.toBe(true);
    expect(await waitGone(one.pid, 3_000)).toBe(true);
    const [, warm] = await waitSpawns(2);
    expect(echoOf(await turn(engine, 't1', 'echo two', { instructions: 'role B' })).pid).toBe(warm?.pid);
  });

  it('never touches a running turn, even with a different config', async () => {
    const engine = make();
    const controller = new AbortController();
    const iter = engine.start({ runId: 'busy', threadId: 't1', prompt: 'slow' }, controller.signal)[Symbol.asyncIterator]();
    await iter.next();
    await expect(engine.prewarm({ threadId: 't1', instructions: 'other' })).resolves.toBe(false);
    const rest: EngineEvent[] = [];
    for (let r = await iter.next(); !r.done; r = await iter.next()) rest.push(r.value);
    expect(rest.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
    expect(spawns()).toHaveLength(1);
  });

  it(`counts toward the cap of ${MAX_WARM_SESSIONS}: it evicts the least recently used idle session`, async () => {
    const engine = make();
    const pids: number[] = [];
    for (const t of ['t1', 't2', 't3', 't4']) {
      pids.push(echoOf(await turn(engine, t, `echo ${t}`)).pid);
      clock.advance(1_000);
    }
    await expect(engine.prewarm({ threadId: 't5' })).resolves.toBe(true);
    expect(await waitGone(pids[0] ?? 0, 3_000)).toBe(true);
    for (const pid of pids.slice(1)) expect(alive(pid)).toBe(true);
  });

  it(`with ${MAX_WARM_SESSIONS} busy sessions it starts nothing`, async () => {
    const engine = make();
    const runs = ['t1', 't2', 't3', 't4'].map((t) => {
      const controller = new AbortController();
      const iter = engine.start({ runId: `r-${t}`, threadId: t, prompt: 'slow' }, controller.signal)[Symbol.asyncIterator]();
      return { controller, iter };
    });
    await Promise.all(runs.map((r) => r.iter.next()));
    await expect(engine.prewarm({ threadId: 't5' })).resolves.toBe(false);
    for (const r of runs) {
      r.controller.abort();
      for (let x = await r.iter.next(); !x.done; x = await r.iter.next());
    }
    expect(spawns()).toHaveLength(MAX_WARM_SESSIONS);
  });

  it(`a prewarmed process nobody uses closes after ${IDLE_CLOSE_MS / 60_000} minutes`, async () => {
    const engine = make();
    await engine.prewarm({ threadId: 't1' });
    const [warm] = await waitSpawns(1);
    clock.advance(IDLE_CLOSE_MS - 1);
    await new Promise((r) => setTimeout(r, 100));
    expect(alive(warm?.pid ?? 0)).toBe(true);
    clock.advance(1);
    expect(await waitGone(warm?.pid ?? 0, 3_000)).toBe(true);
    expect(stdinLines()).toEqual([]);
  });

  it('resolves false when the CLI cannot be started, and the next turn reports it as usual', async () => {
    const engine = make({ command: join(dir, 'no-such-claude'), commandPrefixArgs: [] });
    await expect(engine.prewarm({ threadId: 't1' })).resolves.toBe(false);
    const events = await turn(engine, 't1', 'plain');
    expect(events.at(-1)).toMatchObject({ type: 'error', code: 'ENGINE_CRASHED' });
  });

  it('closeAll kills a prewarmed process', async () => {
    const engine = make();
    await engine.prewarm({ threadId: 't1' });
    const [warm] = await waitSpawns(1);
    await engine.closeAll();
    expect(await waitGone(warm?.pid ?? 0, 3_000)).toBe(true);
  });
});

describe('ClaudeAdapter approval level ask_always (P2-B8)', () => {
  const valueOf = (argv: readonly string[], flag: string): string | undefined => {
    const i = argv.indexOf(flag);
    return i === -1 ? undefined : argv[i + 1];
  };

  it('askEveryTool adds ask rules for every tool and is part of the fingerprint (new process both ways)', async () => {
    const engine = make();
    await turn(engine, 't1', 'echo one');
    await turn(engine, 't1', 'echo two', { askEveryTool: true });
    await turn(engine, 't1', 'echo three', { askEveryTool: true });
    await turn(engine, 't1', 'echo four');
    const list = await waitSpawns(3);
    expect(list).toHaveLength(3);
    expect(valueOf(list[0]?.argv ?? [], '--settings')).toBeUndefined();
    expect(JSON.parse(valueOf(list[1]?.argv ?? [], '--settings') ?? 'null')).toEqual({
      permissions: { ask: ['Read', 'Bash'] },
    });
    expect(valueOf(list[2]?.argv ?? [], '--settings')).toBeUndefined();
  });

  it('TodoWrite and AskUserQuestion get no ask rule (P8-F2): one only keeps a list, the other is the person\'s already', async () => {
    const engine = make({ tools: ['Read', 'TodoWrite', 'AskUserQuestion'] });
    await turn(engine, 't1', 'echo one', { askEveryTool: true });
    const [spawned] = await waitSpawns(1);
    expect(JSON.parse(valueOf(spawned?.argv ?? [], '--settings') ?? 'null')).toEqual({ permissions: { ask: ['Read'] } });
  });

  it('a prewarm with askEveryTool is reused by the ask_always turn', async () => {
    const engine = make();
    expect(await engine.prewarm({ threadId: 't1', askEveryTool: true })).toBe(true);
    await turn(engine, 't1', 'echo one', { askEveryTool: true });
    expect(await waitSpawns(1)).toHaveLength(1);
  });
});

describe('ClaudeAdapter MCP config per thread (P11-B10)', () => {
  const configOf = (argv: readonly string[]): string | undefined => argv[argv.indexOf('--mcp-config') + 1];
  const forThread = (threadId: string): string =>
    JSON.stringify({ mcpServers: { majarra: { type: 'http', url: `http://127.0.0.1:1/mcp/t/${threadId}`, headers: {} } } });

  it('each thread starts with its own config, and keeps its warm process across turns', async () => {
    const asked: string[] = [];
    const engine = make({
      mcpConfig: (threadId) => {
        asked.push(threadId);
        return forThread(threadId);
      },
    });
    const one = echoOf(await turn(engine, 't1', 'echo one'));
    const again = echoOf(await turn(engine, 't1', 'echo two'));
    const other = echoOf(await turn(engine, 't2', 'echo three'));
    expect(again.pid).toBe(one.pid);
    expect(other.pid).not.toBe(one.pid);
    const byPid = new Map(spawns().map((s) => [s.pid, configOf(s.argv)]));
    expect(byPid.get(one.pid)).toBe(forThread('t1'));
    expect(byPid.get(other.pid)).toBe(forThread('t2'));
    expect(new Set(asked)).toEqual(new Set(['t1', 't2']));
  });

  it('prewarm uses the thread’s own config too', async () => {
    const engine = make({ mcpConfig: forThread });
    await engine.prewarm({ threadId: 't9', instructions: ROLE });
    const [warm] = await waitSpawns(1);
    expect(configOf(warm?.argv ?? [])).toBe(forThread('t9'));
  });
});
